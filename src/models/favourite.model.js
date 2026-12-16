const pool = require('../config/db');

// Partner ids the user saved, newest first.
const listPartnerIds = async (userId) => {
  const { rows } = await pool.query('SELECT partner_id FROM favourites WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
  return rows.map((r) => r.partner_id);
};

// Idempotent: returns true when newly added.
const add = async (userId, partnerId) => {
  const { rowCount } = await pool.query('INSERT INTO favourites (user_id, partner_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    userId,
    partnerId,
  ]);
  return rowCount === 1;
};

const remove = async (userId, partnerId) => {
  const { rowCount } = await pool.query('DELETE FROM favourites WHERE user_id = $1 AND partner_id = $2', [userId, partnerId]);
  return rowCount === 1;
};

module.exports = { listPartnerIds, add, remove };
