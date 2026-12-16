const { body, param, query } = require('express-validator');
const { isValidDate } = require('../utils/dates');

const SCOPES = ['upcoming', 'past', 'requests', 'all'];
const STATUSES = ['held', 'expired', 'pending', 'confirmed', 'completed', 'cancelled'];

const idParam = param('id').isUUID().withMessage('id must be a UUID');
const uuidList = (field) => [
  body(field).optional().isArray({ max: 20 }).withMessage(`${field} must be a list`),
  body(`${field}.*`).isUUID().withMessage(`${field} must contain ids`),
];
const datesRule = body('dates')
  .isArray({ min: 1, max: 10 })
  .withMessage('dates must list 1–10 days')
  .bail()
  .custom((ds) => ds.every(isValidDate))
  .withMessage('Dates must be YYYY-MM-DD');
const text = (field, max) =>
  body(field).optional({ values: 'null' }).isString().trim().isLength({ max }).withMessage(`${field} is too long (max ${max})`);

// POST /bookings/quote and POST /bookings
const bookingInput = [
  body('partner_id').isUUID().withMessage('partner_id is required'),
  datesRule,
  body('package_id').optional({ values: 'null' }).isUUID().withMessage('package_id must be an id'),
  ...uuidList('part_ids'),
  ...uuidList('addon_ids'),
  body('start_hour').optional().isInt({ min: 0, max: 23 }).withMessage('start_hour must be 0–23').toInt(),
  body('hours').optional().isInt({ min: 1, max: 24 }).withMessage('hours must be 1–24').toInt(),
  body('full_day').optional().isBoolean().withMessage('full_day must be true or false').toBoolean(),
  text('shoot_type', 80),
  text('location', 300),
  text('notes', 1000),
];

const list = [
  query('scope')
    .optional()
    .isIn(SCOPES)
    .withMessage(`scope must be one of ${SCOPES.join(', ')}`),
  query('from').optional().custom(isValidDate).withMessage('from must be YYYY-MM-DD'),
  query('to').optional().custom(isValidDate).withMessage('to must be YYYY-MM-DD'),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
];

const adminList = [
  query('status')
    .optional()
    .isIn(STATUSES)
    .withMessage(`status must be one of ${STATUSES.join(', ')}`),
  query('partner_id').optional().isUUID(),
  query('client_id').optional().isUUID(),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
];

const byId = [idParam];
const withReason = [idParam, text('reason', 300)];

const reschedule = [
  idParam,
  datesRule,
  body('start_hour').optional().isInt({ min: 0, max: 23 }).withMessage('start_hour must be 0–23').toInt(),
];

const review = [idParam, body('rating').isInt({ min: 1, max: 5 }).withMessage('rating must be 1–5').toInt(), text('text', 1000)];

const earnings = [
  query('month')
    .optional()
    .matches(/^\d{4}-(0[1-9]|1[0-2])$/)
    .withMessage('month must be YYYY-MM'),
];

const partnerReviews = [idParam, query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 50 })];

// Payments
const verify = [
  body('razorpay_order_id').isString().notEmpty().withMessage('razorpay_order_id is required'),
  body('razorpay_payment_id').isString().notEmpty().withMessage('razorpay_payment_id is required'),
  body('razorpay_signature').isString().notEmpty().withMessage('razorpay_signature is required'),
];
const mockPay = [
  body('order_id').isString().notEmpty().withMessage('order_id is required'),
  body('outcome').optional().isIn(['success', 'failure']).withMessage("outcome must be 'success' or 'failure'"),
];

module.exports = {
  SCOPES,
  STATUSES,
  bookingInput,
  list,
  adminList,
  byId,
  withReason,
  reschedule,
  review,
  earnings,
  partnerReviews,
  verify,
  mockPay,
};
