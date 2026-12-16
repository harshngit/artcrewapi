const pool = require('../config/db');

const create = async (db, { bookingId, clientId, partnerId, rating, text }) => {
  const { rows } = await db.query(
    `INSERT INTO reviews (booking_id, client_id, partner_id, rating, text) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, rating, text, created_at`,
    [bookingId, clientId, partnerId, rating, text || null]
  );
  return rows[0];
};

// Keeps partners.rating_avg / review_count equal to the visible reviews.
const recomputePartner = (db, partnerId) =>
  db.query(
    `UPDATE partners SET
       rating_avg   = COALESCE((SELECT ROUND(AVG(rating)::numeric, 1) FROM reviews WHERE partner_id = $1 AND NOT hidden), 0),
       review_count = (SELECT COUNT(*) FROM reviews WHERE partner_id = $1 AND NOT hidden)
     WHERE id = $1`,
    [partnerId]
  );

// Public shape: the client's first name only.
const listForPartner = async (partnerId, { limit = 10, offset = 0 } = {}) => {
  const { rows } = await pool.query(
    `SELECT r.id, split_part(COALESCE(u.name, 'Client'), ' ', 1) AS name, u.profile_image AS avatar, r.rating, r.text,
            r.created_at AS "when", COUNT(*) OVER()::int AS total_count
     FROM reviews r JOIN users u ON u.id = r.client_id
     WHERE r.partner_id = $1 AND NOT r.hidden
     ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`,
    [partnerId, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { reviews: rows, total };
};

module.exports = { create, recomputePartner, listForPartner };
