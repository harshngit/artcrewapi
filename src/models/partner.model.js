const pool = require('../config/db');

// Editable profile columns (PATCH /partners/me). Everything else is set by the system or admins.
const PROFILE_COLUMNS = [
  'display_name',
  'tagline',
  'bio',
  'area',
  'address',
  'lat',
  'lng',
  'owner_name',
  'handle',
  'followers',
  'experience_years',
  'day_rate',
  'hourly_rate',
  'min_hours',
  'size_sqft',
  'sets',
  'capacity',
];

// Lowest price a client can book: cheapest active package, else the day rate (hourly rate for studios).
const STARTING_PRICE_SQL = `
  CASE WHEN p.type = 'studio' THEN p.hourly_rate
       ELSE COALESCE((SELECT MIN(pp.price) FROM packages k JOIN package_prices pp ON pp.package_id = k.id
                      WHERE k.partner_id = p.id AND k.active AND k.deleted_at IS NULL), p.day_rate)
  END`;

// A partner is publicly visible when live and its owner account is active.
const LIVE_SQL = `p.status = 'live' AND p.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status = 'active'`;

// city_id defaults to Ludhiana (launch city) when not given.
const create = async ({ userId, type, cityId = null, displayName = null }, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO partners (user_id, type, display_name, city_id)
     VALUES ($1, $2, $3, COALESCE($4::uuid, (SELECT id FROM cities WHERE slug = 'ludhiana' AND deleted_at IS NULL LIMIT 1)))
     RETURNING *`,
    [userId, type, displayName, cityId]
  );
  return rows[0];
};

const findByUserId = async (userId, db = pool) => {
  const { rows } = await db.query(`SELECT * FROM partners WHERE user_id = $1 AND deleted_at IS NULL`, [userId]);
  return rows[0] || null;
};

const findById = async (id, db = pool) => {
  const { rows } = await db.query(`SELECT * FROM partners WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return rows[0] || null;
};

const findLiveById = async (id) => {
  const { rows } = await pool.query(
    `SELECT p.*, ${STARTING_PRICE_SQL} AS starting_price
     FROM partners p JOIN users u ON u.id = p.user_id
     WHERE p.id = $1 AND ${LIVE_SQL}`,
    [id]
  );
  return rows[0] || null;
};

const updateProfile = async (id, fields, db = pool) => {
  const columns = PROFILE_COLUMNS.filter((c) => fields[c] !== undefined);
  if (columns.length) {
    await db.query(`UPDATE partners SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
      id,
      ...columns.map((c) => fields[c]),
    ]);
  }
  return findById(id, db);
};

// Status / verification changes (submit, admin review). Stamps submitted_at / live_at the first time.
const setStatus = async (id, { status, verified }, db = pool) => {
  const { rows } = await db.query(
    `UPDATE partners SET
       status       = COALESCE($2::partner_status, status),
       verified     = COALESCE($3::boolean, verified),
       submitted_at = CASE WHEN $2 IN ('pending_kyc', 'live') THEN COALESCE(submitted_at, NOW()) ELSE submitted_at END,
       live_at      = CASE WHEN $2 = 'live' THEN COALESCE(live_at, NOW()) ELSE live_at END
     WHERE id = $1 RETURNING *`,
    [id, status ?? null, verified ?? null]
  );
  return rows[0] || null;
};

// Admin: feature on the home feed until a time (null = stop).
const setFeatured = async (id, until, db = pool) => {
  const { rows } = await db.query('UPDATE partners SET featured_until = $2 WHERE id = $1 RETURNING *', [id, until]);
  return rows[0] || null;
};

// ── Tags ── returns { [partnerId]: { specialty: [...], amenity: [...], ... } }
const getTags = async (partnerIds, kinds = null) => {
  if (!partnerIds.length) return {};
  const { rows } = await pool.query(
    `SELECT partner_id, kind, value FROM partner_tags
     WHERE partner_id = ANY($1::uuid[]) ${kinds ? 'AND kind = ANY($2::text[])' : ''}
     ORDER BY sort_order, value`,
    kinds ? [partnerIds, kinds] : [partnerIds]
  );
  const out = {};
  for (const r of rows) {
    out[r.partner_id] = out[r.partner_id] || {};
    (out[r.partner_id][r.kind] = out[r.partner_id][r.kind] || []).push(r.value);
  }
  return out;
};

// Replaces every tag of one kind. Duplicates (case-insensitive) are dropped, order is kept.
const replaceTags = async (partnerId, kind, values, db = pool) => {
  await db.query('DELETE FROM partner_tags WHERE partner_id = $1 AND kind = $2', [partnerId, kind]);
  const seen = new Set();
  const unique = values.filter((v) => !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
  if (unique.length) {
    await db.query(
      `INSERT INTO partner_tags (partner_id, kind, value, sort_order)
       SELECT $1, $2, v, (o - 1)::smallint FROM unnest($3::text[]) WITH ORDINALITY AS t(v, o)`,
      [partnerId, kind, unique]
    );
  }
};

// ── Media ── returns { [partnerId]: { cover, avatar, portfolio: [urls], albums: [{ name, photos: [urls] }] } }
// `portfolio` is every portfolio photo in order; `albums` groups the ones saved in a named album.
const getMedia = async (partnerIds, kinds = null) => {
  if (!partnerIds.length) return {};
  const { rows } = await pool.query(
    `SELECT partner_id, kind, url, album FROM media
     WHERE partner_id = ANY($1::uuid[]) ${kinds ? 'AND kind = ANY($2::text[])' : ''}
     ORDER BY sort_order, created_at`,
    kinds ? [partnerIds, kinds] : [partnerIds]
  );
  const out = {};
  for (const r of rows) {
    const m = (out[r.partner_id] = out[r.partner_id] || { cover: null, avatar: null, portfolio: [], albums: [] });
    if (r.kind !== 'portfolio') {
      m[r.kind] = r.url;
      continue;
    }
    m.portfolio.push(r.url);
    if (r.album) {
      let album = m.albums.find((a) => a.name === r.album);
      if (!album) m.albums.push((album = { name: r.album, photos: [] }));
      album.photos.push(r.url);
    }
  }
  return out;
};

// `urls`: a flat list, or for the portfolio [{ name, photos }] albums (kept in the given order).
const replaceMedia = async (partnerId, kind, urls, db = pool) => {
  await db.query('DELETE FROM media WHERE partner_id = $1 AND kind = $2', [partnerId, kind]);
  const rows = urls.flatMap((u) => (typeof u === 'string' ? [[u, null]] : u.photos.map((p) => [p, u.name.trim()])));
  if (rows.length) {
    await db.query(
      `INSERT INTO media (partner_id, kind, url, album, sort_order)
       SELECT $1, $2, u, a, (o - 1)::smallint FROM unnest($3::text[], $4::text[]) WITH ORDINALITY AS t(u, a, o)`,
      [partnerId, kind, rows.map((r) => r[0]), rows.map((r) => r[1])]
    );
  }
};

// ── Public listing ──
const SORTS = {
  rating: 'p.rating_avg DESC, p.review_count DESC, p.live_at DESC',
  reviews: 'p.review_count DESC, p.rating_avg DESC',
  price_asc: 'starting_price ASC NULLS LAST, p.rating_avg DESC',
  price_desc: 'starting_price DESC NULLS LAST, p.rating_avg DESC',
  newest: 'p.live_at DESC NULLS LAST',
};

// categoryTerms: lowercase tag values (a category's name + keywords); categoryTypes: partner types it covers.
const listLive = async ({ type, cityId, area, categoryTerms, categoryTypes, priceMin, priceMax, sort = 'rating', limit, offset }) => {
  const where = [LIVE_SQL];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (type) add('p.type = ?', type);
  if (cityId) add('p.city_id = ?', cityId);
  if (area) add("p.area ILIKE '%' || ? || '%'", area);
  if (categoryTerms) {
    add(
      `EXISTS (SELECT 1 FROM partner_tags t WHERE t.partner_id = p.id
               AND t.kind IN ('specialty', 'niche', 'studio_type') AND lower(t.value) = ANY(?::text[]))`,
      categoryTerms
    );
  }
  if (categoryTypes) add('p.type::text = ANY(?::text[])', categoryTypes);
  if (priceMin !== undefined) add(`(${STARTING_PRICE_SQL}) >= ?`, priceMin);
  if (priceMax !== undefined) add(`(${STARTING_PRICE_SQL}) <= ?`, priceMax);

  const { rows } = await pool.query(
    `SELECT p.*, ${STARTING_PRICE_SQL} AS starting_price, COUNT(*) OVER()::int AS total_count
     FROM partners p JOIN users u ON u.id = p.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${SORTS[sort] || SORTS.rating}, p.id
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return { partners: rows, total: rows[0]?.total_count || 0 };
};

// Live partners by id (any order), with starting price. Used by search and favourites.
const findLiveByIds = async (ids) => {
  if (!ids.length) return [];
  const { rows } = await pool.query(
    `SELECT p.*, ${STARTING_PRICE_SQL} AS starting_price
     FROM partners p JOIN users u ON u.id = p.user_id
     WHERE p.id = ANY($1::uuid[]) AND ${LIVE_SQL}`,
    [ids]
  );
  return rows;
};

// ── Admin ──
const adminList = async ({ status, type, q, limit, offset }) => {
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (status) add('p.status = ?', status);
  if (type) add('p.type = ?', type);
  if (q)
    add(
      "(p.display_name ILIKE '%' || ? || '%' OR u.name ILIKE '%' || ? || '%' OR u.email ILIKE '%' || ? || '%' OR u.phone ILIKE '%' || ? || '%')",
      q
    );

  const { rows } = await pool.query(
    `SELECT p.id, p.type, p.status, p.verified, p.display_name, p.area, p.submitted_at, p.live_at, p.created_at,
            json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'phone', u.phone, 'status', u.status) AS owner,
            COUNT(*) OVER()::int AS total_count
     FROM partners p JOIN users u ON u.id = p.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY p.submitted_at DESC NULLS LAST, p.created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { partners: rows, total };
};

module.exports = {
  PROFILE_COLUMNS,
  STARTING_PRICE_SQL,
  LIVE_SQL,
  create,
  findByUserId,
  findById,
  findLiveById,
  findLiveByIds,
  updateProfile,
  setStatus,
  setFeatured,
  getTags,
  replaceTags,
  getMedia,
  replaceMedia,
  listLive,
  adminList,
};
