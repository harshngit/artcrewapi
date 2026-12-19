const pool = require('../config/db');

const SELECT = `
  SELECT a.*, b.code AS booking_code, p.display_name AS partner_name, p.user_id AS partner_user_id, c.name AS client_name
  FROM albums a
  JOIN bookings b ON b.id = a.booking_id
  JOIN partners p ON p.id = a.partner_id
  JOIN users c ON c.id = a.client_id`;

const create = async ({ bookingId, partnerId, clientId, title }) => {
  const { rows } = await pool.query('INSERT INTO albums (booking_id, partner_id, client_id, title) VALUES ($1, $2, $3, $4) RETURNING id', [
    bookingId,
    partnerId,
    clientId,
    title,
  ]);
  return rows[0].id;
};

const findById = async (id, db = pool, { forUpdate = false } = {}) => {
  const { rows } = await db.query(`${SELECT} WHERE a.id = $1 ${forUpdate ? 'FOR UPDATE OF a' : ''}`, [id]);
  return rows[0] || null;
};

const findByBooking = async (bookingId) => {
  const { rows } = await pool.query(`${SELECT} WHERE a.booking_id = $1`, [bookingId]);
  return rows[0] || null;
};

const update = async (db, id, fields) => {
  const cols = Object.keys(fields);
  await db.query(`UPDATE albums SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

const addVersion = async (db, albumId, version, pages, note) => {
  await db.query('INSERT INTO album_versions (album_id, version, pages, note) VALUES ($1, $2, $3, $4)', [
    albumId,
    version,
    JSON.stringify(pages),
    note || null,
  ]);
};

const versions = async (albumId) => {
  const { rows } = await pool.query(
    'SELECT version, pages, note, created_at FROM album_versions WHERE album_id = $1 ORDER BY version DESC',
    [albumId]
  );
  return rows;
};

const addFeedback = async (db, { albumId, version, authorId, comments }) => {
  for (const c of comments) {
    await db.query('INSERT INTO album_feedback (album_id, version, page, author_id, comment) VALUES ($1, $2, $3, $4, $5)', [
      albumId,
      version,
      c.page ?? null,
      authorId,
      c.comment,
    ]);
  }
};

const feedback = async (albumId) => {
  const { rows } = await pool.query(
    `SELECT f.id, f.version, f.page, f.comment, f.created_at, json_build_object('id', u.id, 'name', u.name) AS author
     FROM album_feedback f LEFT JOIN users u ON u.id = f.author_id
     WHERE f.album_id = $1 ORDER BY f.version DESC, f.page NULLS FIRST, f.created_at`,
    [albumId]
  );
  return rows;
};

module.exports = { create, findById, findByBooking, update, addVersion, versions, addFeedback, feedback };
