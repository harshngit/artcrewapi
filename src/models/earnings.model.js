// A partner's money per booking. Art Crew collects the advance; after a completed shoot it owes the partner
// advance − refunds − commission (never below 0). The balance the partner collects from the client directly.
const pool = require('../config/db');

const NET = 'GREATEST(b.advance - b.refund_amount - b.commission, 0)';
const IST = (col) => `(${col} AT TIME ZONE 'Asia/Kolkata')`;
// upcoming: paid, shoot not done yet · due: completed, not paid out · paid: in a payout · none: nothing owed (cancelled)
const PAYOUT_STATUS = `CASE WHEN b.payout_id IS NOT NULL THEN 'paid'
                            WHEN b.status = 'completed' THEN 'due'
                            WHEN b.status IN ('pending', 'confirmed') THEN 'upcoming'
                            ELSE 'none' END`;

const ROW = `
  SELECT b.id, b.code, b.status, b.kind, b.shoot_type, b.total, b.advance, b.balance, b.refund_amount,
         b.commission, b.commission_percent::float AS commission_percent, b.paid_at, b.completed_at, b.cancelled_at,
         to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(b.dates) AS d)) AS date_list,
         u.name AS client_name,
         CASE WHEN b.status IN ('pending', 'confirmed', 'completed') THEN ${NET} ELSE 0 END::int AS net_payable,
         CASE WHEN b.status IN ('pending', 'confirmed', 'completed') THEN b.balance + ${NET} ELSE 0 END::int AS your_total,
         ${PAYOUT_STATUS} AS payout_status,
         CASE WHEN o.id IS NULL THEN NULL
              ELSE json_build_object('id', o.id, 'method', o.method, 'reference', o.reference, 'paid_at', o.paid_at) END AS payout
  FROM bookings b
  JOIN users u ON u.id = b.client_id
  LEFT JOIN payouts o ON o.id = b.payout_id`;

// Bookings with a paid advance, latest shoot first. from / to filter on the first shoot day.
const transactions = async (partnerId, { payoutStatus, from, to, limit, offset }) => {
  const where = ['b.partner_id = $1', 'b.paid_at IS NOT NULL'];
  const params = [partnerId];
  const add = (sql, v) => {
    params.push(v);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (payoutStatus) add(`${PAYOUT_STATUS} = ?`, payoutStatus);
  if (from) add('b.dates[1] >= ?::date', from);
  if (to) add('b.dates[1] <= ?::date', to);
  const { rows } = await pool.query(
    `${ROW.replace('SELECT', 'SELECT COUNT(*) OVER()::int AS total_count,')}
     WHERE ${where.join(' AND ')}
     ORDER BY b.dates[1] DESC, b.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { transactions: rows, total };
};

// Totals for completed bookings, optionally within [from, to) (IST dates).
const COMPLETED_TOTALS = `
  COUNT(*)::int AS bookings, COALESCE(SUM(b.total), 0)::int AS business_value, COALESCE(SUM(b.commission), 0)::int AS commission,
  COALESCE(SUM(b.refund_amount), 0)::int AS refunded, COALESCE(SUM(${NET}), 0)::int AS from_art_crew,
  COALESCE(SUM(b.balance), 0)::int AS collected_directly, COALESCE(SUM(b.balance + ${NET}), 0)::int AS your_total`;

const summary = async (partnerId, month) => {
  const { rows } = await pool.query(
    `SELECT
       (SELECT row_to_json(t) FROM (SELECT ${COMPLETED_TOTALS} FROM bookings b
          WHERE b.partner_id = $1 AND b.status = 'completed'
            AND date_trunc('month', ${IST('b.completed_at')}) = ($2 || '-01')::date) t) AS this_month,
       (SELECT row_to_json(t) FROM (SELECT ${COMPLETED_TOTALS} FROM bookings b WHERE b.partner_id = $1 AND b.status = 'completed') t) AS all_time,
       (SELECT row_to_json(t) FROM (SELECT COUNT(*)::int AS bookings, COALESCE(SUM(${NET}), 0)::int AS amount FROM bookings b
          WHERE b.partner_id = $1 AND b.status = 'completed' AND b.payout_id IS NULL AND ${NET} > 0) t) AS due_now,
       (SELECT row_to_json(t) FROM (SELECT COUNT(*)::int AS bookings, COALESCE(SUM(${NET}), 0)::int AS from_art_crew,
                                            COALESCE(SUM(b.balance + ${NET}), 0)::int AS your_total FROM bookings b
          WHERE b.partner_id = $1 AND b.status IN ('pending', 'confirmed') AND b.paid_at IS NOT NULL) t) AS upcoming,
       (SELECT row_to_json(t) FROM (SELECT COUNT(*)::int AS payouts, COALESCE(SUM(amount), 0)::int AS amount FROM payouts
          WHERE partner_id = $1) t) AS paid_out,
       (SELECT row_to_json(t) FROM (SELECT id, amount, method, reference, paid_at FROM payouts
          WHERE partner_id = $1 ORDER BY paid_at DESC LIMIT 1) t) AS last_payout`,
    [partnerId, month]
  );
  return rows[0];
};

// The last 12 months up to `month` (YYYY-MM), zero-filled.
const monthly = async (partnerId, month) => {
  const { rows } = await pool.query(
    `SELECT to_char(m, 'YYYY-MM') AS month, COUNT(b.id)::int AS bookings,
            COALESCE(SUM(b.total), 0)::int AS business_value, COALESCE(SUM(b.balance + ${NET}), 0)::int AS your_total,
            COALESCE(SUM(${NET}), 0)::int AS from_art_crew
     FROM generate_series(($2 || '-01')::timestamp - INTERVAL '11 months', ($2 || '-01')::timestamp, INTERVAL '1 month') AS m
     LEFT JOIN bookings b ON b.partner_id = $1 AND b.status = 'completed'
                         AND date_trunc('month', ${IST('b.completed_at')}) = m
     GROUP BY m ORDER BY m`,
    [partnerId, month]
  );
  return rows;
};

const findPayout = async (partnerId, id) => {
  const { rows } = await pool.query(
    `SELECT o.id, o.amount, o.method, o.reference, o.note, o.paid_at,
            COALESCE((SELECT json_agg(json_build_object(
                'id', b.id, 'code', b.code, 'client_name', u.name, 'completed_at', b.completed_at,
                'dates', to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(b.dates) AS d)),
                'total', b.total, 'advance', b.advance, 'refund_amount', b.refund_amount, 'commission', b.commission,
                'amount', ${NET}) ORDER BY b.completed_at)
              FROM bookings b JOIN users u ON u.id = b.client_id WHERE b.payout_id = o.id), '[]') AS bookings
     FROM payouts o WHERE o.id = $1 AND o.partner_id = $2`,
    [id, partnerId]
  );
  return rows[0] || null;
};

// Monthly statement: bookings completed in the month, payouts received in it, and what was still due at its end.
const statement = async (partnerId, month) => {
  const start = "($2 || '-01')::date";
  const end = `(${start} + INTERVAL '1 month')`;
  const [completed, payouts, totals] = await Promise.all([
    pool.query(
      `${ROW} WHERE b.partner_id = $1 AND b.status = 'completed'
         AND ${IST('b.completed_at')} >= ${start} AND ${IST('b.completed_at')} < ${end}
       ORDER BY b.completed_at`,
      [partnerId, month]
    ),
    pool.query(
      `SELECT o.id, o.amount, o.method, o.reference, o.note, o.paid_at,
              (SELECT COALESCE(json_agg(b.code ORDER BY b.completed_at), '[]') FROM bookings b WHERE b.payout_id = o.id) AS booking_codes
       FROM payouts o
       WHERE o.partner_id = $1 AND ${IST('o.paid_at')} >= ${start} AND ${IST('o.paid_at')} < ${end}
       ORDER BY o.paid_at`,
      [partnerId, month]
    ),
    pool.query(
      `SELECT COALESCE(SUM(${NET}), 0)::int AS due_at_month_end
       FROM bookings b LEFT JOIN payouts o ON o.id = b.payout_id
       WHERE b.partner_id = $1 AND b.status = 'completed' AND ${IST('b.completed_at')} < ${end}
         AND (o.id IS NULL OR ${IST('o.paid_at')} >= ${end})`,
      [partnerId, month]
    ),
  ]);
  return { bookings: completed.rows, payouts: payouts.rows, dueAtMonthEnd: totals.rows[0].due_at_month_end };
};

module.exports = { transactions, summary, monthly, findPayout, statement };
