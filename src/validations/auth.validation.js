const { body } = require('express-validator');
const isEmail = require('validator/lib/isEmail');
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
    .custom((v) => !!normalizePhone(v))
    .withMessage('Invalid phone number')
    .customSanitizer(normalizePhone),
  body('email').optional({ values: 'falsy' }).isEmail().withMessage('Invalid email address').customSanitizer(normalizeEmail),
];

// Optional device info sent at login so the session and push token are registered together.
const deviceFields = [
  body('platform')
    .optional()
    .isIn(PLATFORMS)
    .withMessage(`platform must be one of ${PLATFORMS.join(', ')}`),
  body('device_name').optional().isString().isLength({ max: 120 }),
  body('fcm_token').optional().isString().isLength({ min: 10, max: 4096 }),
];

const signupProfileFields = [
  body('name').optional().isString().trim().isLength({ min: 1, max: 120 }),
  body('language')
    .optional()
    .isIn(LANGUAGES)
    .withMessage(`language must be one of ${LANGUAGES.join(', ')}`),
  body('city_id').optional().isUUID().withMessage('city_id must be a UUID'),
];

const sendOtp = [...phoneOrEmail];

const verifyOtp = [
  ...phoneOrEmail,
  body('otp')
    .isString()
    .trim()
    .matches(/^\d{6}$/)
    .withMessage('OTP must be 6 digits'),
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

// ─────────────────────────── M1 password auth ───────────────────────────

const PARTNER_TYPES = ['studio', 'freelancer', 'creator'];

// 8–64 chars, at least one letter and one number. Shared by register / reset / change password.
const passwordRule = (field) =>
  body(field)
    .isString()
    .withMessage('Password is required')
    .bail()
    .isLength({ min: 8, max: 64 })
    .withMessage('Password must be 8–64 characters')
    .matches(/[A-Za-z]/)
    .withMessage('Password must contain a letter')
    .matches(/\d/)
    .withMessage('Password must contain a number');

const confirmRule = (field, of) =>
  body(field)
    .custom((v, { req }) => v === req.body[of])
    .withMessage('Passwords do not match');

// `identifier` = email or phone. Normalised in place; sets req.body.identifier_type to 'email' | 'phone'.
const identifierRule = body('identifier')
  .isString()
  .withMessage('Enter your email or phone number')
  .bail()
  .trim()
  .notEmpty()
  .withMessage('Enter your email or phone number')
  .bail()
  .custom((v, { req }) => {
    if (v.includes('@') ? !isEmail(v) : !normalizePhone(v)) throw new Error('Enter a valid email or phone number');
    req.body.identifier_type = v.includes('@') ? 'email' : 'phone';
    return true;
  })
  // A sanitizer (not the custom validator) must rewrite the value: express-validator writes the chain's value back.
  .customSanitizer((v) => (v.includes('@') ? normalizeEmail(v) : normalizePhone(v)));

const register = [
  body('name')
    .isString()
    .withMessage('Name is required')
    .bail()
    .trim()
    .isLength({ min: 2, max: 80 })
    .withMessage('Name must be 2–80 characters'),
  body('email')
    .isString()
    .withMessage('Email is required')
    .bail()
    .trim()
    .isEmail()
    .withMessage('Invalid email address')
    .customSanitizer(normalizeEmail),
  body('phone')
    .exists({ values: 'falsy' })
    .withMessage('Phone number is required')
    .bail()
    .custom((v) => !!normalizePhone(v))
    .withMessage('Invalid phone number')
    .customSanitizer(normalizePhone),
  passwordRule('password'),
  confirmRule('confirm_password', 'password'),
  body('role').isIn(['customer', 'partner']).withMessage("role must be 'customer' or 'partner'"),
  body('partner_type')
    .if(body('role').equals('partner'))
    .exists({ values: 'falsy' })
    .withMessage('partner_type is required for partners')
    .bail()
    .isIn(PARTNER_TYPES)
    .withMessage(`partner_type must be one of ${PARTNER_TYPES.join(', ')}`),
  ...deviceFields,
];

const login = [
  identifierRule,
  body('password').isString().notEmpty().withMessage('Password is required'),
  body('app').isIn(['customer', 'partner']).withMessage("app must be 'customer' or 'partner'"),
  ...deviceFields,
];

const forgotPassword = [identifierRule];

const resetPassword = [
  identifierRule,
  body('code')
    .isString()
    .trim()
    .matches(/^\d{6}$/)
    .withMessage('Code must be 6 digits'),
  passwordRule('new_password'),
  confirmRule('confirm_password', 'new_password'),
];

module.exports = {
  sendOtp,
  verifyOtp,
  social,
  refresh,
  logout,
  adminLogin,
  register,
  login,
  forgotPassword,
  resetPassword,
  passwordRule,
  confirmRule,
  PLATFORMS,
  LANGUAGES,
  PARTNER_TYPES,
};
