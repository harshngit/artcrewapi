const pool = require('../config/db');

// A token is globally unique: if another account logs in on the same phone,
// the token is re-pointed at that account instead of erroring.
const upsert = async ({ userId, sessionId, fcmToken, platform, app, deviceName }, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO devices (user_id, session_id, fcm_token, platform, app, device_name)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (fcm_token) DO UPDATE
       SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id, platform = EXCLUDED.platform,
           app = EXCLUDED.app, device_name = COALESCE(EXCLUDED.device_name, devices.device_name)
     RETURNING id, fcm_token, platform, app, device_name, created_at, updated_at`,
    [userId, sessionId || null, fcmToken, platform, app, deviceName || null]
  );
  return rows[0];
};

const deleteBySession = (sessionId, db = pool) =>
  db.query('DELETE FROM devices WHERE session_id = $1', [sessionId]);

const deleteByToken = (userId, fcmToken, db = pool) =>
  db.query('DELETE FROM devices WHERE user_id = $1 AND fcm_token = $2', [userId, fcmToken]);

const deleteAllForUser = (userId, db = pool) =>
  db.query('DELETE FROM devices WHERE user_id = $1', [userId]);

// Push tokens of every device except the one tied to `keepSessionId`.
const deleteOthersForUser = (userId, keepSessionId, db = pool) =>
  db.query('DELETE FROM devices WHERE user_id = $1 AND session_id IS DISTINCT FROM $2', [userId, keepSessionId]);

module.exports = { upsert, deleteBySession, deleteByToken, deleteAllForUser, deleteOthersForUser };
