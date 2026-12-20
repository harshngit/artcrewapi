const { body } = require('express-validator');
const isEmail = require('validator/lib/isEmail');
const { normalizePhone, normalizeEmail } = require('../utils/identifier');

const PLATFORMS = ['android', 'ios', 'web'];
const LANGUAGES = ['en', 'hi', 'pa'];

// Required mobile number, normalised in place to E.164 (+91 assumed for 10 digits).
const phoneRule = (field = 'phone') =>
  body(field)
    .exists({ values: 'falsy' })
    .withMessage('Phone number is required')
    .bail()
    .custom((v) => !!normalizePhone(v))
    .withMessage('Invalid phone number')
    .customSanitizer(normalizePhone);

// Optional device info sent at login so the session and push token are registered together.
const deviceFields = [
  body('platform')
    .optional()
    .isIn(PLATFORMS)
    .withMessage(`platform must be one of ${PLATFORMS.join(', ')}`),
  body('device_name').optional().isString().isLength({ max: 120 }),
  body('fcm_token').optional().isString().isLength({ min: 10, max: 4096 }),
];

const codeRule = (field) =>
  body(field)
    .isString()
    .withMessage('Enter the 6-digit code')
    .bail()
    .trim()
    .matches(/^\d{6}$/)
    .withMessage('Enter the 6-digit code');

const sendOtp = [phoneRule()];

const verifyOtp = [phoneRule(), codeRule('code')];

const verificationTokenRule = body('verification_token').optional().isString().withMessage('verification_token must be a string');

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
  phoneRule(),
  verificationTokenRule,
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

// POST /auth/google. role / partner_type only apply when the Google account is new here.
const google = [
  body('id_token').isString().withMessage('id_token is required').bail().notEmpty().withMessage('id_token is required'),
  body('role').optional().isIn(['customer', 'partner']).withMessage("role must be 'customer' or 'partner'"),
  body('partner_type')
    .if(body('role').equals('partner'))
    .exists({ values: 'falsy' })
    .withMessage('partner_type is required for partners')
    .bail()
    .isIn(PARTNER_TYPES)
    .withMessage(`partner_type must be one of ${PARTNER_TYPES.join(', ')}`),
  ...deviceFields,
];

// POST /auth/apple. name: Apple shares it with the app only on the first sign-in.
const apple = [
  body('identity_token').isString().withMessage('identity_token is required').bail().notEmpty().withMessage('identity_token is required'),
  body('nonce').optional({ values: 'null' }).isString().isLength({ max: 200 }),
  body('name').optional({ values: 'null' }).isString().trim().isLength({ max: 120 }).withMessage('name: at most 120 characters'),
  ...google.slice(1),
];

// POST /me/phone: set / change the phone after verifying it with the OTP endpoints.
const setPhone = [
  phoneRule(),
  body('verification_token')
    .isString()
    .withMessage('verification_token is required')
    .bail()
    .notEmpty()
    .withMessage('verification_token is required'),
];

const login = [
  identifierRule,
  body('password').isString().notEmpty().withMessage('Password is required'),
  // `app` (deprecated) is accepted but not validated or used: routing is by user.role.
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
  google,
  apple,
  setPhone,
  refresh,
  logout,
  adminLogin,
  register,
  login,
  forgotPassword,
  resetPassword,
  passwordRule,
  confirmRule,
  phoneRule,
  PLATFORMS,
  LANGUAGES,
  PARTNER_TYPES,
};
