// Read-heavy admin queries: dashboard, payments, audit log, reviews, search vocabulary.
// Date ranges are IST calendar days, inclusive.
const pool = require('../config/db');

const IST = "AT TIME ZONE 'Asia/Kolkata'";
const inRange = (col, a = '$1', b = '$2') => `(${col} ${IST})::date BETWEEN ${a}::date AND ${b}::date`;

// Builds "WHERE …" from optional filters; `?` is replaced by the parameter number.
const whereBuilder = () => {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  return { where, params, add, sql: () => (where.length ? `WHERE ${where.join(' AND ')}` : '') };
};

const page = (rows) => {
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { rows, total };
};

// ─────────────────────────── Dashboard ───────────────────────────

const dashboard = async (from, to) => {
  const LIVE = "('pending', 'confirmed', 'completed')";
  const [bookings, refunds, users, partners, queues, daily] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS paid,
              COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
              COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
              COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              COALESCE(SUM(total) FILTER (WHERE status IN ${LIVE}), 0)::bigint AS gmv,
              COALESCE(SUM(advance), 0)::bigint AS advance_collected,
              COALESCE(SUM(commission) FILTER (WHERE status IN ${LIVE}), 0)::bigint AS commission
       FROM bookings WHERE paid_at IS NOT NULL AND ${inRange('paid_at')}`,
      [from, to]
    ),
    pool.query(
      `SELECT COALESCE(SUM(amount), 0)::bigint AS refunded, COUNT(*)::int AS refunds
       FROM payments WHERE kind = 'refund' AND status <> 'failed' AND ${inRange('created_at')}`,
      [from, to]
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE role = 'customer')::int AS customers_total,
              COUNT(*) FILTER (WHERE role = 'vendor_owner')::int AS partners_total,
              COUNT(*) FILTER (WHERE role = 'customer' AND ${inRange('created_at')})::int AS new_customers,
              COUNT(*) FILTER (WHERE role = 'vendor_owner' AND ${inRange('created_at')})::int AS new_partners
       FROM users WHERE deleted_at IS NULL`,
      [from, to]
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'live')::int AS live,
              COUNT(*) FILTER (WHERE status = 'pending_kyc')::int AS pending_kyc,
              COUNT(*) FILTER (WHERE status = 'draft')::int AS draft,
              COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended
       FROM partners WHERE deleted_at IS NULL`
    ),
    pool.query(
      `SELECT (SELECT COUNT(*) FROM kyc_submissions WHERE status = 'pending')::int AS kyc_pending,
              (SELECT COUNT(*) FROM disputes WHERE status IN ('open', 'in_review'))::int AS disputes_open,
              (SELECT COUNT(*) FROM payments WHERE kind = 'refund' AND status = 'failed')::int AS refunds_failed,
              (SELECT COUNT(*) FROM bookings WHERE status = 'pending')::int AS awaiting_partner,
              (SELECT COUNT(*) FROM tickets WHERE status NOT IN ('resolved', 'closed'))::int AS tickets_open,
              (SELECT COUNT(*) FROM tickets WHERE first_response_at IS NULL AND status NOT IN ('resolved', 'closed') AND first_response_due_at < NOW())::int AS tickets_overdue,
              (SELECT COALESCE(SUM(GREATEST(advance - refund_amount - commission, 0)), 0)
                 FROM bookings WHERE status = 'completed' AND payout_id IS NULL)::bigint AS payouts_due`
    ),
    pool.query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS date,
              COUNT(b.id)::int AS bookings,
              COALESCE(SUM(b.total) FILTER (WHERE b.status IN ${LIVE}), 0)::bigint AS gmv
       FROM generate_series($1::date, $2::date, INTERVAL '1 day') AS d
       LEFT JOIN bookings b ON b.paid_at IS NOT NULL AND (b.paid_at ${IST})::date = d::date
       GROUP BY d ORDER BY d`,
      [from, to]
    ),
  ]);
  const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));
  const b = num(bookings.rows[0]);
  const r = num(refunds.rows[0]);
  return {
    range: { from, to },
    bookings: { paid: b.paid, pending: b.pending, confirmed: b.confirmed, completed: b.completed, cancelled: b.cancelled },
    money: {
      gmv: b.gmv, // value of paid, not-cancelled bookings
      advance_collected: b.advance_collected,
      refunded: r.refunded,
      net_collected: b.advance_collected - r.refunded,
      commission: b.commission,
    },
    users: users.rows[0],
    partners: partners.rows[0],
    queues: num(queues.rows[0]),
    daily: daily.rows.map((r) => ({ date: r.date, bookings: r.bookings, gmv: Number(r.gmv) })),
  };
};

// ─────────────────────────── Payments ───────────────────────────

const paymentFilters = ({ kind, status, gateway, from, to, q }) => {
  const w = whereBuilder();
  if (kind) w.add('p.kind = ?', kind);
  if (status) w.add('p.status = ?', status);
  if (gateway) w.add('p.gateway = ?', gateway);
  if (from) w.add(`(p.created_at ${IST})::date >= ?::date`, from);
  if (to) w.add(`(p.created_at ${IST})::date <= ?::date`, to);
  if (q) {
    w.add(
      `(b.code ILIKE '%' || ? || '%' OR p.gateway_order_id ILIKE '%' || ? || '%' OR p.gateway_payment_id ILIKE '%' || ? || '%'
        OR p.gateway_refund_id ILIKE '%' || ? || '%' OR c.name ILIKE '%' || ? || '%' OR c.phone ILIKE '%' || ? || '%')`,
      q
    );
  }
  return w;
};

const PAYMENT_SELECT = `
  SELECT p.id, p.kind, p.status, p.gateway, p.amount, p.method, p.gateway_order_id, p.gateway_payment_id,
         p.gateway_refund_id, p.failure_reason, p.created_at, p.updated_at,
         b.id AS booking_id, b.code AS booking_code, b.status AS booking_status,
         c.id AS client_id, c.name AS client_name, c.phone AS client_phone,
         pt.id AS partner_id, pt.display_name AS partner_name
  FROM payments p
  JOIN bookings b ON b.id = p.booking_id
  JOIN users c ON c.id = b.client_id
  JOIN partners pt ON pt.id = b.partner_id`;

const payments = async (filters, { limit, offset }) => {
  const w = paymentFilters(filters);
  const { rows } = await pool.query(
    `${PAYMENT_SELECT.replace('SELECT', 'SELECT COUNT(*) OVER()::int AS total_count,')} ${w.sql()}
     ORDER BY p.created_at DESC LIMIT $${w.params.length + 1} OFFSET $${w.params.length + 2}`,
    [...w.params, limit, offset]
  );
  const { rows: list, total } = page(rows);
  const { rows: sums } = await pool.query(
    `SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.kind = 'advance' AND p.status = 'paid'), 0)::bigint AS collected,
            COALESCE(SUM(p.amount) FILTER (WHERE p.kind = 'refund' AND p.status <> 'failed'), 0)::bigint AS refunded
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN users c ON c.id = b.client_id ${w.sql()}`,
    w.params
  );
  return { payments: list, total, totals: { collected: Number(sums[0].collected), refunded: Number(sums[0].refunded) } };
};

const paymentsForExport = async (filters, max = 10000) => {
  const w = paymentFilters(filters);
  const { rows } = await pool.query(`${PAYMENT_SELECT} ${w.sql()} ORDER BY p.created_at DESC LIMIT ${max}`, w.params);
  return rows;
};

// ─────────────────────────── Audit log ───────────────────────────

const auditLogs = async ({ action, entity, entityId, actorId, from, to }, { limit, offset }) => {
  const w = whereBuilder();
  if (action) w.add("a.action LIKE ? || '%'", action);
  if (entity) w.add('a.entity = ?', entity);
  if (entityId) w.add('a.entity_id = ?', entityId);
  if (actorId) w.add('a.actor_id = ?', actorId);
  if (from) w.add(`(a.created_at ${IST})::date >= ?::date`, from);
  if (to) w.add(`(a.created_at ${IST})::date <= ?::date`, to);
  const { rows } = await pool.query(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.meta, host(a.ip_address) AS ip, a.created_at,
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name, 'role', u.role) END AS actor,
            COUNT(*) OVER()::int AS total_count
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     ${w.sql()}
     ORDER BY a.created_at DESC LIMIT $${w.params.length + 1} OFFSET $${w.params.length + 2}`,
    [...w.params, limit, offset]
  );
  const { rows: list, total } = page(rows);
  return { logs: list, total };
};

// ─────────────────────────── Reviews ───────────────────────────

// `reported`: only reviews with open reports, most reported first.
const reviews = async ({ id, rating, partnerId, hidden, reported, q }, { limit, offset }) => {
  const w = whereBuilder();
  if (id) w.add('r.id = ?', id);
  if (rating) w.add('r.rating = ?', rating);
  if (partnerId) w.add('r.partner_id = ?', partnerId);
  if (hidden !== undefined) w.add('r.hidden = ?', hidden);
  if (reported) w.where.push("EXISTS (SELECT 1 FROM review_reports rr WHERE rr.review_id = r.id AND rr.status = 'open')");
  if (q) w.add("(r.text ILIKE '%' || ? || '%' OR p.display_name ILIKE '%' || ? || '%' OR c.name ILIKE '%' || ? || '%')", q);
  const { rows } = await pool.query(
    `SELECT r.id, r.rating, r.text, r.hidden, r.hidden_reason, r.hidden_at, r.created_at,
            CASE WHEN r.reply IS NULL THEN NULL
                 ELSE json_build_object('text', r.reply, 'at', r.reply_at, 'edited_at', r.reply_edited_at) END AS reply,
            json_build_object('id', b.id, 'code', b.code) AS booking,
            json_build_object('id', p.id, 'display_name', p.display_name) AS partner,
            json_build_object('id', c.id, 'name', c.name) AS client,
            COALESCE(rep.open_reports, 0) AS open_reports, COALESCE(rep.reports, '[]') AS reports,
            COUNT(*) OVER()::int AS total_count
     FROM reviews r
     JOIN bookings b ON b.id = r.booking_id
     JOIN partners p ON p.id = r.partner_id
     JOIN users c ON c.id = r.client_id
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS open_reports,
              json_agg(json_build_object('reason', rr.reason, 'note', rr.note, 'reporter_role', ru.role, 'created_at', rr.created_at)
                       ORDER BY rr.created_at) AS reports
       FROM review_reports rr JOIN users ru ON ru.id = rr.reporter_id
       WHERE rr.review_id = r.id AND rr.status = 'open'
     ) rep ON TRUE
     ${w.sql()}
     ORDER BY ${reported ? 'rep.open_reports DESC,' : ''} r.created_at DESC
     LIMIT $${w.params.length + 1} OFFSET $${w.params.length + 2}`,
    [...w.params, limit, offset]
  );
  const { rows: list, total } = page(rows);
  return { reviews: list, total };
};

const findReview = async (id, db = pool) => {
  const { rows } = await db.query('SELECT * FROM reviews WHERE id = $1', [id]);
  return rows[0] || null;
};

const setReviewHidden = async (db, id, { hidden, reason, actorId }) => {
  await db.query(
    `UPDATE reviews SET hidden = $2, hidden_reason = $3, hidden_by = $4, hidden_at = CASE WHEN $2 THEN NOW() ELSE NULL END
     WHERE id = $1`,
    [id, hidden, hidden ? reason || null : null, hidden ? actorId : null]
  );
};

// ─────────────────────────── Search vocabulary ───────────────────────────

const TERM_COLUMNS = 'id, kind, term, variants, type_group, created_at';

const searchTerms = async ({ kind, q }) => {
  const w = whereBuilder();
  if (kind) w.add('kind = ?', kind);
  if (q) w.add("(term ILIKE '%' || ? || '%' OR array_to_string(variants, ' ') ILIKE '%' || ? || '%')", q);
  const { rows } = await pool.query(`SELECT ${TERM_COLUMNS} FROM search_terms ${w.sql()} ORDER BY kind, lower(term)`, w.params);
  return rows;
};

const findSearchTerm = async (id) => {
  const { rows } = await pool.query(`SELECT ${TERM_COLUMNS} FROM search_terms WHERE id = $1`, [id]);
  return rows[0] || null;
};

const createSearchTerm = async ({ kind, term, variants, typeGroup }) => {
  const { rows } = await pool.query(
    `INSERT INTO search_terms (kind, term, variants, type_group) VALUES ($1, $2, $3, $4) RETURNING ${TERM_COLUMNS}`,
    [kind, term, variants, typeGroup]
  );
  return rows[0];
};

const updateSearchTerm = async (id, { term, variants, typeGroup }) => {
  const { rows } = await pool.query(
    `UPDATE search_terms SET term = COALESCE($2, term), variants = COALESCE($3, variants),
            type_group = CASE WHEN kind = 'type_word' THEN COALESCE($4, type_group) ELSE NULL END
     WHERE id = $1 RETURNING ${TERM_COLUMNS}`,
    [id, term ?? null, variants ?? null, typeGroup ?? null]
  );
  return rows[0] || null;
};

const deleteSearchTerm = async (id) => (await pool.query('DELETE FROM search_terms WHERE id = $1', [id])).rowCount > 0;

module.exports = {
  dashboard,
  payments,
  paymentsForExport,
  auditLogs,
  reviews,
  findReview,
  setReviewHidden,
  searchTerms,
  findSearchTerm,
  createSearchTerm,
  updateSearchTerm,
  deleteSearchTerm,
};
