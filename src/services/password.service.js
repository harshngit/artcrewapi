// M1 password auth for app users: register, login, forgot / reset password, change password.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const env = require('../config/env');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const logger = require('../utils/logger');
const { publicUser, publicPartner } = require('../utils/serializers');
const { sendResetCodeSms, sendResetCodeEmail } = require('../utils/notifier');
const UserModel = require('../models/user.model');
const PartnerModel = require('../models/partner.model');
const OtpModel = require('../models/otp.model');
const SessionModel = require('../models/session.model');
const DeviceModel = require('../models/device.model');
const { issueSession } = require('./auth.service');

const RESET_PURPOSE = 'password_reset';

// app sent by the client → sessions.app value and the only role allowed in.
const APPS = {
  customer: { sessionApp: 'customer', role: 'customer' },
  partner: { sessionApp: 'vendor', role: 'vendor_owner' },
};

const WRONG_APP_MESSAGE = {
  customer: 'This is a client account. Please sign in with the Art Crew client app.',
  vendor_owner: 'This is a partner account. Please sign in with the Art Crew Partner app.',
  vendor_member: 'Team member accounts cannot sign in yet. Ask the partner owner for access.',
  staff: 'Staff accounts must sign in through the admin panel.',
};

const invalidCredentials = () => new AppError(401, 'Incorrect email/phone or password', { code: 'INVALID_CREDENTIALS' });
const invalidResetCode = () => new AppError(400, 'This code is invalid or has expired. Request a new one.', { code: 'INVALID_RESET_CODE' });

const hashPassword = (password) => bcrypt.hash(password, env.bcryptRounds);

// Compared against when no account matches, so unknown users cost the same bcrypt time as real ones.
let dummyHash = null;
const getDummyHash = () => {
  dummyHash = dummyHash || bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), env.bcryptRounds);
  return dummyHash;
};

const partnerFor = async (user, db) => (user.role === 'vendor_owner' ? publicPartner(await PartnerModel.findByUserId(user.id, db)) : null);

const deviceOpts = (device = {}) => ({
  platform: device.platform,
  deviceName: device.deviceName,
  fcmToken: device.fcmToken,
  userAgent: device.userAgent,
  ip: device.ip,
});

// ─────────────────────────── Register ───────────────────────────

const register = async ({ name, email, phone, password, role, partnerType, device }) => {
  // Friendly 409s first; the unique indexes still catch a concurrent duplicate (mapped in the error handler).
  if (await UserModel.findBy('email', email)) {
    throw new AppError(409, 'This email is already registered', { code: 'EMAIL_TAKEN' });
  }
  if (await UserModel.findBy('phone', phone)) {
    throw new AppError(409, 'This phone number is already registered', { code: 'PHONE_TAKEN' });
  }

  const isPartner = role === 'partner';
  const passwordHash = await hashPassword(password);

  const { user, partner } = await withTransaction(async (db) => {
    const created = await UserModel.create(
      {
        name,
        email,
        phone,
        password_hash: passwordHash,
        role: isPartner ? 'vendor_owner' : 'customer',
        auth_provider: 'password',
        is_email_verified: false,
        is_phone_verified: false,
      },
      db
    );
    const p = isPartner ? await PartnerModel.create({ userId: created.id, type: partnerType }, db) : null;
    await audit(
      {
        actorId: created.id,
        action: 'auth.registered',
        entity: 'user',
        entityId: created.id,
        meta: { role: created.role, ...(p ? { partner_id: p.id, partner_type: p.type } : {}) },
        ip: device && device.ip,
      },
      db
    );
    return { user: created, partner: p };
  });

  const tokens = await issueSession(user, { app: isPartner ? 'vendor' : 'customer', ...deviceOpts(device) });
  return { user: publicUser(user), partner: publicPartner(partner), tokens };
};

// ─────────────────────────── Login ───────────────────────────

const login = async ({ identifierType, identifier, password, app, device }) => {
  const user = await UserModel.findWithPasswordBy(identifierType, identifier);

  // Always run bcrypt, even with no account / no password, so timing does not reveal which accounts exist.
  const hash = user && user.password_hash ? user.password_hash : getDummyHash();
  const ok = await bcrypt.compare(password, hash);
  if (!user || !user.password_hash || !ok) throw invalidCredentials();
  delete user.password_hash;

  if (user.status === 'blocked') {
    throw new AppError(403, 'Your account has been blocked. Please contact support.', { code: 'ACCOUNT_BLOCKED' });
  }

  const target = APPS[app];
  if (user.role !== target.role) {
    const isStaff = ['admin', 'support', 'finance'].includes(user.role);
    throw new AppError(403, WRONG_APP_MESSAGE[isStaff ? 'staff' : user.role] || WRONG_APP_MESSAGE.staff, { code: 'WRONG_APP' });
  }

  const tokens = await issueSession(user, { app: target.sessionApp, ...deviceOpts(device) });
  const fresh = await UserModel.findById(user.id); // picks up last_login_at
  return { user: publicUser(fresh), partner: await partnerFor(fresh), tokens };
};

// ─────────────────────────── Forgot / reset ───────────────────────────

const hashResetCode = (identifier, code) =>
  crypto.createHmac('sha256', env.otp.secret).update(`${RESET_PURPOSE}:${identifier}:${code}`).digest('hex');

// Always behaves the same for known and unknown identifiers (same cooldown, same 200 message), so it cannot be
// used to discover accounts. For unknown / inactive accounts a row with a random, never-sent code is stored.
const forgotPassword = async ({ identifierType, identifier, ip }) => {
  const stats = await OtpModel.recentStats(identifier, RESET_PURPOSE);
  if (stats.last_sent_at) {
    const elapsed = (Date.now() - new Date(stats.last_sent_at).getTime()) / 1000;
    if (elapsed < env.reset.resendSeconds) {
      const retryAfter = Math.ceil(env.reset.resendSeconds - elapsed);
      throw new AppError(429, `Please wait ${retryAfter}s before requesting another code`, {
        code: 'RATE_LIMITED',
        retry_after: retryAfter,
      });
    }
  }
  if (stats.sent_last_hour >= env.reset.maxPerHour) {
    throw new AppError(429, 'Too many reset requests. Please try again in an hour.', { code: 'RATE_LIMITED', retry_after: 3600 });
  }

  const user = await UserModel.findBy(identifierType, identifier);
  const canReset = !!user && user.status === 'active';
  const code = crypto.randomInt(100000, 1000000).toString();

  await OtpModel.create({
    identifier,
    channel: identifierType === 'phone' ? 'sms' : 'email',
    purpose: RESET_PURPOSE,
    otpHash: hashResetCode(identifier, canReset ? code : crypto.randomBytes(16).toString('hex')),
    expiresAt: new Date(Date.now() + env.reset.expiryMinutes * 60 * 1000),
    ip,
  });

  if (!canReset) return {};
  deliverResetCode(identifierType, identifier, code);
  return env.reset.devMode ? { dev_reset_code: code } : {};
};

// Fire-and-forget: the response must not wait for email/SMS, or its timing would reveal that the account exists.
// Failures are logged, never thrown (there is no request left to fail).
const deliverResetCode = (identifierType, identifier, code) => {
  const send = identifierType === 'phone' ? sendResetCodeSms : sendResetCodeEmail;
  setImmediate(() => {
    Promise.resolve()
      .then(() => send(identifier, code))
      .catch((err) => logger.error(`[reset-code] delivery failed (${identifierType}):`, err.message));
  });
};

const resetPassword = async ({ identifierType, identifier, code, newPassword, ip }) => {
  const record = await OtpModel.findLatestActive(identifier, RESET_PURPOSE);
  if (!record) throw invalidResetCode();
  if (record.attempts >= env.reset.maxAttempts) throw invalidResetCode();

  const expected = Buffer.from(record.otp_hash, 'hex');
  const actual = Buffer.from(hashResetCode(identifier, code), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    await OtpModel.incrementAttempts(record.id);
    throw invalidResetCode();
  }

  const user = await UserModel.findBy(identifierType, identifier);
  if (!user || user.status !== 'active') throw invalidResetCode();

  const passwordHash = await hashPassword(newPassword);
  await withTransaction(async (db) => {
    if (!(await OtpModel.consume(record.id, db))) throw invalidResetCode();
    await UserModel.update(user.id, { password_hash: passwordHash }, db);
    await SessionModel.revokeAllForUser(user.id, db);
    await DeviceModel.deleteAllForUser(user.id, db);
    await audit({ actorId: user.id, action: 'auth.password_reset', entity: 'user', entityId: user.id, ip }, db);
  });
};

// ─────────────────────────── Change password (signed in) ───────────────────────────

const changePassword = async ({ userId, sessionId, currentPassword, newPassword, ip }) => {
  const hash = await UserModel.getPasswordHash(userId);
  if (!hash) throw new AppError(400, 'This account does not use a password', { code: 'NO_PASSWORD' });
  if (!(await bcrypt.compare(currentPassword, hash))) {
    throw new AppError(400, 'Current password is incorrect', { code: 'INVALID_CURRENT_PASSWORD' });
  }

  const passwordHash = await hashPassword(newPassword);
  await withTransaction(async (db) => {
    await UserModel.update(userId, { password_hash: passwordHash }, db);
    // Keep this device signed in; sign out every other one.
    await SessionModel.revokeOthersForUser(userId, sessionId, db);
    await DeviceModel.deleteOthersForUser(userId, sessionId, db);
    await audit({ actorId: userId, action: 'user.password_changed', entity: 'user', entityId: userId, ip }, db);
  });
};

module.exports = { register, login, forgotPassword, resetPassword, changePassword, hashPassword, APPS };
