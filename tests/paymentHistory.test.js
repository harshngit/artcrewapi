// Payment history (client), receipts, and partner transactions / earnings / payouts / statements.
const { todayIst, addDays } = require('../src/utils/dates');
const { addWorkingDays } = require('../src/services/paymentHistory.service');
const { api, pool, createUser, loginSession } = require('./helpers');

const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const session = async (role, extra) => {
  const { user } = await createUser(role, extra);
  return { user, headers: (await loginSession(user)).headers };
};

const livePartner = async () => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: 'freelancer', name: 'Lens Light' });
  const headers = (await loginSession(user)).headers;
  await api.patch('/partners/me').set(headers).send({ area: 'Model Town', portfolio: photos, day_rate: 20000 }).expect(200);
  await api
    .put('/partners/me/schedule')
    .set(headers)
    .send({ work_days: [1, 2, 3, 4, 5, 6, 7], open_hour: 9, close_hour: 20 })
    .expect(200);
  await pool.query("UPDATE partners SET status = 'live', live_at = NOW() WHERE id = $1", [partner.id]);
  return { user, partner, headers };
};

const hold = async (client, partner, offset) =>
  (
    await api
      .post('/bookings')
      .set(client.headers)
      .send({ partner_id: partner.partner.id, dates: [addDays(todayIst(), offset)] })
  ).body.data;
const book = async (client, partner, offset) => {
  const held = await hold(client, partner, offset);
  await api.post('/payments/mock/pay').set(client.headers).send({ order_id: held.payment.order_id }).expect(200);
  // The client's view hides the commission; read the money from the row.
  const { rows } = await pool.query('SELECT total, advance, balance, commission FROM bookings WHERE id = $1', [held.booking.id]);
  return { ...held.booking, ...rows[0] };
};
const complete = (b) =>
  pool.query("UPDATE bookings SET status = 'completed', accepted_at = NOW(), completed_at = NOW() WHERE id = $1", [b.id]);

// Downloads a binary body.
const download = (path, headers) =>
  api
    .raw()
    .get(`/api/v1${path}`)
    .set(headers)
    .buffer(true)
    .parse((r, cb) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });

describe('client payment history', () => {
  test('payments and refunds, summary, detail, refunds tracking, receipts and access', async () => {
    const client = await session('customer', { is_phone_verified: true, name: 'Simran Kaur' });
    const partner = await livePartner();
    const booking = await book(client, partner, 3);
    await hold(client, partner, 6); // an unfinished checkout is not a payment

    const finance = (await session('finance')).headers;
    await api
      .post(`/admin/bookings/${booking.id}/refund`)
      .set(finance)
      .send({ amount: 2000, reason: 'Goodwill: late arrival' })
      .expect(200);

    const list = await api.get('/me/payments').set(client.headers);
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(2);
    const [refund, advance] = list.body.data;
    expect(refund).toMatchObject({
      kind: 'refund',
      amount: 2000,
      status: 'processed',
      status_label: 'Refunded',
      reason: 'Goodwill: late arrival',
      refunded_at: expect.any(String),
      expected_by: null,
      receipt_url: `/api/v1/payments/${refund.id}/receipt`,
      booking: { id: booking.id, code: booking.code, partner: { name: expect.any(String) } },
    });
    expect(advance).toMatchObject({ kind: 'advance', amount: booking.advance, status: 'paid', reason: null });
    expect((await api.get('/me/payments?kind=advance').set(client.headers)).body.data.map((p) => p.id)).toEqual([advance.id]);

    expect((await api.get('/me/payments/summary').set(client.headers)).body.data).toEqual({
      total_paid: booking.advance,
      payments: 1,
      total_refunded: 2000,
      refunds_in_progress: 0,
      refunds_in_progress_count: 0,
    });

    const detail = (await api.get(`/me/payments/${advance.id}`).set(client.headers)).body.data;
    expect(detail.booking).toMatchObject({ total: booking.total, advance: booking.advance, refund_amount: 2000 });
    expect(detail.related.map((r) => r.id)).toEqual([refund.id]);

    // A refund still on the way shows when to expect it
    await pool.query("UPDATE payments SET status = 'pending' WHERE id = $1", [refund.id]);
    const tracking = (await api.get('/me/refunds').set(client.headers)).body.data;
    expect(tracking).toHaveLength(1);
    expect(tracking[0]).toMatchObject({ status: 'pending', status_label: 'Refund on the way', refunded_at: null });
    expect(tracking[0].expected_by > todayIst()).toBe(true);
    expect((await api.get('/me/payments/summary').set(client.headers)).body.data).toMatchObject({
      refunds_in_progress: 2000,
      refunds_in_progress_count: 1,
    });

    // Receipts: the client and staff; not other clients or partners
    for (const id of [advance.id, refund.id]) {
      const pdf = await download(`/payments/${id}/receipt`, client.headers);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    }
    expect((await download(`/payments/${advance.id}/receipt`, finance)).status).toBe(200);
    const stranger = await session('customer');
    expect((await api.get(`/me/payments/${advance.id}`).set(stranger.headers)).status).toBe(404);
    expect((await api.get(`/payments/${advance.id}/receipt`).set(stranger.headers)).status).toBe(404);
    expect((await api.get(`/payments/${advance.id}/receipt`).set(partner.headers)).status).toBe(403);
    expect((await api.get('/me/payments').set(partner.headers)).status).toBe(403);

    await pool.query("UPDATE payments SET status = 'failed' WHERE id = $1", [refund.id]);
    expect((await api.get(`/payments/${refund.id}/receipt`).set(client.headers)).body.code).toBe('INVALID_STATUS');
    expect((await api.get('/me/payments?from=2026-12-10&to=2026-12-01').set(client.headers)).status).toBe(422);
  });

  test('refunds are expected 7 working days later', () => {
    expect(addWorkingDays('2026-12-18', 7)).toBe('2026-12-29'); // Friday → skips two weekends
    expect(addWorkingDays('2026-12-21', 5)).toBe('2026-12-28');
  });
});

describe('partner earnings', () => {
  test('transactions, summary, payout detail and statements (json, pdf, xlsx)', async () => {
    const client = await session('customer', { is_phone_verified: true, name: 'Aman Gill' });
    const partner = await livePartner();
    const done = await book(client, partner, 2);
    const upcoming = await book(client, partner, 5);
    const cancelled = await book(client, partner, 8);
    await complete(done);
    await pool.query("UPDATE bookings SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = 'client' WHERE id = $1", [
      cancelled.id,
    ]);
    const net = done.advance - done.commission;

    const tx = await api.get('/partners/me/transactions').set(partner.headers);
    expect(tx.status).toBe(200);
    const byId = Object.fromEntries(tx.body.data.map((t) => [t.id, t]));
    expect(byId[done.id]).toMatchObject({
      payout_status: 'due',
      net_payable: net,
      balance: done.balance,
      your_total: done.balance + net,
      client_name: 'Aman Gill',
      payout: null,
    });
    expect(byId[upcoming.id]).toMatchObject({ payout_status: 'upcoming', net_payable: upcoming.advance - upcoming.commission });
    expect(byId[cancelled.id]).toMatchObject({ payout_status: 'none', net_payable: 0, your_total: 0 });
    expect((await api.get('/partners/me/transactions?payout_status=due').set(partner.headers)).body.data.map((t) => t.id)).toEqual([
      done.id,
    ]);

    const summary = (await api.get('/partners/me/earnings/summary').set(partner.headers)).body.data;
    expect(summary).toMatchObject({
      month: todayIst().slice(0, 7),
      this_month: { bookings: 1, from_art_crew: net, your_total: done.balance + net },
      all_time: { bookings: 1 },
      due_now: { bookings: 1, amount: net },
      upcoming: { bookings: 1 },
      paid_out: { payouts: 0, amount: 0, last_payout: null },
    });
    expect(summary.monthly).toHaveLength(12);
    expect(summary.monthly[11]).toMatchObject({ month: todayIst().slice(0, 7), bookings: 1 });
    expect((await api.get('/partners/me/earnings').set(partner.headers)).status).toBe(200); // the month view stays

    // Art Crew pays out → the partner sees the transfer and what it covered
    const finance = (await session('finance')).headers;
    const paid = await api
      .post('/admin/payouts')
      .set(finance)
      .send({ partner_id: partner.partner.id, method: 'bank', reference: 'UTR777' });
    expect(paid.status).toBe(201);
    const payout = (await api.get(`/partners/me/payouts/${paid.body.data.id}`).set(partner.headers)).body.data;
    expect(payout).toMatchObject({
      amount: net,
      reference: 'UTR777',
      bookings: [expect.objectContaining({ code: done.code, amount: net })],
    });
    const other = await livePartner();
    expect((await api.get(`/partners/me/payouts/${paid.body.data.id}`).set(other.headers)).status).toBe(404);
    expect((await api.get('/partners/me/transactions?payout_status=paid').set(partner.headers)).body.data[0]).toMatchObject({
      id: done.id,
      payout: { reference: 'UTR777' },
    });

    // Statements
    const month = todayIst().slice(0, 7);
    const json = (await api.get(`/partners/me/statements?month=${month}&format=json`).set(partner.headers)).body.data;
    expect(json.totals).toMatchObject({ bookings: 1, from_art_crew: net, payouts_received: net, due_at_month_end: 0 });
    expect(json.bookings.map((b) => b.code)).toEqual([done.code]);
    expect(json.payouts[0]).toMatchObject({ reference: 'UTR777', booking_codes: [done.code] });

    const pdf = await download(`/partners/me/statements?month=${month}`, partner.headers);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain(`statement-${month}.pdf`);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    const xlsx = await download(`/partners/me/statements?month=${month}&format=xlsx`, partner.headers);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(xlsx.body.subarray(0, 2).toString()).toBe('PK');

    const future = `${Number(month.slice(0, 4)) + 1}-01`;
    expect((await api.get(`/partners/me/statements?month=${future}`).set(partner.headers)).status).toBe(422);
    expect((await api.get('/partners/me/statements?month=2026-13').set(partner.headers)).status).toBe(422);
    expect((await api.get(`/partners/me/statements?month=${month}`).set(client.headers)).status).toBe(403);
  });
});
