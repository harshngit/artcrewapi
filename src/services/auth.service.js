const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const appleSignin = require('apple-signin-auth');

const env = require('../config/env');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const tokens = require('../utils/tokens');
const { sendOtpSms, sendOtpEmail } = require('../utils/notifier');
const UserModel = require('../models/user.model');
const OtpModel = require('../models/otp.model');
const SessionModel = require('../models/session.model');
const DeviceModel = require('../models/device.model');

// Which roles may sign in through which app. A new OTP/social signup gets the first role listed.
const APP_ROLES = {
  customer: ['customer'],
  vendor: ['vendor_owner', 'vendor_member'],
  admin: ['admin', 'support', 'finance'],
};

const APP_LABEL = { customer: 'customer', vendor: 'vendor', admin: 'admin' };

const assertCanUseApp = (user, app) => {
  if (user.status === 'blocked') throw new AppError(403, 'Your account has been blocked. Please contact support.');
  if (!APP_ROLES[app].includes(user.role)) {
    throw new AppError(
      403,
      `This account is registered as a ${user.role.replace('_', ' ')} and cannot sign in to the ${APP_LABEL[app]} app`
    );
  }
};

// ─────────────────────────── Sessions ───────────────────────────

// Creates a session (+ optional FCM device) and returns the token pair.
const issueSession = async (user, { app, platform, deviceName, fcmToken, userAgent, ip }) => {
  const refreshToken = tokens.generateRefreshToken();

  const session = await withTransaction(async (db) => {
    const s = await SessionModel.create(
      {
        userId: user.id,
        refreshTokenHash: tokens.hashToken(refreshToken),
        app,
        platform,
        deviceName,
        userAgent,
        ip,
        expiresAt: tokens.refreshTokenExpiry(),
      },
      db
    );
    if (fcmToken && platform) {
      await DeviceModel.upsert({ userId: user.id, sessionId: s.id, fcmToken, platform, app, deviceName }, db);
    }
    await UserModel.update(user.id, { last_login_at: new Date() }, db);
    return s;
  });

  return {
    access_token: tokens.signAccessToken({ userId: user.id, role: user.role, sessionId: session.id }),
    refresh_token: refreshToken,
    token_type: 'Bearer',
    expires_in: tokens.accessTokenTtlSeconds(),
  };
};

const refresh = async (refreshToken) => {
  const hash = tokens.hashToken(refreshToken);
  const session = await SessionModel.findByRefreshHash(hash);

  if (!session) {
    // A rotated-out token being replayed means it was probably stolen: kill that session.
    const reused = await SessionModel.findByPreviousHash(hash);
    if (reused) await SessionModel.revoke(reused.id);
    throw new AppError(401, 'Invalid refresh token — please log in again');
  }
  if (session.revoked_at || new Date(session.expires_at) <= new Date()) {
    throw new AppError(401, 'Session expired — please log in again');
  }

  const user = await UserModel.findById(session.user_id);
  if (!user) throw new AppError(401, 'Account no longer exists');
  if (user.status === 'blocked') throw new AppError(403, 'Your account has been blocked. Please contact support.');

  const newRefreshToken = tokens.generateRefreshToken();
  const rotated = await SessionModel.rotate(session.id, hash, tokens.hashToken(newRefreshToken), tokens.refreshTokenExpiry());
  if (!rotated) throw new AppError(401, 'Refresh token already used — please retry with the latest token');

  return {
    access_token: tokens.signAccessToken({ userId: user.id, role: user.role, sessionId: session.id }),
    refresh_token: newRefreshToken,
    token_type: 'Bearer',
    expires_in: tokens.accessTokenTtlSeconds(),
  };
};

const logout = async ({ userId, sessionId, allDevices }) => {
  await withTransaction(async (db) => {
    if (allDevices) {
      await SessionModel.revokeAllForUser(userId, db);
      await DeviceModel.deleteAllForUser(userId, db);
    } else {
      await SessionModel.revoke(sessionId, db);
      await DeviceModel.deleteBySession(sessionId, db);
    }
  });
};

// ─────────────────────────── OTP ───────────────────────────

const hashOtp = (identifier, otp) => crypto.createHmac('sha256', env.otp.secret).update(`${identifier}:${otp}`).digest('hex');

const sendOtp = async ({ identifier, channel, ip }) => {
  const stats = await OtpModel.recentStats(identifier);

  if (stats.last_sent_at) {
    const elapsed = (Date.now() - new Date(stats.last_sent_at).getTime()) / 1000;
    if (elapsed < env.otp.resendSeconds) {
      const retryAfter = Math.ceil(env.otp.resendSeconds - elapsed);
      throw new AppError(429, `Please wait ${retryAfter}s before requesting another OTP`, { retry_after: retryAfter });
    }
  }
  if (stats.sent_last_hour >= env.otp.maxPerHour) {
    throw new AppError(429, 'Too many OTP requests. Please try again in an hour.', { retry_after: 3600 });
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const expiresAt = new Date(Date.now() + env.otp.expiryMinutes * 60 * 1000);
  await OtpModel.create({ identifier, channel, otpHash: hashOtp(identifier, otp), expiresAt, ip });

  if (channel === 'sms') await sendOtpSms(identifier, otp);
  else await sendOtpEmail(identifier, otp);

  return {
    channel,
    expires_in: env.otp.expiryMinutes * 60,
    resend_after: env.otp.resendSeconds,
    ...(env.otp.devMode ? { dev_otp: otp } : {}),
  };
};

// Checks the OTP; throws on any failure, returns nothing on success.
const verifyOtp = async (identifier, otp) => {
  const record = await OtpModel.findLatestActive(identifier);
  if (!record) throw new AppError(400, 'OTP expired or not requested. Please request a new one.');

  if (record.attempts >= env.otp.maxAttempts) {
    throw new AppError(429, 'Too many wrong attempts. Please request a new OTP.');
  }

  const expected = Buffer.from(record.otp_hash, 'hex');
  const actual = Buffer.from(hashOtp(identifier, otp), 'hex');
  if (!crypto.timingSafeEqual(expected, actual)) {
    const attempts = await OtpModel.incrementAttempts(record.id);
    const attemptsLeft = Math.max(env.otp.maxAttempts - attempts, 0);
    throw new AppError(400, 'Invalid OTP', { attempts_left: attemptsLeft });
  }

  if (!(await OtpModel.consume(record.id))) {
    throw new AppError(400, 'OTP already used. Please request a new one.');
  }
};

// Verify OTP, then log the user in — creating the account on first login (signup).
const loginWithOtp = async ({ phone, email, otp, app, name, language, cityId, device }) => {
  const identifier = phone || email;
  await verifyOtp(identifier, otp);

  const column = phone ? 'phone' : 'email';
  let user = await UserModel.findBy(column, identifier);
  let isNewUser = false;

  if (!user) {
    if (app === 'admin') throw new AppError(403, 'Admin accounts must be created by an administrator');
    user = await UserModel.create({
      [column]: identifier,
      name: name || null,
      role: APP_ROLES[app][0],
      language: language || undefined,
      city_id: cityId || undefined,
      is_phone_verified: !!phone,
      is_email_verified: !!email,
      auth_provider: phone ? 'phone' : 'email',
    });
    isNewUser = true;
  } else {
    const verifiedFlag = phone ? 'is_phone_verified' : 'is_email_verified';
    if (!user[verifiedFlag]) user = await UserModel.update(user.id, { [verifiedFlag]: true });
  }

  assertCanUseApp(user, app);
  const tokenPair = await issueSession(user, { app, ...device });
  return { user, tokens: tokenPair, is_new_user: isNewUser };
};

// ─────────────────────────── Social (Google / Apple) ───────────────────────────

let googleClient = null;

const verifySocialToken = async (provider, idToken) => {
  if (provider === 'google') {
    if (!env.google.clientIds.length) throw new AppError(501, 'Google login is not configured');
    googleClient = googleClient || new OAuth2Client();
    try {
      const ticket = await googleClient.verifyIdToken({ idToken, audience: env.google.clientIds });
      const p = ticket.getPayload();
      return { providerId: p.sub, email: p.email_verified ? p.email : null, name: p.name, picture: p.picture };
    } catch {
      throw new AppError(401, 'Invalid Google token');
    }
  }

  if (!env.apple.clientIds.length) throw new AppError(501, 'Apple login is not configured');
  try {
    const p = await appleSignin.verifyIdToken(idToken, { audience: env.apple.clientIds });
    const emailVerified = p.email_verified === true || p.email_verified === 'true';
    return { providerId: p.sub, email: emailVerified ? p.email : null, name: null, picture: null };
  } catch {
    throw new AppError(401, 'Invalid Apple token');
  }
};

const loginWithSocial = async ({ provider, idToken, app, name, language, cityId, device }) => {
  if (app === 'admin') throw new AppError(403, 'Admin panel does not support social login');

  const profile = await verifySocialToken(provider, idToken);
  const idColumn = provider === 'google' ? 'google_id' : 'apple_id';
  const email = profile.email ? profile.email.toLowerCase() : null;

  let user = await UserModel.findBy(idColumn, profile.providerId);
  let isNewUser = false;

  if (!user && email) {
    // Same verified email already registered via OTP/other provider → link instead of duplicating.
    const existing = await UserModel.findBy('email', email);
    if (existing) {
      assertCanUseApp(existing, app);
      user = await UserModel.update(existing.id, { [idColumn]: profile.providerId, is_email_verified: true });
    }
  }

  if (!user) {
    user = await UserModel.create({
      [idColumn]: profile.providerId,
      email: email || undefined,
      name: name || profile.name || null,
      profile_image: profile.picture || undefined,
      role: APP_ROLES[app][0],
      language: language || undefined,
      city_id: cityId || undefined,
      is_email_verified: !!email,
      auth_provider: provider,
    });
    isNewUser = true;
  }

  assertCanUseApp(user, app);
  const tokenPair = await issueSession(user, { app, ...device });
  return { user, tokens: tokenPair, is_new_user: isNewUser };
};

module.exports = {
  APP_ROLES,
  issueSession,
  refresh,
  logout,
  sendOtp,
  loginWithOtp,
  loginWithSocial,
  assertCanUseApp,
};
