const pool = require('../config/db');

const COLUMNS = `
  a.id, a.label, a.line1, a.line2, a.landmark, a.area, a.city_id,
  COALESCE(c.name, a.city_name) AS city_name, a.state, a.pincode, a.lat, a.lng,
  a.is_default, a.created_at, a.updated_at
`;
const FROM = 'FROM user_addresses a LEFT JOIN cities c ON c.id = a.city_id';
const FIELDS = ['label', 'line1', 'line2', 'landmark', 'area', 'city_id', 'city_name', 'state', 'pincode', 'lat', 'lng', 'is_default'];

const listForUser = async (userId) => {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} ${FROM} WHERE a.user_id = $1 AND a.deleted_at IS NULL
     ORDER BY a.is_default DESC, a.created_at DESC`,
    [userId]
  );
  return rows;
};

const findForUser = async (userId, id, db = pool) => {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM} WHERE a.id = $1 AND a.user_id = $2 AND a.deleted_at IS NULL`,
    [id, userId]
  );
  return rows[0] || null;
};

const countForUser = async (userId, db = pool) => {
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS n FROM user_addresses WHERE user_id = $1 AND deleted_at IS NULL',
    [userId]
  );
  return rows[0].n;
};

const clearDefault = (userId, db = pool) =>
  db.query(
    'UPDATE user_addresses SET is_default = FALSE WHERE user_id = $1 AND is_default AND deleted_at IS NULL',
    [userId]
  );

const create = async (userId, data, db = pool) => {
  const columns = FIELDS.filter((f) => data[f] !== undefined);
  const { rows } = await db.query(
    `INSERT INTO user_addresses (user_id, ${columns.join(', ')})
     VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`,
    [userId, ...columns.map((f) => data[f])]
  );
  return findForUser(userId, rows[0].id, db);
};

const update = async (userId, id, data, db = pool) => {
  const columns = FIELDS.filter((f) => data[f] !== undefined);
  if (columns.length) {
    await db.query(
      `UPDATE user_addresses SET ${columns.map((f, i) => `${f} = $${i + 3}`).join(', ')}
       WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [id, userId, ...columns.map((f) => data[f])]
    );
  }
  return findForUser(userId, id, db);
};

const softDelete = (userId, id, db = pool) =>
  db.query(
    `UPDATE user_addresses SET deleted_at = NOW(), is_default = FALSE
     WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [id, userId]
  );

// After the default address is deleted, promote the most recent remaining one.
const promoteLatestToDefault = (userId, db = pool) =>
  db.query(
    `UPDATE user_addresses SET is_default = TRUE
     WHERE id = (SELECT id FROM user_addresses WHERE user_id = $1 AND deleted_at IS NULL
                 ORDER BY created_at DESC LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM user_addresses WHERE user_id = $1 AND is_default AND deleted_at IS NULL)`,
    [userId]
  );

module.exports = { listForUser, findForUser, countForUser, clearDefault, create, update, softDelete, promoteLatestToDefault };
