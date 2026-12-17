const pool = require('../config/db');

// Quotation + parties + enquiry basics. `effective_status` adds 'expired' for sent quotes past valid_until.
const SELECT = `
  SELECT q.*, to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(q.dates) AS d)) AS date_list,
         to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until_date,
         CASE WHEN q.status = 'sent' AND q.valid_until < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
              THEN 'expired' ELSE q.status END AS effective_status,
         e.code AS enquiry_code, e.status AS enquiry_status, e.shoot_type, e.location, e.group_id,
         p.display_name AS partner_name, p.type AS partner_type, p.user_id AS partner_user_id, p.rating_avg AS partner_rating,
         p.review_count AS partner_review_count, p.verified AS partner_verified,
         (SELECT url FROM media m WHERE m.partner_id = p.id AND m.kind = 'avatar' LIMIT 1) AS partner_avatar,
         c.name AS client_name,
         b.code AS booking_code, b.status AS booking_status, b.hold_expires_at AS booking_hold_expires_at
  FROM quotations q
  JOIN enquiries e ON e.id = q.enquiry_id
  JOIN partners p ON p.id = q.partner_id
  JOIN users c ON c.id = q.client_id
  LEFT JOIN bookings b ON b.id = q.booking_id`;

const COLUMNS = [
  'enquiry_id',
  'partner_id',
  'client_id',
  'title',
  'dates',
  'start_hour',
  'hours',
  'items',
  'subtotal',
  'discount',
  'total',
  'advance_percent',
  'advance',
  'balance',
  'valid_until',
  'terms',
];

const value = (c, v) => (c === 'items' ? JSON.stringify(v) : (v ?? null));

const create = async (db, fields) => {
  const { rows } = await db.query(
    `INSERT INTO quotations (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map((c, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    COLUMNS.map((c) => value(c, fields[c]))
  );
  return rows[0].id;
};

const findById = async (id, db = pool, { forUpdate = false } = {}) => {
  const { rows } = await db.query(`${SELECT} WHERE q.id = $1 ${forUpdate ? 'FOR UPDATE OF q' : ''}`, [id]);
  return rows[0] || null;
};

const findByIds = async (ids) => {
  const { rows } = await pool.query(`${SELECT} WHERE q.id = ANY($1::uuid[])`, [ids]);
  return rows;
};

const activeForEnquiry = async (enquiryId, db = pool) => {
  const { rows } = await db.query(`${SELECT} WHERE q.enquiry_id = $1 AND q.status IN ('sent', 'accepted')`, [enquiryId]);
  return rows[0] || null;
};

const listForEnquiry = async (enquiryId) => {
  const { rows } = await pool.query(`${SELECT} WHERE q.enquiry_id = $1 ORDER BY q.created_at DESC`, [enquiryId]);
  return rows;
};

const update = async (db, id, fields) => {
  const cols = Object.keys(fields);
  await db.query(`UPDATE quotations SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => value(c, fields[c])),
  ]);
};

const saveRevision = async (db, quotationId, revision, snapshot) => {
  await db.query('INSERT INTO quotation_revisions (quotation_id, revision, snapshot) VALUES ($1, $2, $3)', [
    quotationId,
    revision,
    JSON.stringify(snapshot),
  ]);
};

const revisions = async (quotationId) => {
  const { rows } = await pool.query(
    'SELECT revision, snapshot, created_at FROM quotation_revisions WHERE quotation_id = $1 ORDER BY revision DESC',
    [quotationId]
  );
  return rows;
};

// Close every sent quotation of these enquiries (enquiry closed / cancelled / declined).
const closeForEnquiries = async (db, enquiryIds, status, reason = null) => {
  await db.query(
    `UPDATE quotations SET status = $2, reject_reason = COALESCE($3, reject_reason)
     WHERE enquiry_id = ANY($1::uuid[]) AND status = 'sent'`,
    [enquiryIds, status, reason]
  );
};

module.exports = {
  create,
  findById,
  findByIds,
  activeForEnquiry,
  listForEnquiry,
  update,
  saveRevision,
  revisions,
  closeForEnquiries,
};
