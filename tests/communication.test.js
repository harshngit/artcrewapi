// Phase 5: notifications, push, booking chat (REST + WebSocket), masked calls, reminders.
const WebSocket = require('ws');
const env = require('../src/config/env');
const Push = require('../src/services/push.service');
const ChatService = require('../src/services/chat.service');
const Reminders = require('../src/jobs/reminders');
const Hub = require('../src/realtime/hub');
const app = require('../src/app');
const { todayIst, addDays } = require('../src/utils/dates');
const { api, pool, createUser, loginSession } = require('./helpers');

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
const day = (n) => addDays(todayIst(), n);
const localPath = (url) => url.replace(env.publicBaseUrl, '');

const livePartner = async () => {
  const { user, partner } = await createUser('vendor_owner', { partner_type: 'freelancer', name: 'Lens Light' });
  const session = await loginSession(user);
  await api.patch('/partners/me').set(session.headers).send({ area: 'Model Town', portfolio: photos, day_rate: 20000 }).expect(200);
  await api.put('/partners/me/schedule').set(session.headers).send({ work_days: ALL_DAYS, open_hour: 9, close_hour: 20 }).expect(200);
  await pool.query("UPDATE partners SET status = 'live', verified = TRUE, live_at = NOW() WHERE id = $1", [partner.id]);
  return { user, partner, headers: session.headers, token: session.tokens.access_token };
};

const newClient = async () => {
  const { user } = await createUser('customer', { is_phone_verified: true, name: 'Simran Kaur' });
  const session = await loginSession(user);
  return { user, headers: session.headers, token: session.tokens.access_token };
};

const hold = async (client, partner, offset = 10) => {
  const res = await api
    .post('/bookings')
    .set(client.headers)
    .send({ partner_id: partner.partner.id, dates: [day(offset)] });
  expect(res.status).toBe(201);
  return res.body.data;
};

// Held → paid (pending).
const paidBooking = async (offset = 10) => {
  const partner = await livePartner();
  const client = await newClient();
  const h = await hold(client, partner, offset);
  const paid = await api.post('/payments/mock/pay').set(client.headers).send({ order_id: h.payment.order_id });
  expect(paid.status).toBe(200);
  return { partner, client, booking: paid.body.data };
};

const notificationsOf = async (userId) =>
  (await pool.query('SELECT type, title, body, data FROM notifications WHERE user_id = $1 ORDER BY created_at', [userId])).rows;

// ─────────────────────────── Notifications ───────────────────────────

describe('notifications', () => {
  test('payment → partner "new request" + client "request sent"; accept → client "confirmed"; pushed to devices', async () => {
    const partner = await livePartner();
    const client = await newClient();
    await api
      .post('/me/devices')
      .set(partner.headers)
      .send({ fcm_token: `tok-${partner.user.id}`, platform: 'android' })
      .expect(200);

    const h = await hold(client, partner);
    await api.post('/payments/mock/pay').set(client.headers).send({ order_id: h.payment.order_id }).expect(200);

    const p = await notificationsOf(partner.user.id);
    expect(p.map((n) => n.type)).toEqual(['booking_request']);
    expect(p[0].body).toMatch(/^Simran wants to book you for/);
    expect(p[0].data).toMatchObject({ screen: 'booking', booking_id: h.booking.id });
    expect((await notificationsOf(client.user.id)).map((n) => n.type)).toEqual(['booking_paid']);

    const push = Push.sentLog.find((x) => x.token === `tok-${partner.user.id}`);
    expect(push).toMatchObject({ title: 'New booking request', data: { type: 'booking_request', booking_id: h.booking.id } });

    await api.post(`/bookings/${h.booking.id}/accept`).set(partner.headers).expect(200);
    expect((await notificationsOf(client.user.id)).map((n) => n.type)).toEqual(['booking_paid', 'booking_confirmed']);
  });

  test('list with unread badge, read one, read all; someone else cannot read mine', async () => {
    const { client } = await paidBooking();
    const list = await api.get('/notifications').set(client.headers);
    expect(list.status).toBe(200);
    expect(list.body.meta).toMatchObject({ total: 1, unread: 1 });
    const id = list.body.data[0].id;

    const stranger = await newClient();
    expect((await api.post(`/notifications/${id}/read`).set(stranger.headers)).status).toBe(404);

    const read = await api.post(`/notifications/${id}/read`).set(client.headers);
    expect(read.body.data.read).toBe(true);
    expect((await api.get('/notifications?unread=true').set(client.headers)).body.data).toHaveLength(0);
    expect((await api.post('/notifications/read-all').set(client.headers)).body.data.updated).toBe(0);
  });
});

// ─────────────────────────── Chat ───────────────────────────

describe('chat', () => {
  test('masking hides phone numbers, emails, UPI IDs and WhatsApp links, keeps prices and dates', () => {
    expect(ChatService.mask('Call me on +91 98765 43210 or 98765-43210').text).toBe('Call me on ••• or •••');
    expect(ChatService.mask('mail a.b@gmail.com, pay me at simran@okhdfcbank').text).toBe('mail •••, pay me at •••');
    expect(ChatService.mask('wa.me/919876543210 please').text).toBe('••• please');
    const kept = ChatService.mask('₹25,000 for 14-02-2027 at 10, @ludhiana.eats');
    expect(kept).toEqual({ text: '₹25,000 for 14-02-2027 at 10, @ludhiana.eats', masked: false });
  });

  test('opens after payment; send, unread counts, masking, read receipts; strangers get 404', async () => {
    const { partner, client, booking } = await paidBooking();
    const t = await api.get(`/bookings/${booking.id}/thread`).set(client.headers);
    expect(t.status).toBe(200);
    expect(t.body.data).toMatchObject({
      booking: { id: booking.id },
      other: { role: 'partner', partner_id: partner.partner.id },
      can_send: true,
    });
    const threadId = t.body.data.id;

    const sent = await api.post(`/threads/${threadId}/messages`).set(client.headers).send({ text: 'Hi! My number is 9876543210' });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toMatchObject({ kind: 'text', text: 'Hi! My number is •••', masked: true, is_mine: true });

    const mine = await api.get('/threads').set(partner.headers);
    expect(mine.body.meta.unread_total).toBe(1);
    expect(mine.body.data.find((x) => x.id === threadId)).toMatchObject({
      unread_count: 1,
      last_message: { preview: 'Hi! My number is •••' },
      other: { role: 'client', name: 'Simran Kaur' },
    });

    const msgs = await api.get(`/threads/${threadId}/messages`).set(partner.headers);
    expect(msgs.body.data[0]).toMatchObject({ is_mine: false, text: 'Hi! My number is •••' });

    await api.post(`/threads/${threadId}/read`).set(partner.headers).expect(200);
    expect((await api.get(`/threads/${threadId}`).set(partner.headers)).body.data.unread_count).toBe(0);

    const stranger = await newClient();
    expect((await api.get(`/threads/${threadId}/messages`).set(stranger.headers)).status).toBe(404);
    expect((await api.get(`/bookings/${booking.id}/thread`).set(stranger.headers)).status).toBe(404);
    expect((await api.post(`/threads/${threadId}/messages`).set(client.headers).send({ text: 'x', image_key: 'y' })).status).toBe(422);
  });

  test('private photos: chats/{booking}/{day}/…, signed link, only this chat’s keys', async () => {
    const { client, booking } = await paidBooking();
    const threadId = (await api.get(`/bookings/${booking.id}/thread`).set(client.headers)).body.data.id;

    const ticket = (
      await api.post(`/threads/${threadId}/uploads`).set(client.headers).send({ content_type: 'image/jpeg', size_bytes: JPEG.length })
    ).body.data;
    expect(ticket.key).toMatch(new RegExp(`^chats/${booking.id}/${todayIst()}/[0-9a-f-]{36}\\.jpg$`));
    expect(ticket.file_url).toBeUndefined();
    await api.raw().put(localPath(ticket.upload_url)).set('Content-Type', 'image/jpeg').send(JPEG).expect(200);
    expect((await api.raw().get(`/files/${ticket.key}`)).status).toBe(404);

    const msg = await api.post(`/threads/${threadId}/messages`).set(client.headers).send({ image_key: ticket.key });
    expect(msg.status).toBe(201);
    expect(msg.body.data.kind).toBe('image');
    const img = await api.raw().get(localPath(msg.body.data.image_url));
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toMatch(/image\/jpeg/);

    const other = await paidBooking();
    const otherThread = (await api.get(`/bookings/${other.booking.id}/thread`).set(other.client.headers)).body.data.id;
    const foreign = await api.post(`/threads/${otherThread}/messages`).set(other.client.headers).send({ image_key: ticket.key });
    expect(foreign.status).toBe(422);
  });

  test('not before payment; read-only after cancellation; support can read it, finance cannot', async () => {
    const partner = await livePartner();
    const client = await newClient();
    const h = await hold(client, partner);
    const early = await api.get(`/bookings/${h.booking.id}/thread`).set(client.headers);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('CHAT_NOT_AVAILABLE');

    const { client: c2, booking } = await paidBooking();
    const threadId = (await api.get(`/bookings/${booking.id}/thread`).set(c2.headers)).body.data.id;
    await api.post(`/threads/${threadId}/messages`).set(c2.headers).send({ text: 'See you then' }).expect(201);
    await api.post(`/bookings/${booking.id}/cancel`).set(c2.headers).send({}).expect(200);
    expect((await api.get(`/threads/${threadId}`).set(c2.headers)).body.data.can_send).toBe(false);
    const closed = await api.post(`/threads/${threadId}/messages`).set(c2.headers).send({ text: 'hello?' });
    expect(closed.body.code).toBe('CHAT_CLOSED');

    const support = (await loginSession((await createUser('support')).user)).headers;
    const admin = await api.get(`/admin/bookings/${booking.id}/messages`).set(support);
    expect(admin.status).toBe(200);
    expect(admin.body.data.messages.map((m) => m.text)).toEqual(['See you then']);
    const finance = (await loginSession((await createUser('finance')).user)).headers;
    expect((await api.get(`/admin/bookings/${booking.id}/messages`).set(finance)).status).toBe(403);
  });
});

// ─────────────────────────── WebSocket ───────────────────────────

describe('live updates (WebSocket)', () => {
  let server;
  let base;

  beforeAll(async () => {
    server = app.listen(0);
    Hub.attach(server);
    await new Promise((r) => server.once('listening', r));
    base = `ws://127.0.0.1:${server.address().port}${Hub.PATH}`;
  });

  afterAll(async () => {
    Hub.close();
    await new Promise((r) => server.close(r));
  });

  // Resolves with the first event of `type`.
  const connect = (token) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${base}?token=${token}`);
      const events = [];
      const waiters = [];
      ws.on('message', (raw) => {
        const e = JSON.parse(raw);
        events.push(e);
        waiters.filter((w) => w.type === e.type).forEach((w) => w.resolve(e));
      });
      ws.next = (type) =>
        new Promise((res) => {
          const seen = events.find((e) => e.type === type);
          if (seen) res(seen);
          else waiters.push({ type, resolve: res });
        });
      ws.on('open', () => resolve(ws));
      ws.on('error', reject);
      ws.on('unexpected-response', (req, res) => reject(new Error(String(res.statusCode))));
    });

  test('the partner receives a new message and the client gets the read receipt, live', async () => {
    const { partner, client, booking } = await paidBooking();
    const threadId = (await api.get(`/bookings/${booking.id}/thread`).set(client.headers)).body.data.id;

    const pws = await connect(partner.token);
    const cws = await connect(client.token);
    await pws.next('ready');

    await api.post(`/threads/${threadId}/messages`).set(client.headers).send({ text: 'Live hello' }).expect(201);
    const msg = await pws.next('message');
    expect(msg).toMatchObject({ thread_id: threadId, message: { text: 'Live hello', is_mine: false } });

    await api.post(`/threads/${threadId}/read`).set(partner.headers).expect(200);
    expect(await cws.next('read')).toMatchObject({ thread_id: threadId, user_id: partner.user.id });

    // Online → no push for the chat message
    expect(Push.sentLog.find((x) => x.data?.type === 'chat_message' && x.data.thread_id === threadId)).toBeUndefined();
    pws.close();
    cws.close();
  });

  test('a bad token is refused', async () => {
    await expect(connect('not-a-token')).rejects.toThrow('401');
  });
});

// ─────────────────────────── Calls ───────────────────────────

describe('masked calls (mock)', () => {
  test('connects once a minute for upcoming bookings', async () => {
    const { client, partner, booking } = await paidBooking();
    const res = await api.post(`/bookings/${booking.id}/call`).set(partner.headers);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'connecting', max_minutes: env.calls.maxMinutes });

    const again = await api.post(`/bookings/${booking.id}/call`).set(partner.headers);
    expect(again.status).toBe(429);
    expect(again.body.code).toBe('CALL_TOO_SOON');
    expect((await api.post(`/bookings/${booking.id}/call`).set(client.headers)).status).toBe(200);

    const stranger = await newClient();
    expect((await api.post(`/bookings/${booking.id}/call`).set(stranger.headers)).status).toBe(404);
  });
});

// ─────────────────────────── Reminders ───────────────────────────

describe('reminders', () => {
  test('shoot tomorrow (after 18:00) to both sides, once; respond-soon to the partner', async () => {
    const { partner, client, booking } = await paidBooking(1);
    await api.post(`/bookings/${booking.id}/accept`).set(partner.headers).expect(200);
    const types = async (userId) => (await notificationsOf(userId)).map((n) => n.type).filter((t) => t === 'shoot_reminder');

    await Reminders.run({ today: todayIst(), hour: 10 });
    expect(await types(client.user.id)).toHaveLength(0);
    await Reminders.run({ today: todayIst(), hour: 19 });
    await Reminders.run({ today: todayIst(), hour: 20 });
    expect(await types(client.user.id)).toHaveLength(1);
    expect(await types(partner.user.id)).toHaveLength(1);

    const pending = await paidBooking(5);
    await pool.query("UPDATE bookings SET respond_by = NOW() + INTERVAL '1 hour' WHERE id = $1", [pending.booking.id]);
    await Reminders.run({ today: todayIst(), hour: 12 });
    const p = (await notificationsOf(pending.partner.user.id)).filter((n) => n.title === 'Respond soon');
    expect(p).toHaveLength(1);
  });
});
