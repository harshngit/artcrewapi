// Request validation for support tickets.
const { body, param, query } = require('express-validator');

const CATEGORIES = ['booking', 'payment', 'refund', 'account', 'partner_onboarding', 'app_bug', 'other'];
const STATUSES = ['open', 'in_progress', 'waiting_on_user', 'resolved', 'closed'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];

const id = param('id').isUUID().withMessage('id must be a UUID');
const page = [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })];
const attachments = [
  body('attachments').optional().isArray({ max: 5 }).withMessage('attachments: at most 5'),
  body('attachments.*').isString().isLength({ max: 300 }),
];
const messageBody = (optional) =>
  (optional ? body('body').optional({ values: 'null' }) : body('body'))
    .isString()
    .withMessage('body must be text')
    .bail()
    .trim()
    .isLength({ min: 1, max: 4000 })
    .withMessage('body must be 1–4000 characters');

const uploads = [
  body('files').isArray({ min: 1, max: 5 }).withMessage('files must list 1–5 files'),
  body('files.*.content_type')
    .isIn(FILE_TYPES)
    .withMessage(`content_type must be one of ${FILE_TYPES.join(', ')}`),
  body('files.*.size_bytes').isInt({ min: 1 }).withMessage('size_bytes must be the file size').toInt(),
];

const create = [
  body('category')
    .isIn(CATEGORIES)
    .withMessage(`category must be one of ${CATEGORIES.join(', ')}`),
  body('subject')
    .isString()
    .withMessage('subject is required')
    .bail()
    .trim()
    .isLength({ min: 5, max: 150 })
    .withMessage('subject must be 5–150 characters'),
  body('description')
    .isString()
    .withMessage('description is required')
    .bail()
    .trim()
    .isLength({ min: 10, max: 4000 })
    .withMessage('description must be 10–4000 characters'),
  body('booking_id').optional({ values: 'null' }).isUUID().withMessage('booking_id must be a UUID'),
  ...attachments,
];

const list = [
  ...page,
  query('status')
    .optional()
    .isIn(STATUSES)
    .withMessage(`status must be one of ${STATUSES.join(', ')}`),
];
const byId = [id];
const reply = [
  id,
  messageBody(true),
  ...attachments,
  body()
    .custom((b) => !!b.body || (Array.isArray(b.attachments) && b.attachments.length > 0))
    .withMessage('Send a message or an attachment'),
];
const reopen = [id, body('reason').optional().isString().trim().isLength({ max: 1000 })];
const rate = [
  id,
  body('rating').isInt({ min: 1, max: 5 }).withMessage('rating must be 1–5').toInt(),
  body('comment').optional().isString().trim().isLength({ max: 500 }),
];

// ── Staff ──
const adminList = [
  ...page,
  query('status')
    .optional()
    .isIn([...STATUSES, 'active'])
    .withMessage(`status must be one of ${STATUSES.join(', ')}, active`),
  query('priority').optional().isIn(PRIORITIES),
  query('category').optional().isIn(CATEGORIES),
  query('assigned')
    .optional()
    .custom((v) => ['me', 'unassigned'].includes(v) || /^[0-9a-f-]{36}$/i.test(v))
    .withMessage("assigned must be 'me', 'unassigned' or a staff id"),
  query('overdue').optional().isIn(['true', 'false']),
  query('q').optional().isString().isLength({ max: 120 }),
];
const staffMessage = [...reply, body('internal').optional().isBoolean().toBoolean()];
const adminUpdate = [
  id,
  body('status')
    .optional()
    .isIn(STATUSES)
    .withMessage(`status must be one of ${STATUSES.join(', ')}`),
  body('priority')
    .optional()
    .isIn(PRIORITIES)
    .withMessage(`priority must be one of ${PRIORITIES.join(', ')}`),
  body('assigned_to').optional({ values: 'null' }).isUUID().withMessage('assigned_to must be a staff user id (null = unassign)'),
  body()
    .custom((b) => b.status !== undefined || b.priority !== undefined || b.assigned_to !== undefined)
    .withMessage('Send status, priority and/or assigned_to'),
];

module.exports = {
  CATEGORIES,
  STATUSES,
  PRIORITIES,
  uploads,
  create,
  list,
  byId,
  reply,
  reopen,
  rate,
  adminList,
  staffMessage,
  adminUpdate,
};
