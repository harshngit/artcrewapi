const pool = require('../config/db');

const create = async ({ userId, refreshTokenHash, app, platform, deviceName, userAgent, ip, expiresAt }, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO sessions (user_id, refresh_token_hash, app, platform, device_name, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [userId, refreshTokenHash, app, platform || null, deviceName || null, userAgent || null, ip || null, expiresAt]
  );
  return rows[0];
};

// Used by the auth middleware on every request: session must be live and the user not deleted.
const findActiveWithUser = async (sessionId, userId) => {
  const { rows } = await pool.query(
    `SELECT s.id AS session_id, s.app, u.id, u.role, u.status
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL
       AND s.expires_at > NOW() AND u.deleted_at IS NULL`,
    [sessionId, userId]
  );
  return rows[0] || null;
};

const findByRefreshHash = async (hash) => {
  const { rows } = await pool.query('SELECT * FROM sessions WHERE refresh_token_hash = $1', [hash]);
  return rows[0] || null;
};

const findByPreviousHash = async (hash) => {
  const { rows } = await pool.query('SELECT * FROM sessions WHERE previous_token_hash = $1', [hash]);
  return rows[0] || null;
};

// Swap in a new refresh token, guarded on the old hash so a concurrent refresh loses cleanly.
const rotate = async (sessionId, oldHash, newHash, expiresAt) => {
  const { rowCount } = await pool.query(
    `UPDATE sessions
     SET refresh_token_hash = $3, previous_token_hash = $2, expires_at = $4, last_used_at = NOW()
     WHERE id = $1 AND refresh_token_hash = $2 AND revoked_at IS NULL`,
    [sessionId, oldHash, newHash, expiresAt]
  );
  return rowCount === 1;
};

const revoke = (sessionId, db = pool) =>
  db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL', [sessionId]);

const revokeAllForUser = (userId, db = pool) =>
  db.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);

// "Log out other devices": every live session of the user except `keepSessionId`.
const revokeOthersForUser = (userId, keepSessionId, db = pool) =>
  db.query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [userId, keepSessionId]);

const listActiveForUser = async (userId) => {
  const { rows } = await pool.query(
    `SELECT id, app, platform, device_name, user_agent, ip_address, last_used_at, created_at
     FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
     ORDER BY last_used_at DESC`,
    [userId]
  );
  return rows;
};

module.exports = {
  create,
  findActiveWithUser,
  findByRefreshHash,
  findByPreviousHash,
  rotate,
  revoke,
  revokeAllForUser,
  revokeOthersForUser,
  listActiveForUser,
};
