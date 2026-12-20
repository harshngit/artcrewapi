// A client's payments and refunds across their bookings. Unfinished checkouts (status `created`) are not payments.
const pool = require('../config/db');

const SELECT = `
  SELECT p.id, p.kind, p.amount, p.status, p.method, p.gateway, p.gateway_payment_id, p.gateway_refund_id, p.reason,
         p.created_at, p.updated_at, p.booking_id,
         b.code AS booking_code, b.status AS booking_status, b.client_id, b.total, b.advance, b.balance, b.refund_amount,
         b.paid_at, b.start_hour, b.hours, b.location,
         to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(b.dates) AS d)) AS date_list,
         pa.id AS partner_id, pa.display_name AS partner_name, pa.type AS partner_type
  FROM payments p
  JOIN bookings b ON b.id = p.booking_id
  JOIN partners pa ON pa.id = b.partner_id`;

const IST_DAY = "(p.created_at AT TIME ZONE 'Asia/Kolkata')::date";

const listForClient = async (clientId, { kind, status, from, to, limit, offset }) => {
  const where = ['b.client_id = $1', "p.status <> 'created'"];
  const params = [clientId];
  const add = (sql, v) => {
    params.push(v);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (kind) add('p.kind = ?', kind);
  if (status) add('p.status = ?', status);
  if (from) add(`${IST_DAY} >= ?::date`, from);
  if (to) add(`${IST_DAY} <= ?::date`, to);
  const { rows } = await pool.query(
    `SELECT x.*, COUNT(*) OVER()::int AS total_count FROM (${SELECT} WHERE ${where.join(' AND ')}) x
     ORDER BY x.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { payments: rows, total };
};

const findById = async (id) => {
  const { rows } = await pool.query(`${SELECT} WHERE p.id = $1`, [id]);
  return rows[0] || null;
};

// Every payment row of a booking (for receipt numbers and the advance ↔ refunds link), oldest first.
const forBooking = async (bookingId) => {
  const { rows } = await pool.query(`${SELECT} WHERE p.booking_id = $1 AND p.status <> 'created' ORDER BY p.created_at`, [bookingId]);
  return rows;
};

// Failed refunds are retried by Art Crew, so for the client they are still on the way.
const summaryForClient = async (clientId) => {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.kind = 'advance' AND p.status = 'paid'), 0)::int AS total_paid,
            COUNT(*) FILTER (WHERE p.kind = 'advance' AND p.status = 'paid')::int AS payments,
            COALESCE(SUM(p.amount) FILTER (WHERE p.kind = 'refund' AND p.status = 'processed'), 0)::int AS total_refunded,
            COALESCE(SUM(p.amount) FILTER (WHERE p.kind = 'refund' AND p.status IN ('pending', 'failed')), 0)::int AS refunds_in_progress,
            COUNT(*) FILTER (WHERE p.kind = 'refund' AND p.status IN ('pending', 'failed'))::int AS refunds_in_progress_count
     FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE b.client_id = $1`,
    [clientId]
  );
  return rows[0];
};

module.exports = { listForClient, findById, forBooking, summaryForClient };
