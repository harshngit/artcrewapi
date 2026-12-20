const pool = require('../config/db');

// One thread per booking; safe to call again.
const ensureForBooking = async (bookingId, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO chat_threads (booking_id) VALUES ($1)
     ON CONFLICT (booking_id) DO UPDATE SET booking_id = EXCLUDED.booking_id
     RETURNING id`,
    [bookingId]
  );
  return rows[0].id;
};

// One thread per enquiry (chat before booking); safe to call again.
const ensureForEnquiry = async (enquiryId, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO chat_threads (enquiry_id) VALUES ($1)
     ON CONFLICT (enquiry_id) DO UPDATE SET enquiry_id = EXCLUDED.enquiry_id
     RETURNING id`,
    [enquiryId]
  );
  return rows[0].id;
};

// Thread + its parties. A thread belongs to a booking or to an enquiry: client / partner come from whichever it is.
const THREAD_SELECT = `
  SELECT t.*, b.code AS booking_code, b.status AS booking_status,
         e.code AS enquiry_code, e.shoot_type AS enquiry_shoot_type,
         CASE WHEN e.status IN ('open', 'quoted') AND e.dates[1] < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
              THEN 'expired' ELSE e.status END AS enquiry_status,
         to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(COALESCE(b.dates, e.dates)) AS d)) AS date_list,
         COALESCE(b.client_id, e.client_id) AS client_id, p.user_id AS partner_user_id, p.id AS partner_id,
         p.display_name AS partner_name,
         (SELECT url FROM media m WHERE m.partner_id = p.id AND m.kind = 'avatar' LIMIT 1) AS partner_avatar,
         u.name AS client_name, u.profile_image AS client_avatar
  FROM chat_threads t
  LEFT JOIN bookings b ON b.id = t.booking_id
  LEFT JOIN enquiries e ON e.id = t.enquiry_id
  JOIN partners p ON p.id = COALESCE(b.partner_id, e.partner_id)
  JOIN users u ON u.id = COALESCE(b.client_id, e.client_id)`;

const findById = async (id) => {
  const { rows } = await pool.query(`${THREAD_SELECT} WHERE t.id = $1`, [id]);
  return rows[0] || null;
};

const findByBooking = async (bookingId) => {
  const { rows } = await pool.query(`${THREAD_SELECT} WHERE t.booking_id = $1`, [bookingId]);
  return rows[0] || null;
};

const findByEnquiry = async (enquiryId) => {
  const { rows } = await pool.query(`${THREAD_SELECT} WHERE t.enquiry_id = $1`, [enquiryId]);
  return rows[0] || null;
};

// The user's threads (bookings and enquiries), latest activity first, with their unread count.
const listForUser = async (userId, { limit, offset }) => {
  const { rows } = await pool.query(
    `SELECT x.*, COUNT(*) OVER()::int AS total_count,
            (SELECT COUNT(*)::int FROM chat_messages m
             WHERE m.thread_id = x.id AND m.sender_id <> $1
               AND m.created_at > COALESCE(CASE WHEN x.client_id = $1 THEN x.client_last_read_at ELSE x.partner_last_read_at END,
                                           '-infinity'::timestamptz)) AS unread_count
     FROM (${THREAD_SELECT}) x
     WHERE x.client_id = $1 OR x.partner_user_id = $1
     ORDER BY COALESCE(x.last_message_at, x.created_at) DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { threads: rows, total };
};

const unreadTotal = async (userId) => {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n
     FROM chat_messages m
     JOIN chat_threads t ON t.id = m.thread_id
     LEFT JOIN bookings b ON b.id = t.booking_id
     LEFT JOIN enquiries e ON e.id = t.enquiry_id
     JOIN partners p ON p.id = COALESCE(b.partner_id, e.partner_id)
     WHERE (COALESCE(b.client_id, e.client_id) = $1 OR p.user_id = $1) AND m.sender_id <> $1
       AND m.created_at > COALESCE(CASE WHEN COALESCE(b.client_id, e.client_id) = $1 THEN t.client_last_read_at
                                        ELSE t.partner_last_read_at END,
                                   '-infinity'::timestamptz)`,
    [userId]
  );
  return rows[0].n;
};

// Newest first; `before` (ISO time) pages further back.
const messages = async (threadId, { before, limit }) => {
  const { rows } = await pool.query(
    `SELECT id, thread_id, sender_id, kind, body, image_key, masked, created_at FROM chat_messages
     WHERE thread_id = $1 ${before ? 'AND created_at < $3' : ''}
     ORDER BY created_at DESC LIMIT $2`,
    before ? [threadId, limit, before] : [threadId, limit]
  );
  return rows;
};

const addMessage = async ({ threadId, senderId, kind, body = null, imageKey = null, masked = false, preview }, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO chat_messages (thread_id, sender_id, kind, body, image_key, masked)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, thread_id, sender_id, kind, body, image_key, masked, created_at`,
    [threadId, senderId, kind, body, imageKey, masked]
  );
  await db.query('UPDATE chat_threads SET last_message_at = $2, last_message_preview = $3 WHERE id = $1', [
    threadId,
    rows[0].created_at,
    preview,
  ]);
  return rows[0];
};

const markRead = async (threadId, role) => {
  const column = role === 'client' ? 'client_last_read_at' : 'partner_last_read_at';
  const { rows } = await pool.query(`UPDATE chat_threads SET ${column} = NOW() WHERE id = $1 RETURNING ${column} AS read_at`, [threadId]);
  return rows[0].read_at;
};

module.exports = {
  ensureForBooking,
  ensureForEnquiry,
  findById,
  findByBooking,
  findByEnquiry,
  listForUser,
  unreadTotal,
  messages,
  addMessage,
  markRead,
};
