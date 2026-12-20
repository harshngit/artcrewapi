// Request validation for payment history (client) and earnings / statements (partner).
const { param, query } = require('express-validator');

const page = [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })];
const range = [
  query('from').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('from must be YYYY-MM-DD'),
  query('to').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('to must be YYYY-MM-DD'),
  query('to')
    .optional()
    .custom((to, { req }) => !req.query.from || req.query.from <= to)
    .withMessage('to must be on or after from'),
];
const id = param('id').isUUID().withMessage('id must be a UUID');

const myPayments = [
  ...page,
  ...range,
  query('kind').optional().isIn(['advance', 'refund']).withMessage('kind must be advance or refund'),
  query('status')
    .optional()
    .isIn(['paid', 'failed', 'pending', 'processed'])
    .withMessage('status must be paid, failed, pending or processed'),
];
const myRefunds = [
  ...page,
  ...range,
  query('status').optional().isIn(['pending', 'processed', 'failed']).withMessage('status must be pending, processed or failed'),
];
const byId = [id];

const transactions = [
  ...page,
  ...range,
  query('payout_status')
    .optional()
    .isIn(['upcoming', 'due', 'paid', 'none'])
    .withMessage('payout_status must be upcoming, due, paid or none'),
];
const statement = [
  query('month')
    .matches(/^\d{4}-(0[1-9]|1[0-2])$/)
    .withMessage('month must be YYYY-MM'),
  query('format').optional().isIn(['pdf', 'xlsx', 'json']).withMessage('format must be pdf, xlsx or json'),
];

module.exports = { myPayments, myRefunds, byId, transactions, statement };
