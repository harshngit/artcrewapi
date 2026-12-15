const { rateLimit } = require('express-rate-limit');

const handler = (req, res) =>
  res.status(429).json({ success: false, message: 'Too many requests — please try again later' });

// Per-IP limits. Per-number OTP limits (cooldown, hourly cap) are enforced in auth.service.
const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, handler });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, handler });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false, handler });

module.exports = { otpLimiter, loginLimiter, apiLimiter };
