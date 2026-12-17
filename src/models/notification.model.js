const pool = require('../config/db');

const COLUMNS = 'id, user_id, type, title, body, data, read_at, created_at';

// One row per user. Returns the inserted rows.
const createMany = async (userIds, { type, title, body, data = {} }, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO notifications (user_id, type, title, body, data)
     SELECT u, $2, $3, $4, $5 FROM unnest($1::uuid[]) AS u
     RETURNING ${COLUMNS}`,
    [userIds, type, title, body, JSON.stringify(data)]
  );
  return rows;
};

const list = async (userId, { unreadOnly, limit, offset }) => {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}, COUNT(*) OVER()::int AS total_count FROM notifications
     WHERE user_id = $1 ${unreadOnly ? 'AND read_at IS NULL' : ''}
     ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { notifications: rows, total };
};

const unreadCount = async (userId) => {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]);
  return rows[0].n;
};

const markRead = async (userId, id) => {
  const { rows } = await pool.query(
    `UPDATE notifications SET read_at = COALESCE(read_at, NOW()) WHERE id = $1 AND user_id = $2 RETURNING ${COLUMNS}`,
    [id, userId]
  );
  return rows[0] || null;
};

const markAllRead = async (userId) => {
  const { rowCount } = await pool.query('UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL', [userId]);
  return rowCount;
};

module.exports = { createMany, list, unreadCount, markRead, markAllRead };
