// Request validation for enquiries, the partner CRM and quotations.
const { body, param, query } = require('express-validator');
const { isValidDate } = require('../utils/dates');

const STATUSES = ['open', 'quoted', 'booked', 'declined', 'cancelled', 'closed', 'expired'];
const CRM_STATUSES = ['new', 'contacted', 'follow_up', 'converted', 'lost'];
const MAX_PRICE = 10000000;

const id = (name = 'id') => param(name).isUUID().withMessage(`${name} must be a UUID`);
const page = [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })];
const text = (field, min, max, { optional = false } = {}) => {
  const chain = optional ? body(field).optional({ values: 'null' }) : body(field);
  return chain
    .isString()
    .withMessage(`${field} is required`)
    .bail()
    .trim()
    .isLength({ min, max })
    .withMessage(`${field} must be ${min}–${max} characters`);
};
const int = (field, min, max) =>
  body(field).optional({ values: 'null' }).isInt({ min, max }).withMessage(`${field} must be a whole number from ${min} to ${max}`).toInt();
const dateList = (field, { optional = false } = {}) => [
  (optional ? body(field).optional() : body(field)).isArray({ min: 1, max: 10 }).withMessage(`${field} must list 1–10 dates`),
  body(`${field}.*`).custom(isValidDate).withMessage('Dates must be YYYY-MM-DD'),
];

// ── Client ──
const send = [
  body('partner_ids').isArray({ min: 1, max: 5 }).withMessage('partner_ids must list 1–5 partners'),
  body('partner_ids.*').isUUID().withMessage('Each partner id must be a UUID'),
  text('shoot_type', 2, 80),
  ...dateList('dates'),
  int('start_hour', 0, 23),
  int('hours', 1, 24),
  text('location', 2, 300, { optional: true }),
  text('area', 2, 120, { optional: true }),
  int('guests', 1, 100000),
  int('budget_min', 0, MAX_PRICE),
  int('budget_max', 0, MAX_PRICE),
  body('budget_max')
    .custom((max, { req }) => max == null || req.body.budget_min == null || Number(max) >= Number(req.body.budget_min))
    .withMessage('budget_max must be at least budget_min'),
  text('details', 10, 2000),
  body('reference_images').optional().isArray({ max: 10 }).withMessage('reference_images: at most 10'),
  body('reference_images.*')
    .isURL({ protocols: ['https', 'http'], require_protocol: true })
    .withMessage('Each reference image must be a URL from POST /uploads'),
];
const list = [
  ...page,
  query('status')
    .optional()
    .isIn(STATUSES)
    .withMessage(`status must be one of ${STATUSES.join(', ')}`),
];
const byId = [id()];
const cancel = [id(), text('reason', 3, 300, { optional: true })];

// ── Partner CRM ──
const inbox = [
  ...list,
  query('crm_status')
    .optional()
    .isIn(CRM_STATUSES)
    .withMessage(`crm_status must be one of ${CRM_STATUSES.join(', ')}`),
  query('q').optional().isString().isLength({ max: 120 }),
];
const crm = [
  id(),
  body('crm_status')
    .isIn(CRM_STATUSES)
    .withMessage(`crm_status must be one of ${CRM_STATUSES.join(', ')}`),
];
const note = [id(), text('note', 1, 2000)];
const followup = [
  id(),
  body('due_at').isISO8601().withMessage('due_at must be an ISO date-time, e.g. 2026-12-20T10:00:00+05:30'),
  text('note', 1, 300, { optional: true }),
];
const followupDone = [id(), id('followupId')];
const decline = [id(), text('reason', 3, 300)];
const customers = [...page, query('q').optional().isString().isLength({ max: 120 })];

// ── Quotations ──
const items = (optional) => [
  (optional ? body('items').optional() : body('items')).isArray({ min: 1, max: 30 }).withMessage('items must list 1–30 lines'),
  body('items.*.name').isString().trim().isLength({ min: 1, max: 120 }).withMessage('Each item needs a name (1–120 characters)'),
  body('items.*.description').optional({ values: 'null' }).isString().trim().isLength({ max: 300 }),
  body('items.*.quantity').optional().isInt({ min: 1, max: 10000 }).withMessage('quantity must be 1–10000').toInt(),
  body('items.*.unit_price').isInt({ min: 0, max: MAX_PRICE }).withMessage('unit_price must be whole rupees').toInt(),
];
const quoteFields = (isCreate) => [
  ...(isCreate ? [body('enquiry_id').isUUID().withMessage('enquiry_id is required')] : [id()]),
  text('title', 2, 120, { optional: true }),
  ...dateList('dates', { optional: true }),
  int('start_hour', 0, 23),
  int('hours', 1, 24),
  body('full_day').optional().isBoolean().toBoolean(),
  ...items(!isCreate),
  int('discount', 0, MAX_PRICE),
  int('advance_percent', 1, 100),
  body('valid_until').optional().custom(isValidDate).withMessage('valid_until must be YYYY-MM-DD'),
  text('terms', 1, 2000, { optional: true }),
];
const createQuote = quoteFields(true);
const reviseQuote = quoteFields(false);
const rejectQuote = [id(), text('reason', 3, 300)];
const compare = [
  query('ids')
    .isString()
    .withMessage('ids is required')
    .bail()
    .customSanitizer((v) => [
      ...new Set(
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      ),
    ])
    .custom((ids) => ids.length >= 2 && ids.length <= 4)
    .withMessage('Compare 2 to 4 quotations: ids=a,b,c')
    .bail()
    .custom((ids) => ids.every((x) => /^[0-9a-f-]{36}$/i.test(x)))
    .withMessage('ids must be quotation UUIDs'),
];

const adminList = [...inbox, query('partner_id').optional().isUUID(), query('client_id').optional().isUUID()];

module.exports = {
  STATUSES,
  CRM_STATUSES,
  send,
  list,
  byId,
  cancel,
  inbox,
  crm,
  note,
  followup,
  followupDone,
  decline,
  customers,
  createQuote,
  reviseQuote,
  rejectQuote,
  compare,
  adminList,
};
