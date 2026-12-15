const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

// Access token: short-lived JWT. `sid` ties it to a session so logout takes effect immediately.
const signAccessToken = ({ userId, role, sessionId }) =>
  jwt.sign({ sub: userId, role, sid: sessionId }, env.jwt.secret, { expiresIn: env.jwt.expiresIn });

const verifyAccessToken = (token) => jwt.verify(token, env.jwt.secret);

// Seconds until the access token expires — returned to clients as `expires_in`.
// JWT_EXPIRES_IN accepts '15m'/'1h'/seconds, so let jsonwebtoken resolve it once.
let ttlSeconds = null;
const accessTokenTtlSeconds = () => {
  if (ttlSeconds === null) {
    const decoded = jwt.decode(signAccessToken({ userId: 'x', role: 'x', sessionId: 'x' }));
    ttlSeconds = decoded.exp - decoded.iat;
  }
  return ttlSeconds;
};

// Refresh token: opaque random string; only its SHA-256 is stored (sessions.refresh_token_hash).
const generateRefreshToken = () => crypto.randomBytes(48).toString('base64url');

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const refreshTokenExpiry = () => new Date(Date.now() + env.jwt.refreshTtlDays * 24 * 60 * 60 * 1000);

module.exports = {
  signAccessToken,
  verifyAccessToken,
  accessTokenTtlSeconds,
  generateRefreshToken,
  hashToken,
  refreshTokenExpiry,
};
