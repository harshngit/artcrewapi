const pool = require('../config/db');

// Statuses that occupy time (their lock rows exist). A held booking stops counting once its hold expires.
const ACTIVE_SQL = `(b.status IN ('pending', 'confirmed', 'completed') OR (b.status = 'held' AND b.hold_expires_at > NOW()))`;

const SELECT = `
  SELECT b.*, to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(b.dates) AS d)) AS date_list,
         p.type AS partner_type, p.display_name AS partner_name, p.area AS partner_area, p.user_id AS partner_user_id,
         (SELECT url FROM media m WHERE m.partner_id = p.id AND m.kind = 'avatar' LIMIT 1) AS partner_avatar,
         (SELECT url FROM media m WHERE m.partner_id = p.id AND m.kind = 'cover' LIMIT 1) AS partner_cover,
         u.name AS client_name, u.profile_image AS client_avatar, u.email AS client_email, u.phone AS client_phone,
         k.name AS package_name,
         EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id) AS reviewed
  FROM bookings b
  JOIN partners p ON p.id = b.partner_id
  JOIN users u ON u.id = b.client_id
  LEFT JOIN packages k ON k.id = b.package_id`;

const create = async (db, row) => {
  const cols = Object.keys(row);
  const { rows } = await db.query(
    `INSERT INTO bookings (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    cols.map((c) => row[c])
  );
  return rows[0].id;
};

const insertItems = async (db, bookingId, items) => {
  for (const [i, it] of items.entries()) {
    await db.query(
      `INSERT INTO booking_items (booking_id, kind, ref_id, name, unit_price, quantity, amount, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [bookingId, it.kind, it.ref_id || null, it.name, it.unit_price, it.quantity, it.amount, i]
    );
  }
};

// Takes the time a booking needs. Throws Postgres 23505 (booking_dates_pkey / booking_slots_pkey) when taken.
const insertLocks = async (db, b) => {
  if (b.partner_type === 'studio' || b.kind === 'hourly' || b.kind === 'full_day') {
    const day = b.dates[0];
    await db.query(
      `INSERT INTO booking_slots (partner_id, day, hour, booking_id)
       SELECT $1, $2::date, h, $3 FROM generate_series($4::int, $4::int + $5::int - 1) AS h`,
      [b.partner_id, day, b.id, b.start_hour, b.hours]
    );
  } else {
    await db.query(`INSERT INTO booking_dates (partner_id, day, booking_id) SELECT $1, d, $2 FROM unnest($3::date[]) AS d`, [
      b.partner_id,
      b.id,
      b.dates,
    ]);
  }
};

const deleteLocks = async (db, bookingId) => {
  await db.query('DELETE FROM booking_slots WHERE booking_id = $1', [bookingId]);
  await db.query('DELETE FROM booking_dates WHERE booking_id = $1', [bookingId]);
};

const hasLocks = async (db, bookingId) => {
  const { rows } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM booking_slots WHERE booking_id = $1) OR EXISTS (SELECT 1 FROM booking_dates WHERE booking_id = $1) AS ok`,
    [bookingId]
  );
  return rows[0].ok;
};

// Unpaid holds past their expiry → expired, and their time is freed. Optionally for one partner only.
const expireHolds = async (db, partnerId = null) => {
  const { rows } = await db.query(
    `UPDATE bookings SET status = 'expired'
     WHERE status = 'held' AND hold_expires_at <= NOW() ${partnerId ? 'AND partner_id = $1' : ''}
     RETURNING id`,
    partnerId ? [partnerId] : []
  );
  const ids = rows.map((r) => r.id);
  if (ids.length) {
    await db.query('DELETE FROM booking_slots WHERE booking_id = ANY($1::uuid[])', [ids]);
    await db.query('DELETE FROM booking_dates WHERE booking_id = ANY($1::uuid[])', [ids]);
  }
  return ids;
};

const findById = async (id, db = pool, { forUpdate = false } = {}) => {
  if (forUpdate) await db.query('SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query(`${SELECT} WHERE b.id = $1`, [id]);
  return rows[0] || null;
};

const update = async (db, id, fields) => {
  const cols = Object.keys(fields);
  await db.query(`UPDATE bookings SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

const itemsFor = async (bookingIds) => {
  if (!bookingIds.length) return {};
  const { rows } = await pool.query(
    `SELECT booking_id, kind, ref_id, name, unit_price, quantity, amount FROM booking_items
     WHERE booking_id = ANY($1::uuid[]) ORDER BY sort_order`,
    [bookingIds]
  );
  const out = {};
  for (const { booking_id: id, ...item } of rows) (out[id] = out[id] || []).push(item);
  return out;
};

// scope: upcoming | past | requests | all.
// clientId → a client's own list (no expired holds); partnerId → a partner's list (paid bookings only);
// admin: true → plain filters on everything (adminClientId / adminPartnerId).
const list = async ({
  clientId,
  partnerId,
  admin = false,
  adminClientId,
  adminPartnerId,
  scope = 'all',
  status,
  from,
  to,
  limit,
  offset,
}) => {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (!admin && !clientId && !partnerId) throw new Error('booking list needs clientId, partnerId or admin');
  if (clientId) {
    add('b.client_id = ?', clientId);
    where.push("(b.status <> 'expired') AND NOT (b.status = 'held' AND b.hold_expires_at <= NOW())");
  }
  if (partnerId) {
    add('b.partner_id = ?', partnerId);
    where.push("b.status NOT IN ('held', 'expired')"); // partners only see paid bookings
  }
  if (admin && adminClientId) add('b.client_id = ?', adminClientId);
  if (admin && adminPartnerId) add('b.partner_id = ?', adminPartnerId);
  if (status) add('b.status = ?', status);
  const today = "(NOW() AT TIME ZONE 'Asia/Kolkata')::date";
  if (scope === 'upcoming') where.push(`b.status IN ('held', 'pending', 'confirmed') AND b.dates[cardinality(b.dates)] >= ${today}`);
  if (scope === 'past') where.push(`(b.status IN ('completed', 'cancelled') OR b.dates[cardinality(b.dates)] < ${today})`);
  if (scope === 'requests') where.push("b.status = 'pending'");
  if (from) add('b.dates[cardinality(b.dates)] >= ?::date', from);
  if (to) add('b.dates[1] <= ?::date', to);

  const order =
    scope === 'past'
      ? 'b.dates[1] DESC, b.created_at DESC'
      : scope === 'all'
        ? 'b.created_at DESC'
        : 'b.dates[1] ASC, b.start_hour ASC NULLS FIRST';
  const { rows } = await pool.query(
    `SELECT b0.*, COUNT(*) OVER()::int AS total_count
     FROM (${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}) b0
     ORDER BY ${order.replaceAll('b.', 'b0.')}
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return { bookings: rows, total: rows[0]?.total_count || 0 };
};

// Busy time per day for availability: { 'YYYY-MM-DD': { full_day, hours: [] } }.
// `excludeBookingId` leaves one booking's own time out (rescheduling it).
const busy = async (partnerId, from, to, excludeBookingId = null) => {
  const params = [partnerId, from, to, excludeBookingId];
  const { rows: days } = await pool.query(
    `SELECT to_char(d.day, 'YYYY-MM-DD') AS day FROM booking_dates d JOIN bookings b ON b.id = d.booking_id
     WHERE d.partner_id = $1 AND d.day BETWEEN $2 AND $3 AND ${ACTIVE_SQL} AND b.id IS DISTINCT FROM $4::uuid`,
    params
  );
  const { rows: slots } = await pool.query(
    `SELECT to_char(s.day, 'YYYY-MM-DD') AS day, s.hour FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
     WHERE s.partner_id = $1 AND s.day BETWEEN $2 AND $3 AND ${ACTIVE_SQL} AND b.id IS DISTINCT FROM $4::uuid
     ORDER BY s.hour`,
    params
  );
  const out = {};
  for (const r of days) out[r.day] = { full_day: true, hours: [] };
  for (const r of slots) (out[r.day] = out[r.day] || { full_day: false, hours: [] }).hours.push(r.hour);
  return out;
};

// Paid bookings waiting for the partner past their deadline.
const overdueRequests = async () => {
  const { rows } = await pool.query(
    "SELECT id FROM bookings WHERE status = 'pending' AND respond_by <= NOW() ORDER BY respond_by LIMIT 100"
  );
  return rows.map((r) => r.id);
};

// Month totals for the partner dashboard (paid_at month, IST). Cancelled bookings count only what was kept.
const earnings = async (partnerId, month) => {
  const { rows } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status IN ('pending', 'confirmed', 'completed'))::int AS bookings,
            COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
            COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            COALESCE(SUM(total) FILTER (WHERE status IN ('pending', 'confirmed', 'completed')), 0)::int AS booking_value,
            COALESCE(SUM(advance - refund_amount), 0)::int AS advance_collected,
            COALESCE(SUM(commission) FILTER (WHERE status IN ('pending', 'confirmed', 'completed')), 0)::int AS commission,
            COALESCE(SUM(balance) FILTER (WHERE status IN ('pending', 'confirmed', 'completed')), 0)::int AS balance_to_collect
     FROM bookings
     WHERE partner_id = $1 AND paid_at IS NOT NULL
       AND to_char(paid_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $2`,
    [partnerId, month]
  );
  return rows[0];
};

module.exports = {
  ACTIVE_SQL,
  create,
  insertItems,
  insertLocks,
  deleteLocks,
  hasLocks,
  expireHolds,
  findById,
  update,
  itemsFor,
  list,
  busy,
  overdueRequests,
  earnings,
};
