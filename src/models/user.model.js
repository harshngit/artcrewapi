const pool = require('../config/db');

// Everything safe to send to a client — never password_hash / provider ids.
const PUBLIC_COLUMNS = `
  u.id, u.name, u.phone, u.email, u.role, u.status, u.profile_image, u.language, u.area,
  u.city_id, c.name AS city_name, u.is_phone_verified, u.phone_verified_at, u.is_email_verified, u.auth_provider,
  (u.password_hash IS NOT NULL) AS has_password,
  (u.google_id IS NOT NULL) AS google_linked, (u.apple_id IS NOT NULL) AS apple_linked,
  u.last_login_at, u.created_at, u.updated_at, u.deleted_at
`;
const FROM = 'FROM users u LEFT JOIN cities c ON c.id = u.city_id';

const UPDATABLE = [
  'name',
  'phone',
  'email',
  'password_hash',
  'role',
  'status',
  'profile_image',
  'language',
  'area',
  'city_id',
  'is_phone_verified',
  'phone_verified_at',
  'is_email_verified',
  'google_id',
  'apple_id',
  'last_login_at',
];

const findById = async (id, { includeDeleted = false } = {}, db = pool) => {
  const { rows } = await db.query(`SELECT ${PUBLIC_COLUMNS} ${FROM} WHERE u.id = $1 ${includeDeleted ? '' : 'AND u.deleted_at IS NULL'}`, [
    id,
  ]);
  return rows[0] || null;
};

// Live (non-deleted) account matching one unique column.
const findBy = async (column, value, db = pool) => {
  if (!['phone', 'email', 'google_id', 'apple_id'].includes(column)) throw new Error(`bad column ${column}`);
  const { rows } = await db.query(`SELECT ${PUBLIC_COLUMNS} ${FROM} WHERE u.${column} = $1 AND u.deleted_at IS NULL`, [value]);
  return rows[0] || null;
};

// Staff password login needs the hash — only place it is ever selected.
const findStaffByEmailWithPassword = async (email) => {
  const { rows } = await pool.query(
    `SELECT ${PUBLIC_COLUMNS}, u.password_hash ${FROM}
     WHERE u.email = $1 AND u.deleted_at IS NULL AND u.role IN ('admin', 'support', 'finance')`,
    [email]
  );
  return rows[0] || null;
};

// App password login (any role): live account + its hash, looked up by phone or email.
const findWithPasswordBy = async (column, value) => {
  if (!['phone', 'email'].includes(column)) throw new Error(`bad column ${column}`);
  const { rows } = await pool.query(`SELECT ${PUBLIC_COLUMNS}, u.password_hash ${FROM} WHERE u.${column} = $1 AND u.deleted_at IS NULL`, [
    value,
  ]);
  return rows[0] || null;
};

const getPasswordHash = async (id) => {
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [id]);
  return rows[0]?.password_hash || null;
};

const create = async (data, db = pool) => {
  const columns = [
    'name',
    'phone',
    'email',
    'password_hash',
    'role',
    'status',
    'profile_image',
    'language',
    'area',
    'city_id',
    'is_phone_verified',
    'phone_verified_at',
    'is_email_verified',
    'google_id',
    'apple_id',
    'auth_provider',
  ].filter((col) => data[col] !== undefined);
  const values = columns.map((col) => data[col]);
  const placeholders = columns.map((_, i) => `$${i + 1}`);

  const { rows } = await db.query(`INSERT INTO users (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING id`, values);
  return findById(rows[0].id, {}, db);
};

// Partial update: only keys present in `fields` (and whitelisted) are written.
const update = async (id, fields, db = pool) => {
  const columns = UPDATABLE.filter((col) => fields[col] !== undefined);
  if (columns.length) {
    const sets = columns.map((col, i) => `${col} = $${i + 2}`);
    await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $1 AND deleted_at IS NULL`, [id, ...columns.map((col) => fields[col])]);
  }
  return findById(id, {}, db);
};

const softDelete = async (id, db = pool) => {
  await db.query(`UPDATE users SET status = 'deleted', deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL`, [id]);
};

const list = async ({ role, status, cityId, q, includeDeleted, limit, offset }) => {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };

  if (!includeDeleted) where.push('u.deleted_at IS NULL');
  if (role) add('u.role = ?', role);
  if (status) add('u.status = ?', status);
  if (cityId) add('u.city_id = ?', cityId);
  if (q) {
    params.push(`%${q}%`);
    const p = `$${params.length}`;
    where.push(`(u.name ILIKE ${p} OR u.phone ILIKE ${p} OR u.email ILIKE ${p})`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ rows }, count] = await Promise.all([
    pool.query(
      `SELECT ${PUBLIC_COLUMNS} ${FROM} ${whereSql}
       ORDER BY u.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    pool.query(`SELECT COUNT(*)::int AS total ${FROM} ${whereSql}`, params),
  ]);
  return { users: rows, total: count.rows[0].total };
};

module.exports = {
  findById,
  findBy,
  findStaffByEmailWithPassword,
  findWithPasswordBy,
  getPasswordHash,
  create,
  update,
  softDelete,
  list,
};
