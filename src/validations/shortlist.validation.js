// Request validation for shortlists (owner) and the shared family view.
const { body, param, query } = require('express-validator');

const id = param('id').isUUID().withMessage('id must be a UUID');
const partnerId = param('partnerId').isUUID().withMessage('partnerId must be a UUID');
const code = param('code')
  .matches(/^[A-Za-z0-9]{6,16}$/)
  .withMessage('Invalid share code');
const voterKey = (field) =>
  field.matches(/^[A-Za-z0-9_-]{8,64}$/).withMessage('voter_key must be 8–64 letters, digits, - or _ (a random id your page keeps)');

const name = (optional) =>
  (optional ? body('name').optional() : body('name'))
    .isString()
    .withMessage('name is required')
    .bail()
    .trim()
    .isLength({ min: 1, max: 80 })
    .withMessage('name must be 1–80 characters');
const details = [
  body('event_date')
    .optional({ values: 'null' })
    .isDate({ format: 'YYYY-MM-DD', strictMode: true })
    .withMessage('event_date must be YYYY-MM-DD'),
  body('category').optional({ values: 'null' }).isString().trim().isLength({ max: 60 }).withMessage('category: at most 60 characters'),
];

const create = [name(false), ...details];
const update = [
  id,
  name(true),
  ...details,
  body()
    .custom((b) => ['name', 'event_date', 'category'].some((k) => b[k] !== undefined))
    .withMessage('Send name, event_date and/or category'),
];
const byId = [id];
const putPartner = [
  id,
  partnerId,
  body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 300 }).withMessage('note: at most 300 characters'),
];
const removePartner = [id, partnerId];

const shared = [code, voterKey(query('voter_key').optional())];
const vote = [
  code,
  body('partner_id').isUUID().withMessage('partner_id must be a UUID'),
  voterKey(body('voter_key')),
  body('voter_name')
    .isString()
    .withMessage('voter_name is required')
    .bail()
    .trim()
    .isLength({ min: 1, max: 60 })
    .withMessage('voter_name must be 1–60 characters'),
  body('vote').isIn(['up', 'down']).withMessage('vote must be up or down'),
  body('comment').optional({ values: 'null' }).isString().trim().isLength({ max: 300 }).withMessage('comment: at most 300 characters'),
];

module.exports = { create, update, byId, putPartner, removePartner, shared, vote };
