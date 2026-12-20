// Phase 6: admin dashboard, payments, staff cancel / refund, disputes, reviews, search vocabulary, payouts, audit log.
const { todayIst, addDays } = require('../src/utils/dates');
const { api, pool, createUser, loginSession } = require('./helpers');

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const day = (n) => addDays(todayIst(), n);
const staff = async (role) => (await loginSession((await createUser(role)).user)).headers;

const livePartner = async (extra = {}) => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: 'freelancer', name: 'Lens Light' });
  const { headers } = await loginSession(user);
  await api
    .patch('/partners/me')
    .set(headers)
    .send({ area: 'Model Town', portfolio: photos, day_rate: 20000, ...extra })
    .expect(200);
  await api.put('/partners/me/schedule').set(headers).send({ work_days: ALL_DAYS, open_hour: 9, close_hour: 20 }).expect(200);
  await pool.query("UPDATE partners SET status = 'live', verified = TRUE, live_at = NOW() WHERE id = $1", [partner.id]);
  return { user, partner, headers };
};

const newClient = async () => {
  const { user } = await createUser('customer', { is_phone_verified: true, name: 'Simran Kaur' });
  return { user, headers: (await loginSession(user)).headers };
};

// Paid booking (pending): day rate 20000 → advance 6000, commission 2000.
const paidBooking = async (offset = 10, partnerExtra) => {
  const partner = await livePartner(partnerExtra);
  const client = await newClient();
  const hold = await api
    .post('/bookings')
    .set(client.headers)
    .send({ partner_id: partner.partner.id, dates: [day(offset)] });
  expect(hold.status).toBe(201);
  const paid = await api.post('/payments/mock/pay').set(client.headers).send({ order_id: hold.body.data.payment.order_id });
  expect(paid.status).toBe(200);
  return { partner, client, booking: paid.body.data };
};

const completed = async (b) =>
  pool.query("UPDATE bookings SET status = 'completed', accepted_at = NOW(), completed_at = NOW() WHERE id = $1", [b.id]);

const refundRows = async (bookingId) =>
  (await pool.query("SELECT amount, status FROM payments WHERE booking_id = $1 AND kind = 'refund' ORDER BY created_at", [bookingId])).rows;

const typesFor = async (userId) =>
  (await pool.query('SELECT type FROM notifications WHERE user_id = $1', [userId])).rows.map((r) => r.type);

// ─────────────────────────── Dashboard ───────────────────────────

describe('dashboard', () => {
  test('numbers for the range; staff only; sane range', async () => {
    const { booking } = await paidBooking();
    const res = await api.get(`/admin/dashboard?from=${todayIst()}&to=${todayIst()}`).set(await staff('finance'));
    expect(res.status).toBe(200);
    expect(res.body.data.bookings.paid).toBeGreaterThanOrEqual(1);
    expect(res.body.data.money.advance_collected).toBeGreaterThanOrEqual(booking.advance);
    expect(res.body.data.daily).toEqual([expect.objectContaining({ date: todayIst() })]);
    expect(Object.keys(res.body.data.queues)).toEqual([
      'kyc_pending',
      'disputes_open',
      'refunds_failed',
      'awaiting_partner',
      'tickets_open',
      'tickets_overdue',
      'payouts_due',
    ]);

    expect((await api.get('/admin/dashboard').set((await newClient()).headers)).status).toBe(403);
    expect((await api.get(`/admin/dashboard?from=${day(1)}&to=${todayIst()}`).set(await staff('admin'))).status).toBe(422);
    const def = await api.get('/admin/dashboard').set(await staff('support'));
    expect(def.body.data.daily).toHaveLength(30);
  });
});

// ─────────────────────────── Payments ───────────────────────────

describe('payments', () => {
  test('list with totals, CSV export; finance and admin only', async () => {
    const { booking } = await paidBooking();
    const finance = await staff('finance');
    const res = await api.get(`/admin/payments?q=${booking.code}`).set(finance);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({ kind: 'advance', status: 'paid', amount: booking.advance, booking_code: booking.code }),
    ]);
    expect(res.body.meta.totals).toEqual({ collected: booking.advance, refunded: 0 });

    const csv = await api.get(`/admin/payments/export?q=${booking.code}`).set(finance);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain(`"${booking.code}"`);

    expect((await api.get('/admin/payments').set(await staff('support'))).status).toBe(403);
  });

  test('a failed refund can be sent again, once', async () => {
    const { booking } = await paidBooking();
    const { rows } = await pool.query(
      `INSERT INTO payments (booking_id, kind, gateway, amount, status, failure_reason)
       VALUES ($1, 'refund', 'mock', 1000, 'failed', 'Bank timeout') RETURNING id`,
      [booking.id]
    );
    const admin = await staff('admin');
    const res = await api.post(`/admin/payments/${rows[0].id}/retry-refund`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'processed', failure_reason: null });
    expect((await api.post(`/admin/payments/${rows[0].id}/retry-refund`).set(admin)).status).toBe(409);
  });
});

// ─────────────────────────── Booking actions ───────────────────────────

describe('staff cancel and refund', () => {
  test('admin cancels with a custom refund; both sides notified; support cannot', async () => {
    const { booking, client, partner } = await paidBooking();
    expect(
      (
        await api
          .post(`/admin/bookings/${booking.id}/cancel`)
          .set(await staff('support'))
          .send({ reason: 'Test cancel' })
      ).status
    ).toBe(403);

    const admin = await staff('admin');
    const tooMuch = await api
      .post(`/admin/bookings/${booking.id}/cancel`)
      .set(admin)
      .send({ reason: 'Partner unwell', refund_amount: 999999 });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.code).toBe('REFUND_TOO_LARGE');

    const res = await api.post(`/admin/bookings/${booking.id}/cancel`).set(admin).send({ reason: 'Partner unwell', refund_amount: 4000 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'cancelled' });
    expect(await refundRows(booking.id)).toEqual([{ amount: 4000, status: 'processed' }]);
    expect(await typesFor(client.user.id)).toContain('booking_cancelled');
    expect(await typesFor(partner.user.id)).toContain('booking_cancelled');

    expect((await api.post(`/admin/bookings/${booking.id}/cancel`).set(admin).send({ reason: 'Again please' })).status).toBe(409);
  });

  test('manual refunds add up to at most the advance', async () => {
    const { booking, client } = await paidBooking();
    const finance = await staff('finance');
    const first = await api.post(`/admin/bookings/${booking.id}/refund`).set(finance).send({ amount: 2500, reason: 'Late delivery' });
    expect(first.status).toBe(200);
    expect(first.body.data.refund).toMatchObject({ amount: 2500, status: 'processed' });
    expect(await typesFor(client.user.id)).toContain('refund_initiated');

    const over = await api.post(`/admin/bookings/${booking.id}/refund`).set(finance).send({ amount: booking.advance, reason: 'Too much' });
    expect(over.body.code).toBe('REFUND_TOO_LARGE');
    await api
      .post(`/admin/bookings/${booking.id}/refund`)
      .set(finance)
      .send({ amount: booking.advance - 2500, reason: 'The rest' })
      .expect(200);
    expect((await api.post(`/admin/bookings/${booking.id}/refund`).set(finance).send({ amount: 1, reason: 'Nothing left' })).status).toBe(
      409
    );
  });
});

// ─────────────────────────── Disputes ───────────────────────────

describe('disputes', () => {
  const report = { category: 'late', description: 'The photographer arrived two hours late and missed the haldi.' };

  test('raise → queue → note → resolve with refund (admin only) → both notified; closed stays closed', async () => {
    const { booking, client, partner } = await paidBooking();
    const raised = await api.post(`/bookings/${booking.id}/disputes`).set(client.headers).send(report);
    expect(raised.status).toBe(201);
    expect(raised.body.data).toMatchObject({
      code: expect.stringMatching(/^D\d+$/),
      status: 'open',
      raised_by_role: 'client',
      raised_by_me: true,
    });
    const id = raised.body.data.id;
    expect((await api.post(`/bookings/${booking.id}/disputes`).set(client.headers).send(report)).body.code).toBe('DISPUTE_EXISTS');
    expect(
      (
        await api
          .post(`/bookings/${booking.id}/disputes`)
          .set((await newClient()).headers)
          .send(report)
      ).status
    ).toBe(404);

    const support = await staff('support');
    const queue = await api.get(`/admin/disputes?booking_id=${booking.id}`).set(support);
    expect(queue.body.data.map((d) => d.id)).toEqual([id]);
    await api.post(`/admin/disputes/${id}/notes`).set(support).send({ note: 'Called both sides.' }).expect(201);
    const supportRefund = await api
      .patch(`/admin/disputes/${id}`)
      .set(support)
      .send({ status: 'resolved', resolution: 'Partial refund.', refund_amount: 500 });
    expect(supportRefund.status).toBe(403);
    expect((await api.patch(`/admin/disputes/${id}`).set(support).send({ status: 'resolved' })).status).toBe(422); // resolution required

    const admin = await staff('admin');
    const done = await api
      .patch(`/admin/disputes/${id}`)
      .set(admin)
      .send({ status: 'resolved', resolution: 'Confirmed 2h delay. ₹500 refunded.', refund_amount: 500 });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({
      status: 'resolved',
      refund_amount: 500,
      notes: [expect.objectContaining({ note: 'Called both sides.' })],
    });
    expect(await refundRows(booking.id)).toEqual([{ amount: 500, status: 'processed' }]);
    expect(await typesFor(partner.user.id)).toContain('dispute_closed');
    expect(await typesFor(client.user.id)).toEqual(expect.arrayContaining(['dispute_opened', 'dispute_closed']));

    const theirs = await api.get('/disputes').set(partner.headers);
    expect(theirs.body.data[0]).toMatchObject({ id, raised_by_me: false, resolution: 'Confirmed 2h delay. ₹500 refunded.' });
    expect(theirs.body.data[0].notes).toBeUndefined();
    expect((await api.patch(`/admin/disputes/${id}`).set(admin).send({ status: 'rejected', resolution: 'Again' })).body.code).toBe(
      'DISPUTE_CLOSED'
    );
  });

  test('not before payment', async () => {
    const partner = await livePartner();
    const client = await newClient();
    const hold = await api
      .post('/bookings')
      .set(client.headers)
      .send({ partner_id: partner.partner.id, dates: [day(9)] });
    expect((await api.post(`/bookings/${hold.body.data.booking.id}/disputes`).set(client.headers).send(report)).status).toBe(404);
  });
});

// ─────────────────────────── Reviews ───────────────────────────

describe('review moderation', () => {
  test('hide (reason required) removes it from the app and the rating; restore brings it back', async () => {
    const { booking, client, partner } = await paidBooking();
    await completed(booking);
    await api.post(`/bookings/${booking.id}/review`).set(client.headers).send({ rating: 1, text: 'Rude and late' }).expect(201);
    const support = await staff('support');
    const review = (await api.get(`/admin/reviews?partner_id=${partner.partner.id}`).set(support)).body.data[0];
    expect(review).toMatchObject({ rating: 1, hidden: false, booking: { code: booking.code } });

    expect((await api.patch(`/admin/reviews/${review.id}`).set(support).send({ hidden: true })).status).toBe(422);
    const hidden = await api.patch(`/admin/reviews/${review.id}`).set(support).send({ hidden: true, reason: 'Abusive language' });
    expect(hidden.body.data).toMatchObject({ hidden: true, hidden_reason: 'Abusive language' });
    expect((await api.get(`/partners/${partner.partner.id}/reviews`)).body.data).toHaveLength(0);
    const p = (await pool.query('SELECT review_count FROM partners WHERE id = $1', [partner.partner.id])).rows[0];
    expect(p.review_count).toBe(0);

    await api.patch(`/admin/reviews/${review.id}`).set(support).send({ hidden: false }).expect(200);
    expect((await api.get(`/partners/${partner.partner.id}/reviews`)).body.data).toHaveLength(1);
  });
});

// ─────────────────────────── Search vocabulary ───────────────────────────

describe('search vocabulary', () => {
  test('add a synonym → search uses it at once; duplicates 409; support read-only; edit; delete', async () => {
    const tag = `zq${Date.now().toString(36)}`;
    const { partner } = await livePartner({ specialties: [`${tag}bar`] });
    const admin = await staff('admin');

    const created = await api
      .post('/admin/search-terms')
      .set(admin)
      .send({ kind: 'synonym', term: `  ${tag.toUpperCase()}FOO `, variants: [`${tag}bar`] });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ term: `${tag}foo`, variants: [`${tag}bar`], type_group: null });
    const found = await api.get(`/search?q=${tag}foo`);
    expect(found.body.data.freelancers.map((c) => c.id)).toEqual([partner.id]);

    expect(
      (
        await api
          .post('/admin/search-terms')
          .set(admin)
          .send({ kind: 'synonym', term: `${tag}foo` })
      ).body.code
    ).toBe('TERM_EXISTS');
    expect(
      (
        await api
          .post('/admin/search-terms')
          .set(admin)
          .send({ kind: 'type_word', term: `${tag}x` })
      ).status
    ).toBe(422);
    const support = await staff('support');
    expect((await api.get(`/admin/search-terms?q=${tag}`).set(support)).body.data).toHaveLength(1);
    expect(
      (
        await api
          .post('/admin/search-terms')
          .set(support)
          .send({ kind: 'stopword', term: `${tag}s` })
      ).status
    ).toBe(403);

    const id = created.body.data.id;
    const edited = await api
      .patch(`/admin/search-terms/${id}`)
      .set(admin)
      .send({ variants: [`${tag}baz`] });
    expect(edited.body.data.variants).toEqual([`${tag}baz`]);
    await api.delete(`/admin/search-terms/${id}`).set(admin).expect(200);
    expect((await api.delete(`/admin/search-terms/${id}`).set(admin)).status).toBe(404);
  });
});

// ─────────────────────────── Payouts ───────────────────────────

describe('payouts', () => {
  test('completed shoot → due (advance − commission) → recorded once → partner sees it', async () => {
    const { booking, partner } = await paidBooking();
    await completed(booking);
    const owed = booking.advance - 2000; // commission: 10% of the ₹20,000 day rate
    const finance = await staff('finance');

    const due = await api.get(`/admin/payouts/due?partner_id=${partner.partner.id}`).set(finance);
    expect(due.body.data).toEqual([expect.objectContaining({ partner_id: partner.partner.id, bookings: 1, amount_due: owed })]);
    const detail = await api.get(`/admin/payouts/due/${partner.partner.id}`).set(finance);
    expect(detail.body.data).toMatchObject({
      amount_due: owed,
      payout_details: null,
      bookings: [expect.objectContaining({ code: booking.code })],
    });

    const mine = await api.get('/partners/me/payouts').set(partner.headers);
    expect(mine.body.data.due.amount).toBe(owed);

    const paid = await api
      .post('/admin/payouts')
      .set(finance)
      .send({ partner_id: partner.partner.id, method: 'bank', reference: 'UTR123456789' });
    expect(paid.status).toBe(201);
    expect(paid.body.data).toMatchObject({
      amount: owed,
      reference: 'UTR123456789',
      bookings: [expect.objectContaining({ code: booking.code })],
    });
    expect(
      (await api.post('/admin/payouts').set(finance).send({ partner_id: partner.partner.id, method: 'bank', reference: 'UTR999' })).body
        .code
    ).toBe('NOTHING_DUE');
    expect(await typesFor(partner.user.id)).toContain('payout_sent');

    const after = (await api.get('/partners/me/payouts').set(partner.headers)).body.data;
    expect(after.due.amount).toBe(0);
    expect(after.payouts[0]).toMatchObject({ amount: owed, reference: 'UTR123456789' });
    expect((await api.get('/admin/payouts').set(await staff('support'))).status).toBe(403);
  });

  test('booking_ids must all be due for that partner', async () => {
    const a = await paidBooking();
    const b = await paidBooking();
    await completed(a.booking);
    const res = await api
      .post('/admin/payouts')
      .set(await staff('admin'))
      .send({ partner_id: a.partner.partner.id, booking_ids: [a.booking.id, b.booking.id], method: 'upi', reference: 'UPI-REF-1' });
    expect(res.body.code).toBe('PAYOUT_MISMATCH');
  });
});

// ─────────────────────────── Audit ───────────────────────────

describe('audit log', () => {
  test('admin sees staff actions by prefix; others cannot', async () => {
    const { booking } = await paidBooking();
    const admin = await staff('admin');
    await api.post(`/admin/bookings/${booking.id}/cancel`).set(admin).send({ reason: 'Audit test' }).expect(200);
    const res = await api.get(`/admin/audit-logs?action=admin.booking&entity_id=${booking.id}`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({
      action: 'admin.booking_cancelled',
      entity: 'booking',
      actor: expect.objectContaining({ role: 'admin' }),
    });
    expect((await api.get('/admin/audit-logs').set(await staff('finance'))).status).toBe(403);
  });
});
