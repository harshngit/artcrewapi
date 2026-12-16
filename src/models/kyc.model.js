const pool = require('../config/db');

const COLUMNS = [
  'partner_id',
  'legal_name',
  'aadhaar_last4',
  'pan_enc',
  'pan_last4',
  'gstin',
  'payout_method',
  'bank_account_name',
  'bank_account_enc',
  'bank_account_last4',
  'bank_ifsc',
  'upi_id',
];

const create = async (fields, documents, db = pool) => {
  const { rows } = await db.query(
    `INSERT INTO kyc_submissions (${COLUMNS.join(', ')})
     VALUES (${COLUMNS.map((c, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    COLUMNS.map((c) => fields[c] ?? null)
  );
  const submission = rows[0];
  await db.query(
    `INSERT INTO kyc_documents (submission_id, doc_type, storage_key, content_type)
     SELECT $1, d->>'doc_type', d->>'key', d->>'content_type' FROM jsonb_array_elements($2::jsonb) d`,
    [submission.id, JSON.stringify(documents)]
  );
  return submission;
};

const documentsFor = async (submissionId, db = pool) => {
  const { rows } = await db.query(
    `SELECT doc_type, storage_key, content_type, created_at FROM kyc_documents
     WHERE submission_id = $1 ORDER BY array_position(
       ARRAY['aadhaar_front', 'aadhaar_back', 'pan', 'gst_certificate', 'bank_proof']::text[], doc_type::text)`,
    [submissionId]
  );
  return rows;
};

const latestForPartner = async (partnerId, db = pool) => {
  const { rows } = await db.query('SELECT * FROM kyc_submissions WHERE partner_id = $1 ORDER BY created_at DESC LIMIT 1', [partnerId]);
  return rows[0] || null;
};

const findById = async (id, db = pool, { forUpdate = false } = {}) => {
  const { rows } = await db.query(`SELECT * FROM kyc_submissions WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [id]);
  return rows[0] || null;
};

const review = async (id, { status, reviewerId, reason = null }, db = pool) => {
  const { rows } = await db.query(
    `UPDATE kyc_submissions SET status = $2, reviewed_by = $3, reviewed_at = NOW(), rejection_reason = $4
     WHERE id = $1 RETURNING *`,
    [id, status, reviewerId, reason]
  );
  return rows[0];
};

// Admin queue. Oldest pending first (fair order); otherwise newest first.
const adminList = async ({ status, q, limit, offset }) => {
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (status) add('k.status = ?', status);
  if (q) add("(p.display_name ILIKE '%' || ? || '%' OR k.legal_name ILIKE '%' || ? || '%' OR u.phone ILIKE '%' || ? || '%')", q);

  const { rows } = await pool.query(
    `SELECT k.id, k.status, k.legal_name, k.payout_method, k.gstin IS NOT NULL AS has_gstin, k.created_at AS submitted_at,
            k.reviewed_at, k.rejection_reason,
            json_build_object('id', p.id, 'display_name', p.display_name, 'type', p.type, 'status', p.status,
                              'verified', p.verified) AS partner,
            json_build_object('id', u.id, 'name', u.name, 'phone', u.phone, 'email', u.email) AS owner,
            COUNT(*) OVER()::int AS total_count
     FROM kyc_submissions k
     JOIN partners p ON p.id = k.partner_id
     JOIN users u ON u.id = p.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY ${status === 'pending' ? 'k.created_at ASC' : 'k.created_at DESC'}
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { submissions: rows, total };
};

module.exports = { create, documentsFor, latestForPartner, findById, review, adminList };
