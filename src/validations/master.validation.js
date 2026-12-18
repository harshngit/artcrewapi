// Request validation for categories, cities, banners, home and search suggestions.
const { body, param, query } = require('express-validator');

const LANGS = ['en', 'hi', 'pa'];
const TYPES = ['studio', 'freelancer', 'creator'];
const LINK_TYPES = ['none', 'partner', 'category', 'search', 'url'];
const httpsUrl = { protocols: ['https', 'http'], require_protocol: true };

const lang = query('lang')
  .optional()
  .isIn(LANGS)
  .withMessage(`lang must be one of ${LANGS.join(', ')}`);
const city = query('city').optional().isString().isLength({ min: 1, max: 100 });
const id = param('id').isString().isLength({ min: 1, max: 100 }).withMessage('id is required');
const text = (field, min, max, { optional = false, nullable = false } = {}) => {
  let chain = body(field);
  if (optional) chain = chain.optional(nullable ? { values: 'null' } : undefined);
  return chain
    .isString()
    .withMessage(`${field} must be text`)
    .bail()
    .trim()
    .isLength({ min, max })
    .withMessage(`${field} must be ${min}–${max} characters`);
};
const slug = (optional) =>
  (optional ? body('slug').optional() : body('slug'))
    .isString()
    .bail()
    .trim()
    .toLowerCase()
    .matches(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .withMessage('slug: lowercase letters, numbers and dashes, e.g. pre-wedding')
    .isLength({ max: 60 });
const url = (field) =>
  body(field).optional({ values: 'null' }).isURL(httpsUrl).withMessage(`${field} must be a URL (upload with POST /uploads, kind cms)`);
const sortOrder = body('sort_order').optional().isInt({ min: 0, max: 1000 }).toInt();
const active = body('is_active').optional().isBoolean().toBoolean();

// ── Public ──
const categories = [
  lang,
  city,
  query('type')
    .optional()
    .isIn([...TYPES, 'photographer'])
    .withMessage(`type must be one of ${TYPES.join(', ')}`),
];
const home = [lang, city];
const suggest = [lang, city, query('q').isString().withMessage('q is required').bail().trim().isLength({ min: 1, max: 60 })];

// ── Admin: categories ──
const categoryFields = (isCreate) => [
  slug(!isCreate),
  text('name', 2, 80, { optional: !isCreate }),
  text('name_hi', 1, 80, { optional: true, nullable: true }),
  text('name_pa', 1, 80, { optional: true, nullable: true }),
  url('icon_url'),
  url('image_url'),
  body('partner_types').optional().isArray({ min: 1, max: 3 }).withMessage('partner_types: 1–3 of studio, freelancer, creator'),
  body('partner_types.*')
    .isIn(TYPES)
    .withMessage(`partner_types: ${TYPES.join(', ')}`),
  body('keywords').optional().isArray({ max: 30 }).withMessage('keywords: at most 30'),
  body('keywords.*').isString().trim().isLength({ min: 1, max: 60 }),
  sortOrder,
  active,
];
const createCategory = categoryFields(true);
const updateCategory = [id, ...categoryFields(false)];

// ── Admin: cities ──
const cityFields = (isCreate) => [
  text('name', 2, 100, { optional: !isCreate }),
  slug(!isCreate),
  text('state', 2, 100, { optional: true, nullable: true }),
  (isCreate ? body('code') : body('code').optional())
    .isString()
    .bail()
    .trim()
    .matches(/^[A-Za-z]{2,5}$/)
    .withMessage('code: 2–5 letters, e.g. LDH'),
  sortOrder,
  active,
];
const createCity = cityFields(true);
const updateCity = [param('id').isUUID().withMessage('id must be a UUID'), ...cityFields(false)];

// ── Admin: banners ──
const bannerFields = (isCreate) => [
  text('title', 2, 120, { optional: !isCreate }),
  text('subtitle', 1, 200, { optional: true, nullable: true }),
  (isCreate ? body('image_url') : body('image_url').optional())
    .isURL(httpsUrl)
    .withMessage('image_url must be a URL (upload with POST /uploads, kind cms)'),
  body('link_type')
    .optional()
    .isIn(LINK_TYPES)
    .withMessage(`link_type must be one of ${LINK_TYPES.join(', ')}`),
  text('link_value', 1, 500, { optional: true, nullable: true }),
  body('city_id').optional({ values: 'null' }).isUUID().withMessage('city_id must be a city id (null = every city)'),
  body('starts_at').optional({ values: 'null' }).isISO8601().withMessage('starts_at must be an ISO date-time'),
  body('ends_at').optional({ values: 'null' }).isISO8601().withMessage('ends_at must be an ISO date-time'),
  body('ends_at')
    .custom((end, { req }) => !end || !req.body.starts_at || new Date(end) > new Date(req.body.starts_at))
    .withMessage('ends_at must be after starts_at'),
  sortOrder,
  active,
];
const createBanner = bannerFields(true);
const updateBanner = [param('id').isUUID().withMessage('id must be a UUID'), ...bannerFields(false)];
const listBanners = [query('city_id').optional().isUUID()];
const uuidParam = [param('id').isUUID().withMessage('id must be a UUID')];

module.exports = {
  categories,
  home,
  suggest,
  createCategory,
  updateCategory,
  createCity,
  updateCity,
  createBanner,
  updateBanner,
  listBanners,
  byId: [id],
  uuidParam,
};
