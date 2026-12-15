const pool = require('../config/db');

const create = async ({ identifier, channel, purpose = 'login', otpHash, expiresAt, ip }) => {
  const { rows } = await pool.query(
    `INSERT INTO otp_requests (identifier, channel, purpose, otp_hash, expires_at, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, expires_at, created_at`,
    [identifier, channel, purpose, otpHash, expiresAt, ip || null]
  );
  return rows[0];
};

// Rate-limit inputs: newest request time + how many were sent in the last hour.
// Counted per purpose, so login-OTP and password-reset cooldowns don't block each other.
const recentStats = async (identifier, purpose = 'login') => {
  const { rows } = await pool.query(
    `SELECT MAX(created_at) AS last_sent_at,
            COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour')::int AS sent_last_hour
     FROM otp_requests WHERE identifier = $1 AND purpose = $2 AND created_at > NOW() - INTERVAL '1 hour'`,
    [identifier, purpose]
  );
  return rows[0];
};

// Only the most recent OTP for an identifier is ever valid.
const findLatestActive = async (identifier, purpose = 'login') => {
  const { rows } = await pool.query(
    `SELECT * FROM otp_requests
     WHERE identifier = $1 AND purpose = $2
     ORDER BY created_at DESC LIMIT 1`,
    [identifier, purpose]
  );
  const otp = rows[0];
  if (!otp || otp.consumed_at || new Date(otp.expires_at) <= new Date()) return null;
  return otp;
};

const incrementAttempts = async (id, db = pool) => {
  const { rows } = await db.query(
    'UPDATE otp_requests SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts',
    [id]
  );
  return rows[0].attempts;
};

// Conditional update so two concurrent verifies can't both consume the same OTP.
const consume = async (id, db = pool) => {
  const { rowCount } = await db.query(
    'UPDATE otp_requests SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL',
    [id]
  );
  return rowCount === 1;
};

module.exports = { create, recentStats, findLatestActive, incrementAttempts, consume };
