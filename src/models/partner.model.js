const pool = require('../config/db');

const COLUMNS = 'id, type, status';

// city_id defaults to Ludhiana (launch city) when not given.
const create = async ({ userId, type, cityId = null }, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO partners (user_id, type, city_id)
     VALUES ($1, $2, COALESCE($3::uuid, (SELECT id FROM cities WHERE slug = 'ludhiana' AND deleted_at IS NULL LIMIT 1)))
     RETURNING ${COLUMNS}`,
    [userId, type, cityId]
  );
  return rows[0];
};

const findByUserId = async (userId, db = pool) => {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM partners WHERE user_id = $1 AND deleted_at IS NULL`, [userId]);
  return rows[0] || null;
};

module.exports = { create, findByUserId };
