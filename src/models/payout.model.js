// Partner payouts. Owed per completed booking: advance − refunds − commission (never below 0).
const pool = require('../config/db');

const OWED_SQL = 'GREATEST(b.advance - b.refund_amount - b.commission, 0)';

// Partners with money due, biggest first.
const dueByPartner = async ({ partnerId, limit, offset }) => {
  const { rows } = await pool.query(
    `SELECT p.id AS partner_id, p.display_name, p.type, u.name AS owner_name, u.phone AS owner_phone,
            COUNT(b.id)::int AS bookings, SUM(${OWED_SQL})::int AS amount_due, MIN(b.completed_at) AS oldest_completed_at,
            COUNT(*) OVER()::int AS total_count
     FROM bookings b
     JOIN partners p ON p.id = b.partner_id
     JOIN users u ON u.id = p.user_id
     WHERE b.status = 'completed' AND b.payout_id IS NULL ${partnerId ? 'AND p.id = $3' : ''}
     GROUP BY p.id, u.id
     HAVING SUM(${OWED_SQL}) > 0
     ORDER BY amount_due DESC
     LIMIT $1 OFFSET $2`,
    partnerId ? [limit, offset, partnerId] : [limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { partners: rows, total };
};

// The unpaid completed bookings of one partner (optionally only `ids`), row-locked inside a transaction.
const dueBookings = async (partnerId, { ids = null, db = pool, forUpdate = false } = {}) => {
  const { rows } = await db.query(
    `SELECT b.id, b.code, b.completed_at, b.total, b.advance, b.refund_amount, b.commission, ${OWED_SQL}::int AS amount_due
     FROM bookings b
     WHERE b.partner_id = $1 AND b.status = 'completed' AND b.payout_id IS NULL ${ids ? 'AND b.id = ANY($2::uuid[])' : ''}
     ORDER BY b.completed_at
     ${forUpdate ? 'FOR UPDATE' : ''}`,
    ids ? [partnerId, ids] : [partnerId]
  );
  return rows;
};

const create = async (db, { partnerId, amount, method, reference, note, paidBy, bookingIds }) => {
  const { rows } = await db.query(
    `INSERT INTO payouts (partner_id, amount, method, reference, note, paid_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [partnerId, amount, method, reference, note || null, paidBy]
  );
  await db.query('UPDATE bookings SET payout_id = $1 WHERE id = ANY($2::uuid[])', [rows[0].id, bookingIds]);
  return rows[0];
};

const list = async ({ partnerId, from, to, limit, offset }) => {
  const where = ['TRUE'];
  const params = [];
  const add = (sql, v) => {
    params.push(v);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (partnerId) add('o.partner_id = ?', partnerId);
  if (from) add("(o.paid_at AT TIME ZONE 'Asia/Kolkata')::date >= ?::date", from);
  if (to) add("(o.paid_at AT TIME ZONE 'Asia/Kolkata')::date <= ?::date", to);
  const { rows } = await pool.query(
    `SELECT o.id, o.amount, o.method, o.reference, o.note, o.paid_at,
            json_build_object('id', p.id, 'display_name', p.display_name) AS partner,
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS paid_by,
            (SELECT json_agg(json_build_object('id', b.id, 'code', b.code) ORDER BY b.completed_at)
               FROM bookings b WHERE b.payout_id = o.id) AS bookings,
            COUNT(*) OVER()::int AS total_count
     FROM payouts o
     JOIN partners p ON p.id = o.partner_id
     LEFT JOIN users u ON u.id = o.paid_by
     WHERE ${where.join(' AND ')}
     ORDER BY o.paid_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { payouts: rows, total };
};

module.exports = { dueByPartner, dueBookings, create, list };
