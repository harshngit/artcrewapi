const { body, param } = require('express-validator');
const { normalizeEmail, normalizePhone } = require('../utils/identifier');
const { PLATFORMS, LANGUAGES, passwordRule, confirmRule } = require('./auth.validation');

const ROLES = ['customer', 'vendor_owner', 'vendor_member', 'admin', 'support', 'finance'];
const STAFF_ROLES = ['admin', 'support', 'finance'];

const idParam = (name = 'id') => param(name).isUUID().withMessage(`${name} must be a UUID`);

const nullableUrl = (field) => body(field).optional({ values: 'null' }).isURL().withMessage(`${field} must be a URL`);

// ── /me ──
const updateMe = [
  body('name').optional().isString().trim().isLength({ min: 1, max: 120 }),
  body('email').optional().isEmail().withMessage('Invalid email address').customSanitizer(normalizeEmail),
  nullableUrl('profile_image'),
  body('language')
    .optional()
    .isIn(LANGUAGES)
    .withMessage(`language must be one of ${LANGUAGES.join(', ')}`),
  body('city_id').optional({ values: 'null' }).isUUID().withMessage('city_id must be a UUID'),
  body('area').optional({ values: 'null' }).isString().trim().isLength({ min: 2, max: 120 }).withMessage('area must be 2–120 characters'),
  body('phone').not().exists().withMessage('Use POST /me/phone to change the phone number'),
  body('role').not().exists().withMessage('Role cannot be changed'),
];

const changePassword = [
  body('current_password').isString().notEmpty().withMessage('current_password is required'),
  passwordRule('new_password'),
  confirmRule('confirm_password', 'new_password'),
];

const deleteMe = [body('reason').optional().isString().isLength({ max: 500 })];

// ── /me/addresses ──
const addressFields = (isCreate) => [
  (isCreate ? body('line1') : body('line1').optional()).isString().trim().isLength({ min: 1, max: 255 }).withMessage('line1 is required'),
  body('label').optional({ values: 'null' }).isString().isLength({ max: 50 }),
  body('line2').optional({ values: 'null' }).isString().isLength({ max: 255 }),
  body('landmark').optional({ values: 'null' }).isString().isLength({ max: 150 }),
  body('area').optional({ values: 'null' }).isString().isLength({ max: 120 }),
  body('city_id').optional({ values: 'null' }).isUUID().withMessage('city_id must be a UUID'),
  body('city_name').optional({ values: 'null' }).isString().isLength({ max: 100 }),
  body('state').optional({ values: 'null' }).isString().isLength({ max: 100 }),
  body('pincode')
    .optional({ values: 'null' })
    .matches(/^\d{6}$/)
    .withMessage('pincode must be 6 digits'),
  body('lat').optional({ values: 'null' }).isFloat({ min: -90, max: 90 }).toFloat(),
  body('lng').optional({ values: 'null' }).isFloat({ min: -180, max: 180 }).toFloat(),
  body('is_default').optional().isBoolean().toBoolean(),
];
const createAddress = addressFields(true);
const updateAddress = [idParam(), ...addressFields(false)];
const addressId = [idParam()];

// ── /me/preferences ──
const updatePreferences = [
  body('categories').optional().isArray({ max: 50 }).withMessage('categories must be an array'),
  body('styles').optional().isArray({ max: 50 }).withMessage('styles must be an array'),
  body('budget_min').optional({ values: 'null' }).isFloat({ min: 0 }).toFloat(),
  body('budget_max').optional({ values: 'null' }).isFloat({ min: 0 }).toFloat(),
  body().custom((b) => {
    if (b.budget_min != null && b.budget_max != null && Number(b.budget_min) > Number(b.budget_max)) {
      throw new Error('budget_min cannot be greater than budget_max');
    }
    return true;
  }),
  body('notification_settings').optional().isObject().withMessage('notification_settings must be an object'),
  body('notification_settings.*').optional().isBoolean().withMessage('notification settings must be true/false'),
];

// ── /me/devices ──
const registerDevice = [
  body('fcm_token').isString().isLength({ min: 10, max: 4096 }).withMessage('fcm_token is required'),
  body('platform')
    .isIn(PLATFORMS)
    .withMessage(`platform must be one of ${PLATFORMS.join(', ')}`),
  body('device_name').optional().isString().isLength({ max: 120 }),
];
const removeDevice = [body('fcm_token').isString().notEmpty().withMessage('fcm_token is required')];

// ── /admin/users ──
const adminCreateUser = [
  body('role')
    .isIn(ROLES)
    .withMessage(`role must be one of ${ROLES.join(', ')}`),
  body('name').isString().trim().isLength({ min: 1, max: 120 }).withMessage('name is required'),
  body('phone')
    .optional({ values: 'falsy' })
    .custom((v) => !!normalizePhone(v))
    .withMessage('Invalid phone number')
    .customSanitizer(normalizePhone),
  body('email').optional({ values: 'falsy' }).isEmail().withMessage('Invalid email address').customSanitizer(normalizeEmail),
  body('password').if(body('role').isIn(STAFF_ROLES)).exists().withMessage('password is required for staff accounts'),
  body('password')
    .optional()
    .isString()
    .isLength({ min: 8, max: 72 })
    .withMessage('Password must be 8–72 characters')
    .matches(/[A-Za-z]/)
    .withMessage('Password must contain a letter')
    .matches(/\d/)
    .withMessage('Password must contain a number'),
  body('email').if(body('role').isIn(STAFF_ROLES)).exists({ values: 'falsy' }).withMessage('email is required for staff accounts'),
  body().custom((b) => {
    if (!b.phone && !b.email) throw new Error('Provide phone or email');
    return true;
  }),
  body('language').optional().isIn(LANGUAGES),
  body('city_id').optional({ values: 'null' }).isUUID(),
];

const adminUpdateUser = [
  idParam(),
  body('role')
    .optional()
    .isIn(ROLES)
    .withMessage(`role must be one of ${ROLES.join(', ')}`),
  body('status').optional().isIn(['active', 'blocked']).withMessage("status must be 'active' or 'blocked'"),
  body('name').optional().isString().trim().isLength({ min: 1, max: 120 }),
  body('phone')
    .optional({ values: 'null' })
    .custom((v) => !!normalizePhone(v))
    .withMessage('Invalid phone number')
    .customSanitizer(normalizePhone),
  body('email').optional({ values: 'null' }).isEmail().withMessage('Invalid email address').customSanitizer(normalizeEmail),
  body('password')
    .optional()
    .isString()
    .isLength({ min: 8, max: 72 })
    .withMessage('Password must be 8–72 characters')
    .matches(/[A-Za-z]/)
    .withMessage('Password must contain a letter')
    .matches(/\d/)
    .withMessage('Password must contain a number'),
  nullableUrl('profile_image'),
  body('language').optional().isIn(LANGUAGES),
  body('city_id').optional({ values: 'null' }).isUUID(),
];

const adminUserId = [idParam()];

module.exports = {
  ROLES,
  STAFF_ROLES,
  updateMe,
  changePassword,
  deleteMe,
  createAddress,
  updateAddress,
  addressId,
  updatePreferences,
  registerDevice,
  removeDevice,
  adminCreateUser,
  adminUpdateUser,
  adminUserId,
};
