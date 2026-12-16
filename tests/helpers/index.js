// Test helpers: request factory, user factory, auth headers.
const crypto = require('crypto');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const app = require('../../src/app');
const pool = require('../../src/config/db');
const env = require('../../src/config/env');
const UserModel = require('../../src/models/user.model');
const AuthService = require('../../src/services/auth.service');
const PhoneVerification = require('../../src/services/phoneVerification.service');
const { normalizePhone } = require('../../src/utils/identifier');

const DEFAULT_PASSWORD = 'Passw0rd123';

// supertest agent bound to the app; paths are relative to /api/v1.
const api = {
  get: (path) => request(app).get(`/api/v1${path}`),
  post: (path) => request(app).post(`/api/v1${path}`),
  patch: (path) => request(app).patch(`/api/v1${path}`),
  put: (path) => request(app).put(`/api/v1${path}`),
  delete: (path) => request(app).delete(`/api/v1${path}`),
  raw: () => request(app),
};

// Unique per call across all test files (the DB is shared for the whole run).
const uniqueEmail = (prefix = 'user') => `${prefix}.${crypto.randomUUID().slice(0, 12)}@test.artcrew.in`;
const uniquePhone = () => `9${crypto.randomInt(100000000, 1000000000)}`; // 10 digits, Indian mobile range
const e164 = (phone) => `+91${phone}`;

const APP_FOR_ROLE = { customer: 'customer', vendor_owner: 'vendor', vendor_member: 'vendor' };

// Inserts a user directly (bypassing the API). Returns { user, password, partner }.
// role: customer | vendor_owner | vendor_member | admin | support | finance
// overrides: any users column (name, email, phone, status, ...), plus partner_type for vendor_owner.
const createUser = async (role = 'customer', overrides = {}) => {
  const { password = DEFAULT_PASSWORD, partner_type: partnerType = 'freelancer', ...fields } = overrides;
  const phone = fields.phone === undefined ? e164(uniquePhone()) : fields.phone;
  const user = await UserModel.create({
    name: 'Test User',
    email: uniqueEmail(role),
    role,
    auth_provider: 'password',
    password_hash: password ? await bcrypt.hash(password, env.bcryptRounds) : undefined,
    ...fields,
    phone: phone || undefined,
  });

  let partner = null;
  if (role === 'vendor_owner') {
    const { rows } = await pool
      .query(
        `INSERT INTO partners (user_id, type, display_name, city_id)
       VALUES ($1, $2, $3, (SELECT id FROM cities WHERE slug = 'ludhiana'))
       RETURNING id, type, status`,
        [user.id, partnerType, user.name]
      )
      .catch((err) => {
        // partners table arrives with migration 003; tolerate its absence for foundation-only runs.
        if (err.code === '42P01') return { rows: [null] };
        throw err;
      });
    partner = rows[0];
  }
  return { user, password, partner };
};

// Starts a real session for the user and returns { headers, tokens }.
const authHeader = async (user, app = APP_FOR_ROLE[user.role] || 'admin') => {
  const tokens = await AuthService.issueSession(user, { app });
  return { Authorization: `Bearer ${tokens.access_token}` };
};

const loginSession = async (user, app = APP_FOR_ROLE[user.role] || 'admin') => {
  const tokens = await AuthService.issueSession(user, { app });
  return { headers: { Authorization: `Bearer ${tokens.access_token}` }, tokens };
};

// A valid phone verification token (what POST /auth/otp/verify returns) for any phone format.
// Invalid phones get a junk token, so validation (not token signing) decides the outcome.
const phoneToken = (phone) => {
  const e164Phone = normalizePhone(phone);
  return e164Phone ? PhoneVerification.signToken(e164Phone) : 'not-a-token';
};

module.exports = { api, app, pool, createUser, authHeader, loginSession, uniqueEmail, uniquePhone, e164, phoneToken, DEFAULT_PASSWORD };
