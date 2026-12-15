const { body } = require('express-validator');
const { normalizePhone, normalizeEmail } = require('../utils/identifier');

const PLATFORMS = ['android', 'ios', 'web'];
const LANGUAGES = ['en', 'hi', 'pa'];

// Exactly one of phone / email, normalised in place.
const phoneOrEmail = [
  body().custom((b) => {
    const hasPhone = b.phone !== undefined && b.phone !== '';
    const hasEmail = b.email !== undefined && b.email !== '';
    if (hasPhone === hasEmail) throw new Error('Provide either phone or email');
    return true;
  }),
  body('phone')
    .optional({ values: 'falsy' })
    .custom((v) => !!normalizePhone(v)).withMessage('Invalid phone number')
    .customSanitizer(normalizePhone),
  body('email')
    .optional({ values: 'falsy' })
    .isEmail().withMessage('Invalid email address')
    .customSanitizer(normalizeEmail),
];

// Optional device info sent at login so the session and push token are registered together.
const deviceFields = [
  body('platform').optional().isIn(PLATFORMS).withMessage(`platform must be one of ${PLATFORMS.join(', ')}`),
  body('device_name').optional().isString().isLength({ max: 120 }),
  body('fcm_token').optional().isString().isLength({ min: 10, max: 4096 }),
];

const signupProfileFields = [
  body('name').optional().isString().trim().isLength({ min: 1, max: 120 }),
  body('language').optional().isIn(LANGUAGES).withMessage(`language must be one of ${LANGUAGES.join(', ')}`),
  body('city_id').optional().isUUID().withMessage('city_id must be a UUID'),
];

const sendOtp = [...phoneOrEmail];

const verifyOtp = [
  ...phoneOrEmail,
  body('otp').isString().trim().matches(/^\d{6}$/).withMessage('OTP must be 6 digits'),
  body('app').isIn(['customer', 'vendor']).withMessage("app must be 'customer' or 'vendor'"),
  ...signupProfileFields,
  ...deviceFields,
];

const social = [
  body('provider').isIn(['google', 'apple']).withMessage("provider must be 'google' or 'apple'"),
  body('id_token').isString().notEmpty().withMessage('id_token is required'),
  body('app').isIn(['customer', 'vendor']).withMessage("app must be 'customer' or 'vendor'"),
  ...signupProfileFields,
  ...deviceFields,
];

const refresh = [body('refresh_token').isString().notEmpty().withMessage('refresh_token is required')];

const logout = [body('all_devices').optional().isBoolean().toBoolean()];

const adminLogin = [
  body('email').isEmail().withMessage('Valid email is required').customSanitizer(normalizeEmail),
  body('password').isString().notEmpty().withMessage('Password is required'),
  ...deviceFields,
];

module.exports = { sendOtp, verifyOtp, social, refresh, logout, adminLogin, PLATFORMS, LANGUAGES };
