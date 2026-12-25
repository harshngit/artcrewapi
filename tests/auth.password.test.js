const { api, pool, createUser, loginSession, uniqueEmail, uniquePhone, phoneToken, DEFAULT_PASSWORD } = require('./helpers');

const PASSWORD = 'Ludhiana2026';

// A valid sign-up body, including a phone verification token for the final phone (pass verification_token to override).
const registerBody = (over = {}) => {
  const body = {
    name: 'Harpreet Kaur',
    email: uniqueEmail('reg'),
    phone: uniquePhone(),
    password: PASSWORD,
    confirm_password: PASSWORD,
    role: 'customer',
    ...over,
  };
  if (!('verification_token' in over)) body.verification_token = phoneToken(body.phone);
  return body;
};

const fieldsOf = (res) => (res.body.errors || []).map((e) => e.field);

// ─────────────────────────── Register ───────────────────────────

describe('POST /auth/register', () => {
  test('creates a customer and signs them in', async () => {
    const body = registerBody({ email: 'Mixed.Case@Example.COM'.replace('Mixed', `M${Date.now()}`) });
    const res = await api.post('/auth/register').send(body);

    expect(res.status).toBe(201);
    const { user, partner, tokens } = res.body.data;
    expect(user).toMatchObject({
      name: 'Harpreet Kaur',
      email: body.email.toLowerCase(),
      phone: `+91${body.phone}`,
      role: 'customer',
      status: 'active',
      is_email_verified: false,
      is_phone_verified: true,
    });
    expect(Object.keys(user).sort()).toEqual(
      [
        'area',
        'city_id',
        'city_name',
        'created_at',
        'email',
        'id',
        'is_email_verified',
        'is_phone_verified',
        'language',
        'name',
        'phone',
        'profile_image',
        'role',
        'status',
      ].sort()
    );
    expect(partner).toBeNull();
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: expect.any(Number) });

    const me = await api.get('/me').set('Authorization', `Bearer ${tokens.access_token}`);
    expect(me.status).toBe(200);
    expect(me.body.data.partner).toBeNull();

    const { rows } = await pool.query('SELECT auth_provider, password_hash FROM users WHERE id = $1', [user.id]);
    expect(rows[0].auth_provider).toBe('password');
    expect(rows[0].password_hash).toMatch(/^\$2/);

    const audit = await pool.query("SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'auth.registered'", [user.id]);
    expect(audit.rowCount).toBe(1);
  });

  test.each(['studio', 'freelancer', 'creator'])('creates a %s partner in draft status', async (type) => {
    const res = await api.post('/auth/register').send(registerBody({ role: 'partner', partner_type: type }));

    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('vendor_owner');
    expect(res.body.data.partner).toMatchObject({ type, status: 'draft' });

    const { rows } = await pool.query(
      `SELECT p.type, p.status, c.slug FROM partners p LEFT JOIN cities c ON c.id = p.city_id WHERE p.user_id = $1`,
      [res.body.data.user.id]
    );
    expect(rows[0]).toEqual({ type, status: 'draft', slug: 'ludhiana' });

    const me = await api.get('/me').set('Authorization', `Bearer ${res.body.data.tokens.access_token}`);
    expect(me.body.data.partner).toEqual(res.body.data.partner);
  });

  test('duplicate email → 409 EMAIL_TAKEN (case-insensitive)', async () => {
    const first = registerBody();
    await api.post('/auth/register').send(first).expect(201);
    const res = await api.post('/auth/register').send(registerBody({ email: first.email.toUpperCase() }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('EMAIL_TAKEN');
  });

  test('duplicate phone → 409 PHONE_TAKEN (any format)', async () => {
    const first = registerBody();
    await api.post('/auth/register').send(first).expect(201);
    const res = await api.post('/auth/register').send(registerBody({ phone: `+91${first.phone}` }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PHONE_TAKEN');
  });

  test.each([
    ['too short', 'abc1234'],
    ['too long', 'x'.repeat(65)],
  ])('password %s → 422', async (_label, password) => {
    const res = await api.post('/auth/register').send(registerBody({ password, confirm_password: password }));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(fieldsOf(res)).toContain('password');
  });

  test.each([
    ['only letters', 'onlyletters'],
    ['only digits', '12345678'],
    ['symbols and spaces', '@@ !! ##'],
    ['exactly 64', 'y'.repeat(64)],
  ])('any 8–64 characters are a valid password (%s)', async (_label, password) => {
    const res = await api.post('/auth/register').send(registerBody({ password, confirm_password: password }));
    expect(res.status).toBe(201);
  });

  test.each([
    ['starting with 1', '1234567890'],
    ['starting with 0', '0123456789'],
    ['starting with 5', '5555555555'],
  ])('any 10-digit phone is accepted (%s) and saved with +91', async (_label, digits) => {
    const phone = digits.slice(0, 4) + String(Date.now()).slice(-6); // unique, still 10 digits
    const res = await api.post('/auth/register').send(registerBody({ phone }));
    expect(res.status).toBe(201);
    expect(res.body.data.user.phone).toBe(`+91${phone}`);
  });

  test.each([
    ['9 digits', '123456789'],
    ['letters', 'abcdefghij'],
  ])('phone that is not 10 digits (%s) → 422', async (_label, phone) => {
    const res = await api.post('/auth/register').send(registerBody({ phone }));
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toContain('phone');
  });

  test('confirm_password mismatch → 422', async () => {
    const res = await api.post('/auth/register').send(registerBody({ confirm_password: 'Different123' }));
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toContain('confirm_password');
  });

  test('partner without partner_type → 422', async () => {
    const res = await api.post('/auth/register').send(registerBody({ role: 'partner' }));
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toContain('partner_type');
  });

  test('invalid partner_type and role → 422', async () => {
    const res = await api.post('/auth/register').send(registerBody({ role: 'partner', partner_type: 'dj' }));
    expect(fieldsOf(res)).toContain('partner_type');
    const res2 = await api.post('/auth/register').send(registerBody({ role: 'admin' }));
    expect(fieldsOf(res2)).toContain('role');
  });

  test('invalid email and phone → 422', async () => {
    const res = await api.post('/auth/register').send(registerBody({ email: 'not-an-email', phone: '12345' }));
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toEqual(expect.arrayContaining(['email', 'phone']));
  });

  test('email and phone are both required', async () => {
    const res = await api.post('/auth/register').send(registerBody({ email: undefined, phone: undefined }));
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toEqual(expect.arrayContaining(['email', 'phone']));
  });

  test('name must be 2–80 characters', async () => {
    const res = await api.post('/auth/register').send(registerBody({ name: 'A' }));
    expect(fieldsOf(res)).toContain('name');
  });
});

// ─────────────────────────── Login ───────────────────────────

describe('POST /auth/login', () => {
  let customer;
  let partner;

  beforeAll(async () => {
    customer = await createUser('customer', { phone: `+91${uniquePhone()}` });
    partner = await createUser('vendor_owner', { partner_type: 'studio' });
  });

  test('by email (any case)', async () => {
    const res = await api.post('/auth/login').send({
      identifier: customer.user.email.toUpperCase(),
      password: DEFAULT_PASSWORD,
      app: 'customer',
      platform: 'android',
      fcm_token: `fcm-${Date.now()}-abcdef`,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(customer.user.id);
    expect(res.body.data.partner).toBeNull();
    expect(res.body.data.tokens.access_token).toBeTruthy();

    const { rows } = await pool.query('SELECT last_login_at FROM users WHERE id = $1', [customer.user.id]);
    expect(rows[0].last_login_at).not.toBeNull();
    const devices = await pool.query('SELECT 1 FROM devices WHERE user_id = $1', [customer.user.id]);
    expect(devices.rowCount).toBe(1);
  });

  test.each([
    ['with +91', (p) => p],
    ['10 digits', (p) => p.replace('+91', '')],
    ['0-prefixed', (p) => `0${p.replace('+91', '')}`],
  ])('by phone %s', async (_label, fmt) => {
    const res = await api.post('/auth/login').send({ identifier: fmt(customer.user.phone), password: DEFAULT_PASSWORD, app: 'customer' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(customer.user.id);
  });

  test('partner login returns the partner', async () => {
    const res = await api.post('/auth/login').send({ identifier: partner.user.email, password: DEFAULT_PASSWORD, app: 'partner' });
    expect(res.status).toBe(200);
    expect(res.body.data.partner).toMatchObject({ type: 'studio', status: 'draft' });
  });

  test('wrong password and unknown user return an identical 401', async () => {
    const wrong = await api.post('/auth/login').send({ identifier: customer.user.email, password: 'WrongPass1', app: 'customer' });
    const unknown = await api.post('/auth/login').send({ identifier: uniqueEmail('ghost'), password: 'WrongPass1', app: 'customer' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
  });

  test('account without a password → INVALID_CREDENTIALS', async () => {
    const { user } = await createUser('customer', { password: null });
    const res = await api.post('/auth/login').send({ identifier: user.email, password: 'Anything1', app: 'customer' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
  });

  test('blocked → 403 ACCOUNT_BLOCKED', async () => {
    const { user } = await createUser('customer', { status: 'blocked' });
    const res = await api.post('/auth/login').send({ identifier: user.email, password: DEFAULT_PASSWORD, app: 'customer' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_BLOCKED');
  });

  test('deleted → INVALID_CREDENTIALS', async () => {
    const { user } = await createUser('customer');
    await pool.query("UPDATE users SET status = 'deleted', deleted_at = NOW() WHERE id = $1", [user.id]);
    const res = await api.post('/auth/login').send({ identifier: user.email, password: DEFAULT_PASSWORD, app: 'customer' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
  });

  // Single login: `app` is optional and ignored; the session app comes from the role.
  const sessionAppOf = async (res) => {
    const { rows } = await pool.query('SELECT app FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [
      res.body.data.user.id,
    ]);
    return rows[0].app;
  };

  test('customer with app=partner → 200, customer session', async () => {
    const res = await api.post('/auth/login').send({ identifier: customer.user.email, password: DEFAULT_PASSWORD, app: 'partner' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('customer');
    expect(res.body.data.partner).toBeNull();
    expect(await sessionAppOf(res)).toBe('customer');
  });

  test('partner with no app → 200, vendor session', async () => {
    const res = await api.post('/auth/login').send({ identifier: partner.user.email, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('vendor_owner');
    expect(res.body.data.partner).toMatchObject({ type: 'studio', status: 'draft' });
    expect(await sessionAppOf(res)).toBe('vendor');
  });

  test('partner with app=customer → 200', async () => {
    const res = await api.post('/auth/login').send({ identifier: partner.user.email, password: DEFAULT_PASSWORD, app: 'customer' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('vendor_owner');
    expect(await sessionAppOf(res)).toBe('vendor');
  });

  test.each(['admin', 'support', 'finance', 'vendor_member'])(
    '%s on /auth/login → 401 INVALID_CREDENTIALS (same as a wrong password)',
    async (role) => {
      const { user } = await createUser(role);
      const res = await api.post('/auth/login').send({ identifier: user.email, password: DEFAULT_PASSWORD });
      const wrong = await api.post('/auth/login').send({ identifier: customer.user.email, password: 'WrongPass1' });
      expect(res.status).toBe(401);
      expect(res.body).toEqual(wrong.body);
      expect(res.body.data).toBeUndefined();
    }
  );

  test('blocked staff account is not revealed (401, not 403)', async () => {
    const { user } = await createUser('admin', { status: 'blocked' });
    const res = await api.post('/auth/login').send({ identifier: user.email, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
  });

  test('bad identifier → 422; any app value is accepted', async () => {
    const res = await api.post('/auth/login').send({ identifier: 'nonsense', password: 'x', app: 'web' });
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toEqual(['identifier']);
  });

  test('staff admin login still works', async () => {
    const { user } = await createUser('admin');
    const res = await api.post('/auth/admin/login').send({ email: user.email, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(200);
  });
});

// ─────────────────────────── Forgot / reset ───────────────────────────

const latestReset = async (identifier) => {
  const { rows } = await pool.query(
    "SELECT * FROM otp_requests WHERE identifier = $1 AND purpose = 'password_reset' ORDER BY created_at DESC LIMIT 1",
    [identifier]
  );
  return rows[0];
};

describe('password reset', () => {
  test('unknown identifier → 200 generic message, no code', async () => {
    const res = await api.post('/auth/password/forgot').send({ identifier: uniqueEmail('nobody') });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/If an account exists/);
    expect(res.body.data.dev_reset_code).toBeUndefined();
  });

  test('known and unknown identifiers get the same message', async () => {
    const { user } = await createUser('customer');
    const known = await api.post('/auth/password/forgot').send({ identifier: user.email });
    const unknown = await api.post('/auth/password/forgot').send({ identifier: uniqueEmail('nobody') });
    expect(known.body.message).toBe(unknown.body.message);
    expect(known.body.data.dev_reset_code).toMatch(/^\d{6}$/);
  });

  test('full flow: forgot → reset → old password fails → new works; sessions revoked', async () => {
    const { user } = await createUser('customer');
    const { headers, tokens } = await loginSession(user);

    const forgot = await api.post('/auth/password/forgot').send({ identifier: user.email });
    const code = forgot.body.data.dev_reset_code;

    const reset = await api
      .post('/auth/password/reset')
      .send({ identifier: user.email, code, new_password: 'BrandNew123', confirm_password: 'BrandNew123' });
    expect(reset.status).toBe(200);
    expect(reset.body.message).toBe('Password reset. Please sign in.');
    expect(reset.body.data).toBeUndefined();

    // Every old session is gone.
    expect((await api.get('/me').set(headers)).status).toBe(401);
    expect((await api.post('/auth/refresh').send({ refresh_token: tokens.refresh_token })).status).toBe(401);

    const oldPw = await api.post('/auth/login').send({ identifier: user.email, password: DEFAULT_PASSWORD, app: 'customer' });
    expect(oldPw.status).toBe(401);
    const newPw = await api.post('/auth/login').send({ identifier: user.email, password: 'BrandNew123', app: 'customer' });
    expect(newPw.status).toBe(200);

    // The code cannot be used twice.
    const again = await api
      .post('/auth/password/reset')
      .send({ identifier: user.email, code, new_password: 'Another123', confirm_password: 'Another123' });
    expect(again.body.code).toBe('INVALID_RESET_CODE');

    const audit = await pool.query("SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'auth.password_reset'", [user.id]);
    expect(audit.rowCount).toBe(1);
  });

  test('works by phone', async () => {
    const { user } = await createUser('vendor_owner');
    const local = user.phone.replace('+91', '');
    const forgot = await api.post('/auth/password/forgot').send({ identifier: local });
    const res = await api
      .post('/auth/password/reset')
      .send({ identifier: user.phone, code: forgot.body.data.dev_reset_code, new_password: 'ByPhone123', confirm_password: 'ByPhone123' });
    expect(res.status).toBe(200);
  });

  test('wrong code → 400 INVALID_RESET_CODE and increments attempts', async () => {
    const { user } = await createUser('customer');
    const forgot = await api.post('/auth/password/forgot').send({ identifier: user.email });
    const wrong = forgot.body.data.dev_reset_code === '000000' ? '111111' : '000000';

    const res = await api
      .post('/auth/password/reset')
      .send({ identifier: user.email, code: wrong, new_password: 'BrandNew123', confirm_password: 'BrandNew123' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_RESET_CODE');
    expect((await latestReset(user.email)).attempts).toBe(1);
  });

  test('attempts exhausted: the 6th try fails even with the right code', async () => {
    const { user } = await createUser('customer');
    const forgot = await api.post('/auth/password/forgot').send({ identifier: user.email });
    const code = forgot.body.data.dev_reset_code;
    const wrong = code === '000000' ? '111111' : '000000';
    const body = (c) => ({ identifier: user.email, code: c, new_password: 'BrandNew123', confirm_password: 'BrandNew123' });

    for (let i = 0; i < 5; i += 1) {
      expect((await api.post('/auth/password/reset').send(body(wrong))).status).toBe(400);
    }
    const sixth = await api.post('/auth/password/reset').send(body(code));
    expect(sixth.status).toBe(400);
    expect(sixth.body.code).toBe('INVALID_RESET_CODE');
  });

  test('expired code → INVALID_RESET_CODE', async () => {
    const { user } = await createUser('customer');
    const forgot = await api.post('/auth/password/forgot').send({ identifier: user.email });
    await pool.query("UPDATE otp_requests SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1", [
      (await latestReset(user.email)).id,
    ]);

    const res = await api.post('/auth/password/reset').send({
      identifier: user.email,
      code: forgot.body.data.dev_reset_code,
      new_password: 'BrandNew123',
      confirm_password: 'BrandNew123',
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_RESET_CODE');
  });

  test('cooldown: a second request within 60 s → 429 (same for unknown identifiers)', async () => {
    const { user } = await createUser('customer');
    await api.post('/auth/password/forgot').send({ identifier: user.email }).expect(200);
    const again = await api.post('/auth/password/forgot').send({ identifier: user.email });
    expect(again.status).toBe(429);
    expect(again.body.code).toBe('RATE_LIMITED');
    expect(again.body.retry_after).toBeGreaterThan(0);

    const ghost = uniqueEmail('ghost');
    await api.post('/auth/password/forgot').send({ identifier: ghost }).expect(200);
    expect((await api.post('/auth/password/forgot').send({ identifier: ghost })).status).toBe(429);
  });

  test('hourly cap: 5 per hour', async () => {
    const { user } = await createUser('customer');
    for (let i = 0; i < 5; i += 1) {
      await pool.query(
        `INSERT INTO otp_requests (identifier, channel, purpose, otp_hash, expires_at, created_at)
         VALUES ($1, 'email', 'password_reset', 'aa', NOW(), NOW() - INTERVAL '10 minutes')`,
        [user.email]
      );
    }
    const res = await api.post('/auth/password/forgot').send({ identifier: user.email });
    expect(res.status).toBe(429);
  });

  test('blocked user gets no code', async () => {
    const { user } = await createUser('customer', { status: 'blocked' });
    const res = await api.post('/auth/password/forgot').send({ identifier: user.email });
    expect(res.status).toBe(200);
    expect(res.body.data.dev_reset_code).toBeUndefined();
  });

  test('reset validation: mismatch and weak password → 422', async () => {
    const res = await api
      .post('/auth/password/reset')
      .send({ identifier: uniqueEmail('x'), code: '123456', new_password: 'weak', confirm_password: 'nope' });
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toEqual(expect.arrayContaining(['new_password', 'confirm_password']));
  });
});

// ─────────────────────────── Change password ───────────────────────────

describe('POST /me/password', () => {
  test('changes the password and signs out other devices only', async () => {
    const { user } = await createUser('vendor_owner');
    const current = await loginSession(user);
    const other = await loginSession(user);

    const res = await api
      .post('/me/password')
      .set(current.headers)
      .send({ current_password: DEFAULT_PASSWORD, new_password: 'Changed123', confirm_password: 'Changed123' });
    expect(res.status).toBe(200);

    expect((await api.get('/me').set(current.headers)).status).toBe(200);
    expect((await api.get('/me').set(other.headers)).status).toBe(401);

    const login = await api.post('/auth/login').send({ identifier: user.email, password: 'Changed123', app: 'partner' });
    expect(login.status).toBe(200);
  });

  test('wrong current password → 400 INVALID_CURRENT_PASSWORD', async () => {
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    const res = await api
      .post('/me/password')
      .set(headers)
      .send({ current_password: 'Wrong12345', new_password: 'Changed123', confirm_password: 'Changed123' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_CURRENT_PASSWORD');
  });

  test('confirm mismatch → 422', async () => {
    const { user } = await createUser('customer');
    const { headers } = await loginSession(user);
    const res = await api
      .post('/me/password')
      .set(headers)
      .send({ current_password: DEFAULT_PASSWORD, new_password: 'Changed123', confirm_password: 'Changed999' });
    expect(res.status).toBe(422);
    expect(fieldsOf(res)).toContain('confirm_password');
  });
});

// ─────────────────────────── Removed endpoints ───────────────────────────

test('the old OTP-login / social endpoint is gone', async () => {
  const res = await api.post('/auth/social').send({ provider: 'google', id_token: 'x', app: 'customer' });
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('NOT_FOUND');
});
