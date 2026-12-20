const pool = require('../config/db');

// Ticket + raiser, assignee, booking. `overdue`: no staff reply yet and past the first-response deadline.
const SELECT = `
  SELECT t.*, (t.first_response_at IS NULL AND t.status NOT IN ('resolved', 'closed') AND t.first_response_due_at < NOW()) AS overdue,
         u.name AS user_name, u.phone AS user_phone, u.email AS user_email, u.role AS user_role,
         a.name AS assigned_name, b.code AS booking_code, b.status AS booking_status
  FROM tickets t
  JOIN users u ON u.id = t.user_id
  LEFT JOIN users a ON a.id = t.assigned_to
  LEFT JOIN bookings b ON b.id = t.booking_id`;

const create = async (db, { userId, bookingId, category, subject, priority, dueAt }) => {
  const { rows } = await db.query(
    `INSERT INTO tickets (user_id, booking_id, category, subject, priority, first_response_due_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [userId, bookingId || null, category, subject, priority, dueAt]
  );
  return rows[0].id;
};

const findById = async (id, db = pool, { forUpdate = false } = {}) => {
  const { rows } = await db.query(`${SELECT} WHERE t.id = $1 ${forUpdate ? 'FOR UPDATE OF t' : ''}`, [id]);
  return rows[0] || null;
};

const update = async (db, id, fields) => {
  const cols = Object.keys(fields);
  if (!cols.length) return;
  await db.query(`UPDATE tickets SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

const addMessage = async (db, { ticketId, authorId, authorRole, body = null, attachments = [], internal = false }) => {
  const { rows } = await db.query(
    `INSERT INTO ticket_messages (ticket_id, author_id, author_role, body, attachments, internal)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
    [ticketId, authorId, authorRole, body, JSON.stringify(attachments), internal]
  );
  return rows[0];
};

const messages = async (ticketId, { includeInternal }) => {
  const { rows } = await pool.query(
    `SELECT m.id, m.author_role, m.body, m.attachments, m.internal, m.created_at,
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('id', u.id, 'name', u.name) END AS author
     FROM ticket_messages m LEFT JOIN users u ON u.id = m.author_id
     WHERE m.ticket_id = $1 ${includeInternal ? '' : 'AND NOT m.internal'}
     ORDER BY m.created_at`,
    [ticketId]
  );
  return rows;
};

const openCount = async (userId) => {
  const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM tickets WHERE user_id = $1 AND status NOT IN ('resolved', 'closed')", [
    userId,
  ]);
  return rows[0].n;
};

// The user's tickets; `unread` = a staff reply they have not opened yet.
const listForUser = async (userId, { status, limit, offset }) => {
  const { rows } = await pool.query(
    `SELECT x.*, (x.last_message_by = 'staff' AND (x.user_last_read_at IS NULL OR x.user_last_read_at < x.last_message_at)) AS unread,
            COUNT(*) OVER()::int AS total_count
     FROM (${SELECT} WHERE t.user_id = $1) x
     WHERE ($2::text IS NULL OR x.status = $2)
     ORDER BY x.last_message_at DESC LIMIT $3 OFFSET $4`,
    [userId, status || null, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { tickets: rows, total };
};

// Support queue. assigned: 'me' (with meId), 'unassigned', or a staff id. Open work first: overdue, then priority.
const adminList = async ({ status, priority, category, assigned, meId, overdue, q, limit, offset }) => {
  const where = ['TRUE'];
  const params = [];
  const add = (sql, v) => {
    params.push(v);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (status === 'active') where.push("x.status NOT IN ('resolved', 'closed')");
  else if (status) add('x.status = ?', status);
  if (priority) add('x.priority = ?', priority);
  if (category) add('x.category = ?', category);
  if (assigned === 'unassigned') where.push('x.assigned_to IS NULL');
  else if (assigned === 'me') add('x.assigned_to = ?', meId);
  else if (assigned) add('x.assigned_to = ?', assigned);
  if (overdue) where.push('x.overdue');
  if (q)
    add(
      "(x.code ILIKE '%' || ? || '%' OR x.subject ILIKE '%' || ? || '%' OR x.user_name ILIKE '%' || ? || '%' OR x.user_phone ILIKE '%' || ? || '%')",
      q
    );
  const { rows } = await pool.query(
    `SELECT x.*, COUNT(*) OVER()::int AS total_count FROM (${SELECT}) x
     WHERE ${where.join(' AND ')}
     ORDER BY CASE WHEN x.status IN ('resolved', 'closed') THEN 1 ELSE 0 END, x.overdue DESC,
              CASE x.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
              x.first_response_due_at, x.last_message_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { tickets: rows, total };
};

const stats = async () => {
  const { rows } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'open')::int AS open,
            COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
            COUNT(*) FILTER (WHERE status = 'waiting_on_user')::int AS waiting_on_user,
            COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND assigned_to IS NULL)::int AS unassigned,
            COUNT(*) FILTER (WHERE first_response_at IS NULL AND status NOT IN ('resolved', 'closed') AND first_response_due_at < NOW())::int AS overdue,
            COUNT(*) FILTER (WHERE resolved_at > NOW() - INTERVAL '30 days')::int AS resolved_30d,
            ROUND(AVG(EXTRACT(EPOCH FROM (first_response_at - created_at)) / 60)
                  FILTER (WHERE first_response_at IS NOT NULL AND created_at > NOW() - INTERVAL '30 days'))::int AS avg_first_response_minutes,
            ROUND(AVG(satisfaction_rating) FILTER (WHERE satisfaction_rating IS NOT NULL AND created_at > NOW() - INTERVAL '90 days'), 1)::float AS avg_rating
     FROM tickets`
  );
  const { rows: byCategory } = await pool.query(
    "SELECT category, COUNT(*)::int AS open FROM tickets WHERE status NOT IN ('resolved', 'closed') GROUP BY category ORDER BY open DESC"
  );
  return { ...rows[0], open_by_category: byCategory };
};

// Resolved tickets the user did not answer for `days` days → closed. Returns their ids.
const autoClose = async (days) => {
  const { rows } = await pool.query(
    `UPDATE tickets SET status = 'closed', closed_at = NOW()
     WHERE status = 'resolved' AND resolved_at < NOW() - make_interval(days => $1) RETURNING id`,
    [days]
  );
  return rows.map((r) => r.id);
};

module.exports = { create, findById, update, addMessage, messages, openCount, listForUser, adminList, stats, autoClose };
