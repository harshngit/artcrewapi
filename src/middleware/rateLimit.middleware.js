const { rateLimit } = require('express-rate-limit');
const env = require('../config/env');

const handler = (req, res) =>
  res.status(429).json({ success: false, message: 'Too many requests — please try again later', code: 'RATE_LIMITED' });

// Per-IP limits. Per-identifier limits (OTP / reset-code cooldown and hourly cap) are enforced in the services.
// Skipped under NODE_ENV=test so the suite can make many calls from one IP; the per-identifier limits stay on.
const limiter = (windowMs, limit) =>
  rateLimit({ windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, handler, skip: () => env.isTest });

const otpLimiter = limiter(15 * 60 * 1000, 20);
const loginLimiter = limiter(15 * 60 * 1000, 10);
const registerLimiter = limiter(60 * 60 * 1000, 10);
const passwordLimiter = limiter(15 * 60 * 1000, 10);
const apiLimiter = limiter(60 * 1000, 300);
// Public, no-account writes (family votes on a shared shortlist).
const publicWriteLimiter = limiter(15 * 60 * 1000, 60);

module.exports = { otpLimiter, loginLimiter, registerLimiter, passwordLimiter, apiLimiter, publicWriteLimiter };
