// Request validation for notifications, chat and calls.
const { body, param, query } = require('express-validator');
const { TYPES } = require('../services/storage.service');

const id = param('id').isUUID().withMessage('id must be a UUID');
const page = [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })];

const listNotifications = [...page, query('unread').optional().isIn(['true', 'false']).withMessage('unread must be true or false')];
const byId = [id];
const listThreads = [...page];

const listMessages = [
  id,
  query('before').optional().isISO8601().withMessage('before must be an ISO date-time (created_at of the oldest message you have)'),
  query('limit').optional().isInt({ min: 1, max: 100 }),
];

const sendMessage = [
  id,
  body('text').optional({ values: 'null' }).isString().withMessage('text must be text').bail().trim().isLength({ min: 1, max: 2000 }),
  body('image_key').optional({ values: 'null' }).isString().isLength({ max: 300 }),
  body()
    .custom((b) => !!b.text !== !!b.image_key)
    .withMessage('Send either text or image_key'),
];

const chatUpload = [
  id,
  body('content_type')
    .isIn(Object.keys(TYPES))
    .withMessage(`content_type must be one of ${Object.keys(TYPES).join(', ')}`),
  body('size_bytes').isInt({ min: 1 }).withMessage('size_bytes must be the file size in bytes').toInt(),
];

module.exports = { listNotifications, byId, listThreads, listMessages, sendMessage, chatUpload };
