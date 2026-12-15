const bcrypt = require('bcryptjs');
const { seedAdmin } = require('../src/config/seed');
const { pool, uniqueEmail } = require('./helpers');

const hashOf = async (email) => (await pool.query('SELECT password_hash FROM users WHERE email = $1', [email])).rows[0].password_hash;

describe('seed admin', () => {
  test('uses ADMIN_PASSWORD when given', async () => {
    const email = uniqueEmail('admin');
    const log = jest.fn();
    const res = await seedAdmin({ email, password: 'GivenPass123', isProd: false, log });

    expect(res.created).toBe(true);
    expect(res.user.role).toBe('admin');
    expect(res.generatedPassword).toBeNull();
    expect(await bcrypt.compare('GivenPass123', await hashOf(email))).toBe(true);
    expect(log.mock.calls.join(' ')).not.toMatch(/GivenPass123/);
  });

  test('generates a strong password outside production and prints it once', async () => {
    const email = uniqueEmail('admin');
    const log = jest.fn();
    const res = await seedAdmin({ email, password: '', isProd: false, log });

    expect(res.generatedPassword).toMatch(/^[A-Za-z0-9_-]{24}Aa1$/);
    expect(await bcrypt.compare(res.generatedPassword, await hashOf(email))).toBe(true);
    const printed = log.mock.calls.filter((c) => c.join(' ').includes(res.generatedPassword));
    expect(printed).toHaveLength(1);
  });

  test('refuses to seed without ADMIN_PASSWORD in production', async () => {
    const email = uniqueEmail('admin');
    await expect(seedAdmin({ email, password: '', isProd: true, log: jest.fn() })).rejects.toThrow(/ADMIN_PASSWORD is required/);
    expect((await pool.query('SELECT 1 FROM users WHERE email = $1', [email])).rowCount).toBe(0);
  });

  test('is idempotent and never overwrites an existing password', async () => {
    const email = uniqueEmail('admin');
    await seedAdmin({ email, password: 'FirstPass123', isProd: false, log: jest.fn() });
    const before = await hashOf(email);

    const log = jest.fn();
    const again = await seedAdmin({ email, password: 'OtherPass456', isProd: false, log });
    expect(again.created).toBe(false);
    expect(await hashOf(email)).toBe(before);

    const noPw = await seedAdmin({ email, password: '', isProd: true, log });
    expect(noPw.created).toBe(false); // existing admin: no password needed, nothing generated
    expect(await hashOf(email)).toBe(before);
  });
});
