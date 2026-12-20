const pool = require('../config/db');

const COLUMNS =
  'id, booking_id, kind, gateway, gateway_order_id, gateway_payment_id, gateway_refund_id, amount, status, method, failure_reason, reason, created_at, updated_at';

const createAdvance = async (db, { bookingId, gateway, orderId, amount }) => {
  const { rows } = await db.query(
    `INSERT INTO payments (booking_id, kind, gateway, gateway_order_id, amount, status)
     VALUES ($1, 'advance', $2, $3, $4, 'created') RETURNING ${COLUMNS}`,
    [bookingId, gateway, orderId, amount]
  );
  return rows[0];
};

const findAdvanceByOrder = async (db, orderId, { forUpdate = false } = {}) => {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM payments WHERE gateway_order_id = $1 AND kind = 'advance' ${forUpdate ? 'FOR UPDATE' : ''}`,
    [orderId]
  );
  return rows[0] || null;
};

const findPaidAdvance = async (db, bookingId) => {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM payments WHERE booking_id = $1 AND kind = 'advance' AND status = 'paid'`, [
    bookingId,
  ]);
  return rows[0] || null;
};

const update = async (db, id, fields) => {
  const cols = Object.keys(fields);
  await db.query(`UPDATE payments SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

const createRefund = async (db, { bookingId, gateway, paymentId, amount, refundId, status, failureReason, reason }) => {
  const { rows } = await db.query(
    `INSERT INTO payments (booking_id, kind, gateway, gateway_payment_id, gateway_refund_id, amount, status, failure_reason, reason)
     VALUES ($1, 'refund', $2, $3, $4, $5, $6, $7, $8) RETURNING ${COLUMNS}`,
    [bookingId, gateway, paymentId, refundId || null, amount, status, failureReason || null, reason ? String(reason).slice(0, 300) : null]
  );
  return rows[0];
};

const listForBooking = async (bookingId) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM payments WHERE booking_id = $1 ORDER BY created_at`, [bookingId]);
  return rows;
};

// Records a webhook delivery; false when this event was already handled.
const claimWebhookEvent = async (db, id, event) => {
  const { rowCount } = await db.query('INSERT INTO webhook_events (id, event) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, event]);
  return rowCount === 1;
};

const findById = async (db, id) => {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM payments WHERE id = $1`, [id]);
  return rows[0] || null;
};

// Refunds sent or in progress for a booking (failed ones excluded).
const refundedTotal = async (db, bookingId) => {
  const { rows } = await db.query(
    "SELECT COALESCE(SUM(amount), 0)::int AS n FROM payments WHERE booking_id = $1 AND kind = 'refund' AND status <> 'failed'",
    [bookingId]
  );
  return rows[0].n;
};

module.exports = {
  findById,
  refundedTotal,
  createAdvance,
  findAdvanceByOrder,
  findPaidAdvance,
  update,
  createRefund,
  listForBooking,
  claimWebhookEvent,
};
