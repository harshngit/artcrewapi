// Forgot-password must answer without waiting for email/SMS delivery (timing must not reveal accounts).
let releaseSlowSend;
jest.mock('../src/utils/notifier', () => ({
  sendOtpSms: jest.fn(),
  sendOtpEmail: jest.fn(),
  // Never settles until the test releases it: if the endpoint awaited it, the request would hang.
  sendResetCodeEmail: jest.fn(
    () =>
      new Promise((resolve) => {
        releaseSlowSend = resolve;
      })
  ),
  sendResetCodeSms: jest.fn(() => Promise.reject(new Error('MSG91 down'))),
}));

const notifier = require('../src/utils/notifier');
const logger = require('../src/utils/logger');
const { api, createUser, uniqueEmail } = require('./helpers');

const waitFor = async (check, ms = 2000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
};

afterAll(() => releaseSlowSend && releaseSlowSend());

describe('POST /auth/password/forgot delivery is fire-and-forget', () => {
  test('responds without waiting for a slow email send, then delivers', async () => {
    const { user } = await createUser('customer');

    const started = Date.now();
    const res = await api.post('/auth/password/forgot').send({ identifier: user.email });
    const elapsed = Date.now() - started;

    expect(res.status).toBe(200);
    expect(res.body.data.dev_reset_code).toMatch(/^\d{6}$/);
    expect(elapsed).toBeLessThan(1500); // the mocked send never resolves on its own

    await waitFor(() => notifier.sendResetCodeEmail.mock.calls.length === 1);
    expect(notifier.sendResetCodeEmail).toHaveBeenCalledWith(user.email, res.body.data.dev_reset_code);
  });

  test('a failing SMS send is logged, not thrown', async () => {
    const spy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const { user } = await createUser('customer');

    const res = await api.post('/auth/password/forgot').send({ identifier: user.phone });
    expect(res.status).toBe(200);

    await waitFor(() => spy.mock.calls.length > 0);
    expect(spy.mock.calls[0].join(' ')).toMatch(/delivery failed/);
    spy.mockRestore();
  });

  test('a reset asked by phone is also emailed to the account email (works without SMS)', async () => {
    jest.spyOn(logger, 'error').mockImplementation(() => {});
    const { user } = await createUser('customer');
    const before = notifier.sendResetCodeEmail.mock.calls.length;

    const res = await api.post('/auth/password/forgot').send({ identifier: user.phone });
    expect(res.status).toBe(200);

    await waitFor(() => notifier.sendResetCodeEmail.mock.calls.length === before + 1);
    expect(notifier.sendResetCodeEmail).toHaveBeenLastCalledWith(user.email, res.body.data.dev_reset_code);
    expect(notifier.sendResetCodeSms).toHaveBeenLastCalledWith(user.phone, res.body.data.dev_reset_code);
    logger.error.mockRestore();
  });

  test('unknown identifiers never trigger a send', async () => {
    const before = notifier.sendResetCodeEmail.mock.calls.length;
    const res = await api.post('/auth/password/forgot').send({ identifier: uniqueEmail('ghost') });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(notifier.sendResetCodeEmail.mock.calls.length).toBe(before);
  });
});
