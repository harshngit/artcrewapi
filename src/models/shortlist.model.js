// Shortlists: a client's named lists of partners, shareable with family by a code (view + vote without an account).
const pool = require('../config/db');

const COLUMNS = 'id, user_id, name, event_date, category, share_code, shared_at, created_at, updated_at';
const EVENT_DATE = "to_char(s.event_date, 'YYYY-MM-DD') AS event_date";

// Lists with their partner count and up to 3 avatars for the preview.
const listForUser = async (userId) => {
  const { rows } = await pool.query(
    `SELECT s.id, s.name, ${EVENT_DATE}, s.category, s.share_code, s.shared_at, s.created_at, s.updated_at,
            (SELECT COUNT(*)::int FROM shortlist_items i JOIN partners p ON p.id = i.partner_id
              WHERE i.shortlist_id = s.id AND p.status = 'live') AS partner_count,
            COALESCE((SELECT json_agg(a.url) FROM (
               SELECT (SELECT url FROM media m WHERE m.partner_id = i.partner_id AND m.kind = 'avatar' LIMIT 1) AS url
               FROM shortlist_items i JOIN partners p ON p.id = i.partner_id
               WHERE i.shortlist_id = s.id AND p.status = 'live' ORDER BY i.added_at DESC LIMIT 3) a
             WHERE a.url IS NOT NULL), '[]') AS preview_avatars
     FROM shortlists s WHERE s.user_id = $1 ORDER BY s.updated_at DESC`,
    [userId]
  );
  return rows;
};

const countForUser = async (userId) => {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM shortlists WHERE user_id = $1', [userId]);
  return rows[0].n;
};

const create = async ({ userId, name, eventDate, category }) => {
  const { rows } = await pool.query(
    `INSERT INTO shortlists (user_id, name, event_date, category) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [userId, name, eventDate || null, category || null]
  );
  return rows[0];
};

const findById = async (id) => {
  const { rows } = await pool.query(
    `SELECT s.id, s.user_id, s.name, ${EVENT_DATE}, s.category, s.share_code, s.shared_at, s.created_at, s.updated_at,
            u.name AS owner_name
     FROM shortlists s JOIN users u ON u.id = s.user_id WHERE s.id = $1`,
    [id]
  );
  return rows[0] || null;
};

const findByCode = async (code) => {
  const { rows } = await pool.query(
    `SELECT s.id, s.user_id, s.name, ${EVENT_DATE}, s.category, s.share_code, s.shared_at, s.created_at, s.updated_at,
            u.name AS owner_name
     FROM shortlists s JOIN users u ON u.id = s.user_id WHERE s.share_code = $1`,
    [code]
  );
  return rows[0] || null;
};

const update = async (id, fields) => {
  const cols = Object.keys(fields);
  if (!cols.length) return;
  await pool.query(`UPDATE shortlists SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

const touch = (id) => pool.query('UPDATE shortlists SET updated_at = NOW() WHERE id = $1', [id]);

const remove = (id) => pool.query('DELETE FROM shortlists WHERE id = $1', [id]);

// Items, newest first.
const items = async (shortlistId) => {
  const { rows } = await pool.query(
    'SELECT partner_id, note, added_at FROM shortlist_items WHERE shortlist_id = $1 ORDER BY added_at DESC',
    [shortlistId]
  );
  return rows;
};

const countItems = async (shortlistId) => {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM shortlist_items WHERE shortlist_id = $1', [shortlistId]);
  return rows[0].n;
};

const hasItem = async (shortlistId, partnerId) => {
  const { rowCount } = await pool.query('SELECT 1 FROM shortlist_items WHERE shortlist_id = $1 AND partner_id = $2', [
    shortlistId,
    partnerId,
  ]);
  return rowCount === 1;
};

// Adds the partner, or updates its note when already there (note undefined keeps the old note).
const upsertItem = async (shortlistId, partnerId, note) => {
  await pool.query(
    `INSERT INTO shortlist_items (shortlist_id, partner_id, note) VALUES ($1, $2, $3)
     ON CONFLICT (shortlist_id, partner_id) DO UPDATE SET note = CASE WHEN $4 THEN EXCLUDED.note ELSE shortlist_items.note END`,
    [shortlistId, partnerId, note ?? null, note !== undefined]
  );
};

const removeItem = async (shortlistId, partnerId) => {
  const { rowCount } = await pool.query('DELETE FROM shortlist_items WHERE shortlist_id = $1 AND partner_id = $2', [
    shortlistId,
    partnerId,
  ]);
  return rowCount === 1;
};

const votes = async (shortlistId) => {
  const { rows } = await pool.query(
    `SELECT partner_id, voter_key, voter_name, vote, comment, updated_at FROM shortlist_votes
     WHERE shortlist_id = $1 ORDER BY updated_at`,
    [shortlistId]
  );
  return rows;
};

// One vote per voter per partner; voting again changes it. Returns true for a new vote.
const upsertVote = async ({ shortlistId, partnerId, voterKey, voterName, vote, comment }) => {
  const { rows } = await pool.query(
    `INSERT INTO shortlist_votes (shortlist_id, partner_id, voter_key, voter_name, vote, comment)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (shortlist_id, partner_id, voter_key)
     DO UPDATE SET voter_name = EXCLUDED.voter_name, vote = EXCLUDED.vote, comment = EXCLUDED.comment
     RETURNING (xmax = 0) AS inserted`,
    [shortlistId, partnerId, voterKey, voterName, vote, comment || null]
  );
  return rows[0].inserted;
};

module.exports = {
  listForUser,
  countForUser,
  create,
  findById,
  findByCode,
  update,
  touch,
  remove,
  items,
  countItems,
  hasItem,
  upsertItem,
  removeItem,
  votes,
  upsertVote,
};
