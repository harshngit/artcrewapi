// Request validation for partner profile, catalogue, schedule, discovery, uploads and admin partner endpoints.
// Query strings are validated here but parsed in the controllers (Express 5's req.query is read-only).
const { body, param, query } = require('express-validator');
const { isValidDate, todayIst } = require('../utils/dates');
const { KINDS: UPLOAD_KINDS, TYPES: UPLOAD_TYPES } = require('../services/storage.service');

const PARTNER_TYPES = ['studio', 'freelancer', 'creator'];
const PARTNER_STATUSES = ['draft', 'pending_kyc', 'live', 'suspended'];
const ADDON_KINDS = ['lighting', 'props', 'wallpaper', 'makeup', 'reel', 'album', 'travel', 'delivery', 'other'];
const SORTS = ['rating', 'reviews', 'price_asc', 'price_desc', 'newest'];
const MAX_PRICE = 10000000;
const MAX_ALBUMS = 20;
const MAX_ALBUM_PHOTOS = 100;

const idParam = (name = 'id') => param(name).isUUID().withMessage(`${name} must be a UUID`);

const text = (field, { min = 1, max, nullable = true } = {}) =>
  body(field)
    .optional(nullable ? { values: 'null' } : undefined)
    .isString()
    .withMessage(`${field} must be text`)
    .bail()
    .trim()
    .isLength({ min, max })
    .withMessage(`${field} must be ${min}–${max} characters`);

const int = (field, min, max, { nullable = true } = {}) =>
  body(field)
    .optional(nullable ? { values: 'null' } : undefined)
    .isInt({ min, max })
    .withMessage(`${field} must be a whole number from ${min} to ${max}`)
    .toInt();

const httpUrl = { protocols: ['http', 'https'], require_protocol: true };

const stringArray = (field, { max = 30, maxLen = 60 } = {}) =>
  body(field)
    .optional()
    .isArray({ max })
    .withMessage(`${field} must be a list of at most ${max} items`)
    .bail()
    .custom((arr) => arr.every((s) => typeof s === 'string' && s.trim().length >= 1 && s.trim().length <= maxLen))
    .withMessage(`Each ${field} item must be 1–${maxLen} characters`)
    .customSanitizer((arr) => arr.map((s) => s.trim()));

// ── Partner profile ──
const profileFields = [
  text('display_name', { min: 2, max: 120, nullable: false }),
  text('tagline', { max: 160 }),
  text('bio', { max: 2000 }),
  text('area', { min: 2, max: 120, nullable: false }),
  text('address', { max: 300 }),
  body('lat').optional({ values: 'null' }).isFloat({ min: -90, max: 90 }).withMessage('lat must be -90 to 90').toFloat(),
  body('lng').optional({ values: 'null' }).isFloat({ min: -180, max: 180 }).withMessage('lng must be -180 to 180').toFloat(),
  text('owner_name', { min: 2, max: 120 }),
  body('handle')
    .optional({ values: 'null' })
    .isString()
    .bail()
    .customSanitizer((v) => v.trim().replace(/^@/, ''))
    .matches(/^[A-Za-z0-9._]{1,30}$/)
    .withMessage('handle must be an Instagram username (letters, numbers, . and _)'),
  int('followers', 0, 1000000000),
  int('experience_years', 0, 80),
  int('day_rate', 0, MAX_PRICE),
  int('hourly_rate', 0, MAX_PRICE),
  int('min_hours', 1, 24),
  int('size_sqft', 1, 1000000),
  int('sets', 0, 100),
  int('capacity', 1, 1000),
  stringArray('specialties'),
  stringArray('amenities'),
  stringArray('equipment'),
  stringArray('niches'),
  stringArray('studio_types'),
  stringArray('search_keywords', { max: 50 }),
  body('cover_url').optional({ values: 'null' }).isURL(httpUrl).withMessage('cover_url must be an http(s) URL'),
  body('avatar_url').optional({ values: 'null' }).isURL(httpUrl).withMessage('avatar_url must be an http(s) URL'),
  body('portfolio').optional().isArray({ max: 30 }).withMessage('portfolio must be a list of at most 30 image URLs'),
  body('portfolio.*').isURL(httpUrl).withMessage('Each portfolio item must be an http(s) URL'),
  // Portfolio grouped into named albums ("Maternity", "New Born" …). Replaces the whole portfolio.
  body('portfolio_albums')
    .optional()
    .isArray({ max: MAX_ALBUMS })
    .withMessage(`portfolio_albums must be a list of at most ${MAX_ALBUMS} albums`)
    .bail()
    .custom((albums) => albums.reduce((n, a) => n + (Array.isArray(a?.photos) ? a.photos.length : 0), 0) <= MAX_ALBUM_PHOTOS)
    .withMessage(`Albums can hold at most ${MAX_ALBUM_PHOTOS} photos in total`)
    .bail()
    .custom(
      (albums) =>
        new Set(
          albums.map((a) =>
            String(a?.name || '')
              .trim()
              .toLowerCase()
          )
        ).size === albums.length
    )
    .withMessage('Album names must be different'),
  body('portfolio_albums.*.name').isString().trim().isLength({ min: 1, max: 60 }).withMessage('Each album needs a name (1–60 characters)'),
  body('portfolio_albums.*.photos').isArray({ min: 1, max: 50 }).withMessage('Each album needs 1–50 photos'),
  body('portfolio_albums.*.photos.*').isURL(httpUrl).withMessage('Each photo must be an http(s) URL'),
  body('portfolio_albums').if(body('portfolio').exists()).not().exists().withMessage('Send portfolio or portfolio_albums, not both'),
  ...['status', 'verified', 'rating_avg', 'review_count', 'user_id'].map((f) =>
    body(f).not().exists().withMessage(`${f} cannot be changed here`)
  ),
];

const createPartner = [
  body('type')
    .isIn(PARTNER_TYPES)
    .withMessage(`type must be one of ${PARTNER_TYPES.join(', ')}`),
  ...profileFields,
];
const updatePartner = [body('type').not().exists().withMessage('Partner type cannot be changed'), ...profileFields];

// ── Packages ──
// count is optional, so "20–25 edited HD photos" or "One cinematic reel" can be a label on its own.
const deliverables = (field) => [
  body(field).optional().isArray({ max: 20 }).withMessage(`${field} must be a list of at most 20 items`),
  body(`${field}.*.count`)
    .optional({ values: 'null' })
    .isInt({ min: 1, max: 100000 })
    .withMessage('Deliverable count must be a positive whole number')
    .toInt(),
  body(`${field}.*.label`).isString().trim().isLength({ min: 1, max: 80 }).withMessage('Deliverable label must be 1–80 characters'),
];

const packageFields = (isCreate) => [
  body('group_id').optional({ values: 'null' }).isUUID().withMessage('group_id must be a main package id'),
  text('name', { min: 2, max: 120, nullable: false }),
  ...(isCreate ? [body('name').exists({ values: 'falsy' }).withMessage('name is required')] : []),
  text('occasion', { max: 80 }),
  body('category')
    .optional({ values: 'null' })
    .isString()
    .trim()
    .matches(/^[a-z0-9-]{2,60}$/)
    .withMessage('category must be a category slug, e.g. maternity'),
  text('badge', { max: 30 }),
  text('description', { max: 500 }),
  int('price', 0, MAX_PRICE),
  text('duration', { max: 60 }),
  ...deliverables('deliverables'),
  stringArray('inclusions', { max: 30, maxLen: 120 }),
  stringArray('bonuses', { max: 30, maxLen: 120 }),
  body('active').optional().isBoolean().withMessage('active must be true or false').toBoolean(),
  int('sort_order', 0, 1000, { nullable: false }),
  body('parts').optional().isArray({ max: 20 }).withMessage('parts must be a list of at most 20 events'),
  body('parts.*.name').isString().trim().isLength({ min: 1, max: 80 }).withMessage('Each event needs a name (1–80 characters)'),
  // No price = included in the package price (a combo, e.g. maternity shoot + newborn shoot).
  body('parts.*.price')
    .optional({ values: 'null' })
    .isInt({ min: 0, max: MAX_PRICE })
    .withMessage('An event price must be whole rupees')
    .toInt(),
  body('parts.*.duration').optional({ values: 'null' }).isString().trim().isLength({ max: 60 }),
  ...deliverables('parts.*.deliverables'),
  body('parts.*.inclusions').optional().isArray({ max: 30 }),
  body('parts.*.inclusions.*').isString().trim().isLength({ min: 1, max: 120 }).withMessage('Each inclusion must be 1–120 characters'),
];
const createPackage = packageFields(true);
const updatePackage = [idParam(), ...packageFields(false)];

// ── Add-ons ──
const addonFields = (isCreate) => [
  text('name', { min: 2, max: 120, nullable: false }),
  ...(isCreate
    ? [
        body('name').exists({ values: 'falsy' }).withMessage('name is required'),
        body('price').exists({ values: 'null' }).withMessage('price is required'),
      ]
    : []),
  text('description', { max: 500 }),
  int('price', 0, MAX_PRICE, { nullable: false }),
  // Only for one main package / one sub package (null: for every package).
  body('group_id').optional({ values: 'null' }).isUUID().withMessage('group_id must be a main package id'),
  body('package_id').optional({ values: 'null' }).isUUID().withMessage('package_id must be a sub package id'),
  body('kind')
    .optional()
    .isIn(ADDON_KINDS)
    .withMessage(`kind must be one of ${ADDON_KINDS.join(', ')}`),
  body('active').optional().isBoolean().withMessage('active must be true or false').toBoolean(),
  int('sort_order', 0, 1000, { nullable: false }),
];
// ── Main packages (package_groups) ──
const groupFields = (isCreate) => [
  ...(isCreate ? [body('name').exists({ values: 'falsy' }).withMessage('name is required')] : []),
  text('name', { min: 2, max: 120, nullable: false }),
  body('category')
    .optional({ values: 'null' })
    .isString()
    .trim()
    .matches(/^[a-z0-9-]{2,60}$/)
    .withMessage('category must be a category slug, e.g. maternity'),
  text('description', { max: 1000 }),
  body('cover_url').optional({ values: 'null' }).isURL(httpUrl).withMessage('cover_url must be an http(s) URL'),
  body('facilities').optional().isArray({ max: 30 }).withMessage('facilities must be a list of at most 30 items'),
  body('facilities.*.name').isString().trim().isLength({ min: 1, max: 80 }).withMessage('Each facility needs a name (1–80 characters)'),
  body('facilities.*.description').optional({ values: 'null' }).isString().trim().isLength({ max: 200 }),
  body('facilities.*.optional').optional().isBoolean().withMessage('optional must be true or false').toBoolean(),
  body('terms').optional().isArray({ max: 20 }).withMessage('terms must be a list of at most 20 sections'),
  body('terms.*.title').isString().trim().isLength({ min: 1, max: 80 }).withMessage('Each terms section needs a title (1–80 characters)'),
  body('terms.*.points').isArray({ min: 1, max: 15 }).withMessage('Each terms section needs 1–15 points'),
  body('terms.*.points.*').isString().trim().isLength({ min: 1, max: 300 }).withMessage('Each point must be 1–300 characters'),
  int('booking_amount', 0, MAX_PRICE),
  body('active').optional().isBoolean().withMessage('active must be true or false').toBoolean(),
  int('sort_order', 0, 1000, { nullable: false }),
];
const createGroup = groupFields(true);
const updateGroup = [idParam(), ...groupFields(false)];

const createAddon = addonFields(true);
const updateAddon = [idParam(), ...addonFields(false)];

// ── Schedule ──
const putSchedule = [
  body('work_days').isArray({ min: 1, max: 7 }).withMessage('work_days must list 1–7 days (1 = Monday … 7 = Sunday)'),
  body('work_days.*').isInt({ min: 1, max: 7 }).withMessage('Days are 1 (Monday) to 7 (Sunday)').toInt(),
  body('work_days')
    .custom((days) => new Set(days.map(Number)).size === days.length)
    .withMessage('work_days has duplicates'),
  body('open_hour').isInt({ min: 0, max: 23 }).withMessage('open_hour must be 0–23').toInt(),
  body('close_hour').isInt({ min: 1, max: 24 }).withMessage('close_hour must be 1–24').toInt(),
  body('close_hour')
    .custom((close, { req }) => Number(close) > Number(req.body.open_hour))
    .withMessage('close_hour must be after open_hour'),
];

const dateValue = (v) => isValidDate(v);

const addBlocks = [
  body('dates').isArray({ min: 1, max: 60 }).withMessage('dates must list 1–60 days'),
  body('dates.*')
    .custom(dateValue)
    .withMessage('Dates must be YYYY-MM-DD')
    .bail()
    .custom((d) => d >= todayIst())
    .withMessage('You cannot block a past date'),
  text('reason', { max: 160 }),
];
const removeBlock = [param('date').custom(dateValue).withMessage('date must be YYYY-MM-DD')];

const dateRangeQuery = [
  query('from').optional().custom(dateValue).withMessage('from must be YYYY-MM-DD'),
  query('to').optional().custom(dateValue).withMessage('to must be YYYY-MM-DD'),
];

// ── Discovery ──
const listPartners = [
  query('type')
    .optional()
    .isIn([...PARTNER_TYPES, 'photographer'])
    .withMessage(`type must be one of ${PARTNER_TYPES.join(', ')}`),
  query('area').optional().isString().isLength({ max: 120 }),
  query('category').optional().isString().isLength({ max: 60 }),
  query('city').optional().isString().isLength({ max: 100 }),
  query('price_min').optional().isInt({ min: 0 }).withMessage('price_min must be a whole number'),
  query('price_max').optional().isInt({ min: 0 }).withMessage('price_max must be a whole number'),
  query('sort')
    .optional()
    .isIn(SORTS)
    .withMessage(`sort must be one of ${SORTS.join(', ')}`),
  query('page').optional().isInt({ min: 1 }).withMessage('page must be 1 or more'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1–100'),
];

const partnerId = [idParam()];
const availability = [idParam(), ...dateRangeQuery];

const search = [
  query('q').isString().withMessage('q is required').bail().trim().isLength({ min: 1, max: 100 }).withMessage('q must be 1–100 characters'),
  query('area').optional().isString().isLength({ max: 120 }),
  query('lat').optional().isFloat({ min: -90, max: 90 }).withMessage('lat must be -90 to 90'),
  query('lng').optional().isFloat({ min: -180, max: 180 }).withMessage('lng must be -180 to 180'),
  query('lng')
    .custom((lng, { req }) => (lng === undefined) === (req.query.lat === undefined))
    .withMessage('Send lat and lng together'),
];

// ── Uploads ──
const createUpload = [
  body('kind')
    .isIn(UPLOAD_KINDS)
    .withMessage(`kind must be one of ${UPLOAD_KINDS.join(', ')}`),
  body('content_type')
    .isIn(Object.keys(UPLOAD_TYPES))
    .withMessage(`content_type must be one of ${Object.keys(UPLOAD_TYPES).join(', ')}`),
  body('size_bytes').isInt({ min: 1 }).withMessage('size_bytes must be the file size in bytes').toInt(),
];

// ── Favourites ──
const favourite = [param('partnerId').isUUID().withMessage('partnerId must be a UUID')];

// ── Admin ──
const adminListPartners = [
  query('status')
    .optional()
    .isIn(PARTNER_STATUSES)
    .withMessage(`status must be one of ${PARTNER_STATUSES.join(', ')}`),
  query('type')
    .optional()
    .isIn(PARTNER_TYPES)
    .withMessage(`type must be one of ${PARTNER_TYPES.join(', ')}`),
  query('q').optional().isString().isLength({ max: 120 }),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
];
const adminUpdatePartner = [
  idParam(),
  body('status')
    .optional()
    .isIn(PARTNER_STATUSES)
    .withMessage(`status must be one of ${PARTNER_STATUSES.join(', ')}`),
  body('verified').optional().isBoolean().withMessage('verified must be true or false').toBoolean(),
  body('featured_until')
    .optional({ values: 'null' })
    .isISO8601()
    .withMessage('featured_until must be an ISO date-time, or null to stop featuring'),
  text('reason', { max: 300 }),
  body()
    .custom((b) => b.status !== undefined || b.verified !== undefined || b.featured_until !== undefined)
    .withMessage('Send status, verified and/or featured_until'),
];

module.exports = {
  PARTNER_TYPES,
  PARTNER_STATUSES,
  ADDON_KINDS,
  SORTS,
  createPartner,
  updatePartner,
  createPackage,
  updatePackage,
  createGroup,
  updateGroup,
  createAddon,
  updateAddon,
  putSchedule,
  addBlocks,
  removeBlock,
  dateRangeQuery,
  listPartners,
  partnerId,
  availability,
  search,
  createUpload,
  favourite,
  adminListPartners,
  adminUpdatePartner,
};
