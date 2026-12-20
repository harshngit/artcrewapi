// Set 5: review replies + reports, chat before booking (enquiry threads), shortlists shared with family, Apple sign-in.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const AppleAuth = require('../src/services/appleAuth.service');
const { todayIst, addDays } = require('../src/utils/dates');
const { api, pool, createUser, loginSession, uniqueEmail } = require('./helpers');

const photos = ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg', 'https://cdn.example.com/3.jpg'];
const day = (n) => addDays(todayIst(), n);
const session = async (role, extra) => {
  const created = await createUser(role, extra);
  return { ...created, headers: (await loginSession(created.user)).headers };
};
const types = async (userId) => (await pool.query('SELECT type FROM notifications WHERE user_id = $1', [userId])).rows.map((r) => r.type);

const livePartner = async (name = 'Lens Light') => {
  const p = await session('vendor_owner', { partner_type: 'freelancer', name });
  await api.patch('/partners/me').set(p.headers).send({ area: 'Model Town', portfolio: photos, day_rate: 20000 }).expect(200);
  await api
    .put('/partners/me/schedule')
    .set(p.headers)
    .send({ work_days: [1, 2, 3, 4, 5, 6, 7], open_hour: 9, close_hour: 20 })
    .expect(200);
  await pool.query("UPDATE partners SET status = 'live', live_at = NOW() WHERE id = $1", [p.partner.id]);
  return p;
};
const client = (name = 'Simran Kaur') => session('customer', { is_phone_verified: true, name });

// A completed booking reviewed by the client.
const reviewed = async (partner, c, text = 'Lovely candid shots') => {
  const held = (
    await api
      .post('/bookings')
      .set(c.headers)
      .send({ partner_id: partner.partner.id, dates: [day(3)] })
  ).body.data;
  await api.post('/payments/mock/pay').set(c.headers).send({ order_id: held.payment.order_id }).expect(200);
  await pool.query("UPDATE bookings SET status = 'completed', accepted_at = NOW(), completed_at = NOW() WHERE id = $1", [held.booking.id]);
  await api.post(`/bookings/${held.booking.id}/review`).set(c.headers).send({ rating: 4, text }).expect(201);
  return (await pool.query('SELECT id FROM reviews WHERE booking_id = $1', [held.booking.id])).rows[0].id;
};

describe('5b review replies and reports', () => {
  test('partner replies (masked), edits within 7 days, deletes; client is told; reports go to staff', async () => {
    const partner = await livePartner();
    const c = await client();
    const reviewId = await reviewed(partner, c);

    const replied = await api.post(`/reviews/${reviewId}/reply`).set(partner.headers).send({ text: 'Thank you! Call us on 98765 43210' });
    expect(replied.status).toBe(201);
    expect(replied.body.data).toMatchObject({ reply: { text: 'Thank you! Call us on •••', edited_at: null }, can_edit_reply: true });
    expect((await api.post(`/reviews/${reviewId}/reply`).set(partner.headers).send({ text: 'Again' })).body.code).toBe('ALREADY_REPLIED');
    expect(await types(c.user.id)).toContain('review_reply');
    const other = await livePartner('Other Studio');
    expect((await api.post(`/reviews/${reviewId}/reply`).set(other.headers).send({ text: 'Not mine' })).status).toBe(404);

    const pub = (await api.get(`/partners/${partner.partner.id}/reviews`)).body.data[0];
    expect(pub.reply).toMatchObject({ text: 'Thank you! Call us on •••' });

    const edited = await api.patch(`/reviews/${reviewId}/reply`).set(partner.headers).send({ text: 'Thank you so much!' });
    expect(edited.body.data.reply).toMatchObject({ text: 'Thank you so much!', edited_at: expect.any(String) });
    await pool.query("UPDATE reviews SET reply_at = NOW() - INTERVAL '8 days' WHERE id = $1", [reviewId]);
    expect((await api.patch(`/reviews/${reviewId}/reply`).set(partner.headers).send({ text: 'Late edit' })).body.code).toBe(
      'EDIT_WINDOW_CLOSED'
    );
    expect((await api.delete(`/reviews/${reviewId}/reply`).set(partner.headers)).body.data.reply).toBeNull();

    const waiting = await api.get('/partners/me/reviews?replied=false').set(partner.headers);
    expect(waiting.status).toBe(200);
    expect(waiting.body.data.map((r) => r.id)).toEqual([reviewId]);
    expect((await api.get('/partners/me/reviews?replied=true').set(partner.headers)).body.data).toEqual([]);

    // Reports
    expect((await api.post(`/reviews/${reviewId}/report`).set(c.headers).send({ reason: 'spam' })).body.code).toBe('OWN_REVIEW');
    expect(
      (await api.post(`/reviews/${reviewId}/report`).set(partner.headers).send({ reason: 'fake', note: 'Never shot for them' })).status
    ).toBe(201);
    expect((await api.post(`/reviews/${reviewId}/report`).set(partner.headers).send({ reason: 'fake' })).body.code).toBe(
      'ALREADY_REPORTED'
    );
    const reader = await client('Reader');
    expect((await api.post(`/reviews/${reviewId}/report`).set(reader.headers).send({ reason: 'other' })).status).toBe(422);

    const support = (await session('support')).headers;
    const queue = await api.get(`/admin/reviews?reported=true&partner_id=${partner.partner.id}`).set(support);
    expect(queue.body.data[0]).toMatchObject({
      id: reviewId,
      open_reports: 1,
      reports: [expect.objectContaining({ reason: 'fake', reporter_role: 'vendor_owner' })],
    });
    const kept = await api.post(`/admin/reviews/${reviewId}/reports/dismiss`).set(support);
    expect(kept.body.data).toMatchObject({ open_reports: 0, dismissed_reports: 1, hidden: false });
    expect((await api.post(`/admin/reviews/${reviewId}/reports/dismiss`).set(support)).body.code).toBe('NO_OPEN_REPORTS');

    // Hiding answers the open reports
    await api.post(`/reviews/${reviewId}/report`).set(reader.headers).send({ reason: 'abusive' }).expect(201);
    await api.patch(`/admin/reviews/${reviewId}`).set(support).send({ hidden: true, reason: 'Abusive language' }).expect(200);
    const { rows } = await pool.query('SELECT status FROM review_reports WHERE review_id = $1 ORDER BY created_at', [reviewId]);
    expect(rows.map((r) => r.status)).toEqual(['dismissed', 'hidden']);
    expect((await api.post(`/reviews/${reviewId}/reply`).set(partner.headers).send({ text: 'Hello' })).status).toBe(404);
  });
});

describe('5c chat before booking', () => {
  test('one enquiry thread for both sides, masked, in the inbox; closes when declined; staff can read it', async () => {
    const partner = await livePartner();
    const c = await client();
    const sent = await api
      .post('/enquiries')
      .set(c.headers)
      .send({
        partner_ids: [partner.partner.id],
        shoot_type: 'Wedding',
        dates: [day(20)],
        location: 'Ludhiana',
        details: 'Wedding on one day, candid and traditional.',
      });
    expect(sent.status).toBe(201);
    const enquiry = sent.body.data[0];

    const mine = await api.get(`/enquiries/${enquiry.id}/thread`).set(c.headers);
    expect(mine.status).toBe(200);
    expect(mine.body.data).toMatchObject({
      kind: 'enquiry',
      booking: null,
      enquiry: { id: enquiry.id, status: 'open' },
      can_send: true,
      other: { role: 'partner' },
    });
    const theirs = await api.get(`/enquiries/${enquiry.id}/thread`).set(partner.headers);
    expect(theirs.body.data).toMatchObject({ id: mine.body.data.id, other: { role: 'client' } });
    const threadId = mine.body.data.id;

    const msg = await api.post(`/threads/${threadId}/messages`).set(c.headers).send({ text: 'Mail me at simran@gmail.com' });
    expect(msg.status).toBe(201);
    expect(msg.body.data).toMatchObject({ text: 'Mail me at •••', masked: true });
    const inbox = await api.get('/threads').set(partner.headers);
    expect(inbox.body.data.find((t) => t.id === threadId)).toMatchObject({ kind: 'enquiry', unread_count: 1 });
    expect(inbox.body.meta.unread_total).toBe(1);

    const upload = await api
      .post(`/threads/${threadId}/uploads`)
      .set(partner.headers)
      .send({ content_type: 'image/jpeg', size_bytes: 1000 });
    expect(upload.body.data.key.startsWith(`chats/${enquiry.id}/`)).toBe(true);

    const stranger = await client('Stranger');
    expect((await api.get(`/enquiries/${enquiry.id}/thread`).set(stranger.headers)).status).toBe(404);

    const staff = (await session('support')).headers;
    const read = await api.get(`/admin/enquiries/${enquiry.id}/messages`).set(staff);
    expect(read.body.data).toMatchObject({
      thread: { enquiry_id: enquiry.id },
      messages: [expect.objectContaining({ text: 'Mail me at •••' })],
    });

    await api
      .post(`/partners/me/enquiries/${enquiry.id}/decline`)
      .set(partner.headers)
      .send({ reason: 'Already booked that day' })
      .expect(200);
    expect((await api.get(`/threads/${threadId}`).set(c.headers)).body.data).toMatchObject({
      can_send: false,
      enquiry: { status: 'declined' },
    });
    expect((await api.post(`/threads/${threadId}/messages`).set(c.headers).send({ text: 'Please?' })).body.code).toBe('CHAT_CLOSED');
  });
});

describe('5d shortlists', () => {
  test('lists with notes, share with family, votes without an account, stop sharing', async () => {
    const a = await livePartner('Lens Light');
    const b = await livePartner('Candid Co');
    const c = await client('Simran Kaur');

    const created = await api
      .post('/me/shortlists')
      .set(c.headers)
      .send({ name: 'Wedding photographers', event_date: day(60), category: 'wedding' });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    expect(created.body.data).toMatchObject({ name: 'Wedding photographers', event_date: day(60), share: null, partners: [] });

    await api.put(`/me/shortlists/${id}/partners/${a.partner.id}`).set(c.headers).send({ note: 'Loved their candids' }).expect(200);
    const both = await api.put(`/me/shortlists/${id}/partners/${b.partner.id}`).set(c.headers).send({});
    expect(both.body.data.partners).toHaveLength(2);
    // Changing the note keeps one entry; leaving note out keeps it
    await api.put(`/me/shortlists/${id}/partners/${a.partner.id}`).set(c.headers).send({ note: 'Check 2-day price' }).expect(200);
    const again = await api.put(`/me/shortlists/${id}/partners/${a.partner.id}`).set(c.headers).send({});
    expect(again.body.data.partners.find((p) => p.partner.id === a.partner.id).note).toBe('Check 2-day price');

    const offline = await session('vendor_owner', { partner_type: 'freelancer' });
    expect((await api.put(`/me/shortlists/${id}/partners/${offline.partner.id}`).set(c.headers).send({})).status).toBe(404);

    const lists = (await api.get('/me/shortlists').set(c.headers)).body.data;
    expect(lists.find((l) => l.id === id)).toMatchObject({ partner_count: 2 });

    // Share → family view and votes, no account
    const share = (await api.post(`/me/shortlists/${id}/share`).set(c.headers)).body.data;
    expect(share).toMatchObject({ code: expect.stringMatching(/^[A-Za-z0-9]{10}$/), web_path: `/s/${share.code}` });
    expect((await api.post(`/me/shortlists/${id}/share`).set(c.headers)).body.data.code).toBe(share.code);

    const view = await api.get(`/public/shortlists/${share.code}`);
    expect(view.status).toBe(200);
    expect(view.body.data).toMatchObject({ name: 'Wedding photographers', owner_name: 'Simran' });
    expect(view.body.data.partners).toHaveLength(2);

    const voter = { voter_key: 'mummy-device-1', voter_name: 'Mummy' };
    const voted = await api
      .post(`/public/shortlists/${share.code}/votes`)
      .send({ ...voter, partner_id: a.partner.id, vote: 'up', comment: 'Lovely albums' });
    expect(voted.status).toBe(200);
    const entryA = (d) => d.partners.find((p) => p.partner.id === a.partner.id);
    expect(entryA(voted.body.data)).toMatchObject({
      my_vote: 'up',
      votes: { up: 1, down: 0, list: [expect.objectContaining({ name: 'Mummy', comment: 'Lovely albums' })] },
    });
    const changed = await api.post(`/public/shortlists/${share.code}/votes`).send({ ...voter, partner_id: a.partner.id, vote: 'down' });
    expect(entryA(changed.body.data).votes).toMatchObject({ up: 0, down: 1 });
    expect((await types(c.user.id)).filter((t) => t === 'shortlist_vote')).toHaveLength(1); // new votes only

    const stranger = await livePartner('Not Listed');
    expect(
      (await api.post(`/public/shortlists/${share.code}/votes`).send({ ...voter, partner_id: stranger.partner.id, vote: 'up' })).status
    ).toBe(404);
    expect(
      (await api.get(`/public/shortlists/${share.code}?voter_key=mummy-device-1`)).body.data.partners.find(
        (p) => p.partner.id === b.partner.id
      ).my_vote
    ).toBeNull();

    const owner = (await api.get(`/me/shortlists/${id}`).set(c.headers)).body.data;
    expect(entryA(owner).votes).toMatchObject({ down: 1 });

    await api.delete(`/me/shortlists/${id}/share`).set(c.headers).expect(200);
    expect((await api.get(`/public/shortlists/${share.code}`)).status).toBe(404);

    // Owner only, customers only
    const other = await client('Other');
    expect((await api.get(`/me/shortlists/${id}`).set(other.headers)).status).toBe(404);
    expect((await api.get('/me/shortlists').set(a.headers)).status).toBe(403);
    await api.delete(`/me/shortlists/${id}/partners/${b.partner.id}`).set(c.headers).expect(200);
    await api.delete(`/me/shortlists/${id}`).set(c.headers).expect(200);
    expect((await api.get(`/me/shortlists/${id}`).set(c.headers)).status).toBe(404);
  });
});

describe('5a Sign in with Apple', () => {
  const BUNDLE = 'in.artcrew.app';
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig' };
  const appleToken = (claims, { aud = BUNDLE, kid = 'test-kid' } = {}) =>
    jwt.sign({ email_verified: 'true', ...claims }, privateKey, {
      algorithm: 'RS256',
      keyid: kid,
      issuer: AppleAuth.ISSUER,
      audience: aud,
      expiresIn: 600,
    });
  let spy;

  beforeEach(() => {
    env.apple.clientIds = [BUNDLE];
    AppleAuth.resetCache();
    spy = jest.spyOn(AppleAuth.api, 'fetchKeys').mockResolvedValue([jwk]);
  });
  afterEach(() => {
    env.apple.clientIds = [];
    spy.mockRestore();
  });

  test('not configured → 501', async () => {
    env.apple.clientIds = [];
    expect((await api.post('/auth/apple').send({ identity_token: 'x' })).body.code).toBe('APPLE_NOT_CONFIGURED');
  });

  test('first sign-in creates the account with the name; later sign-ins log in; nonce and audience are checked', async () => {
    const email = uniqueEmail('apple');
    const sub = `apple-${crypto.randomUUID()}`;
    const nonce = 'raw-nonce-123';
    const hashed = crypto.createHash('sha256').update(nonce).digest('hex');

    const first = await api
      .post('/auth/apple')
      .send({ identity_token: appleToken({ sub, email, nonce: hashed }), nonce, name: 'Harpreet Kaur', platform: 'ios' });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      is_new_user: true,
      user: { name: 'Harpreet Kaur', email, role: 'customer' },
      tokens: { access_token: expect.any(String) },
    });

    const again = await api.post('/auth/apple').send({ identity_token: appleToken({ sub, email }) });
    expect(again.status).toBe(200);
    expect(again.body.data.user.id).toBe(first.body.data.user.id);

    expect(
      (await api.post('/auth/apple').send({ identity_token: appleToken({ sub, email, nonce: hashed }), nonce: 'other' })).body.code
    ).toBe('INVALID_APPLE_TOKEN');
    expect(
      (await api.post('/auth/apple').send({ identity_token: appleToken({ sub, email }, { aud: 'com.someone.else' }) })).body.code
    ).toBe('INVALID_APPLE_TOKEN');
    expect((await api.post('/auth/apple').send({ identity_token: appleToken({ sub, email }, { kid: 'unknown' }) })).body.code).toBe(
      'INVALID_APPLE_TOKEN'
    );
    expect((await api.post('/auth/apple').send({ identity_token: 'not-a-jwt' })).body.code).toBe('INVALID_APPLE_TOKEN');
  });

  test('links to an existing account by email; needs an email for new accounts; staff refused; partners can sign up', async () => {
    const { user } = await createUser('customer');
    const linked = await api.post('/auth/apple').send({ identity_token: appleToken({ sub: `a-${user.id}`, email: user.email }) });
    expect(linked.status).toBe(200);
    expect((await pool.query('SELECT apple_id FROM users WHERE id = $1', [user.id])).rows[0].apple_id).toBe(`a-${user.id}`);

    expect((await api.post('/auth/apple').send({ identity_token: appleToken({ sub: 'no-email-user', email: undefined }) })).body.code).toBe(
      'APPLE_EMAIL_REQUIRED'
    );

    const { user: staff } = await createUser('support');
    expect((await api.post('/auth/apple').send({ identity_token: appleToken({ sub: 'staff-apple', email: staff.email }) })).status).toBe(
      403
    );

    const partner = await api.post('/auth/apple').send({
      identity_token: appleToken({ sub: `p-${crypto.randomUUID()}`, email: uniqueEmail('applep') }),
      name: 'Studio Owner',
      role: 'partner',
      partner_type: 'studio',
    });
    expect(partner.status).toBe(201);
    expect(partner.body.data).toMatchObject({ user: { role: 'vendor_owner' }, partner: { type: 'studio' } });

    expect((await api.get('/auth/config')).body.data.apple_sign_in).toBe(true);
  });
});
