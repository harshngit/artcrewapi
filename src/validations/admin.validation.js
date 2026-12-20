// Request validation for Phase 6 admin endpoints and disputes.
const { body, param, query } = require('express-validator');
const { isValidDate } = require('../utils/dates');

const DISPUTE_CATEGORIES = ['no_show', 'late', 'quality', 'deliverables', 'payment', 'behaviour', 'other'];
const DISPUTE_STATUSES = ['open', 'in_review', 'resolved', 'rejected'];
const TERM_KINDS = ['synonym', 'stopword', 'type_word'];
const TYPE_GROUPS = ['studio', 'freelancer', 'creator'];
const PAYOUT_METHODS = ['bank', 'upi', 'other'];
const MAX_AMOUNT = 10000000;

const id = (name = 'id') => param(name).isUUID().withMessage(`${name} must be a UUID`);
const page = [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })];
const dateQ = (name) => query(name).optional().custom(isValidDate).withMessage(`${name} must be YYYY-MM-DD`);
const uuidQ = (name) => query(name).optional().isUUID().withMessage(`${name} must be a UUID`);
const text = (field, min, max, { optional = false } = {}) => {
  const chain = body(field);
  return (optional ? chain.optional({ values: 'null' }) : chain)
    .isString()
    .withMessage(`${field} is required`)
    .bail()
    .trim()
    .isLength({ min, max })
    .withMessage(`${field} must be ${min}–${max} characters`);
};
const amount = (field, { optional = false } = {}) => {
  const chain = body(field);
  return (optional ? chain.optional() : chain)
    .isInt({ min: optional ? 0 : 1, max: MAX_AMOUNT })
    .withMessage(`${field} must be a whole number of rupees${optional ? '' : ' above 0'}`)
    .toInt();
};

const dashboard = [dateQ('from'), dateQ('to')];

const payments = [
  ...page,
  query('kind').optional().isIn(['advance', 'refund']).withMessage('kind must be advance or refund'),
  query('status')
    .optional()
    .isIn(['created', 'paid', 'failed', 'pending', 'processed'])
    .withMessage('status must be created, paid, failed, pending or processed'),
  query('gateway').optional().isIn(['razorpay', 'mock']),
  dateQ('from'),
  dateQ('to'),
  query('q').optional().isString().isLength({ max: 120 }),
];

const byId = [id()];

const adminCancel = [id(), text('reason', 5, 300), amount('refund_amount', { optional: true })];
const adminRefund = [id(), amount('amount'), text('reason', 5, 300)];

// ── Disputes ──
const openDispute = [
  id(),
  body('category')
    .isIn(DISPUTE_CATEGORIES)
    .withMessage(`category must be one of ${DISPUTE_CATEGORIES.join(', ')}`),
  text('description', 20, 2000),
];
const pageOnly = [...page];
const myDisputes = pageOnly;
const adminDisputes = [
  ...page,
  query('status')
    .optional()
    .isIn(DISPUTE_STATUSES)
    .withMessage(`status must be one of ${DISPUTE_STATUSES.join(', ')}`),
  query('category').optional().isIn(DISPUTE_CATEGORIES),
  uuidQ('booking_id'),
  uuidQ('assigned_to'),
  query('q').optional().isString().isLength({ max: 120 }),
];
const updateDispute = [
  id(),
  body('status')
    .optional()
    .isIn(DISPUTE_STATUSES.filter((s) => s !== 'open'))
    .withMessage('status must be in_review, resolved or rejected'),
  body('assigned_to').optional({ values: 'null' }).isUUID().withMessage('assigned_to must be a staff user id'),
  text('resolution', 5, 2000, { optional: true }),
  amount('refund_amount', { optional: true }),
  body('resolution')
    .if(body('status').isIn(['resolved', 'rejected']))
    .exists({ values: 'falsy' })
    .withMessage('resolution is required when closing: both parties see it'),
  body()
    .custom((b) => b.status !== undefined || b.assigned_to !== undefined)
    .withMessage('Send status and/or assigned_to'),
];
const disputeNote = [id(), text('note', 1, 2000)];

// ── Reviews ──
const adminReviews = [
  ...page,
  query('rating').optional().isInt({ min: 1, max: 5 }),
  uuidQ('partner_id'),
  query('hidden').optional().isIn(['true', 'false']),
  query('reported').optional().isIn(['true', 'false']),
  query('q').optional().isString().isLength({ max: 120 }),
];
const moderateReview = [
  id(),
  body('hidden').isBoolean().withMessage('hidden must be true or false').toBoolean(),
  text('reason', 3, 300, { optional: true }),
  body('reason')
    .custom((reason, { req }) => !(req.body.hidden === true || req.body.hidden === 'true') || !!reason)
    .withMessage('reason is required when hiding a review'),
];

// ── Search vocabulary ──
const wordList = (field) => [
  body(field).optional().isArray({ max: 50 }).withMessage(`${field} must be a list of at most 50 words`),
  body(`${field}.*`).isString().trim().isLength({ min: 1, max: 60 }).withMessage('Each variant must be 1–60 characters'),
];
const searchTerms = [query('kind').optional().isIn(TERM_KINDS), query('q').optional().isString().isLength({ max: 60 })];
const createTerm = [
  body('kind')
    .isIn(TERM_KINDS)
    .withMessage(`kind must be one of ${TERM_KINDS.join(', ')}`),
  text('term', 1, 60),
  ...wordList('variants'),
  body('type_group')
    .optional({ values: 'null' })
    .isIn(TYPE_GROUPS)
    .withMessage(`type_group must be one of ${TYPE_GROUPS.join(', ')}`),
];
const updateTerm = [
  id(),
  body('kind').not().exists().withMessage('kind cannot be changed: delete and add again'),
  text('term', 1, 60, { optional: true }),
  ...wordList('variants'),
  body('type_group')
    .optional()
    .isIn(TYPE_GROUPS)
    .withMessage(`type_group must be one of ${TYPE_GROUPS.join(', ')}`),
];

// ── Payouts ──
const payoutsDue = [...page, uuidQ('partner_id')];
const partnerDue = [id('partnerId')];
const recordPayout = [
  body('partner_id').isUUID().withMessage('partner_id is required'),
  body('booking_ids').optional().isArray({ min: 1, max: 500 }).withMessage('booking_ids must list the bookings paid (omit for all due)'),
  body('booking_ids.*').isUUID().withMessage('Each booking id must be a UUID'),
  body('method')
    .isIn(PAYOUT_METHODS)
    .withMessage(`method must be one of ${PAYOUT_METHODS.join(', ')}`),
  text('reference', 3, 100),
  text('note', 1, 500, { optional: true }),
];
const payouts = [...page, uuidQ('partner_id'), dateQ('from'), dateQ('to')];

// ── Audit ──
const auditLogs = [
  ...page,
  query('action').optional().isString().isLength({ max: 100 }),
  query('entity').optional().isString().isLength({ max: 60 }),
  uuidQ('entity_id'),
  uuidQ('actor_id'),
  dateQ('from'),
  dateQ('to'),
];

module.exports = {
  DISPUTE_CATEGORIES,
  dashboard,
  payments,
  byId,
  adminCancel,
  adminRefund,
  openDispute,
  pageOnly,
  myDisputes,
  adminDisputes,
  updateDispute,
  disputeNote,
  adminReviews,
  moderateReview,
  searchTerms,
  createTerm,
  updateTerm,
  payoutsDue,
  partnerDue,
  recordPayout,
  payouts,
  auditLogs,
};
