// Phase 3: quote → hold → pay → accept / decline → cancel / reschedule → complete → review; refunds, sweep, webhook.
const crypto = require('crypto');
const env = require('../src/config/env');
const BookingService = require('../src/services/booking.service');
const { api, pool, createUser, loginSession } = require('./helpers');
const { todayIst, addDays } = require('../src/utils/dates');

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const day = (n) => addDays(todayIst(), n);

// A live partner with a schedule. Freelancers get a package with events and an add-on.
const livePartner = async (type, profile = {}) => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: type });
  const { headers } = await loginSession(user);
  const base = { area: 'Model Town', portfolio: photos, day_rate: 20000 };
  const extra = type === 'studio' ? { owner_name: 'Aman', address: '22 Ferozepur Road', hourly_rate: 1000, min_hours: 2 } : {};
  await api
    .patch('/partners/me')
    .set(headers)
    .send({ ...base, ...extra, ...profile })
    .expect(200);
  await api.put('/partners/me/schedule').set(headers).send({ work_days: ALL_DAYS, open_hour: 9, close_hour: 20 }).expect(200);
  let pkg = null;
  if (type !== 'studio') {
    pkg = (
      await api
        .post('/partners/me/packages')
        .set(headers)
        .send({
          name: 'Wedding Functions',
          parts: [
            { name: 'Haldi', price: 15000 },
            { name: 'Reception', price: 25000 },
          ],
        })
        .expect(201)
    ).body.data;
  }
  const addon = (await api.post('/partners/me/addons').set(headers).send({ name: 'Drone', price: 5000, kind: 'other' }).expect(201)).body
    .data;
  await pool.query("UPDATE partners SET status = 'live', verified = TRUE, live_at = NOW() WHERE id = $1", [partner.id]);
  return { user, partner, headers, pkg, addon };
};

// Tests run with SMS verification on, so booking needs a verified phone.
const newClient = async (verified = true) => {
  const { user } = await createUser('customer', { is_phone_verified: verified });
  return { user, headers: (await loginSession(user)).headers };
};

const hold = (headers, body) => api.post('/bookings').set(headers).send(body);
const pay = (headers, orderId, outcome) => api.post('/payments/mock/pay').set(headers).send({ order_id: orderId, outcome });

// Held → paid (pending). Returns the booking.
const book = async (clientHeaders, body) => {
  const res = await hold(clientHeaders, body);
  expect(res.status).toBe(201);
  const paid = await pay(clientHeaders, res.body.data.payment.order_id);
  expect(paid.status).toBe(200);
  return paid.body.data;
};

const refundsOf = async (bookingId) =>
  (await pool.query("SELECT amount, status FROM payments WHERE booking_id = $1 AND kind = 'refund'", [bookingId])).rows;

// ─────────────────────────── Quote ───────────────────────────

describe('POST /bookings/quote', () => {
  test('package with chosen events + add-on: totals and 30% advance (rounded up)', async () => {
    const p = await livePartner('freelancer');
    const haldi = p.pkg.parts.find((x) => x.name === 'Haldi');
    const res = await api
      .post('/bookings/quote')
      .send({ partner_id: p.partner.id, dates: [day(10)], package_id: p.pkg.id, part_ids: [haldi.id], addon_ids: [p.addon.id] });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      kind: 'package',
      subtotal: 15000,
      addons_total: 5000,
      total: 20000,
      advance: 6000,
      balance: 14000,
    });
    expect(res.body.data.items.map((i) => [i.kind, i.name, i.amount])).toEqual([
      ['package', 'Wedding Functions', 0],
      ['event', 'Haldi', 15000],
      ['addon', 'Drone', 5000],
    ]);

    const all = await api.post('/bookings/quote').send({ partner_id: p.partner.id, dates: [day(10)], package_id: p.pkg.id });
    expect(all.body.data.total).toBe(40000);

    const odd = await api.post('/bookings/quote').send({ partner_id: p.partner.id, dates: [day(10), day(11), day(12)] });
    expect(odd.body.data).toMatchObject({ kind: 'day', total: 60000, advance: 18000 });
  });

  test('studio hourly: rate × hours, minimum hours and opening hours enforced', async () => {
    const s = await livePartner('studio');
    const ok = await api.post('/bookings/quote').send({ partner_id: s.partner.id, dates: [day(5)], start_hour: 10, hours: 3 });
    expect(ok.body.data).toMatchObject({ kind: 'hourly', total: 3000, advance: 900, end_hour: 13 });

    const short = await api.post('/bookings/quote').send({ partner_id: s.partner.id, dates: [day(5)], start_hour: 10, hours: 1 });
    expect(short.status).toBe(422);
    const late = await api.post('/bookings/quote').send({ partner_id: s.partner.id, dates: [day(5)], start_hour: 19, hours: 2 });
    expect(late.status).toBe(422);
    const full = await api.post('/bookings/quote').send({ partner_id: s.partner.id, dates: [day(5)], full_day: true });
    expect(full.body.data).toMatchObject({ kind: 'full_day', start_hour: 9, hours: 11, total: 20000 });
    const pkg = await api.post('/bookings/quote').send({ partner_id: s.partner.id, dates: [day(5)], package_id: crypto.randomUUID() });
    expect(pkg.status).toBe(422);
  });

  test('blocked days, past dates, unknown package / add-on', async () => {
    const p = await livePartner('creator', { handle: `h_${crypto.randomBytes(3).toString('hex')}` });
    await api
      .post('/partners/me/blocks')
      .set(p.headers)
      .send({ dates: [day(3)] })
      .expect(201);
    const blocked = await api.post('/bookings/quote').send({ partner_id: p.partner.id, dates: [day(3)], package_id: p.pkg.id });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('NOT_AVAILABLE');
    expect((await api.post('/bookings/quote').send({ partner_id: p.partner.id, dates: [day(-1)], package_id: p.pkg.id })).status).toBe(422);
    expect(
      (await api.post('/bookings/quote').send({ partner_id: p.partner.id, dates: [day(4)], addon_ids: [crypto.randomUUID()] })).status
    ).toBe(422);
    expect((await api.post('/bookings/quote').send({ partner_id: crypto.randomUUID(), dates: [day(4)] })).status).toBe(422);
  });
});

// ─────────────────────────── Hold + pay ───────────────────────────

describe('holding and paying', () => {
  test('hold → mock pay → pending; the day is taken for everyone else', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const b = await newClient();
    const body = { partner_id: p.partner.id, dates: [day(20)], package_id: p.pkg.id, location: 'Model Town' };

    const held = await hold(a.headers, body);
    expect(held.status).toBe(201);
    expect(held.body.data.booking).toMatchObject({ status: 'held', code: expect.stringMatching(/^AC\d+$/), actions: { pay: true } });
    expect(held.body.data.payment).toMatchObject({ gateway: 'mock', amount: 12000, amount_paise: 1200000, currency: 'INR' });

    const second = await hold(b.headers, body);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('SLOT_TAKEN');

    // Partners only see paid bookings
    expect((await api.get('/bookings').set(p.headers)).body.data).toEqual([]);

    const paid = await pay(a.headers, held.body.data.payment.order_id);
    expect(paid.body.data).toMatchObject({ status: 'pending', paid_at: expect.any(String), respond_by: expect.any(String) });
    expect(paid.body.data.payments.map((x) => [x.kind, x.status])).toEqual([['advance', 'paid']]);

    const avail = await api.get(`/partners/${p.partner.id}/availability?from=${day(20)}&to=${day(20)}`);
    expect(avail.body.data.days[0]).toMatchObject({ available: false, reason: 'booked' });

    const requests = await api.get('/bookings?scope=requests').set(p.headers);
    expect(requests.body.data.map((x) => x.id)).toEqual([paid.body.data.id]);
    expect(requests.body.data[0].actions).toMatchObject({ accept: true, decline: true });
    expect(requests.body.data[0].earnings).toMatchObject({ commission: 4000, balance_to_collect: 28000 });
    expect(requests.body.data[0].client).not.toHaveProperty('phone');
  });

  test('studio hours: overlapping holds conflict, adjacent ones do not', async () => {
    const s = await livePartner('studio');
    const a = await newClient();
    const b = await newClient();
    await book(a.headers, { partner_id: s.partner.id, dates: [day(6)], start_hour: 10, hours: 3 });
    expect((await hold(b.headers, { partner_id: s.partner.id, dates: [day(6)], start_hour: 12, hours: 2 })).status).toBe(409);
    expect((await hold(b.headers, { partner_id: s.partner.id, dates: [day(6)], start_hour: 13, hours: 2 })).status).toBe(201);
    const avail = await api.get(`/partners/${s.partner.id}/availability?from=${day(6)}&to=${day(6)}`);
    expect(avail.body.data.days[0].busy_hours).toEqual([10, 11, 12, 13, 14]);
    // A full day now conflicts
    expect((await hold(b.headers, { partner_id: s.partner.id, dates: [day(6)], full_day: true })).status).toBe(409);
  });

  test('concurrent holds on the same day: exactly one wins', async () => {
    const p = await livePartner('freelancer');
    const clients = await Promise.all([newClient(), newClient(), newClient(), newClient()]);
    const results = await Promise.all(
      clients.map((c) => hold(c.headers, { partner_id: p.partner.id, dates: [day(25)], package_id: p.pkg.id }))
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  });

  test('an expired hold frees the time; a late payment then gets refunded', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const b = await newClient();
    const body = { partner_id: p.partner.id, dates: [day(30)], package_id: p.pkg.id };
    const first = (await hold(a.headers, body)).body.data;
    await pool.query("UPDATE bookings SET hold_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [first.booking.id]);

    const avail = await api.get(`/partners/${p.partner.id}/availability?from=${day(30)}&to=${day(30)}`);
    expect(avail.body.data.days[0].available).toBe(true);

    await book(b.headers, body); // takes the day, expiring the old hold
    const late = await pay(a.headers, first.payment.order_id);
    expect(late.body.data).toMatchObject({ status: 'cancelled', cancelled_by: 'system', refund_amount: first.booking.advance });
    expect(await refundsOf(first.booking.id)).toEqual([{ amount: first.booking.advance, status: 'processed' }]);
  });

  test('a late payment on an expired hold keeps the booking when the time is still free', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const first = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(31)], package_id: p.pkg.id })).body.data;
    await pool.query("UPDATE bookings SET hold_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [first.booking.id]);
    await BookingService.sweep();
    const late = await pay(a.headers, first.payment.order_id);
    expect(late.body.data.status).toBe('pending');
  });

  test('a failed payment keeps the hold; paying twice is harmless', async () => {
    const p = await livePartner('creator', { handle: `h_${crypto.randomBytes(3).toString('hex')}` });
    const a = await newClient();
    const held = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(8)], package_id: p.pkg.id })).body.data;
    const failed = await pay(a.headers, held.payment.order_id, 'failure');
    expect(failed.status).toBe(402);
    expect((await pay(a.headers, held.payment.order_id)).body.data.status).toBe('pending');
    expect((await pay(a.headers, held.payment.order_id)).body.data.status).toBe('pending');
  });

  test("other people's bookings and orders are invisible", async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const b = await newClient();
    const held = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(9)], package_id: p.pkg.id })).body.data;
    expect((await api.get(`/bookings/${held.booking.id}`).set(b.headers)).status).toBe(404);
    expect((await pay(b.headers, held.payment.order_id)).status).toBe(404);
    expect((await api.get(`/bookings/${held.booking.id}`).set(p.headers)).status).toBe(404); // not paid yet
  });

  test('payments switched off → 503; partners cannot book', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    env.payments.mode = 'off';
    try {
      const res = await hold(a.headers, { partner_id: p.partner.id, dates: [day(12)], package_id: p.pkg.id });
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('PAYMENTS_NOT_CONFIGURED');
    } finally {
      env.payments.mode = 'mock';
    }
    expect((await hold(p.headers, { partner_id: p.partner.id, dates: [day(12)] })).status).toBe(403);

    const unverified = await newClient(false);
    const res = await hold(unverified.headers, { partner_id: p.partner.id, dates: [day(12)], package_id: p.pkg.id });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PHONE_NOT_VERIFIED');
  });
});

// ─────────────────────────── Partner decisions + cancellations ───────────────────────────

describe('accept, decline, cancel', () => {
  test('accept → confirmed; decline → cancelled with a full refund and the day freed', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const one = await book(a.headers, { partner_id: p.partner.id, dates: [day(40)], package_id: p.pkg.id });
    const two = await book(a.headers, { partner_id: p.partner.id, dates: [day(41)], package_id: p.pkg.id });

    const accepted = await api.post(`/bookings/${one.id}/accept`).set(p.headers);
    expect(accepted.body.data).toMatchObject({ status: 'confirmed', actions: { cancel: true, accept: false } });
    expect((await api.post(`/bookings/${one.id}/accept`).set(p.headers)).status).toBe(409);

    const declined = await api.post(`/bookings/${two.id}/decline`).set(p.headers).send({ reason: 'Busy' });
    expect(declined.body.data).toMatchObject({ status: 'cancelled', cancelled_by: 'partner', refund_amount: two.advance });
    expect(await refundsOf(two.id)).toEqual([{ amount: two.advance, status: 'processed' }]);
    const avail = await api.get(`/partners/${p.partner.id}/availability?from=${day(41)}&to=${day(41)}`);
    expect(avail.body.data.days[0].available).toBe(true);

    expect((await api.post(`/bookings/${one.id}/accept`).set(a.headers)).status).toBe(403);
  });

  test.each([
    ['10 days out → 100%', 10, 100],
    ['4 days out → 50%', 4, 50],
    ['tomorrow → 0%', 1, 0],
  ])('client cancels a confirmed booking %s', async (_label, inDays, percent) => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const b = await book(a.headers, { partner_id: p.partner.id, dates: [day(inDays)], package_id: p.pkg.id });
    await api.post(`/bookings/${b.id}/accept`).set(p.headers).expect(200);

    const detail = (await api.get(`/bookings/${b.id}`).set(a.headers)).body.data;
    expect(detail.cancel_preview).toEqual({ refund_percent: percent, refund_amount: Math.floor((b.advance * percent) / 100) });

    const res = await api.post(`/bookings/${b.id}/cancel`).set(a.headers).send({ reason: 'Plans changed' });
    expect(res.body.data).toMatchObject({
      status: 'cancelled',
      cancelled_by: 'client',
      refund_amount: detail.cancel_preview.refund_amount,
    });
    expect((await refundsOf(b.id)).length).toBe(percent ? 1 : 0);
  });

  test('client cancels a pending request → full refund; a held one → released, nothing paid', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const pending = await book(a.headers, { partner_id: p.partner.id, dates: [day(2)], package_id: p.pkg.id });
    const res = await api.post(`/bookings/${pending.id}/cancel`).set(a.headers);
    expect(res.body.data).toMatchObject({ status: 'cancelled', refund_amount: pending.advance });

    const held = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(3)], package_id: p.pkg.id })).body.data;
    const released = await api.post(`/bookings/${held.booking.id}/cancel`).set(a.headers);
    expect(released.body.data.status).toBe('expired');
    // The payment completes anyway → refunded, not revived
    const late = await pay(a.headers, held.payment.order_id);
    expect(late.body.data).toMatchObject({ status: 'expired', refund_amount: held.booking.advance });
    expect(await refundsOf(held.booking.id)).toHaveLength(1);
  });

  test('partner cancels a confirmed booking → full refund', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const b = await book(a.headers, { partner_id: p.partner.id, dates: [day(1)], package_id: p.pkg.id });
    await api.post(`/bookings/${b.id}/accept`).set(p.headers).expect(200);
    const res = await api.post(`/bookings/${b.id}/cancel`).set(p.headers).send({ reason: 'Sick' });
    expect(res.body.data).toMatchObject({ status: 'cancelled', cancelled_by: 'partner', refund_amount: b.advance });
  });
});

// ─────────────────────────── Reschedule ───────────────────────────

describe('reschedule', () => {
  test('moves to a free date; the old one is freed; taken dates and late moves are refused', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const other = await newClient();
    const b = await book(a.headers, { partner_id: p.partner.id, dates: [day(15)], package_id: p.pkg.id });
    await book(other.headers, { partner_id: p.partner.id, dates: [day(17)], package_id: p.pkg.id });

    expect(
      (
        await api
          .post(`/bookings/${b.id}/reschedule`)
          .set(a.headers)
          .send({ dates: [day(17)] })
      ).status
    ).toBe(409);
    const moved = await api
      .post(`/bookings/${b.id}/reschedule`)
      .set(a.headers)
      .send({ dates: [day(16)] });
    expect(moved.body.data).toMatchObject({ dates: [day(16)], total: b.total, rescheduled_at: expect.any(String) });
    const avail = await api.get(`/partners/${p.partner.id}/availability?from=${day(15)}&to=${day(16)}`);
    expect(avail.body.data.days.map((d) => d.available)).toEqual([true, false]);

    const soon = await book(a.headers, { partner_id: p.partner.id, dates: [day(1)], package_id: p.pkg.id });
    expect(
      (
        await api
          .post(`/bookings/${soon.id}/reschedule`)
          .set(a.headers)
          .send({ dates: [day(20)] })
      ).status
    ).toBe(409);
  });

  test('studio: new start hour on a new day, same length', async () => {
    const s = await livePartner('studio');
    const a = await newClient();
    const b = await book(a.headers, { partner_id: s.partner.id, dates: [day(14)], start_hour: 10, hours: 2 });
    const moved = await api
      .post(`/bookings/${b.id}/reschedule`)
      .set(a.headers)
      .send({ dates: [day(15)], start_hour: 15 });
    expect(moved.body.data).toMatchObject({ dates: [day(15)], start_hour: 15, hours: 2, end_hour: 17 });
  });
});

// ─────────────────────────── Complete + review ───────────────────────────

describe('complete and review', () => {
  test('complete on the day, then one review updates the rating', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const future = await book(a.headers, { partner_id: p.partner.id, dates: [day(5)], package_id: p.pkg.id });
    await api.post(`/bookings/${future.id}/accept`).set(p.headers).expect(200);
    expect((await api.post(`/bookings/${future.id}/complete`).set(p.headers)).status).toBe(409);

    const today = await book(a.headers, { partner_id: p.partner.id, dates: [day(0)], package_id: p.pkg.id });
    expect((await api.post(`/bookings/${today.id}/review`).set(a.headers).send({ rating: 5 })).status).toBe(409);
    await api.post(`/bookings/${today.id}/accept`).set(p.headers).expect(200);
    const done = await api.post(`/bookings/${today.id}/complete`).set(p.headers);
    expect(done.body.data.status).toBe('completed');

    const reviewed = await api.post(`/bookings/${today.id}/review`).set(a.headers).send({ rating: 4, text: 'Great candids' });
    expect(reviewed.status).toBe(201);
    expect(reviewed.body.data).toMatchObject({ reviewed: true, actions: { review: false } });
    expect((await api.post(`/bookings/${today.id}/review`).set(a.headers).send({ rating: 1 })).body.code).toBe('ALREADY_REVIEWED');

    const profile = (await api.get(`/partners/${p.partner.id}`)).body.data;
    expect(profile).toMatchObject({ rating: 4, review_count: 1, shoots_done: 1 });
    expect(profile.reviews[0]).toMatchObject({ name: 'Test', rating: 4, text: 'Great candids' });
    const list = await api.get(`/partners/${p.partner.id}/reviews`);
    expect(list.body.meta.total).toBe(1);
  });
});

// ─────────────────────────── Sweep ───────────────────────────

describe('background sweep', () => {
  test('expires unpaid holds and auto-declines unanswered requests with a refund', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const held = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(50)], package_id: p.pkg.id })).body.data;
    const pending = await book(a.headers, { partner_id: p.partner.id, dates: [day(51)], package_id: p.pkg.id });
    await pool.query("UPDATE bookings SET hold_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [held.booking.id]);
    await pool.query("UPDATE bookings SET respond_by = NOW() - INTERVAL '1 minute' WHERE id = $1", [pending.id]);

    const result = await BookingService.sweep();
    expect(result.expired).toBeGreaterThanOrEqual(1);
    expect(result.declined).toBeGreaterThanOrEqual(1);

    const after = (await api.get(`/bookings/${pending.id}`).set(a.headers)).body.data;
    expect(after).toMatchObject({ status: 'cancelled', cancelled_by: 'system', refund_amount: pending.advance });
    const { rows } = await pool.query('SELECT status FROM bookings WHERE id = $1', [held.booking.id]);
    expect(rows[0].status).toBe('expired');
  });
});

// ─────────────────────────── Payments: verify + webhook ───────────────────────────

describe('payments', () => {
  test('verify rejects a bad signature', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const held = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(60)], package_id: p.pkg.id })).body.data;
    const res = await api
      .post('/payments/verify')
      .set(a.headers)
      .send({ razorpay_order_id: held.payment.order_id, razorpay_payment_id: 'pay_x', razorpay_signature: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_SIGNATURE');
  });

  test('webhook: signature checked, payment.captured confirms once', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const held = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(61)], package_id: p.pkg.id })).body.data;
    const event = {
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_wh1', order_id: held.payment.order_id, method: 'card' } } },
    };
    const raw = JSON.stringify(event);
    const sig = crypto.createHmac('sha256', env.payments.razorpay.webhookSecret).update(raw).digest('hex');
    const send = (signature, id) =>
      api
        .post('/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', signature)
        .set('X-Razorpay-Event-Id', id)
        .send(raw);

    expect((await send('bad', 'evt_1')).status).toBe(400);
    const ok = await send(sig, `evt_${held.booking.id}`);
    expect(ok.status).toBe(200);
    const again = await send(sig, `evt_${held.booking.id}`);
    expect(again.body.message).toBe('Already processed');

    const b = (await api.get(`/bookings/${held.booking.id}`).set(a.headers)).body.data;
    expect(b.status).toBe('pending');
    expect(b.payments[0]).toMatchObject({ status: 'paid', method: 'card' });
  });
});

// ─────────────────────────── Invoice, earnings, admin ───────────────────────────

describe('invoice, earnings, admin', () => {
  test('invoice PDF only once paid', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const held = (await hold(a.headers, { partner_id: p.partner.id, dates: [day(70)], package_id: p.pkg.id })).body.data;
    expect((await api.get(`/bookings/${held.booking.id}/invoice`).set(a.headers)).status).toBe(409);
    await pay(a.headers, held.payment.order_id);

    const res = await api
      .raw()
      .get(`/api/v1/bookings/${held.booking.id}/invoice`)
      .set(a.headers)
      .buffer(true)
      .parse((r, cb) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await api.get(`/bookings/${held.booking.id}/invoice`).set(p.headers)).status).toBe(200);
  });

  test('partner earnings for this month', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const b = await book(a.headers, { partner_id: p.partner.id, dates: [day(80)], package_id: p.pkg.id }); // total 40000
    await api.post(`/bookings/${b.id}/accept`).set(p.headers).expect(200);
    const res = await api.get('/partners/me/earnings').set(p.headers);
    expect(res.body.data).toMatchObject({
      month: todayIst().slice(0, 7),
      bookings: 1,
      booking_value: 40000,
      advance_collected: 12000,
      commission: 4000,
      payout_from_platform: 8000,
      balance_to_collect: 28000,
    });
  });

  test('staff see every booking with client contact; clients cannot', async () => {
    const p = await livePartner('freelancer');
    const a = await newClient();
    const b = await book(a.headers, { partner_id: p.partner.id, dates: [day(90)], package_id: p.pkg.id });
    const { user: finance } = await createUser('finance');
    const headers = (await loginSession(finance)).headers;

    const list = await api.get(`/admin/bookings?partner_id=${p.partner.id}`).set(headers);
    expect(list.body.data.map((x) => x.id)).toEqual([b.id]);
    const one = await api.get(`/admin/bookings/${b.id}`).set(headers);
    expect(one.body.data.client).toMatchObject({ email: a.user.email, phone: a.user.phone });
    expect((await api.get('/admin/bookings').set(a.headers)).status).toBe(403);
  });
});
