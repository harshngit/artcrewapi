// Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD (idempotent).
const bcrypt = require('bcryptjs');
const env = require('./env');
const pool = require('./db');
const UserModel = require('../models/user.model');
const { normalizeEmail } = require('../utils/identifier');

const seed = async () => {
  const email = normalizeEmail(process.env.ADMIN_EMAIL);
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD in .env');

  const existing = await UserModel.findBy('email', email);
  if (existing) {
    console.log(`ℹ️  ${email} already exists (role: ${existing.role}) — skipped`);
    return;
  }

  await UserModel.create({
    name: process.env.ADMIN_NAME || 'Super Admin',
    email,
    password_hash: await bcrypt.hash(password, env.bcryptRounds),
    role: 'admin',
    is_email_verified: true,
    auth_provider: 'password',
  });
  console.log(`✅ Admin created: ${email}`);
};

seed()
  .then(() => pool.end())
  .catch((err) => {
    console.error('❌', err.message);
    pool.end();
    process.exit(1);
  });
