const pool = require('../config/db');

// Enquiry + parties + its active (or latest) quotation summary.
// `effective_status` adds 'expired' for open / quoted enquiries whose first date has passed.
const SELECT = `
  SELECT e.*, to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(e.dates) AS d)) AS date_list,
         CASE WHEN e.status IN ('open', 'quoted') AND e.dates[1] < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
              THEN 'expired' ELSE e.status END AS effective_status,
         p.display_name AS partner_name, p.type AS partner_type, p.user_id AS partner_user_id, p.rating_avg AS partner_rating,
         p.review_count AS partner_review_count, p.area AS partner_area,
         (SELECT url FROM media m WHERE m.partner_id = p.id AND m.kind = 'avatar' LIMIT 1) AS partner_avatar,
         c.name AS client_name, c.profile_image AS client_avatar, c.phone AS client_phone, c.email AS client_email,
         (SELECT row_to_json(x) FROM (
            SELECT q.id, q.code, q.status, q.total, q.advance, q.valid_until, q.revision, q.updated_at
            FROM quotations q WHERE q.enquiry_id = e.id ORDER BY q.created_at DESC LIMIT 1) x) AS latest_quotation
  FROM enquiries e
  JOIN partners p ON p.id = e.partner_id
  JOIN users c ON c.id = e.client_id`;

const createMany = async (db, { groupId, clientId, partnerIds, fields }) => {
  const { rows } = await db.query(
    `INSERT INTO enquiries (group_id, client_id, partner_id, shoot_type, dates, start_hour, hours, location, area, guests,
                            budget_min, budget_max, details, reference_images)
     SELECT $1, $2, p, $4, $5::date[], $6, $7, $8, $9, $10, $11, $12, $13, $14
     FROM unnest($3::uuid[]) AS p
     RETURNING id`,
    [
      groupId,
      clientId,
      partnerIds,
      fields.shoot_type,
      fields.dates,
      fields.start_hour ?? null,
      fields.hours ?? null,
      fields.location || null,
      fields.area || null,
      fields.guests ?? null,
      fields.budget_min ?? null,
      fields.budget_max ?? null,
      fields.details,
      fields.reference_images || [],
    ]
  );
  return rows.map((r) => r.id);
};

const findById = async (id, db = pool, { forUpdate = false } = {}) => {
  const { rows } = await db.query(`${SELECT} WHERE e.id = $1 ${forUpdate ? 'FOR UPDATE OF e' : ''}`, [id]);
  return rows[0] || null;
};

const findByIds = async (ids) => {
  const { rows } = await pool.query(`${SELECT} WHERE e.id = ANY($1::uuid[]) ORDER BY p.display_name`, [ids]);
  return rows;
};

// status filter understands the computed 'expired'.
const list = async ({ clientId, partnerId, status, crmStatus, q, limit, offset }) => {
  const where = ['TRUE'];
  const params = [];
  const add = (sql, v) => {
    params.push(v);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (clientId) add('x.client_id = ?', clientId);
  if (partnerId) add('x.partner_id = ?', partnerId);
  if (status) add('x.effective_status = ?', status);
  if (crmStatus) add('x.crm_status = ?', crmStatus);
  if (q)
    add(
      "(x.code ILIKE '%' || ? || '%' OR x.client_name ILIKE '%' || ? || '%' OR x.partner_name ILIKE '%' || ? || '%' OR x.shoot_type ILIKE '%' || ? || '%')",
      q
    );
  const { rows } = await pool.query(
    `SELECT x.*, COUNT(*) OVER()::int AS total_count FROM (${SELECT}) x
     WHERE ${where.join(' AND ')}
     ORDER BY x.last_activity_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { enquiries: rows, total };
};

const update = async (id, fields, db = pool) => {
  const cols = Object.keys(fields);
  await db.query(`UPDATE enquiries SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, last_activity_at = NOW() WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

// Other active enquiries the client sent in the same request (booked elsewhere → closed).
const activeInGroup = async (db, groupId, exceptId) => {
  const { rows } = await db.query(
    `SELECT id, partner_id FROM enquiries WHERE group_id = $1 AND id <> $2 AND status IN ('open', 'quoted') FOR UPDATE`,
    [groupId, exceptId]
  );
  return rows;
};

const sentInLastDay = async (clientId) => {
  const { rows } = await pool.query(
    "SELECT COUNT(*)::int AS n FROM enquiries WHERE client_id = $1 AND created_at > NOW() - INTERVAL '1 day'",
    [clientId]
  );
  return rows[0].n;
};

const activeWith = async (clientId, partnerIds) => {
  const { rows } = await pool.query(
    `SELECT partner_id FROM enquiries WHERE client_id = $1 AND partner_id = ANY($2::uuid[]) AND status IN ('open', 'quoted')`,
    [clientId, partnerIds]
  );
  return rows.map((r) => r.partner_id);
};

// ── CRM ──

const addNote = async (enquiryId, authorId, note) => {
  await pool.query('INSERT INTO enquiry_notes (enquiry_id, author_id, note) VALUES ($1, $2, $3)', [enquiryId, authorId, note]);
};

const notes = async (enquiryId) => {
  const { rows } = await pool.query('SELECT id, note, created_at FROM enquiry_notes WHERE enquiry_id = $1 ORDER BY created_at', [
    enquiryId,
  ]);
  return rows;
};

const addFollowup = async (enquiryId, { dueAt, note }) => {
  const { rows } = await pool.query(
    'INSERT INTO enquiry_followups (enquiry_id, due_at, note) VALUES ($1, $2, $3) RETURNING id, due_at, note, done_at, created_at',
    [enquiryId, dueAt, note || null]
  );
  return rows[0];
};

const followups = async (enquiryId) => {
  const { rows } = await pool.query(
    'SELECT id, due_at, note, done_at, created_at FROM enquiry_followups WHERE enquiry_id = $1 ORDER BY due_at',
    [enquiryId]
  );
  return rows;
};

const completeFollowup = async (enquiryId, followupId) => {
  const { rows } = await pool.query(
    'UPDATE enquiry_followups SET done_at = COALESCE(done_at, NOW()) WHERE id = $1 AND enquiry_id = $2 RETURNING id',
    [followupId, enquiryId]
  );
  return rows.length > 0;
};

// Follow-ups that are due and not yet reminded. The reminder job claims each one (notified_at) before notifying.
const claimDueFollowups = async () => {
  const { rows } = await pool.query(
    `UPDATE enquiry_followups f SET notified_at = NOW()
     FROM enquiries e JOIN partners p ON p.id = e.partner_id
     WHERE f.enquiry_id = e.id AND f.done_at IS NULL AND f.notified_at IS NULL AND f.due_at <= NOW()
     RETURNING f.id, f.note, e.id AS enquiry_id, e.code, p.user_id AS partner_user_id`
  );
  return rows;
};

// ── Partner's customers (from enquiries and paid bookings) ──

const customers = async (partnerId, { q, limit, offset }) => {
  const { rows } = await pool.query(
    `WITH people AS (
       SELECT client_id, MAX(last_activity_at) AS last_at, COUNT(*)::int AS enquiries, 0 AS bookings, 0 AS completed
       FROM enquiries WHERE partner_id = $1 GROUP BY client_id
       UNION ALL
       SELECT client_id, MAX(COALESCE(completed_at, paid_at)), 0, COUNT(*)::int, COUNT(*) FILTER (WHERE status = 'completed')::int
       FROM bookings WHERE partner_id = $1 AND paid_at IS NOT NULL GROUP BY client_id
     )
     SELECT u.id, u.name, u.profile_image AS avatar,
            CASE WHEN SUM(x.bookings) > 0 THEN u.phone END AS phone,
            SUM(x.enquiries)::int AS enquiries, SUM(x.bookings)::int AS bookings, SUM(x.completed)::int AS completed,
            SUM(x.bookings) > 1 AS repeat_customer, MAX(x.last_at) AS last_activity_at,
            COUNT(*) OVER()::int AS total_count
     FROM people x JOIN users u ON u.id = x.client_id
     WHERE ($2::text IS NULL OR u.name ILIKE '%' || $2 || '%')
     GROUP BY u.id
     ORDER BY MAX(x.last_at) DESC
     LIMIT $3 OFFSET $4`,
    [partnerId, q || null, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { customers: rows, total };
};

module.exports = {
  createMany,
  findById,
  findByIds,
  list,
  update,
  activeInGroup,
  sentInLastDay,
  activeWith,
  addNote,
  notes,
  addFollowup,
  followups,
  completeFollowup,
  claimDueFollowups,
  customers,
};
