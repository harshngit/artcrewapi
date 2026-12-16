// Partner working hours and days off. Dates are 'YYYY-MM-DD' (IST calendar days).
const pool = require('../config/db');

const getSchedule = async (partnerId) => {
  const { rows } = await pool.query('SELECT work_days, open_hour, close_hour FROM schedules WHERE partner_id = $1', [partnerId]);
  return rows[0] || null;
};

// { [partnerId]: schedule } for several partners.
const getSchedules = async (partnerIds) => {
  if (!partnerIds.length) return {};
  const { rows } = await pool.query(
    'SELECT partner_id, work_days, open_hour, close_hour FROM schedules WHERE partner_id = ANY($1::uuid[])',
    [partnerIds]
  );
  return Object.fromEntries(rows.map(({ partner_id: id, ...s }) => [id, s]));
};

const upsertSchedule = async (partnerId, { work_days: workDays, open_hour: openHour, close_hour: closeHour }) => {
  const { rows } = await pool.query(
    `INSERT INTO schedules (partner_id, work_days, open_hour, close_hour) VALUES ($1, $2, $3, $4)
     ON CONFLICT (partner_id) DO UPDATE
       SET work_days = EXCLUDED.work_days, open_hour = EXCLUDED.open_hour, close_hour = EXCLUDED.close_hour
     RETURNING work_days, open_hour, close_hour`,
    [partnerId, workDays, openHour, closeHour]
  );
  return rows[0];
};

const listBlocks = async (partnerId, from, to) => {
  const { rows } = await pool.query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS date, reason FROM blocked_days
     WHERE partner_id = $1 AND day BETWEEN $2 AND $3 ORDER BY day`,
    [partnerId, from, to]
  );
  return rows;
};

// Adds (or re-labels) several days off at once.
const addBlocks = async (partnerId, dates, reason) => {
  const { rows } = await pool.query(
    `INSERT INTO blocked_days (partner_id, day, reason)
     SELECT $1, d, $3 FROM unnest($2::date[]) AS d
     ON CONFLICT (partner_id, day) DO UPDATE SET reason = EXCLUDED.reason
     RETURNING to_char(day, 'YYYY-MM-DD') AS date, reason`,
    [partnerId, dates, reason ?? null]
  );
  return rows.sort((a, b) => a.date.localeCompare(b.date));
};

const removeBlock = async (partnerId, date) => {
  const { rowCount } = await pool.query('DELETE FROM blocked_days WHERE partner_id = $1 AND day = $2', [partnerId, date]);
  return rowCount === 1;
};

module.exports = { getSchedule, getSchedules, upsertSchedule, listBlocks, addBlocks, removeBlock };
