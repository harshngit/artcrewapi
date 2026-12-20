// Support tickets: raise (with attachments), staff replies / notes / assignment, SLA, resolve, rate, reopen, auto-close.
const env = require('../src/config/env');
const Reminders = require('../src/jobs/reminders');
const { todayIst, addDays } = require('../src/utils/dates');
const { api, pool, createUser, loginSession } = require('./helpers');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 3)]);
const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const localPath = (url) => url.replace(env.publicBaseUrl, '');
const session = async (role, extra) => {
  const { user } = await createUser(role, extra);
  return { user, headers: (await loginSession(user)).headers };
};
const types = async (userId) => (await pool.query('SELECT type FROM notifications WHERE user_id = $1', [userId])).rows.map((r) => r.type);

const paidBooking = async (client, offset = 1) => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: 'freelancer' });
  const ph = (await loginSession(user)).headers;
  await api.patch('/partners/me').set(ph).send({ area: 'Model Town', portfolio: photos, day_rate: 20000 }).expect(200);
  await api
    .put('/partners/me/schedule')
    .set(ph)
    .send({ work_days: [1, 2, 3, 4, 5, 6, 7], open_hour: 9, close_hour: 20 })
    .expect(200);
  await pool.query("UPDATE partners SET status = 'live', live_at = NOW() WHERE id = $1", [partner.id]);
  const hold = await api
    .post('/bookings')
    .set(client.headers)
    .send({ partner_id: partner.id, dates: [addDays(todayIst(), offset)] });
  await api.post('/payments/mock/pay').set(client.headers).send({ order_id: hold.body.data.payment.order_id }).expect(200);
  return hold.body.data.booking;
};

const attach = async (headers) => {
  const t = (
    await api
      .post('/tickets/uploads')
      .set(headers)
      .send({ files: [{ content_type: 'image/png', size_bytes: PNG.length }] })
  ).body.data[0];
  expect(t.key).toMatch(/^tickets\/[0-9a-f-]{36}\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.png$/);
  await api.raw().put(localPath(t.upload_url)).set('Content-Type', 'image/png').send(PNG).expect(200);
  return t.key;
};

const raise = (headers, extra = {}) =>
  api
    .post('/tickets')
    .set(headers)
    .send({
      category: 'account',
      subject: 'Cannot change my email',
      description: 'The app says something went wrong every time.',
      ...extra,
    });

describe('support tickets', () => {
  test('raise with booking + screenshot → staff reply, note, assignment → user reply → resolve → rate → reopen → close', async () => {
    const client = await session('customer', { is_phone_verified: true, name: 'Simran Kaur' });
    const booking = await paidBooking(client, 1); // shoot tomorrow
    const key = await attach(client.headers);

    // Someone else's booking is refused
    const stranger = await session('customer');
    expect((await raise(stranger.headers, { booking_id: booking.id })).status).toBe(422);

    const created = await raise(client.headers, {
      category: 'payment',
      subject: 'Money deducted, booking unpaid',
      description: 'Paid by UPI but the app still says pay now.',
      booking_id: booking.id,
      attachments: [key],
    });
    expect(created.status).toBe(201);
    const t = created.body.data;
    expect(t).toMatchObject({ code: expect.stringMatching(/^T\d+$/), status: 'open', priority: 'high', booking: { id: booking.id } });
    expect(t.messages).toEqual([
      expect.objectContaining({ author_role: 'user', attachments: [expect.objectContaining({ content_type: 'image/png' })] }),
    ]);
    expect((await api.raw().get(localPath(t.messages[0].attachments[0].url))).status).toBe(200);
    expect((await api.get(`/tickets/${t.id}`).set(stranger.headers)).status).toBe(404);

    // Staff queue
    const supportUser = await session('support', { name: 'Support Agent' });
    const queue = await api.get('/admin/tickets?status=active&limit=100').set(supportUser.headers);
    expect(queue.body.data.find((x) => x.id === t.id)).toMatchObject({
      overdue: false,
      awaiting_staff: true,
      assigned_to: null,
      user: { name: 'Simran Kaur' },
    });

    await api
      .post(`/admin/tickets/${t.id}/messages`)
      .set(supportUser.headers)
      .send({ body: 'Checking with Razorpay.', internal: true })
      .expect(201);
    const replied = await api
      .post(`/admin/tickets/${t.id}/messages`)
      .set(supportUser.headers)
      .send({ body: 'Payment captured, booking is confirmed now.' });
    expect(replied.body.data).toMatchObject({
      status: 'waiting_on_user',
      assigned_to: { id: supportUser.user.id },
      first_response_at: expect.any(String),
    });
    expect(replied.body.data.messages.filter((m) => m.internal)).toHaveLength(1);
    expect(await types(client.user.id)).toContain('ticket_reply');

    // The user sees the reply (not the note); unread until opened
    expect((await api.get('/me/tickets').set(client.headers)).body.data[0]).toMatchObject({ id: t.id, unread: true });
    const mine = (await api.get(`/tickets/${t.id}`).set(client.headers)).body.data;
    expect(mine.messages.map((m) => m.body)).toEqual([
      'Paid by UPI but the app still says pay now.',
      'Payment captured, booking is confirmed now.',
    ]);
    expect((await api.get('/me/tickets').set(client.headers)).body.data[0].unread).toBe(false);

    // User replies → back in the queue, assignee notified
    const back = await api.post(`/tickets/${t.id}/messages`).set(client.headers).send({ body: 'Yes, it shows confirmed. Thanks!' });
    expect(back.body.data.status).toBe('open');
    expect(await types(supportUser.user.id)).toContain('ticket_user_reply');

    // Resolve → rate (once) → reopen → close
    const solved = await api.patch(`/admin/tickets/${t.id}`).set(supportUser.headers).send({ status: 'resolved' });
    expect(solved.body.data.status).toBe('resolved');
    expect(await types(client.user.id)).toContain('ticket_resolved');
    expect(
      (await api.post(`/tickets/${t.id}/feedback`).set(client.headers).send({ rating: 5, comment: 'Quick!' })).body.data
    ).toMatchObject({ satisfaction_rating: 5, can_rate: false });
    expect((await api.post(`/tickets/${t.id}/feedback`).set(client.headers).send({ rating: 4 })).body.code).toBe('ALREADY_RATED');
    expect(
      (await api.post(`/tickets/${t.id}/reopen`).set(client.headers).send({ reason: 'It went back to unpaid' })).body.data.status
    ).toBe('open');
    expect((await api.post(`/tickets/${t.id}/close`).set(client.headers)).body.data.status).toBe('closed');
    expect((await api.post(`/tickets/${t.id}/messages`).set(client.headers).send({ body: 'hello?' })).body.code).toBe('INVALID_STATUS');
  });

  test('limits, SLA overdue, assignment rules, stats, auto-close and roles', async () => {
    const user = await session('vendor_owner');
    for (let i = 0; i < 5; i += 1) await raise(user.headers, { subject: `Problem number ${i}` }).expect(201);
    expect((await raise(user.headers)).body.code).toBe('TOO_MANY_OPEN');

    const { rows } = await pool.query('SELECT id FROM tickets WHERE user_id = $1 ORDER BY created_at LIMIT 2', [user.user.id]);
    const [late, old] = rows.map((r) => r.id);
    await pool.query("UPDATE tickets SET first_response_due_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [late]);
    const admin = await session('admin');
    const overdue = await api.get('/admin/tickets?overdue=true&limit=100').set(admin.headers);
    expect(overdue.body.data.map((x) => x.id)).toContain(late);
    const stats = (await api.get('/admin/tickets/stats').set(admin.headers)).body.data;
    expect(stats.overdue).toBeGreaterThanOrEqual(1);
    expect(stats.open_by_category).toEqual(expect.arrayContaining([expect.objectContaining({ category: 'account' })]));
    expect((await api.get('/admin/dashboard').set(admin.headers)).body.data.queues.tickets_overdue).toBeGreaterThanOrEqual(1);

    // Assign only to staff; priority change moves the deadline; the assignee is notified
    expect((await api.patch(`/admin/tickets/${late}`).set(admin.headers).send({ assigned_to: user.user.id })).status).toBe(422);
    const support = await session('support');
    const assigned = await api
      .patch(`/admin/tickets/${late}`)
      .set(admin.headers)
      .send({ assigned_to: support.user.id, priority: 'urgent' });
    expect(assigned.body.data).toMatchObject({ priority: 'urgent', assigned_to: { id: support.user.id } });
    expect(await types(support.user.id)).toContain('ticket_assigned');
    const mineOnly = await api.get('/admin/tickets?assigned=me').set(support.headers);
    expect(mineOnly.body.data.map((x) => x.id)).toEqual([late]);

    // Resolved and unanswered for 8 days → closed by the job
    await pool.query("UPDATE tickets SET status = 'resolved', resolved_at = NOW() - INTERVAL '8 days' WHERE id = $1", [old]);
    await Reminders.run({ today: todayIst(), hour: 3 });
    expect((await api.get(`/tickets/${old}`).set(user.headers)).body.data).toMatchObject({ status: 'closed', can_reopen: false });

    // Roles
    expect((await api.get('/admin/tickets').set(user.headers)).status).toBe(403);
    expect((await api.get('/admin/tickets').set((await session('finance')).headers)).status).toBe(403);
    expect(
      (
        await api
          .post('/tickets')
          .set(admin.headers)
          .send({ category: 'other', subject: 'Staff ticket', description: 'Staff cannot raise tickets here.' })
      ).status
    ).toBe(403);
  });
});
