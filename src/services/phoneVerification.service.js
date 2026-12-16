// Phone verification by SMS OTP (sign-up, and adding a phone later).
//   POST /auth/otp/send   → 6-digit code by SMS
//   POST /auth/otp/verify → short-lived verification_token (JWT) proving the phone was verified
//   POST /auth/register / POST /me/phone take that token instead of trusting the phone in the body.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const env = require('../config/env');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { sendOtpSms } = require('../utils/notifier');
const OtpModel = require('../models/otp.model');
const UserModel = require('../models/user.model');

const PURPOSE = 'verify_phone';
const TOKEN_AUDIENCE = 'artcrew:phone-verification';
const TOKEN_TTL_SECONDS = 15 * 60;

const hashCode = (phone, code) => crypto.createHmac('sha256', env.otp.secret).update(`${PURPOSE}:${phone}:${code}`).digest('hex');

const phoneTaken = () => new AppError(409, 'This phone number is already registered', { code: 'PHONE_TAKEN' });

// The phone must not belong to another live account. `userId` (optional) is the signed-in caller,
// who may re-verify their own number.
const assertPhoneFree = async (phone, userId = null) => {
  const owner = await UserModel.findBy('phone', phone);
  if (owner && owner.id !== userId) throw phoneTaken();
};

// Codes can go out when an SMS provider is configured, or in development (returned as dev_otp).
const canSendCodes = () => env.sms.configured || env.otp.devMode;

const sendCode = async ({ phone, userId = null, ip }) => {
  if (!canSendCodes()) {
    throw new AppError(503, 'Phone verification is not available yet', { code: 'SMS_NOT_CONFIGURED' });
  }
  await assertPhoneFree(phone, userId);

  const stats = await OtpModel.recentStats(phone, PURPOSE);
  if (stats.last_sent_at) {
    const elapsed = (Date.now() - new Date(stats.last_sent_at).getTime()) / 1000;
    if (elapsed < env.otp.resendSeconds) {
      const retryAfter = Math.ceil(env.otp.resendSeconds - elapsed);
      throw new AppError(429, `Please wait ${retryAfter}s before requesting another code`, {
        code: 'RATE_LIMITED',
        retry_after: retryAfter,
      });
    }
  }
  if (stats.sent_last_hour >= env.otp.maxPerHour) {
    throw new AppError(429, 'Too many codes requested. Please try again in an hour.', { code: 'RATE_LIMITED', retry_after: 3600 });
  }

  const code = crypto.randomInt(100000, 1000000).toString();
  await OtpModel.create({
    identifier: phone,
    channel: 'sms',
    purpose: PURPOSE,
    otpHash: hashCode(phone, code),
    expiresAt: new Date(Date.now() + env.otp.expiryMinutes * 60 * 1000),
    ip,
  });

  try {
    await sendOtpSms(phone, code);
  } catch (err) {
    logger.error('[otp] SMS delivery failed:', err.message);
    throw new AppError(502, 'Could not send the SMS. Please try again in a moment.', { code: 'SMS_FAILED' });
  }

  return {
    expires_in: env.otp.expiryMinutes * 60,
    resend_after: env.otp.resendSeconds,
    ...(env.otp.devMode ? { dev_otp: code } : {}),
  };
};

const signToken = (phone) =>
  jwt.sign({ purpose: PURPOSE }, env.otp.secret, { subject: phone, audience: TOKEN_AUDIENCE, expiresIn: TOKEN_TTL_SECONDS });

const verifyCode = async ({ phone, code }) => {
  const record = await OtpModel.findLatestActive(phone, PURPOSE);
  if (!record) throw new AppError(400, 'This code has expired. Request a new one.', { code: 'OTP_EXPIRED' });
  if (record.attempts >= env.otp.maxAttempts) {
    throw new AppError(429, 'Too many wrong attempts. Request a new code.', { code: 'OTP_TOO_MANY_ATTEMPTS' });
  }

  const expected = Buffer.from(record.otp_hash, 'hex');
  const actual = Buffer.from(hashCode(phone, code), 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    const attempts = await OtpModel.incrementAttempts(record.id);
    throw new AppError(400, 'Incorrect code', { code: 'OTP_INVALID', attempts_left: Math.max(env.otp.maxAttempts - attempts, 0) });
  }
  if (!(await OtpModel.consume(record.id))) {
    throw new AppError(400, 'This code has already been used. Request a new one.', { code: 'OTP_EXPIRED' });
  }

  return { verification_token: signToken(phone), expires_in: TOKEN_TTL_SECONDS };
};

// Throws unless `token` proves that `phone` (E.164) was verified in the last 15 minutes.
const assertVerified = (token, phone) => {
  const invalid = () =>
    new AppError(400, 'Phone verification expired or does not match this number. Verify the phone again.', {
      code: 'INVALID_VERIFICATION_TOKEN',
    });
  let payload;
  try {
    payload = jwt.verify(token, env.otp.secret, { audience: TOKEN_AUDIENCE });
  } catch {
    throw invalid();
  }
  if (payload.purpose !== PURPOSE || payload.sub !== phone) throw invalid();
};

module.exports = { canSendCodes, sendCode, verifyCode, assertVerified, assertPhoneFree, signToken, PURPOSE, TOKEN_TTL_SECONDS };
