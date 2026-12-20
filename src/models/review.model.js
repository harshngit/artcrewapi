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

// Public shape: the client's first name only, plus the partner's reply. `replied` (partner's own list) filters.
const listForPartner = async (partnerId, { limit = 10, offset = 0, replied } = {}) => {
  const { rows } = await pool.query(
    `SELECT r.id, split_part(COALESCE(u.name, 'Client'), ' ', 1) AS name, u.profile_image AS avatar, r.rating, r.text,
            r.created_at AS "when",
            CASE WHEN r.reply IS NULL THEN NULL
                 ELSE json_build_object('text', r.reply, 'at', r.reply_at, 'edited_at', r.reply_edited_at) END AS reply,
            COUNT(*) OVER()::int AS total_count
     FROM reviews r JOIN users u ON u.id = r.client_id
     WHERE r.partner_id = $1 AND NOT r.hidden AND ($4::boolean IS NULL OR (r.reply IS NOT NULL) = $4)
     ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`,
    [partnerId, limit, offset, replied ?? null]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { reviews: rows, total };
};

// A review with who may act on it (the partner's owner user, the client) and the booking code.
const findWithParties = async (id, db = pool, { forUpdate = false } = {}) => {
  const { rows } = await db.query(
    `SELECT r.*, p.user_id AS partner_user_id, p.display_name AS partner_name, b.code AS booking_code
     FROM reviews r JOIN partners p ON p.id = r.partner_id JOIN bookings b ON b.id = r.booking_id
     WHERE r.id = $1 ${forUpdate ? 'FOR UPDATE OF r' : ''}`,
    [id]
  );
  return rows[0] || null;
};

// `edited`: an edit of an existing reply (keeps reply_at, stamps reply_edited_at). text null removes the reply.
const setReply = async (db, id, text, { edited = false } = {}) => {
  await db.query(
    `UPDATE reviews SET reply = $2::text,
            reply_at = CASE WHEN $2::text IS NULL THEN NULL WHEN $3 THEN reply_at ELSE NOW() END,
            reply_edited_at = CASE WHEN $2::text IS NOT NULL AND $3 THEN NOW() ELSE NULL END
     WHERE id = $1`,
    [id, text, edited]
  );
};

// False when this user already reported the review.
const addReport = async ({ reviewId, reporterId, reason, note }) => {
  const { rowCount } = await pool.query(
    `INSERT INTO review_reports (review_id, reporter_id, reason, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT (review_id, reporter_id) DO NOTHING`,
    [reviewId, reporterId, reason, note || null]
  );
  return rowCount === 1;
};

// Closes the open reports of a review: 'dismissed' (kept) or 'hidden'. Returns how many.
const resolveReports = async (db, reviewId, status, actorId) => {
  const { rowCount } = await db.query(
    `UPDATE review_reports SET status = $2, resolved_by = $3, resolved_at = NOW() WHERE review_id = $1 AND status = 'open'`,
    [reviewId, status, actorId]
  );
  return rowCount;
};

module.exports = { create, recomputePartner, listForPartner, findWithParties, setReply, addReport, resolveReports };
