// Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD. Idempotent: an existing account is never touched
// (its password is never overwritten).
// No ADMIN_PASSWORD: outside production a strong one is generated and printed ONCE; in production seeding refuses.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const env = require('./env');
const pool = require('./db');
const UserModel = require('../models/user.model');
const { normalizeEmail } = require('../utils/identifier');

// 24 random URL-safe chars plus a guaranteed letter and digit (satisfies every password rule in the API).
const generatePassword = () => `${crypto.randomBytes(18).toString('base64url')}Aa1`;

const seedAdmin = async ({
  email: rawEmail = process.env.ADMIN_EMAIL,
  password = process.env.ADMIN_PASSWORD,
  name = process.env.ADMIN_NAME || 'Super Admin',
  isProd = env.isProd,
  log = console.log,
} = {}) => {
  const email = normalizeEmail(rawEmail);
  if (!email) throw new Error('Set ADMIN_EMAIL in .env');

  const existing = await UserModel.findBy('email', email);
  if (existing) {
    log(`ℹ️  ${email} already exists (role: ${existing.role}) — skipped, password unchanged`);
    return { created: false, user: existing };
  }

  let generated = null;
  if (!password) {
    if (isProd) throw new Error('ADMIN_PASSWORD is required to seed in production');
    generated = generatePassword();
  }

  const user = await UserModel.create({
    name,
    email,
    password_hash: await bcrypt.hash(password || generated, env.bcryptRounds),
    role: 'admin',
    is_email_verified: true,
    auth_provider: 'password',
  });

  log(`✅ Admin created: ${email}`);
  if (generated) {
    log(`🔑 Generated admin password (shown once, store it now): ${generated}`);
  }
  return { created: true, user, generatedPassword: generated };
};

if (require.main === module) {
  seedAdmin()
    .then(() => pool.end())
    .catch((err) => {
      console.error('❌', err.message);
      pool.end();
      process.exit(1);
    });
}

module.exports = { seedAdmin, generatePassword };
