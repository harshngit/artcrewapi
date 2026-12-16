const { OAuth2Client } = require('google-auth-library');

const env = require('../config/env');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const tokens = require('../utils/tokens');
const { publicUser, publicPartner } = require('../utils/serializers');
const UserModel = require('../models/user.model');
const PartnerModel = require('../models/partner.model');
const SessionModel = require('../models/session.model');
const DeviceModel = require('../models/device.model');

// Which roles may sign in through which app (admin login uses the 'admin' entry).
const APP_ROLES = {
  customer: ['customer'],
  vendor: ['vendor_owner', 'vendor_member'],
  admin: ['admin', 'support', 'finance'],
};

// Roles that may sign in to the mobile apps (password or Google) → the sessions.app value for each.
// Derived from the role, never from the request.
const SESSION_APP_BY_ROLE = {
  customer: 'customer',
  vendor_owner: 'vendor',
};

const APP_LABEL = { customer: 'customer', vendor: 'vendor', admin: 'admin' };

const blocked = () => new AppError(403, 'Your account has been blocked. Please contact support.', { code: 'ACCOUNT_BLOCKED' });

const assertCanUseApp = (user, app) => {
  if (user.status === 'blocked') throw blocked();
  if (!APP_ROLES[app].includes(user.role)) {
    throw new AppError(
      403,
      `This account is registered as a ${user.role.replace('_', ' ')} and cannot sign in to the ${APP_LABEL[app]} app`
    );
  }
};

const partnerFor = async (user, db) => (user.role === 'vendor_owner' ? publicPartner(await PartnerModel.findByUserId(user.id, db)) : null);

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
  if (user.status === 'blocked') throw blocked();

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

// ─────────────────────────── Google ───────────────────────────

let googleClient = null;

// Verifies a Google ID token from the app's Google Sign-In SDK against our OAuth client IDs.
const verifyGoogleToken = async (idToken) => {
  googleClient = googleClient || new OAuth2Client();
  try {
    const ticket = await googleClient.verifyIdToken({ idToken, audience: env.google.clientIds });
    const p = ticket.getPayload();
    return { sub: p.sub, email: p.email_verified ? String(p.email).toLowerCase() : null, name: p.name || null, picture: p.picture || null };
  } catch {
    throw new AppError(401, 'Google sign-in failed. Please try again.', { code: 'INVALID_GOOGLE_TOKEN' });
  }
};

// Logs in, or creates the account on first use. `role` / `partner_type` only matter for a new account.
// The phone is not verified here: the app must verify it (POST /auth/otp/* + POST /me/phone) before the first booking.
const loginWithGoogle = async ({ idToken, role = 'customer', partnerType, device = {} }) => {
  if (!env.google.clientIds.length) {
    throw new AppError(501, 'Google sign-in is not configured on the server', { code: 'GOOGLE_NOT_CONFIGURED' });
  }
  const profile = await verifyGoogleToken(idToken);
  if (!profile.email) {
    throw new AppError(400, 'Your Google account has no verified email address', { code: 'GOOGLE_EMAIL_UNVERIFIED' });
  }

  let user = await UserModel.findBy('google_id', profile.sub);
  let isNewUser = false;

  if (!user) {
    // Same email already registered (password sign-up) → link Google to it instead of creating a duplicate.
    const existing = await UserModel.findBy('email', profile.email);
    if (existing) {
      if (!SESSION_APP_BY_ROLE[existing.role]) {
        throw new AppError(403, 'This account cannot use Google sign-in', { code: 'FORBIDDEN' });
      }
      user = await UserModel.update(existing.id, { google_id: profile.sub, is_email_verified: true });
    }
  }

  if (!user) {
    const isPartner = role === 'partner';
    user = await withTransaction(async (db) => {
      const created = await UserModel.create(
        {
          name: profile.name,
          email: profile.email,
          google_id: profile.sub,
          profile_image: profile.picture || undefined,
          role: isPartner ? 'vendor_owner' : 'customer',
          auth_provider: 'google',
          is_email_verified: true,
        },
        db
      );
      const partner = isPartner
        ? await PartnerModel.create({ userId: created.id, type: partnerType, displayName: profile.name }, db)
        : null;
      await audit(
        {
          actorId: created.id,
          action: 'auth.registered',
          entity: 'user',
          entityId: created.id,
          meta: { provider: 'google', role: created.role, ...(partner ? { partner_id: partner.id, partner_type: partner.type } : {}) },
          ip: device.ip,
        },
        db
      );
      return created;
    });
    isNewUser = true;
  }

  const app = SESSION_APP_BY_ROLE[user.role];
  if (!app) throw new AppError(403, 'This account cannot use Google sign-in', { code: 'FORBIDDEN' });
  if (user.status === 'blocked') throw blocked();

  const tokenPair = await issueSession(user, { app, ...device });
  const fresh = await UserModel.findById(user.id);
  return { user: publicUser(fresh), partner: await partnerFor(fresh), tokens: tokenPair, is_new_user: isNewUser };
};

module.exports = {
  APP_ROLES,
  SESSION_APP_BY_ROLE,
  issueSession,
  refresh,
  logout,
  loginWithGoogle,
  assertCanUseApp,
  partnerFor,
};
