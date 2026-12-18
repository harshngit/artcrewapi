// Master data (categories, cities), home banners, home-feed partner sections and search suggestions.
const pool = require('../config/db');
const { STARTING_PRICE_SQL, LIVE_SQL } = require('./partner.model');

// A partner matches a category when a specialty / niche / studio-type tag equals its name or a keyword.
const CATEGORY_MATCH_SQL = (catAlias, partnerAlias = 'p') => `EXISTS (
  SELECT 1 FROM partner_tags t WHERE t.partner_id = ${partnerAlias}.id AND t.kind IN ('specialty', 'niche', 'studio_type')
    AND (lower(t.value) = lower(${catAlias}.name) OR lower(t.value) = ANY(${catAlias}.keywords)))
  AND ${partnerAlias}.type::text = ANY(${catAlias}.partner_types)`;

// ─────────────────────────── Categories ───────────────────────────

const CATEGORY_COLUMNS =
  'c.id, c.slug, c.name, c.name_hi, c.name_pa, c.icon_url, c.image_url, c.partner_types, c.keywords, c.sort_order, c.is_active, c.created_at, c.updated_at';

// With the number of live partners in it (optionally in one city).
const listCategories = async ({ activeOnly = true, type = null, cityId = null } = {}) => {
  const { rows } = await pool.query(
    `SELECT ${CATEGORY_COLUMNS},
            (SELECT COUNT(*)::int FROM partners p JOIN users u ON u.id = p.user_id
             WHERE ${LIVE_SQL} AND ($3::uuid IS NULL OR p.city_id = $3) AND ${CATEGORY_MATCH_SQL('c')}) AS partner_count
     FROM categories c
     WHERE ($1::boolean IS FALSE OR c.is_active) AND ($2::text IS NULL OR $2 = ANY(c.partner_types))
     ORDER BY c.sort_order, c.name`,
    [activeOnly, type, cityId]
  );
  return rows;
};

const findCategory = async (idOrSlug) => {
  const { rows } = await pool.query(`SELECT ${CATEGORY_COLUMNS} FROM categories c WHERE c.id::text = $1 OR c.slug = $1`, [idOrSlug]);
  return rows[0] || null;
};

const CATEGORY_FIELDS = [
  'slug',
  'name',
  'name_hi',
  'name_pa',
  'icon_url',
  'image_url',
  'partner_types',
  'keywords',
  'sort_order',
  'is_active',
];

const createCategory = async (fields) => {
  const cols = CATEGORY_FIELDS.filter((c) => fields[c] !== undefined);
  const { rows } = await pool.query(
    `INSERT INTO categories (${cols.join(', ')}) VALUES (${cols.map((c, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    cols.map((c) => fields[c])
  );
  return findCategory(rows[0].id);
};

const updateCategory = async (id, fields) => {
  const cols = CATEGORY_FIELDS.filter((c) => fields[c] !== undefined);
  if (cols.length) {
    await pool.query(`UPDATE categories SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
      id,
      ...cols.map((c) => fields[c]),
    ]);
  }
  return findCategory(id);
};

const deleteCategory = async (id) => (await pool.query('DELETE FROM categories WHERE id = $1', [id])).rowCount > 0;

// ─────────────────────────── Cities ───────────────────────────

const CITY_COLUMNS = 'id, name, slug, state, code, is_active, sort_order, created_at, updated_at';

const listCities = async ({ activeOnly = true } = {}) => {
  const { rows } = await pool.query(
    `SELECT ${CITY_COLUMNS},
            (SELECT COUNT(*)::int FROM partners p JOIN users u ON u.id = p.user_id WHERE ${LIVE_SQL} AND p.city_id = cities.id) AS partner_count
     FROM cities WHERE deleted_at IS NULL AND ($1::boolean IS FALSE OR is_active)
     ORDER BY sort_order, name`,
    [activeOnly]
  );
  return rows;
};

const findCity = async (idOrSlug) => {
  const { rows } = await pool.query(`SELECT ${CITY_COLUMNS} FROM cities WHERE deleted_at IS NULL AND (id::text = $1 OR slug = $1)`, [
    idOrSlug,
  ]);
  return rows[0] || null;
};

const CITY_FIELDS = ['name', 'slug', 'state', 'code', 'is_active', 'sort_order'];

const createCity = async (fields) => {
  const cols = CITY_FIELDS.filter((c) => fields[c] !== undefined);
  const { rows } = await pool.query(
    `INSERT INTO cities (${cols.join(', ')}) VALUES (${cols.map((c, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    cols.map((c) => fields[c])
  );
  return findCity(rows[0].id);
};

const updateCity = async (id, fields) => {
  const cols = CITY_FIELDS.filter((c) => fields[c] !== undefined);
  if (cols.length) {
    await pool.query(`UPDATE cities SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
      id,
      ...cols.map((c) => fields[c]),
    ]);
  }
  return findCity(id);
};

// ─────────────────────────── Banners ───────────────────────────

const BANNER_COLUMNS =
  'id, title, subtitle, image_url, link_type, link_value, city_id, starts_at, ends_at, sort_order, is_active, created_at, updated_at';
const BANNER_FIELDS = [
  'title',
  'subtitle',
  'image_url',
  'link_type',
  'link_value',
  'city_id',
  'starts_at',
  'ends_at',
  'sort_order',
  'is_active',
];

const listBanners = async ({ cityId } = {}) => {
  const { rows } = await pool.query(
    `SELECT ${BANNER_COLUMNS} FROM banners WHERE ($1::uuid IS NULL OR city_id IS NULL OR city_id = $1) ORDER BY sort_order, created_at DESC`,
    [cityId || null]
  );
  return rows;
};

// Live now: active, inside its schedule, for this city or every city.
const liveBanners = async (cityId) => {
  const { rows } = await pool.query(
    `SELECT ${BANNER_COLUMNS} FROM banners
     WHERE is_active AND (city_id IS NULL OR city_id = $1)
       AND (starts_at IS NULL OR starts_at <= NOW()) AND (ends_at IS NULL OR ends_at > NOW())
     ORDER BY sort_order, created_at DESC LIMIT 10`,
    [cityId]
  );
  return rows;
};

const findBanner = async (id) => {
  const { rows } = await pool.query(`SELECT ${BANNER_COLUMNS} FROM banners WHERE id = $1`, [id]);
  return rows[0] || null;
};

const createBanner = async (fields) => {
  const cols = BANNER_FIELDS.filter((c) => fields[c] !== undefined);
  const { rows } = await pool.query(
    `INSERT INTO banners (${cols.join(', ')}) VALUES (${cols.map((c, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    cols.map((c) => fields[c])
  );
  return findBanner(rows[0].id);
};

const updateBanner = async (id, fields) => {
  const cols = BANNER_FIELDS.filter((c) => fields[c] !== undefined);
  if (cols.length) {
    await pool.query(`UPDATE banners SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
      id,
      ...cols.map((c) => fields[c]),
    ]);
  }
  return findBanner(id);
};

const deleteBanner = async (id) => (await pool.query('DELETE FROM banners WHERE id = $1', [id])).rowCount > 0;

// ─────────────────────────── Home sections ───────────────────────────

const SECTION_ORDER = {
  featured: 'p.featured_until DESC, p.rating_avg DESC',
  top_rated: 'p.rating_avg DESC, p.review_count DESC',
  new: 'p.live_at DESC NULLS LAST',
  popular: 'p.shoots_done DESC, p.review_count DESC, p.rating_avg DESC',
};

// Live partners of a city for one home section.
const homePartners = async ({ cityId, section, type = null, limit = 10 }) => {
  const extra = {
    featured: 'AND p.featured_until > NOW()',
    top_rated: 'AND p.review_count > 0',
    new: '',
    popular: '',
  }[section];
  const { rows } = await pool.query(
    `SELECT p.*, ${STARTING_PRICE_SQL} AS starting_price
     FROM partners p JOIN users u ON u.id = p.user_id
     WHERE ${LIVE_SQL} AND p.city_id = $1 AND ($2::text IS NULL OR p.type::text = $2) ${extra}
     ORDER BY ${SECTION_ORDER[section]}, p.id
     LIMIT $3`,
    [cityId, type, limit]
  );
  return rows;
};

// ─────────────────────────── Suggestions ───────────────────────────

const suggest = async (q, cityId) => {
  const term = q.toLowerCase();
  const [partners, categories, areas] = await Promise.all([
    pool.query(
      `SELECT p.id, p.display_name AS name, p.type, p.area, p.verified,
              (SELECT url FROM media m WHERE m.partner_id = p.id AND m.kind = 'avatar' LIMIT 1) AS avatar
       FROM partners p JOIN users u ON u.id = p.user_id
       WHERE ${LIVE_SQL} AND ($2::uuid IS NULL OR p.city_id = $2)
         AND (lower(p.display_name) LIKE '%' || $1 || '%' OR lower(COALESCE(p.handle, '')) LIKE $1 || '%')
       ORDER BY (lower(p.display_name) LIKE $1 || '%') DESC, p.rating_avg DESC
       LIMIT 5`,
      [term, cityId]
    ),
    pool.query(
      `SELECT slug, name, name_hi, name_pa, icon_url FROM categories
       WHERE is_active AND (lower(name) LIKE '%' || $1 || '%' OR EXISTS (SELECT 1 FROM unnest(keywords) k WHERE k LIKE $1 || '%'))
       ORDER BY (lower(name) LIKE $1 || '%') DESC, sort_order LIMIT 5`,
      [term]
    ),
    pool.query(
      `SELECT p.area, COUNT(*)::int AS partner_count
       FROM partners p JOIN users u ON u.id = p.user_id
       WHERE ${LIVE_SQL} AND ($2::uuid IS NULL OR p.city_id = $2) AND p.area IS NOT NULL AND lower(p.area) LIKE '%' || $1 || '%'
       GROUP BY p.area ORDER BY COUNT(*) DESC, p.area LIMIT 5`,
      [term, cityId]
    ),
  ]);
  return { partners: partners.rows, categories: categories.rows, areas: areas.rows };
};

module.exports = {
  CATEGORY_MATCH_SQL,
  listCategories,
  findCategory,
  createCategory,
  updateCategory,
  deleteCategory,
  listCities,
  findCity,
  createCity,
  updateCity,
  listBanners,
  liveBanners,
  findBanner,
  createBanner,
  updateBanner,
  deleteBanner,
  homePartners,
  suggest,
};
