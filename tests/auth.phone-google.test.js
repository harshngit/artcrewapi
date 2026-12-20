// Phase 1: phone verification at sign-up, POST /me/phone, profile area, Google sign-in.
const { OAuth2Client } = require('google-auth-library');
const env = require('../src/config/env');
const { api, pool, createUser, loginSession, uniqueEmail, uniquePhone, e164, phoneToken } = require('./helpers');

const PASSWORD = 'Ludhiana2026';

const signupBody = (phone, token, over = {}) => ({
  name: 'Simran Kaur',
  email: uniqueEmail('otp'),
  phone,
  verification_token: token,
  password: PASSWORD,
  confirm_password: PASSWORD,
  role: 'customer',
  ...over,
});

// Clear the resend cooldown for a phone so a test can ask for another code immediately.
const skipCooldown = (phone) =>
  pool.query("UPDATE otp_requests SET created_at = created_at - INTERVAL '2 minutes' WHERE identifier = $1", [e164(phone)]);

describe('phone OTP sign-up', () => {
  test('send → verify → register marks the phone verified', async () => {
    const phone = uniquePhone();
    const sent = await api.post('/auth/otp/send').send({ phone });
    expect(sent.status).toBe(200);
    expect(sent.body.data).toMatchObject({ expires_in: 300, resend_after: 30, dev_otp: expect.stringMatching(/^\d{6}$/) });

    const verified = await api.post('/auth/otp/verify').send({ phone: `+91${phone}`, code: sent.body.data.dev_otp });
    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ verification_token: expect.any(String), expires_in: 900 });

    const reg = await api.post('/auth/register').send(signupBody(`0${phone}`, verified.body.data.verification_token));
    expect(reg.status).toBe(201);
    expect(reg.body.data.user).toMatchObject({ phone: e164(phone), is_phone_verified: true });

    const { rows } = await pool.query('SELECT phone_verified_at FROM users WHERE id = $1', [reg.body.data.user.id]);
    expect(rows[0].phone_verified_at).not.toBeNull();
  });

  test('wrong code → 400 OTP_INVALID with attempts_left; the code then still works', async () => {
    const phone = uniquePhone();
    const sent = await api.post('/auth/otp/send').send({ phone });
    const wrong = sent.body.data.dev_otp === '111111' ? '222222' : '111111';

    const bad = await api.post('/auth/otp/verify').send({ phone, code: wrong });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ code: 'OTP_INVALID', attempts_left: 4 });

    expect((await api.post('/auth/otp/verify').send({ phone, code: sent.body.data.dev_otp })).status).toBe(200);
  });

  test('a used code → 400 OTP_EXPIRED', async () => {
    const phone = uniquePhone();
    const sent = await api.post('/auth/otp/send').send({ phone });
    await api.post('/auth/otp/verify').send({ phone, code: sent.body.data.dev_otp }).expect(200);
    const again = await api.post('/auth/otp/verify').send({ phone, code: sent.body.data.dev_otp });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('OTP_EXPIRED');
  });

  test('5 wrong codes → 429 OTP_TOO_MANY_ATTEMPTS', async () => {
    const phone = uniquePhone();
    const sent = await api.post('/auth/otp/send').send({ phone });
    const wrong = sent.body.data.dev_otp === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i += 1) await api.post('/auth/otp/verify').send({ phone, code: wrong }).expect(400);
    const res = await api.post('/auth/otp/verify').send({ phone, code: sent.body.data.dev_otp });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('OTP_TOO_MANY_ATTEMPTS');
  });

  test('resend within 30 s → 429 with retry_after', async () => {
    const phone = uniquePhone();
    await api.post('/auth/otp/send').send({ phone }).expect(200);
    const res = await api.post('/auth/otp/send').send({ phone });
    expect(res.status).toBe(429);
    expect(res.body.retry_after).toBeGreaterThan(0);

    await skipCooldown(phone);
    expect((await api.post('/auth/otp/send').send({ phone })).status).toBe(200);
  });

  test('a registered phone → 409 PHONE_TAKEN, unless it is the caller’s own', async () => {
    const { user } = await createUser('customer');
    const res = await api.post('/auth/otp/send').send({ phone: user.phone });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PHONE_TAKEN');

    const { headers } = await loginSession(user);
    expect((await api.post('/auth/otp/send').set(headers).send({ phone: user.phone })).status).toBe(200);
  });

  test('register without a token → 422 PHONE_NOT_VERIFIED', async () => {
    const res = await api.post('/auth/register').send(signupBody(uniquePhone(), undefined));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('PHONE_NOT_VERIFIED');
    expect(res.body.errors[0].field).toBe('verification_token');
  });

  test('a token for another phone → 400 INVALID_VERIFICATION_TOKEN', async () => {
    const res = await api.post('/auth/register').send(signupBody(uniquePhone(), phoneToken(uniquePhone())));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_VERIFICATION_TOKEN');
  });

  test('a tampered token → 400 INVALID_VERIFICATION_TOKEN', async () => {
    const phone = uniquePhone();
    const res = await api.post('/auth/register').send(signupBody(phone, `${phoneToken(phone)}x`));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_VERIFICATION_TOKEN');
  });

  test('invalid input → 422', async () => {
    expect((await api.post('/auth/otp/send').send({ phone: '12345' })).status).toBe(422);
    expect((await api.post('/auth/otp/verify').send({ phone: uniquePhone(), code: '12ab' })).status).toBe(422);
  });
});

describe('without an SMS provider (production today)', () => {
  const saved = {};
  beforeAll(() => {
    saved.required = env.auth.signupPhoneOtpRequired;
    saved.devMode = env.otp.devMode;
    env.auth.signupPhoneOtpRequired = false;
    env.otp.devMode = false;
  });
  afterAll(() => {
    env.auth.signupPhoneOtpRequired = saved.required;
    env.otp.devMode = saved.devMode;
  });

  test('GET /auth/config tells the app to skip the OTP step', async () => {
    const res = await api.get('/auth/config');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      password_login: true,
      signup_phone_otp_required: false,
      phone_otp_available: false,
      google_sign_in: false,
      apple_sign_in: false,
    });
  });

  test('sign-up without a token works; then login by phone or email + password', async () => {
    const phone = uniquePhone();
    const body = signupBody(phone, undefined);
    delete body.verification_token;

    const reg = await api.post('/auth/register').send(body);
    expect(reg.status).toBe(201);
    expect(reg.body.data.user.is_phone_verified).toBe(false);

    const byPhone = await api.post('/auth/login').send({ identifier: phone, password: PASSWORD });
    expect(byPhone.status).toBe(200);
    const byEmail = await api.post('/auth/login').send({ identifier: body.email, password: PASSWORD });
    expect(byEmail.status).toBe(200);
  });

  test('a token sent anyway is still checked', async () => {
    const res = await api.post('/auth/register').send(signupBody(uniquePhone(), phoneToken(uniquePhone())));
    expect(res.status).toBe(400);
  });

  test('POST /auth/otp/send → 503 SMS_NOT_CONFIGURED', async () => {
    const res = await api.post('/auth/otp/send').send({ phone: uniquePhone() });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('SMS_NOT_CONFIGURED');
  });
});

describe('POST /me/phone and PATCH /me area', () => {
  test('a user without a phone adds a verified one', async () => {
    const { user } = await createUser('customer', { phone: null, auth_provider: 'google' });
    const { headers } = await loginSession(user);
    const phone = uniquePhone();

    const res = await api
      .post('/me/phone')
      .set(headers)
      .send({ phone, verification_token: phoneToken(phone) });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ phone: e164(phone), is_phone_verified: true });
  });

  test('changing to a number owned by someone else → 409 PHONE_TAKEN', async () => {
    const { user: other } = await createUser('customer');
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    const res = await api
      .post('/me/phone')
      .set(headers)
      .send({ phone: other.phone, verification_token: phoneToken(other.phone) });
    expect(res.status).toBe(409);
  });

  test('wrong token → 400', async () => {
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    const res = await api
      .post('/me/phone')
      .set(headers)
      .send({ phone: uniquePhone(), verification_token: phoneToken(uniquePhone()) });
    expect(res.status).toBe(400);
  });

  test('area is saved and returned', async () => {
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    const res = await api.patch('/me').set(headers).send({ area: 'Model Town' });
    expect(res.status).toBe(200);
    expect(res.body.data.area).toBe('Model Town');
    expect((await api.get('/me').set(headers)).body.data.area).toBe('Model Town');
  });

  test('phone in PATCH /me → 422', async () => {
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    expect((await api.patch('/me').set(headers).send({ phone: uniquePhone() })).status).toBe(422);
  });
});

describe('POST /auth/google', () => {
  const tokens = {};
  let spy;
  const googleToken = (payload) => {
    const t = `google-${Object.keys(tokens).length}-${Date.now()}`;
    tokens[t] = { email_verified: true, name: 'Google User', picture: 'https://lh3.googleusercontent.com/a/x', ...payload };
    return t;
  };

  beforeAll(() => {
    env.google.clientIds = ['test-client.apps.googleusercontent.com'];
    spy = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockImplementation(async ({ idToken }) => {
      if (!tokens[idToken]) throw new Error('bad token');
      return { getPayload: () => tokens[idToken] };
    });
  });
  afterAll(() => {
    env.google.clientIds = [];
    spy.mockRestore();
  });

  test('not configured → 501 GOOGLE_NOT_CONFIGURED', async () => {
    env.google.clientIds = [];
    const res = await api.post('/auth/google').send({ id_token: 'anything' });
    expect(res.status).toBe(501);
    expect(res.body.code).toBe('GOOGLE_NOT_CONFIGURED');
    env.google.clientIds = ['test-client.apps.googleusercontent.com'];
  });

  test('first sign-in creates a customer (201), the next one logs in (200)', async () => {
    const email = uniqueEmail('g');
    const token = googleToken({ sub: `sub-${email}`, email });

    const first = await api.post('/auth/google').send({ id_token: token, platform: 'android' });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ is_new_user: true, partner: null });
    expect(first.body.data.user).toMatchObject({ email, role: 'customer', phone: null, is_email_verified: true, is_phone_verified: false });

    const again = await api.post('/auth/google').send({ id_token: token });
    expect(again.status).toBe(200);
    expect(again.body.data.is_new_user).toBe(false);
    expect(again.body.data.user.id).toBe(first.body.data.user.id);
  });

  test('role partner creates a draft partner profile', async () => {
    const email = uniqueEmail('gp');
    const res = await api
      .post('/auth/google')
      .send({ id_token: googleToken({ sub: `sub-${email}`, email }), role: 'partner', partner_type: 'creator' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('vendor_owner');
    expect(res.body.data.partner).toMatchObject({ type: 'creator', status: 'draft' });
  });

  test('role partner without partner_type → 422', async () => {
    const email = uniqueEmail('gp');
    expect((await api.post('/auth/google').send({ id_token: googleToken({ sub: `s-${email}`, email }), role: 'partner' })).status).toBe(
      422
    );
  });

  test('an existing password account with the same email is linked, not duplicated', async () => {
    const { user } = await createUser('customer');
    const res = await api.post('/auth/google').send({ id_token: googleToken({ sub: `sub-${user.email}`, email: user.email }) });
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(user.id);
    const { rows } = await pool.query('SELECT google_id FROM users WHERE id = $1', [user.id]);
    expect(rows[0].google_id).toBe(`sub-${user.email}`);
  });

  test('staff email → 403; blocked account → 403 ACCOUNT_BLOCKED', async () => {
    const { user: admin } = await createUser('admin');
    expect((await api.post('/auth/google').send({ id_token: googleToken({ sub: `sub-${admin.email}`, email: admin.email }) })).status).toBe(
      403
    );

    const { user: blocked } = await createUser('customer', { status: 'blocked' });
    const res = await api.post('/auth/google').send({ id_token: googleToken({ sub: `sub-${blocked.email}`, email: blocked.email }) });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_BLOCKED');
  });

  test('unverified Google email → 400; bad token → 401', async () => {
    const email = uniqueEmail('gu');
    const unverified = await api
      .post('/auth/google')
      .send({ id_token: googleToken({ sub: `sub-${email}`, email, email_verified: false }) });
    expect(unverified.status).toBe(400);
    expect(unverified.body.code).toBe('GOOGLE_EMAIL_UNVERIFIED');

    const bad = await api.post('/auth/google').send({ id_token: 'not-a-real-token' });
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe('INVALID_GOOGLE_TOKEN');
  });
});
