// Request validation for review replies and reports.
const { body, param, query } = require('express-validator');

const REPORT_REASONS = ['fake', 'abusive', 'spam', 'personal_info', 'other'];

const byId = [param('id').isUUID().withMessage('id must be a UUID')];
const reply = [
  ...byId,
  body('text')
    .isString()
    .withMessage('text is required')
    .bail()
    .trim()
    .isLength({ min: 2, max: 1000 })
    .withMessage('text must be 2–1000 characters'),
];
const report = [
  ...byId,
  body('reason')
    .isIn(REPORT_REASONS)
    .withMessage(`reason must be one of ${REPORT_REASONS.join(', ')}`),
  body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('note: at most 500 characters'),
  body('note')
    .custom((note, { req }) => req.body.reason !== 'other' || !!(note && String(note).trim()))
    .withMessage('Tell us what is wrong (note) when the reason is other'),
];
const mine = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
  query('replied').optional().isIn(['true', 'false']).withMessage('replied must be true or false'),
];

module.exports = { REPORT_REASONS, byId, reply, report, mine };
