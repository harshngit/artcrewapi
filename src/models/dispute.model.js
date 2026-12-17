const pool = require('../config/db');

const SELECT = `
  SELECT d.*, b.code AS booking_code, b.status AS booking_status, b.client_id, b.partner_id,
         to_json(ARRAY(SELECT to_char(x, 'YYYY-MM-DD') FROM unnest(b.dates) AS x)) AS booking_dates,
         p.user_id AS partner_user_id, p.display_name AS partner_name,
         c.name AS client_name, c.phone AS client_phone,
         o.phone AS partner_phone,
         r.name AS raised_by_name, a.name AS assigned_to_name
  FROM disputes d
  JOIN bookings b ON b.id = d.booking_id
  JOIN partners p ON p.id = b.partner_id
  JOIN users c ON c.id = b.client_id
  JOIN users o ON o.id = p.user_id
  JOIN users r ON r.id = d.raised_by
  LEFT JOIN users a ON a.id = d.assigned_to`;

const create = async (fields, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO disputes (booking_id, raised_by, raised_by_role, category, description)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [fields.bookingId, fields.raisedBy, fields.role, fields.category, fields.description]
  );
  return rows[0].id;
};

const findById = async (id, db = pool, { forUpdate = false } = {}) => {
  const { rows } = await db.query(`${SELECT} WHERE d.id = $1 ${forUpdate ? 'FOR UPDATE OF d' : ''}`, [id]);
  return rows[0] || null;
};

// Disputes on bookings where the user is the client or the partner.
const listForUser = async (userId, { limit, offset }) => {
  const { rows } = await pool.query(
    `SELECT x.*, COUNT(*) OVER()::int AS total_count FROM (${SELECT}) x
     WHERE x.client_id = $1 OR x.partner_user_id = $1
     ORDER BY x.created_at DESC LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { disputes: rows, total };
};

const adminList = async ({ status, category, bookingId, assignedTo, q, limit, offset }) => {
  const where = ['TRUE'];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (status) add('x.status = ?', status);
  if (category) add('x.category = ?', category);
  if (bookingId) add('x.booking_id = ?', bookingId);
  if (assignedTo) add('x.assigned_to = ?', assignedTo);
  if (q)
    add(
      "(x.code ILIKE '%' || ? || '%' OR x.booking_code ILIKE '%' || ? || '%' OR x.client_name ILIKE '%' || ? || '%' OR x.partner_name ILIKE '%' || ? || '%')",
      q
    );
  const { rows } = await pool.query(
    `SELECT x.*, COUNT(*) OVER()::int AS total_count FROM (${SELECT}) x
     WHERE ${where.join(' AND ')}
     ORDER BY CASE WHEN x.status IN ('open', 'in_review') THEN 0 ELSE 1 END, x.created_at ${status === 'open' ? 'ASC' : 'DESC'}
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { disputes: rows, total };
};

const update = async (id, fields, db = pool) => {
  const cols = Object.keys(fields);
  if (!cols.length) return;
  await db.query(`UPDATE disputes SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

const addNote = async (disputeId, authorId, note, db = pool) => {
  const { rows } = await db.query(
    'INSERT INTO dispute_notes (dispute_id, author_id, note) VALUES ($1, $2, $3) RETURNING id, note, created_at',
    [disputeId, authorId, note]
  );
  return rows[0];
};

const notes = async (disputeId) => {
  const { rows } = await pool.query(
    `SELECT n.id, n.note, n.created_at, json_build_object('id', u.id, 'name', u.name) AS author
     FROM dispute_notes n LEFT JOIN users u ON u.id = n.author_id
     WHERE n.dispute_id = $1 ORDER BY n.created_at`,
    [disputeId]
  );
  return rows;
};

module.exports = { create, findById, listForUser, adminList, update, addNote, notes };
