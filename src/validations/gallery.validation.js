// Request validation for galleries, selections, share links, face search and albums.
const { body, param, query } = require('express-validator');
const { isValidDate } = require('../utils/dates');

const GALLERY_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'video/mp4', 'video/quicktime'];
const PAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const FILTERS = ['favourites', 'album', 'rejected'];

const id = (name = 'id') => param(name).isUUID().withMessage(`${name} must be a UUID`);
const token = param('token').isString().isLength({ min: 20, max: 64 }).withMessage('Invalid link');
const page = [query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 200 })];
const name = (field, optional = false) =>
  (optional ? body(field).optional() : body(field))
    .isString()
    .withMessage(`${field} is required`)
    .bail()
    .trim()
    .isLength({ min: 1, max: 80 });

const files = (types, max = 50) => [
  body('files').isArray({ min: 1, max }).withMessage(`files must list 1–${max} files`),
  body('files.*.content_type')
    .isIn(types)
    .withMessage(`content_type must be one of ${types.join(', ')}`),
  body('files.*.size_bytes').isInt({ min: 1 }).withMessage('size_bytes must be the file size in bytes').toInt(),
];

// ── Gallery ──
const create = [
  id(),
  body('title').optional().isString().trim().isLength({ min: 2, max: 120 }),
  body('folders').optional().isArray({ max: 30 }).withMessage('folders: at most 30 names'),
  body('folders.*').isString().trim().isLength({ min: 1, max: 80 }),
  body('expected_delivery_date').optional({ values: 'null' }).custom(isValidDate).withMessage('expected_delivery_date must be YYYY-MM-DD'),
];
const byId = [id()];
const folder = [id(), name('name')];
const updateFolder = [id(), id('folderId'), name('name', true), body('sort_order').optional().isInt({ min: 0, max: 1000 }).toInt()];
const deleteFolder = [id(), id('folderId')];
const uploads = [id(), body('folder_id').isUUID().withMessage('folder_id is required'), ...files(GALLERY_TYPES)];
const confirm = [
  id(),
  body('folder_id').isUUID().withMessage('folder_id is required'),
  body('files').isArray({ min: 1, max: 50 }).withMessage('files must list 1–50 uploaded files'),
  body('files.*.key').isString().isLength({ max: 300 }),
  body('files.*.size_bytes').optional().isInt({ min: 1 }).toInt(),
];
const listMedia = [
  id(),
  ...page,
  query('folder_id').optional().isUUID(),
  query('filter')
    .optional()
    .isIn(FILTERS)
    .withMessage(`filter must be one of ${FILTERS.join(', ')}`),
];
const deleteMedia = [id(), id('mediaId')];
const settings = [
  id(),
  body('title').optional().isString().trim().isLength({ min: 2, max: 120 }),
  body('expected_delivery_date').optional({ values: 'null' }).custom(isValidDate).withMessage('expected_delivery_date must be YYYY-MM-DD'),
  body('expires_at').optional({ values: 'null' }).isISO8601().withMessage('expires_at must be an ISO date-time'),
  ...['downloads_allowed', 'client_can_share', 'face_search_enabled'].map((f) => body(f).optional().isBoolean().toBoolean()),
  body('album_pick_limit').optional({ values: 'null' }).isInt({ min: 1, max: 5000 }).toInt(),
  body('cover_media_id').optional({ values: 'null' }).isUUID(),
];
const download = [
  body('folder_id').optional().isUUID(),
  body('media_ids').optional().isArray({ min: 1, max: 500 }).withMessage('media_ids: 1–500'),
  body('media_ids.*').isUUID(),
];

// ── Selection ──
const select = [
  id(),
  body('items').isArray({ min: 1, max: 500 }).withMessage('items must list 1–500 photos'),
  body('items.*.media_id').isUUID().withMessage('media_id must be a UUID'),
  ...['favourite', 'for_album', 'rejected'].map((f) => body(`items.*.${f}`).optional().isBoolean().toBoolean()),
];

// ── Share links ──
const shareLink = [
  id(),
  body('label').optional().isString().trim().isLength({ max: 80 }),
  body('expires_in_days').optional().isInt({ min: 1, max: 365 }).toInt(),
  body('allow_download').optional().isBoolean().toBoolean(),
];
const revokeLink = [id(), id('linkId')];

// ── Albums ──
const createAlbum = [id(), body('title').optional().isString().trim().isLength({ min: 2, max: 120 })];
const albumUploads = [id(), ...files(PAGE_TYPES)];
const albumVersion = [
  id(),
  body('pages').isArray({ min: 1, max: 200 }).withMessage('pages must list 1–200 page keys, in order'),
  body('pages.*').isString().isLength({ max: 300 }),
  body('note').optional().isString().trim().isLength({ max: 1000 }),
];
const albumFeedback = [
  id(),
  body('comments').isArray({ min: 1, max: 200 }).withMessage('comments must list 1–200 comments'),
  body('comments.*.page').optional({ values: 'null' }).isInt({ min: 1, max: 200 }).toInt(),
  body('comments.*.comment').isString().trim().isLength({ min: 1, max: 1000 }).withMessage('Each comment needs text (1–1000 characters)'),
];

const adminList = [
  ...page,
  query('status').optional().isIn(['draft', 'published']),
  query('overdue').optional().isIn(['true', 'false']),
  query('partner_id').optional().isUUID(),
];

module.exports = {
  create,
  byId,
  folder,
  updateFolder,
  deleteFolder,
  uploads,
  confirm,
  listMedia,
  deleteMedia,
  settings,
  download: [id(), ...download],
  publicDownload: [token, ...download],
  select,
  shareLink,
  revokeLink,
  token: [token],
  publicMedia: [token, ...page, query('folder_id').optional().isUUID()],
  createAlbum,
  albumUploads,
  albumVersion,
  albumFeedback,
  adminList,
};
