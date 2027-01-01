// PRD 2.7: enquiries → quotations → booking, and the partner CRM.
const Reminders = require('../src/jobs/reminders');
const { todayIst, addDays } = require('../src/utils/dates');
const { api, pool, createUser, loginSession } = require('./helpers');

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const day = (n) => addDays(todayIst(), n);

const livePartner = async (type = 'freelancer', name = 'Lens Light') => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: type, name });
  const { headers } = await loginSession(user);
  const extra = type === 'studio' ? { owner_name: 'Aman', address: '22 Ferozepur Road', hourly_rate: 1000, min_hours: 2 } : {};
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

const enquiryBody = (partnerIds, extra = {}) => ({
  partner_ids: partnerIds,
  shoot_type: 'Wedding',
  dates: [day(20), day(21)],
  location: 'Hotel Park Plaza, Ludhiana',
  guests: 400,
  budget_min: 80000,
  budget_max: 150000,
  details: 'Haldi on day one, wedding and reception on day two. Candid + traditional.',
  ...extra,
});

const quoteBody = (enquiryId, extra = {}) => ({
  enquiry_id: enquiryId,
  items: [
    { name: 'Candid + traditional photography', quantity: 2, unit_price: 35000 },
    { name: 'Highlight video', unit_price: 25000 },
  ],
  discount: 5000,
  terms: 'Edited photos within 30 days.',
  ...extra,
});

const types = async (userId) =>
  (await pool.query('SELECT type FROM notifications WHERE user_id = $1 ORDER BY created_at', [userId])).rows.map((r) => r.type);

const enquiryFor = async (partnerHeaders) => (await api.get('/partners/me/enquiries').set(partnerHeaders)).body.data[0];

describe('enquiry → quotation → booking', () => {
  test('full flow: send to two partners, CRM, quote, revise, compare, reject one, accept + pay the other', async () => {
    const a = await livePartner('freelancer', 'Lens Light');
    const b = await livePartner('freelancer', 'Frame Works');
    const client = await newClient();

    // ── Send ──
    const sent = await api
      .post('/enquiries')
      .set(client.headers)
      .send(enquiryBody([a.partner.id, b.partner.id]));
    expect(sent.status).toBe(201);
    expect(sent.body.data).toHaveLength(2);
    expect(new Set(sent.body.data.map((e) => e.group_id)).size).toBe(1);
    expect(sent.body.data[0]).toMatchObject({ status: 'open', shoot_type: 'Wedding', dates: [day(20), day(21)] });
    expect(await types(a.user.id)).toEqual(['enquiry_received']);
    expect(
      (
        await api
          .post('/enquiries')
          .set(client.headers)
          .send(enquiryBody([a.partner.id]))
      ).body.code
    ).toBe('ENQUIRY_EXISTS');

    // ── Partner CRM ──
    const ea = await enquiryFor(a.headers);
    expect(ea).toMatchObject({ status: 'open', crm_status: 'new', client: { name: 'Simran Kaur' } });
    expect(ea.client.phone).toBeUndefined(); // never shown to partners (masked calls / chat only)
    await api.post(`/partners/me/enquiries/${ea.id}/notes`).set(a.headers).send({ note: 'Big wedding, bring 2nd shooter' }).expect(201);
    expect(
      (await api.post(`/partners/me/enquiries/${ea.id}/followups`).set(a.headers).send({ due_at: '2020-01-01T10:00:00Z' })).status
    ).toBe(422);
    const fu = await api
      .post(`/partners/me/enquiries/${ea.id}/followups`)
      .set(a.headers)
      .send({ due_at: new Date(Date.now() + 3600000).toISOString(), note: 'Call about album size' });
    expect(fu.status).toBe(201);
    expect(fu.body.data).toMatchObject({
      crm_status: 'follow_up',
      notes: [expect.objectContaining({ note: 'Big wedding, bring 2nd shooter' })],
    });
    // Someone else's enquiry is invisible
    expect((await api.get(`/partners/me/enquiries/${ea.id}`).set(b.headers)).status).toBe(404);

    // ── Quote (A) ──
    expect(
      (
        await api
          .post('/quotations')
          .set(a.headers)
          .send(quoteBody(ea.id, { advance_percent: 5 }))
      ).status
    ).toBe(422);
    const qa = await api.post('/quotations').set(a.headers).send(quoteBody(ea.id));
    expect(qa.status).toBe(201);
    expect(qa.body.data).toMatchObject({
      status: 'sent',
      revision: 1,
      subtotal: 95000,
      discount: 5000,
      total: 90000,
      advance_percent: 30,
      advance: 27000,
      balance: 63000,
      dates: [day(20), day(21)],
      valid_until: day(7),
    });
    expect((await api.post('/quotations').set(a.headers).send(quoteBody(ea.id))).body.code).toBe('QUOTATION_EXISTS');
    expect(await types(client.user.id)).toContain('quotation_received');

    // ── Revise (negotiation) ──
    const revised = await api.patch(`/quotations/${qa.body.data.id}`).set(a.headers).send({ discount: 10000 });
    expect(revised.status).toBe(200);
    expect(revised.body.data).toMatchObject({ revision: 2, total: 85000, advance: 25500 });
    expect(revised.body.data.revisions).toEqual([expect.objectContaining({ revision: 1, total: 90000 })]);

    // ── Quote (B), compare, reject B ──
    const eb = await enquiryFor(b.headers);
    const qb = (
      await api
        .post('/quotations')
        .set(b.headers)
        .send(quoteBody(eb.id, { discount: 0 }))
    ).body.data;
    const cmp = await api.get(`/me/quotations/compare?ids=${qa.body.data.id},${qb.id}`).set(client.headers);
    expect(cmp.status).toBe(200);
    expect(cmp.body.data.map((x) => [x.partner.name, x.total])).toEqual([
      ['Lens Light', 85000],
      ['Frame Works', 95000],
    ]);
    await api.post(`/quotations/${qb.id}/reject`).set(client.headers).send({ reason: 'Over budget' }).expect(200);
    expect(await types(b.user.id)).toContain('quotation_rejected');

    // ── Accept A → held booking + payment → pay → confirmed ──
    const acc = await api.post(`/quotations/${qa.body.data.id}/accept`).set(client.headers);
    expect(acc.status).toBe(201);
    expect(acc.body.data.booking).toMatchObject({ status: 'held', kind: 'quote', total: 85000, advance: 25500, dates: [day(20), day(21)] });
    expect(acc.body.data.booking.items.map((i) => i.name)).toContain('Highlight video');
    const paid = await api.post('/payments/mock/pay').set(client.headers).send({ order_id: acc.body.data.payment.order_id });
    expect(paid.status).toBe(200);
    expect(paid.body.data).toMatchObject({ status: 'confirmed', shoot_type: 'Wedding', location: 'Hotel Park Plaza, Ludhiana' });

    // The enquiry is booked; the other partner's enquiry closed; the client's phone stays hidden from A
    const mine = (await api.get('/me/enquiries').set(client.headers)).body.data;
    expect(Object.fromEntries(mine.map((e) => [e.partner.name, e.status]))).toEqual({ 'Lens Light': 'booked', 'Frame Works': 'closed' });
    const after = (await api.get(`/partners/me/enquiries/${ea.id}`).set(a.headers)).body.data;
    expect(after).toMatchObject({ status: 'booked', crm_status: 'converted' });
    expect(after.client.phone).toBeUndefined();
    expect(await types(b.user.id)).toContain('enquiry_closed');
    expect((await types(a.user.id)).filter((t) => t === 'booking_confirmed')).toHaveLength(1);

    // Accepting again is refused; the partner sees the customer
    expect((await api.post(`/quotations/${qa.body.data.id}/accept`).set(client.headers)).status).toBe(409);
    const customers = (await api.get('/partners/me/customers').set(a.headers)).body.data;
    expect(customers[0]).toMatchObject({ name: 'Simran Kaur', enquiries: 1, bookings: 1 });
    expect(customers[0].phone).toBeUndefined();

    // PDF for both sides; strangers get 404
    const pdf = await api.get(`/quotations/${qa.body.data.id}/pdf`).set(client.headers);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect((await api.get(`/quotations/${qa.body.data.id}`).set((await newClient()).headers)).status).toBe(404);
  });

  test('partner declines; client can cancel open enquiries only; not-live partners are refused', async () => {
    const p = await livePartner();
    const client = await newClient();
    const e = (
      await api
        .post('/enquiries')
        .set(client.headers)
        .send(enquiryBody([p.partner.id]))
    ).body.data[0];

    await api.post(`/partners/me/enquiries/${e.id}/decline`).set(p.headers).send({ reason: 'Already booked that weekend' }).expect(200);
    expect(await types(client.user.id)).toContain('enquiry_declined');
    const mine = (await api.get(`/enquiries/${e.id}`).set(client.headers)).body.data;
    expect(mine).toMatchObject({ status: 'declined', decline_reason: 'Already booked that weekend' });
    expect((await api.post(`/enquiries/${e.id}/cancel`).set(client.headers).send({})).status).toBe(409);

    // A new enquiry to the same partner is allowed again; cancel it
    const again = (
      await api
        .post('/enquiries')
        .set(client.headers)
        .send(enquiryBody([p.partner.id]))
    ).body.data[0];
    await api.post(`/enquiries/${again.id}/cancel`).set(client.headers).send({ reason: 'Plans changed' }).expect(200);
    expect(await types(p.user.id)).toContain('enquiry_cancelled');

    const { partner: draft } = await createUser('vendor_owner');
    const res = await api
      .post('/enquiries')
      .set(client.headers)
      .send(enquiryBody([draft.id]));
    expect(res.body).toMatchObject({ code: 'PARTNER_UNAVAILABLE', partner_ids: [draft.id] });
  });

  test('studio quotes need hours; booked dates cannot be quoted', async () => {
    const studio = await livePartner('studio', 'Studio Nine');
    const client = await newClient();
    const e = (
      await api
        .post('/enquiries')
        .set(client.headers)
        .send(enquiryBody([studio.partner.id], { dates: [day(15)] }))
    ).body.data[0];
    expect((await api.post('/quotations').set(studio.headers).send(quoteBody(e.id))).status).toBe(422);
    const ok = await api
      .post('/quotations')
      .set(studio.headers)
      .send(quoteBody(e.id, { start_hour: 10, hours: 4 }));
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ start_hour: 10, hours: 4, end_hour: 14 });

    const p = await livePartner();
    const other = await newClient();
    await api.put('/partners/me/schedule').set(p.headers).send({ work_days: ALL_DAYS, open_hour: 9, close_hour: 20 });
    await api
      .post('/partners/me/blocks')
      .set(p.headers)
      .send({ dates: [day(30)] })
      .expect(201);
    const blocked = (
      await api
        .post('/enquiries')
        .set(other.headers)
        .send(enquiryBody([p.partner.id], { dates: [day(30)] }))
    ).body.data[0];
    expect((await api.post('/quotations').set(p.headers).send(quoteBody(blocked.id))).status).toBe(409);
  });

  test('due follow-ups notify the partner once', async () => {
    const p = await livePartner();
    const client = await newClient();
    const e = (
      await api
        .post('/enquiries')
        .set(client.headers)
        .send(enquiryBody([p.partner.id]))
    ).body.data[0];
    await api
      .post(`/partners/me/enquiries/${e.id}/followups`)
      .set(p.headers)
      .send({ due_at: new Date(Date.now() + 60000).toISOString(), note: 'Ring her back' })
      .expect(201);
    await pool.query("UPDATE enquiry_followups SET due_at = NOW() - INTERVAL '1 minute' WHERE enquiry_id = $1", [e.id]);
    await Reminders.run({ today: todayIst(), hour: 12 });
    await Reminders.run({ today: todayIst(), hour: 12 });
    expect((await types(p.user.id)).filter((t) => t === 'followup_due')).toHaveLength(1);
  });

  test('admin and support can list enquiries; partners cannot', async () => {
    const p = await livePartner();
    const client = await newClient();
    await api
      .post('/enquiries')
      .set(client.headers)
      .send(enquiryBody([p.partner.id]))
      .expect(201);
    const support = (await loginSession((await createUser('support')).user)).headers;
    const res = await api.get(`/admin/enquiries?partner_id=${p.partner.id}`).set(support);
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ crm_status: 'new', client: { phone: client.user.phone } });
    expect((await api.get('/admin/enquiries').set(p.headers)).status).toBe(403);
  });
});
