const { api, createUser, loginSession } = require('./helpers');
const { validateEnv } = require('../src/config/env');

const baseEnv = (over = {}) => ({
  isProd: false,
  jwt: { secret: 'a'.repeat(40) + 'jwt' },
  otp: { secret: 'b'.repeat(40) + 'otp' },
  reset: { devMode: false },
  swagger: { enabled: false, user: '', password: '' },
  ...over,
});

describe('env validation', () => {
  test('accepts strong secrets', () => {
    expect(() => validateEnv(baseEnv())).not.toThrow();
  });
  test.each([
    ['missing', undefined, /not set/],
    ['short', 'short-secret', /at least 32/],
    ['placeholder', 'change-me', /at least 32|placeholder/],
  ])('rejects a %s JWT_SECRET', (_label, secret, re) => {
    expect(() => validateEnv(baseEnv({ jwt: { secret } }))).toThrow(re);
  });
  test('rejects a missing OTP_SECRET (no JWT fallback)', () => {
    expect(() => validateEnv(baseEnv({ otp: { secret: undefined } }))).toThrow(/OTP_SECRET/);
  });
  test('rejects a value copied from .env.example', () => {
    const fs = require('fs');
    const line = fs.readFileSync(require('path').join(__dirname, '..', '.env.example'), 'utf8').match(/^JWT_SECRET=(.*)$/m);
    expect(() => validateEnv(baseEnv({ jwt: { secret: line[1].trim() } }))).toThrow(/placeholder/);
  });
  test('refuses RESET_CODE_DEV_MODE in production', () => {
    expect(() => validateEnv(baseEnv({ isProd: true, reset: { devMode: true } }))).toThrow(/RESET_CODE_DEV_MODE/);
  });
  test('refuses Swagger in production without basic-auth credentials', () => {
    expect(() => validateEnv(baseEnv({ isProd: true, swagger: { enabled: true, user: '', password: '' } }))).toThrow(/SWAGGER_USER/);
    expect(() => validateEnv(baseEnv({ isProd: true, swagger: { enabled: true, user: 'u', password: 'p' } }))).not.toThrow();
  });
});

describe('app basics', () => {
  test('GET /health', async () => {
    const res = await api.raw().get('/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('unknown route → 404 NOT_FOUND envelope', async () => {
    const res = await api.get('/nope');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, code: 'NOT_FOUND' });
  });

  test('missing token → 401 UNAUTHORIZED', async () => {
    const res = await api.get('/me');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  test('Swagger JSON is served', async () => {
    const res = await api.raw().get('/api-docs.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.3');
  });
});

describe('existing token flows still work', () => {
  test('refresh rotates the token; the old one is rejected and kills the session', async () => {
    const { user } = await createUser('customer');
    const { tokens } = await loginSession(user);

    const r1 = await api.post('/auth/refresh').send({ refresh_token: tokens.refresh_token });
    expect(r1.status).toBe(200);
    expect(r1.body.data.tokens.refresh_token).not.toBe(tokens.refresh_token);

    const reuse = await api.post('/auth/refresh').send({ refresh_token: tokens.refresh_token });
    expect(reuse.status).toBe(401);

    const afterReuse = await api.post('/auth/refresh').send({ refresh_token: r1.body.data.tokens.refresh_token });
    expect(afterReuse.status).toBe(401);
  });

  test('logout ends the session', async () => {
    const { user } = await createUser('customer');
    const { headers, tokens } = await loginSession(user);

    expect((await api.post('/auth/logout').set(headers).send({})).status).toBe(200);
    expect((await api.get('/me').set(headers)).status).toBe(401);
    expect((await api.post('/auth/refresh').send({ refresh_token: tokens.refresh_token })).status).toBe(401);
  });

  test('logout all_devices ends every session', async () => {
    const { user } = await createUser('customer');
    const a = await loginSession(user);
    const b = await loginSession(user);
    expect((await api.post('/auth/logout').set(a.headers).send({ all_devices: true })).status).toBe(200);
    expect((await api.get('/me').set(b.headers)).status).toBe(401);
  });
});
