// Verifies "Sign in with Apple" identity tokens (JWT, RS256) against Apple's public keys.
// Audience = APPLE_CLIENT_IDS (the iOS Bundle ID, plus a Services ID if web / Android use Apple sign-in).
const crypto = require('crypto');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const KEYS_URL = 'https://appleid.apple.com/auth/keys';
const ISSUER = 'https://appleid.apple.com';
const CACHE_MS = 60 * 60 * 1000;
const REFETCH_MIN_MS = 60 * 1000; // an unknown key id triggers a refetch at most once a minute

let cache = { keys: [], at: 0 };

const invalid = () => new AppError(401, 'Apple sign-in failed. Please try again.', { code: 'INVALID_APPLE_TOKEN' });

// Exposed on an object so tests can replace the network call.
const api = {
  fetchKeys: async () => (await axios.get(KEYS_URL, { timeout: 5000 })).data.keys,
};

const keyFor = async (kid) => {
  const age = Date.now() - cache.at;
  const known = cache.keys.find((k) => k.kid === kid);
  if (age > CACHE_MS || (!known && age > REFETCH_MIN_MS)) cache = { keys: await api.fetchKeys(), at: Date.now() };
  const jwk = cache.keys.find((k) => k.kid === kid);
  if (!jwk) throw invalid();
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
};

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// → { sub, email (lower-case or null), isPrivateEmail }. `nonce`: the raw nonce whose SHA-256 the app gave Apple.
const verify = async (identityToken, { nonce } = {}) => {
  const decoded = jwt.decode(identityToken, { complete: true });
  if (!decoded?.header?.kid) throw invalid();
  let payload;
  try {
    const key = await keyFor(decoded.header.kid);
    payload = jwt.verify(identityToken, key, { algorithms: ['RS256'], issuer: ISSUER, audience: env.apple.clientIds });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw invalid();
  }
  if (nonce && payload.nonce !== sha256(nonce) && payload.nonce !== nonce) throw invalid();
  const verified = payload.email_verified === true || payload.email_verified === 'true';
  return {
    sub: payload.sub,
    email: payload.email && verified ? String(payload.email).toLowerCase() : null,
    isPrivateEmail: payload.is_private_email === true || payload.is_private_email === 'true',
  };
};

const resetCache = () => {
  cache = { keys: [], at: 0 };
};

module.exports = { api, verify, resetCache, ISSUER };
