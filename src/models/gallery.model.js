const pool = require('../config/db');

// Gallery + booking / parties + counts.
const SELECT = `
  SELECT g.*, to_char(g.expected_delivery_date, 'YYYY-MM-DD') AS expected_delivery,
         b.code AS booking_code, b.status AS booking_status,
         to_json(ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(b.dates) AS d)) AS booking_dates,
         p.display_name AS partner_name, p.user_id AS partner_user_id, c.name AS client_name,
         (SELECT COUNT(*)::int FROM gallery_media m WHERE m.gallery_id = g.id AND m.kind = 'image') AS photo_count,
         (SELECT COUNT(*)::int FROM gallery_media m WHERE m.gallery_id = g.id AND m.kind = 'video') AS video_count,
         (SELECT COUNT(*)::int FROM gallery_media m WHERE m.gallery_id = g.id AND m.face_status = 'pending') AS faces_pending,
         (SELECT COUNT(*)::int FROM gallery_media m WHERE m.gallery_id = g.id AND m.face_status = 'indexed') AS faces_indexed
  FROM galleries g
  JOIN bookings b ON b.id = g.booking_id
  JOIN partners p ON p.id = g.partner_id
  JOIN users c ON c.id = g.client_id`;

const create = async (db, { bookingId, partnerId, clientId, title, expectedDelivery, folders }) => {
  const { rows } = await db.query(
    `INSERT INTO galleries (booking_id, partner_id, client_id, title, expected_delivery_date) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [bookingId, partnerId, clientId, title, expectedDelivery || null]
  );
  const id = rows[0].id;
  for (const [i, name] of folders.entries()) {
    await db.query('INSERT INTO gallery_folders (gallery_id, name, sort_order) VALUES ($1, $2, $3)', [id, name, i]);
  }
  return id;
};

const findById = async (id, db = pool) => {
  const { rows } = await db.query(`${SELECT} WHERE g.id = $1`, [id]);
  return rows[0] || null;
};

const findByBooking = async (bookingId) => {
  const { rows } = await pool.query(`${SELECT} WHERE g.booking_id = $1`, [bookingId]);
  return rows[0] || null;
};

const SETTINGS = [
  'title',
  'expected_delivery_date',
  'expires_at',
  'downloads_allowed',
  'client_can_share',
  'face_search_enabled',
  'album_pick_limit',
  'cover_media_id',
];

const update = async (id, fields, db = pool) => {
  const cols = Object.keys(fields);
  if (!cols.length) return;
  await db.query(`UPDATE galleries SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [
    id,
    ...cols.map((c) => fields[c]),
  ]);
};

// ── Folders ──
const folders = async (galleryId) => {
  const { rows } = await pool.query(
    `SELECT f.id, f.name, f.sort_order,
            (SELECT COUNT(*)::int FROM gallery_media m WHERE m.folder_id = f.id) AS media_count,
            (SELECT m.storage_key FROM gallery_media m WHERE m.folder_id = f.id AND m.kind = 'image'
             ORDER BY m.sort_order, m.created_at LIMIT 1) AS cover_key
     FROM gallery_folders f WHERE f.gallery_id = $1 ORDER BY f.sort_order, f.created_at`,
    [galleryId]
  );
  return rows;
};

const findFolder = async (galleryId, folderId) => {
  const { rows } = await pool.query('SELECT * FROM gallery_folders WHERE id = $1 AND gallery_id = $2', [folderId, galleryId]);
  return rows[0] || null;
};

const addFolder = async (galleryId, name) => {
  const { rows } = await pool.query(
    `INSERT INTO gallery_folders (gallery_id, name, sort_order)
     VALUES ($1, $2, (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM gallery_folders WHERE gallery_id = $1)) RETURNING *`,
    [galleryId, name]
  );
  return rows[0];
};

const updateFolder = async (folderId, { name, sortOrder }) => {
  await pool.query('UPDATE gallery_folders SET name = COALESCE($2, name), sort_order = COALESCE($3, sort_order) WHERE id = $1', [
    folderId,
    name ?? null,
    sortOrder ?? null,
  ]);
};

const deleteFolder = async (folderId) => pool.query('DELETE FROM gallery_folders WHERE id = $1', [folderId]);

// ── Media ──
const MEDIA_COLUMNS = `m.id, m.gallery_id, m.folder_id, m.storage_key, m.kind, m.content_type, m.size_bytes, m.sort_order,
  m.face_status, m.faces_count, m.created_at,
  COALESCE(s.favourite, FALSE) AS favourite, COALESCE(s.for_album, FALSE) AS for_album, COALESCE(s.rejected, FALSE) AS rejected`;

const addMedia = async (db, galleryId, folderId, files) => {
  const { rows } = await db.query(
    `INSERT INTO gallery_media (gallery_id, folder_id, storage_key, kind, content_type, size_bytes, face_status, sort_order)
     SELECT $1, $2, f->>'key', f->>'kind', f->>'content_type', NULLIF(f->>'size_bytes', '')::bigint, f->>'face_status',
            (SELECT COALESCE(MAX(sort_order), 0) FROM gallery_media WHERE folder_id = $2) + o::int
     FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(f, o)
     RETURNING id`,
    [galleryId, folderId, JSON.stringify(files)]
  );
  return rows.map((r) => r.id);
};

// filter: favourites | album | rejected | ids (array)
const listMedia = async (galleryId, { folderId, filter, ids, limit, offset }) => {
  const where = ['m.gallery_id = $1'];
  const params = [galleryId];
  if (folderId) {
    params.push(folderId);
    where.push(`m.folder_id = $${params.length}`);
  }
  if (ids) {
    params.push(ids);
    where.push(`m.id = ANY($${params.length}::uuid[])`);
  }
  if (filter === 'favourites') where.push('s.favourite');
  if (filter === 'album') where.push('s.for_album');
  if (filter === 'rejected') where.push('s.rejected');
  params.push(limit, offset);
  const { rows } = await pool.query(
    `SELECT ${MEDIA_COLUMNS}, COUNT(*) OVER()::int AS total_count
     FROM gallery_media m LEFT JOIN photo_selections s ON s.media_id = m.id
     WHERE ${where.join(' AND ')}
     ORDER BY m.sort_order, m.created_at
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { media: rows, total };
};

const findMedia = async (galleryId, mediaId) => {
  const { rows } = await pool.query('SELECT * FROM gallery_media WHERE id = $1 AND gallery_id = $2', [mediaId, galleryId]);
  return rows[0] || null;
};

const deleteMedia = async (mediaId) => {
  const { rows } = await pool.query('DELETE FROM gallery_faces WHERE media_id = $1 RETURNING face_id', [mediaId]);
  await pool.query('DELETE FROM gallery_media WHERE id = $1', [mediaId]);
  return rows.map((r) => r.face_id);
};

const mediaIdsInGallery = async (galleryId, ids) => {
  const { rows } = await pool.query('SELECT id FROM gallery_media WHERE gallery_id = $1 AND id = ANY($2::uuid[])', [galleryId, ids]);
  return rows.map((r) => r.id);
};

// Images that were skipped (face search off) → pending again when it is switched on.
const requeueFaces = async (galleryId, indexableTypes) =>
  pool.query(
    `UPDATE gallery_media SET face_status = 'pending', face_error = NULL
     WHERE gallery_id = $1 AND kind = 'image' AND face_status = 'skipped' AND content_type = ANY($2::text[])`,
    [galleryId, indexableTypes]
  );

// ── Face indexing (jobs/faceIndexer.js) ──
const pendingFaces = async (limit) => {
  const { rows } = await pool.query(
    `SELECT m.* FROM gallery_media m JOIN galleries g ON g.id = m.gallery_id
     WHERE m.face_status = 'pending' AND g.face_search_enabled AND g.faces_deleted_at IS NULL
     ORDER BY m.created_at LIMIT $1`,
    [limit]
  );
  return rows;
};

const saveFaces = async (media, faceIds) => {
  for (const faceId of faceIds) {
    await pool.query('INSERT INTO gallery_faces (face_id, media_id, gallery_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [
      faceId,
      media.id,
      media.gallery_id,
    ]);
  }
  await pool.query('UPDATE gallery_media SET face_status = $2, faces_count = $3, face_error = NULL WHERE id = $1', [
    media.id,
    faceIds.length ? 'indexed' : 'no_faces',
    faceIds.length,
  ]);
};

const faceFailed = async (mediaId, error) =>
  pool.query("UPDATE gallery_media SET face_status = 'failed', face_error = $2 WHERE id = $1", [mediaId, String(error).slice(0, 300)]);

const expiredWithFaces = async () => {
  const { rows } = await pool.query('SELECT id FROM galleries WHERE expires_at <= NOW() AND faces_deleted_at IS NULL LIMIT 50');
  return rows.map((r) => r.id);
};

const markFacesDeleted = async (galleryId) => {
  await pool.query('DELETE FROM gallery_faces WHERE gallery_id = $1', [galleryId]);
  await pool.query('DELETE FROM face_consents WHERE gallery_id = $1', [galleryId]);
  await pool.query("UPDATE gallery_media SET face_status = 'skipped', faces_count = 0 WHERE gallery_id = $1 AND face_status <> 'skipped'", [
    galleryId,
  ]);
  await pool.query('UPDATE galleries SET faces_deleted_at = NOW() WHERE id = $1', [galleryId]);
};

// ── Consent ──
const hasConsent = async (galleryId, userId) =>
  (await pool.query('SELECT 1 FROM face_consents WHERE gallery_id = $1 AND user_id = $2', [galleryId, userId])).rowCount > 0;

const giveConsent = async (galleryId, userId, ip) =>
  pool.query(
    `INSERT INTO face_consents (gallery_id, user_id, ip_address) VALUES ($1, $2, $3)
     ON CONFLICT (gallery_id, user_id) DO UPDATE SET consented_at = NOW(), ip_address = EXCLUDED.ip_address`,
    [galleryId, userId, ip || null]
  );

const withdrawConsent = async (galleryId, userId) =>
  pool.query('DELETE FROM face_consents WHERE gallery_id = $1 AND user_id = $2', [galleryId, userId]);

// ── Selections ──
// rows: [{ media_id, favourite?, for_album?, rejected? }] — unspecified flags keep their value.
const saveSelections = async (db, galleryId, rows) => {
  for (const r of rows) {
    await db.query(
      `INSERT INTO photo_selections (media_id, gallery_id, favourite, for_album, rejected)
       VALUES ($1, $2, COALESCE($3, FALSE), COALESCE($4, FALSE), COALESCE($5, FALSE))
       ON CONFLICT (media_id) DO UPDATE SET
         favourite = COALESCE($3, photo_selections.favourite),
         for_album = COALESCE($4, photo_selections.for_album),
         rejected  = COALESCE($5, photo_selections.rejected),
         updated_at = NOW()`,
      [r.media_id, galleryId, r.favourite ?? null, r.for_album ?? null, r.rejected ?? null]
    );
  }
};

const selectionCounts = async (galleryId, db = pool) => {
  const { rows } = await db.query(
    `SELECT COUNT(*) FILTER (WHERE favourite)::int AS favourites, COUNT(*) FILTER (WHERE for_album)::int AS album,
            COUNT(*) FILTER (WHERE rejected)::int AS rejected
     FROM photo_selections WHERE gallery_id = $1`,
    [galleryId]
  );
  return rows[0];
};

// ── Share links ──
const createShareLink = async ({ galleryId, tokenHash, label, allowDownload, createdBy, expiresAt }) => {
  const { rows } = await pool.query(
    `INSERT INTO gallery_share_links (gallery_id, token_hash, label, allow_download, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, label, allow_download, expires_at, revoked_at, views, created_at`,
    [galleryId, tokenHash, label || null, allowDownload, createdBy, expiresAt]
  );
  return rows[0];
};

const shareLinks = async (galleryId) => {
  const { rows } = await pool.query(
    `SELECT id, label, allow_download, expires_at, revoked_at, views, created_at FROM gallery_share_links
     WHERE gallery_id = $1 ORDER BY created_at DESC`,
    [galleryId]
  );
  return rows;
};

const revokeShareLink = async (galleryId, linkId) =>
  (
    await pool.query('UPDATE gallery_share_links SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1 AND gallery_id = $2', [
      linkId,
      galleryId,
    ])
  ).rowCount > 0;

const findShareLink = async (tokenHash) => {
  const { rows } = await pool.query('SELECT * FROM gallery_share_links WHERE token_hash = $1', [tokenHash]);
  return rows[0] || null;
};

const countView = async (linkId) => pool.query('UPDATE gallery_share_links SET views = views + 1 WHERE id = $1', [linkId]);

// ── Insights ──
const logEvent = async ({ galleryId, event, userId = null, shareLinkId = null, mediaCount = 0 }) =>
  pool.query('INSERT INTO gallery_events (gallery_id, event, user_id, share_link_id, media_count) VALUES ($1, $2, $3, $4, $5)', [
    galleryId,
    event,
    userId,
    shareLinkId,
    mediaCount,
  ]);

const faceSearchesLastHour = async (galleryId, userId) => {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM gallery_events
     WHERE gallery_id = $1 AND user_id = $2 AND event = 'face_search' AND created_at > NOW() - INTERVAL '1 hour'`,
    [galleryId, userId]
  );
  return rows[0].n;
};

const insights = async (galleryId) => {
  const { rows } = await pool.query(
    `SELECT event, COUNT(*)::int AS times, COALESCE(SUM(media_count), 0)::int AS files,
            COUNT(DISTINCT COALESCE(user_id::text, share_link_id::text))::int AS people
     FROM gallery_events WHERE gallery_id = $1 GROUP BY event`,
    [galleryId]
  );
  const { rows: links } = await pool.query(
    `SELECT l.id, l.label, l.views, l.revoked_at,
            (SELECT COALESCE(SUM(media_count), 0)::int FROM gallery_events e WHERE e.share_link_id = l.id AND e.event = 'download') AS downloads
     FROM gallery_share_links l WHERE l.gallery_id = $1 ORDER BY l.created_at DESC`,
    [galleryId]
  );
  return { events: rows, share_links: links };
};

// ── Admin ──
const adminList = async ({ status, overdue, partnerId, limit, offset }) => {
  const where = ['TRUE'];
  const params = [];
  if (status) {
    params.push(status);
    where.push(`x.status = $${params.length}`);
  }
  if (partnerId) {
    params.push(partnerId);
    where.push(`x.partner_id = $${params.length}`);
  }
  if (overdue) where.push("x.status = 'draft' AND x.expected_delivery_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date");
  params.push(limit, offset);
  const { rows } = await pool.query(
    `SELECT x.*, COUNT(*) OVER()::int AS total_count FROM (${SELECT}) x WHERE ${where.join(' AND ')}
     ORDER BY x.expected_delivery_date NULLS LAST, x.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const total = rows[0]?.total_count || 0;
  rows.forEach((r) => delete r.total_count);
  return { galleries: rows, total };
};

module.exports = {
  SETTINGS,
  create,
  findById,
  findByBooking,
  update,
  folders,
  findFolder,
  addFolder,
  updateFolder,
  deleteFolder,
  addMedia,
  listMedia,
  findMedia,
  deleteMedia,
  mediaIdsInGallery,
  requeueFaces,
  pendingFaces,
  saveFaces,
  faceFailed,
  expiredWithFaces,
  markFacesDeleted,
  hasConsent,
  giveConsent,
  withdrawConsent,
  saveSelections,
  selectionCounts,
  createShareLink,
  shareLinks,
  revokeShareLink,
  findShareLink,
  countView,
  logEvent,
  faceSearchesLastHour,
  insights,
  adminList,
};
