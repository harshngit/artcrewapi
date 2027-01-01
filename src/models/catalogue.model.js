// Packages (with their events, exposed as `parts`) and add-ons.
const pool = require('../config/db');

const PACKAGE_SELECT = `
  SELECT k.id, k.partner_id, k.group_id, k.name, k.occasion, k.category, k.badge, k.description, k.fixed_price, pp.price, k.duration, k.deliverables,
         k.inclusions, k.bonuses, k.active, k.sort_order, k.created_at, k.updated_at,
         COALESCE((SELECT json_agg(json_build_object('id', e.id, 'name', e.name, 'price', e.price, 'duration', e.duration,
                                                     'deliverables', e.deliverables, 'inclusions', e.inclusions)
                                   ORDER BY e.sort_order, e.created_at)
                   FROM package_events e WHERE e.package_id = k.id), '[]'::json) AS parts
  FROM packages k JOIN package_prices pp ON pp.package_id = k.id`;

const PACKAGE_COLUMNS = [
  'group_id',
  'name',
  'occasion',
  'category',
  'badge',
  'description',
  'fixed_price',
  'duration',
  'deliverables',
  'inclusions',
  'bonuses',
  'active',
  'sort_order',
];
const JSON_COLUMNS = new Set(['deliverables', 'inclusions', 'bonuses']);

const toDb = (col, value) => (JSON_COLUMNS.has(col) ? JSON.stringify(value) : value);

// Packages of one or more partners, ordered for display.
const listPackages = async (partnerIds, { activeOnly = false } = {}, db = pool) => {
  if (!partnerIds.length) return [];
  const { rows } = await db.query(
    `${PACKAGE_SELECT}
     WHERE k.partner_id = ANY($1::uuid[]) AND k.deleted_at IS NULL ${activeOnly ? 'AND k.active' : ''}
     ORDER BY k.sort_order, k.created_at`,
    [partnerIds]
  );
  return rows;
};

const findPackage = async (partnerId, id, db = pool) => {
  const { rows } = await db.query(`${PACKAGE_SELECT} WHERE k.id = $1 AND k.partner_id = $2 AND k.deleted_at IS NULL`, [id, partnerId]);
  return rows[0] || null;
};

const countPackages = async (partnerId, db = pool) => {
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM packages WHERE partner_id = $1 AND deleted_at IS NULL', [partnerId]);
  return rows[0].n;
};

const replaceParts = async (packageId, parts, db) => {
  await db.query('DELETE FROM package_events WHERE package_id = $1', [packageId]);
  for (const [i, part] of parts.entries()) {
    await db.query(
      `INSERT INTO package_events (package_id, name, price, duration, deliverables, inclusions, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        packageId,
        part.name,
        part.price ?? null,
        part.duration ?? null,
        JSON.stringify(part.deliverables || []),
        JSON.stringify(part.inclusions || []),
        i,
      ]
    );
  }
};

// `db` must be a transaction client (package + parts are written together).
const createPackage = async (partnerId, data, db) => {
  const columns = PACKAGE_COLUMNS.filter((c) => data[c] !== undefined);
  const { rows } = await db.query(
    `INSERT INTO packages (partner_id${columns.map((c) => `, ${c}`).join('')})
     VALUES ($1${columns.map((_, i) => `, $${i + 2}`).join('')}) RETURNING id`,
    [partnerId, ...columns.map((c) => toDb(c, data[c]))]
  );
  if (data.parts) await replaceParts(rows[0].id, data.parts, db);
  return findPackage(partnerId, rows[0].id, db);
};

// Partial update. `parts`, when present, replaces every event of the package.
const updatePackage = async (partnerId, id, data, db) => {
  const columns = PACKAGE_COLUMNS.filter((c) => data[c] !== undefined);
  if (columns.length) {
    await db.query(
      `UPDATE packages SET ${columns.map((c, i) => `${c} = $${i + 3}`).join(', ')}
       WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL`,
      [id, partnerId, ...columns.map((c) => toDb(c, data[c]))]
    );
  }
  if (data.parts !== undefined) await replaceParts(id, data.parts, db);
  return findPackage(partnerId, id, db);
};

const deletePackage = async (partnerId, id) => {
  const { rowCount } = await pool.query(
    'UPDATE packages SET deleted_at = NOW(), active = FALSE WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL',
    [id, partnerId]
  );
  return rowCount === 1;
};

// ── Add-ons ──
const ADDON_SELECT =
  'SELECT id, partner_id, group_id, package_id, name, description, price, kind, active, sort_order, created_at, updated_at FROM addons';
const ADDON_COLUMNS = ['group_id', 'package_id', 'name', 'description', 'price', 'kind', 'active', 'sort_order'];

const listAddons = async (partnerIds, { activeOnly = false } = {}) => {
  if (!partnerIds.length) return [];
  const { rows } = await pool.query(
    `${ADDON_SELECT} WHERE partner_id = ANY($1::uuid[]) AND deleted_at IS NULL ${activeOnly ? 'AND active' : ''}
     ORDER BY sort_order, created_at`,
    [partnerIds]
  );
  return rows;
};

const findAddon = async (partnerId, id) => {
  const { rows } = await pool.query(`${ADDON_SELECT} WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL`, [id, partnerId]);
  return rows[0] || null;
};

const countAddons = async (partnerId) => {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM addons WHERE partner_id = $1 AND deleted_at IS NULL', [partnerId]);
  return rows[0].n;
};

const createAddon = async (partnerId, data) => {
  const columns = ADDON_COLUMNS.filter((c) => data[c] !== undefined);
  const { rows } = await pool.query(
    `INSERT INTO addons (partner_id${columns.map((c) => `, ${c}`).join('')})
     VALUES ($1${columns.map((_, i) => `, $${i + 2}`).join('')}) RETURNING id`,
    [partnerId, ...columns.map((c) => data[c])]
  );
  return findAddon(partnerId, rows[0].id);
};

const updateAddon = async (partnerId, id, data) => {
  const columns = ADDON_COLUMNS.filter((c) => data[c] !== undefined);
  if (columns.length) {
    await pool.query(
      `UPDATE addons SET ${columns.map((c, i) => `${c} = $${i + 3}`).join(', ')}
       WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL`,
      [id, partnerId, ...columns.map((c) => data[c])]
    );
  }
  return findAddon(partnerId, id);
};

const deleteAddon = async (partnerId, id) => {
  const { rowCount } = await pool.query(
    'UPDATE addons SET deleted_at = NOW(), active = FALSE WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL',
    [id, partnerId]
  );
  return rowCount === 1;
};

// ── Main packages (package_groups) ──
const GROUP_SELECT = `SELECT id, partner_id, name, category, description, cover_url, facilities, terms, booking_amount, active,
  sort_order, created_at, updated_at FROM package_groups`;
const GROUP_COLUMNS = ['name', 'category', 'description', 'cover_url', 'facilities', 'terms', 'booking_amount', 'active', 'sort_order'];
const GROUP_JSON = new Set(['facilities', 'terms']);
const groupValue = (c, v) => (GROUP_JSON.has(c) ? JSON.stringify(v) : v);

const listGroups = async (partnerIds, { activeOnly = false } = {}) => {
  if (!partnerIds.length) return [];
  const { rows } = await pool.query(
    `${GROUP_SELECT} WHERE partner_id = ANY($1::uuid[]) AND deleted_at IS NULL ${activeOnly ? 'AND active' : ''}
     ORDER BY sort_order, created_at`,
    [partnerIds]
  );
  return rows;
};

const findGroup = async (partnerId, id) => {
  const { rows } = await pool.query(`${GROUP_SELECT} WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL`, [id, partnerId]);
  return rows[0] || null;
};

const countGroups = async (partnerId) => {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM package_groups WHERE partner_id = $1 AND deleted_at IS NULL', [
    partnerId,
  ]);
  return rows[0].n;
};

const createGroup = async (partnerId, data) => {
  const columns = GROUP_COLUMNS.filter((c) => data[c] !== undefined);
  const { rows } = await pool.query(
    `INSERT INTO package_groups (partner_id${columns.map((c) => `, ${c}`).join('')})
     VALUES ($1${columns.map((_, i) => `, $${i + 2}`).join('')}) RETURNING id`,
    [partnerId, ...columns.map((c) => groupValue(c, data[c]))]
  );
  return findGroup(partnerId, rows[0].id);
};

const updateGroup = async (partnerId, id, data) => {
  const columns = GROUP_COLUMNS.filter((c) => data[c] !== undefined);
  if (columns.length) {
    await pool.query(
      `UPDATE package_groups SET ${columns.map((c, i) => `${c} = $${i + 3}`).join(', ')}
       WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL`,
      [id, partnerId, ...columns.map((c) => groupValue(c, data[c]))]
    );
  }
  return findGroup(partnerId, id);
};

// Sub packages and add-ons still in the main package (deleting it is refused while it has any).
const groupUsage = async (id) => {
  const { rows } = await pool.query(
    `SELECT (SELECT COUNT(*) FROM packages WHERE group_id = $1 AND deleted_at IS NULL)::int AS packages,
            (SELECT COUNT(*) FROM addons WHERE group_id = $1 AND deleted_at IS NULL)::int AS addons`,
    [id]
  );
  return rows[0];
};

const deleteGroup = async (partnerId, id) => {
  const { rowCount } = await pool.query(
    'UPDATE package_groups SET deleted_at = NOW(), active = FALSE WHERE id = $1 AND partner_id = $2 AND deleted_at IS NULL',
    [id, partnerId]
  );
  return rowCount === 1;
};

module.exports = {
  listGroups,
  findGroup,
  countGroups,
  createGroup,
  updateGroup,
  groupUsage,
  deleteGroup,
  listPackages,
  findPackage,
  countPackages,
  createPackage,
  updatePackage,
  deletePackage,
  listAddons,
  findAddon,
  countAddons,
  createAddon,
  updateAddon,
  deleteAddon,
};
