// Gallery delivery (PRD 2.14), photo selection (2.15) and face search (2.16).
// The partner creates a gallery on a paid booking, uploads photos / videos into folders (private storage), and
// publishes it. The client views, selects (favourite / album / reject), downloads, shares private links with family,
// and finds their own photos with a selfie (after consent). Signed links expire after an hour.
const crypto = require('crypto');
const env = require('../config/env');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const GalleryModel = require('../models/gallery.model');
const BookingModel = require('../models/booking.model');
const StorageService = require('./storage.service');
const FaceService = require('./face.service');
const Notify = require('./notification.service');

const STAFF = ['admin', 'support', 'finance'];
const URL_TTL = 60 * 60;
const PAID = ['confirmed', 'completed'];
const FACE_SEARCHES_PER_HOUR = 20;

const notFound = () => new AppError(404, 'Gallery not found', { code: 'NOT_FOUND' });
const notReady = () => new AppError(409, 'The photos are not delivered yet', { code: 'GALLERY_NOT_PUBLISHED' });
const forbidden = (message) => new AppError(403, message, { code: 'FORBIDDEN' });
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const extOf = (key) => key.split('.').pop();
const expired = (g) => g.expires_at && new Date(g.expires_at) <= new Date();

// ─────────────────────────── Access ───────────────────────────

const roleOf = (g, user) => {
  if (!user) return null;
  if (g.client_id === user.id) return 'client';
  if (g.partner_user_id === user.id) return 'partner';
  if (STAFF.includes(user.role)) return 'staff';
  return null;
};

const load = async (user, galleryId, roles = ['client', 'partner', 'staff']) => {
  const g = await GalleryModel.findById(galleryId);
  const role = g && roleOf(g, user);
  if (!role) throw notFound();
  if (!roles.includes(role)) throw forbidden('You cannot do this on this gallery');
  return { g, role };
};

const assertViewable = (g, role) => {
  if (role === 'client' && g.status !== 'published') throw notReady();
  if (role !== 'partner' && role !== 'staff' && expired(g)) {
    throw new AppError(410, 'This gallery has expired. Ask your photographer to extend it.', { code: 'GALLERY_EXPIRED' });
  }
};

// ─────────────────────────── Shapes ───────────────────────────

const galleryView = async (g, role) => {
  const folders = await GalleryModel.folders(g.id);
  const showFolderCovers = role !== 'client' || g.status === 'published';
  return {
    id: g.id,
    title: g.title,
    status: g.status,
    booking: { id: g.booking_id, code: g.booking_code, status: g.booking_status, dates: g.booking_dates },
    partner: { id: g.partner_id, name: g.partner_name },
    client: { id: g.client_id, name: g.client_name },
    published_at: g.published_at,
    expected_delivery_date: g.expected_delivery,
    expires_at: g.expires_at,
    photo_count: g.photo_count,
    video_count: g.video_count,
    settings: {
      downloads_allowed: g.downloads_allowed,
      client_can_share: g.client_can_share,
      face_search_enabled: g.face_search_enabled,
      album_pick_limit: g.album_pick_limit,
      cover_media_id: g.cover_media_id,
    },
    face_search: {
      available: FaceService.enabled() && g.face_search_enabled && !g.faces_deleted_at,
      ...(role === 'partner' || role === 'staff' ? { indexed: g.faces_indexed, pending: g.faces_pending } : {}),
    },
    selection_submitted_at: g.selection_submitted_at,
    folders: await Promise.all(
      folders.map(async (f) => ({
        id: f.id,
        name: f.name,
        sort_order: f.sort_order,
        media_count: f.media_count,
        cover_url: showFolderCovers && f.cover_key ? await StorageService.privateUrl(f.cover_key, null, URL_TTL) : null,
      }))
    ),
    url_ttl: URL_TTL,
    created_at: g.created_at,
  };
};

const mediaView = async (m, role, extra = {}) => ({
  id: m.id,
  folder_id: m.folder_id,
  kind: m.kind,
  content_type: m.content_type,
  url: await StorageService.privateUrl(m.storage_key, m.content_type, URL_TTL),
  favourite: m.favourite,
  for_album: m.for_album,
  rejected: m.rejected,
  ...(role === 'partner' || role === 'staff' ? { face_status: m.face_status, faces_count: m.faces_count, size_bytes: m.size_bytes } : {}),
  created_at: m.created_at,
  ...extra,
});

// ─────────────────────────── Partner: create, folders, upload ───────────────────────────

const loadBookingAsParty = async (user, bookingId) => {
  const b = await BookingModel.findById(bookingId);
  const role =
    b && (b.client_id === user.id ? 'client' : b.partner_user_id === user.id ? 'partner' : STAFF.includes(user.role) ? 'staff' : null);
  if (!role || (role === 'partner' && !b.paid_at)) throw new AppError(404, 'Booking not found', { code: 'NOT_FOUND' });
  return { b, role };
};

const create = async (user, bookingId, { title, folders, expectedDeliveryDate }, ip) => {
  const { b, role } = await loadBookingAsParty(user, bookingId);
  if (role !== 'partner') throw forbidden('Only the partner creates the gallery');
  if (!PAID.includes(b.status)) throw new AppError(409, 'Galleries are for confirmed or completed bookings', { code: 'INVALID_STATUS' });
  const names = [...new Set((folders && folders.length ? folders : ['Photos']).map((n) => n.trim()).filter(Boolean))];
  let id;
  try {
    id = await withTransaction(async (db) => {
      const newId = await GalleryModel.create(db, {
        bookingId: b.id,
        partnerId: b.partner_id,
        clientId: b.client_id,
        title: title || `${b.shoot_type || 'Shoot'} · ${b.code}`,
        expectedDelivery: expectedDeliveryDate,
        folders: names,
      });
      await audit({ actorId: user.id, action: 'gallery.created', entity: 'gallery', entityId: newId, meta: { booking_id: b.id }, ip }, db);
      return newId;
    });
  } catch (err) {
    if (err.code === '23505') throw new AppError(409, 'This booking already has a gallery', { code: 'GALLERY_EXISTS' });
    throw err;
  }
  return galleryView(await GalleryModel.findById(id), 'partner');
};

const forBooking = async (user, bookingId) => {
  const { role } = await loadBookingAsParty(user, bookingId);
  const g = await GalleryModel.findByBooking(bookingId);
  return g ? [await galleryView(g, role === 'staff' ? 'staff' : role)] : [];
};

const get = async (user, galleryId) => {
  const { g, role } = await load(user, galleryId);
  return galleryView(g, role);
};

const addFolder = async (user, galleryId, name) => {
  const { g } = await load(user, galleryId, ['partner']);
  try {
    await GalleryModel.addFolder(g.id, name.trim());
  } catch (err) {
    if (err.code === '23505') throw new AppError(409, 'A folder with this name already exists', { code: 'FOLDER_EXISTS' });
    throw err;
  }
  return galleryView(await GalleryModel.findById(g.id), 'partner');
};

const updateFolder = async (user, galleryId, folderId, { name, sortOrder }) => {
  const { g } = await load(user, galleryId, ['partner']);
  if (!(await GalleryModel.findFolder(g.id, folderId))) throw new AppError(404, 'Folder not found', { code: 'NOT_FOUND' });
  try {
    await GalleryModel.updateFolder(folderId, { name: name?.trim(), sortOrder });
  } catch (err) {
    if (err.code === '23505') throw new AppError(409, 'A folder with this name already exists', { code: 'FOLDER_EXISTS' });
    throw err;
  }
  return galleryView(await GalleryModel.findById(g.id), 'partner');
};

const deleteFolder = async (user, galleryId, folderId) => {
  const { g } = await load(user, galleryId, ['partner']);
  const folders = await GalleryModel.folders(g.id);
  const f = folders.find((x) => x.id === folderId);
  if (!f) throw new AppError(404, 'Folder not found', { code: 'NOT_FOUND' });
  if (f.media_count > 0) throw new AppError(409, 'Move or delete the files in this folder first', { code: 'FOLDER_NOT_EMPTY' });
  if (folders.length === 1) throw new AppError(409, 'A gallery needs at least one folder', { code: 'LAST_FOLDER' });
  await GalleryModel.deleteFolder(folderId);
  return galleryView(await GalleryModel.findById(g.id), 'partner');
};

// Upload URLs for up to 50 files at a time into one folder.
const uploads = async (user, galleryId, { folderId, files }) => {
  const { g } = await load(user, galleryId, ['partner']);
  if (!(await GalleryModel.findFolder(g.id, folderId))) throw new AppError(404, 'Folder not found', { code: 'NOT_FOUND' });
  return Promise.all(
    files.map((f) =>
      StorageService.createGalleryUpload({ bookingId: g.booking_id, folderId, contentType: f.content_type, sizeBytes: f.size_bytes })
    )
  );
};

// After the PUTs: add the files to the folder. Each key must be this gallery folder's upload and a real photo / video.
const confirm = async (user, galleryId, { folderId, files }, ip) => {
  const { g } = await load(user, galleryId, ['partner']);
  if (!(await GalleryModel.findFolder(g.id, folderId))) throw new AppError(404, 'Folder not found', { code: 'NOT_FOUND' });
  const prefix = StorageService.galleryPrefix(g.booking_id, folderId);
  const errors = [];
  const rows = await Promise.all(
    files.map(async ({ key, size_bytes: sizeBytes }, i) => {
      const field = `files[${i}].key`;
      if (!StorageService.isPrivateKey(key) || !key.startsWith(prefix))
        return errors.push({ field, message: 'Not an upload for this folder' });
      const head = await StorageService.readHead(key);
      if (!head) return errors.push({ field, message: 'File not uploaded yet: PUT it to upload_url first' });
      const type = StorageService.detectType(head);
      if (!type || !StorageService.GALLERY_TYPES[type])
        return errors.push({ field, message: 'Not a JPEG, PNG, WebP, HEIC, MP4 or MOV file' });
      const kind = StorageService.isVideo(type) ? 'video' : 'image';
      const indexable = FaceService.enabled() && g.face_search_enabled && FaceService.canIndex({ kind, content_type: type });
      return { key, kind, content_type: type, size_bytes: sizeBytes ?? '', face_status: indexable ? 'pending' : 'skipped' };
    })
  );
  if (errors.length) throw new AppError(422, 'Some files could not be added', { code: 'INVALID_FILES', errors });
  let ids;
  try {
    ids = await withTransaction(async (db) => {
      const added = await GalleryModel.addMedia(db, g.id, folderId, rows);
      await audit(
        { actorId: user.id, action: 'gallery.media_added', entity: 'gallery', entityId: g.id, meta: { count: added.length }, ip },
        db
      );
      return added;
    });
  } catch (err) {
    if (err.code === '23505') throw new AppError(409, 'Some files were already added', { code: 'ALREADY_ADDED' });
    throw err;
  }
  const { media } = await GalleryModel.listMedia(g.id, { ids, limit: ids.length, offset: 0 });
  return Promise.all(media.map((m) => mediaView(m, 'partner')));
};

const deleteMedia = async (user, galleryId, mediaId, ip) => {
  const { g } = await load(user, galleryId, ['partner']);
  const m = await GalleryModel.findMedia(g.id, mediaId);
  if (!m) throw new AppError(404, 'File not found', { code: 'NOT_FOUND' });
  const faceIds = await GalleryModel.deleteMedia(m.id);
  await FaceService.deleteFaces(g.id, faceIds);
  await StorageService.deleteObject(m.storage_key).catch(() => {}); // the row is gone; a leftover object is harmless
  if (g.cover_media_id === m.id) await GalleryModel.update(g.id, { cover_media_id: null });
  await audit({ actorId: user.id, action: 'gallery.media_deleted', entity: 'gallery', entityId: g.id, meta: { media_id: m.id }, ip });
};

const updateSettings = async (user, galleryId, body, ip) => {
  const { g } = await load(user, galleryId, ['partner']);
  const fields = {};
  for (const k of GalleryModel.SETTINGS) if (body[k] !== undefined) fields[k] = body[k];
  if (fields.cover_media_id && !(await GalleryModel.findMedia(g.id, fields.cover_media_id))) {
    throw new AppError(422, 'cover_media_id is not a file of this gallery', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'cover_media_id', message: 'Unknown file' }],
    });
  }
  await GalleryModel.update(g.id, fields);
  if (fields.face_search_enabled === true && !g.faces_deleted_at) await GalleryModel.requeueFaces(g.id, FaceService.INDEXABLE);
  await audit({
    actorId: user.id,
    action: 'gallery.settings_updated',
    entity: 'gallery',
    entityId: g.id,
    meta: { fields: Object.keys(fields) },
    ip,
  });
  return galleryView(await GalleryModel.findById(g.id), 'partner');
};

// Delivers the gallery: the client is notified. Uploading more afterwards is fine.
const publish = async (user, galleryId, ip) => {
  const { g } = await load(user, galleryId, ['partner']);
  if (g.status === 'published') throw new AppError(409, 'This gallery is already published', { code: 'ALREADY_PUBLISHED' });
  if (g.photo_count + g.video_count === 0) throw new AppError(409, 'Add some photos before publishing', { code: 'GALLERY_EMPTY' });
  const expiresAt = g.expires_at || new Date(Date.now() + env.face.galleryDays * 86400000);
  await GalleryModel.update(g.id, { status: 'published', published_at: new Date(), expires_at: expiresAt });
  await audit({
    actorId: user.id,
    action: 'gallery.published',
    entity: 'gallery',
    entityId: g.id,
    meta: { photos: g.photo_count, videos: g.video_count },
    ip,
  });
  await Notify.notify([g.client_id], {
    type: 'gallery_published',
    title: 'Your photos are ready',
    body: `${g.partner_name} delivered ${g.photo_count} photos${g.video_count ? ` and ${g.video_count} videos` : ''}. Have a look and pick your favourites.`,
    data: { screen: 'gallery', gallery_id: g.id, booking_id: g.booking_id },
  });
  return galleryView(await GalleryModel.findById(g.id), 'partner');
};

// ─────────────────────────── Viewing ───────────────────────────

const media = async (user, galleryId, { folderId, filter, limit, offset }) => {
  const { g, role } = await load(user, galleryId);
  assertViewable(g, role);
  const { media: rows, total } = await GalleryModel.listMedia(g.id, { folderId, filter, limit, offset });
  if (role === 'client' && offset === 0) await GalleryModel.logEvent({ galleryId: g.id, event: 'view', userId: user.id });
  return { media: await Promise.all(rows.map((m) => mediaView(m, role))), total };
};

// Signed download links (attachment) for a folder or chosen files, up to 500 per call.
const downloadLinks = async (g, { folderId, mediaIds }, log) => {
  const { media: rows } = await GalleryModel.listMedia(g.id, { folderId, ids: mediaIds, limit: 500, offset: 0 });
  const files = await Promise.all(
    rows.map(async (m, i) => ({
      id: m.id,
      kind: m.kind,
      file_name: `${g.booking_code}-${String(i + 1).padStart(4, '0')}.${extOf(m.storage_key)}`,
      url: await StorageService.privateUrl(m.storage_key, m.content_type, URL_TTL, {
        download: `${g.booking_code}-${i + 1}.${extOf(m.storage_key)}`,
      }),
    }))
  );
  await GalleryModel.logEvent({ galleryId: g.id, event: 'download', mediaCount: files.length, ...log });
  return { files, expires_in: URL_TTL };
};

const download = async (user, galleryId, body) => {
  const { g, role } = await load(user, galleryId, ['client', 'partner']);
  assertViewable(g, role);
  if (role === 'client' && !g.downloads_allowed) throw forbidden('Downloads are turned off for this gallery');
  return downloadLinks(g, body, { userId: user.id });
};

const insights = async (user, galleryId) => {
  const { g } = await load(user, galleryId, ['client', 'partner', 'staff']);
  return GalleryModel.insights(g.id);
};

// ─────────────────────────── Selection ───────────────────────────

// rows: [{ media_id, favourite?, for_album?, rejected? }]. Rejecting clears favourite / album and vice versa.
const select = async (user, galleryId, rows) => {
  const { g, role } = await load(user, galleryId, ['client']);
  assertViewable(g, role);
  const ids = [...new Set(rows.map((r) => r.media_id))];
  const known = await GalleryModel.mediaIdsInGallery(g.id, ids);
  if (known.length !== ids.length) {
    throw new AppError(422, 'Some files are not in this gallery', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'items', message: 'Unknown media_id' }],
    });
  }
  const normalized = rows.map((r) => {
    const out = { ...r };
    if (r.rejected === true) Object.assign(out, { favourite: false, for_album: false });
    if (r.favourite === true || r.for_album === true) out.rejected = false;
    return out;
  });
  await withTransaction(async (db) => {
    await GalleryModel.saveSelections(db, g.id, normalized);
    const counts = await GalleryModel.selectionCounts(g.id, db);
    if (g.album_pick_limit && counts.album > g.album_pick_limit) {
      throw new AppError(422, `You can pick at most ${g.album_pick_limit} photos for the album`, {
        code: 'ALBUM_LIMIT',
        album_pick_limit: g.album_pick_limit,
      });
    }
  });
  return selections(user, galleryId);
};

const selections = async (user, galleryId) => {
  const { g } = await load(user, galleryId, ['client', 'partner', 'staff']);
  return { ...(await GalleryModel.selectionCounts(g.id)), album_pick_limit: g.album_pick_limit, submitted_at: g.selection_submitted_at };
};

// The client is done picking: tells the partner (they can start the album).
const submitSelection = async (user, galleryId, ip) => {
  const { g, role } = await load(user, galleryId, ['client']);
  assertViewable(g, role);
  const counts = await GalleryModel.selectionCounts(g.id);
  if (!counts.album && !counts.favourites) throw new AppError(409, 'Pick some photos first', { code: 'NOTHING_SELECTED' });
  await GalleryModel.update(g.id, { selection_submitted_at: new Date() });
  await audit({ actorId: user.id, action: 'gallery.selection_submitted', entity: 'gallery', entityId: g.id, meta: counts, ip });
  await Notify.notify([g.partner_user_id], {
    type: 'selection_submitted',
    title: 'Photo selection ready',
    body: `${String(g.client_name || 'The client').split(' ')[0]} picked ${counts.album} photos for the album and ${counts.favourites} favourites (${g.booking_code}).`,
    data: { screen: 'gallery', gallery_id: g.id, booking_id: g.booking_id },
  });
  return selections(user, galleryId);
};

// ─────────────────────────── Share links ───────────────────────────

const shareUrl = (token) => `${env.publicBaseUrl}/api/v1/public/g/${token}`;

const createShareLink = async (user, galleryId, { label, expiresInDays = 30, allowDownload = false }, ip) => {
  const { g, role } = await load(user, galleryId, ['client', 'partner']);
  if (role === 'client') {
    assertViewable(g, role);
    if (!g.client_can_share) throw forbidden('Sharing is turned off for this gallery');
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const link = await GalleryModel.createShareLink({
    galleryId: g.id,
    tokenHash: hashToken(token),
    label,
    allowDownload: !!allowDownload && g.downloads_allowed,
    createdBy: user.id,
    expiresAt: new Date(Date.now() + expiresInDays * 86400000),
  });
  await audit({
    actorId: user.id,
    action: 'gallery.share_link_created',
    entity: 'gallery',
    entityId: g.id,
    meta: { link_id: link.id },
    ip,
  });
  // The token is shown once; only its hash is stored.
  return { ...link, token, url: shareUrl(token), web_path: `/g/${token}` };
};

const listShareLinks = async (user, galleryId) => {
  const { g } = await load(user, galleryId, ['client', 'partner']);
  return GalleryModel.shareLinks(g.id);
};

const revokeShareLink = async (user, galleryId, linkId, ip) => {
  const { g } = await load(user, galleryId, ['client', 'partner']);
  if (!(await GalleryModel.revokeShareLink(g.id, linkId))) throw new AppError(404, 'Link not found', { code: 'NOT_FOUND' });
  await audit({ actorId: user.id, action: 'gallery.share_link_revoked', entity: 'gallery', entityId: g.id, meta: { link_id: linkId }, ip });
};

// ─────────────────────────── Public (share link) ───────────────────────────

const resolveLink = async (token) => {
  const link = token && (await GalleryModel.findShareLink(hashToken(token)));
  const invalid = () => new AppError(404, 'This link is invalid or has expired', { code: 'LINK_INVALID' });
  if (!link || link.revoked_at || (link.expires_at && new Date(link.expires_at) <= new Date())) throw invalid();
  const g = await GalleryModel.findById(link.gallery_id);
  if (!g || g.status !== 'published' || expired(g)) throw invalid();
  return { link, g };
};

const publicGallery = async (token) => {
  const { link, g } = await resolveLink(token);
  await GalleryModel.countView(link.id);
  await GalleryModel.logEvent({ galleryId: g.id, event: 'view', shareLinkId: link.id });
  const view = await galleryView(g, 'guest');
  return {
    id: view.id,
    title: view.title,
    partner: view.partner,
    photo_count: view.photo_count,
    video_count: view.video_count,
    folders: view.folders,
    can_download: link.allow_download && g.downloads_allowed,
    face_search: { available: view.face_search.available, needs_login: true },
    expires_at: link.expires_at,
    url_ttl: URL_TTL,
  };
};

const publicMedia = async (token, { folderId, limit, offset }) => {
  const { g } = await resolveLink(token);
  const { media: rows, total } = await GalleryModel.listMedia(g.id, { folderId, limit, offset });
  return {
    media: await Promise.all(
      rows.map(async (m) => ({
        id: m.id,
        folder_id: m.folder_id,
        kind: m.kind,
        url: await StorageService.privateUrl(m.storage_key, m.content_type, URL_TTL),
      }))
    ),
    total,
  };
};

const publicDownload = async (token, body) => {
  const { link, g } = await resolveLink(token);
  if (!(link.allow_download && g.downloads_allowed)) throw forbidden('Downloads are not allowed with this link');
  return downloadLinks(g, body, { shareLinkId: link.id });
};

// ─────────────────────────── Face search ───────────────────────────

// The gallery a face-search call is about: the client's own, or one shared with the signed-in user by link.
const faceTarget = async (user, { galleryId, token }) => {
  if (token) return (await resolveLink(token)).g;
  const { g, role } = await load(user, galleryId, ['client']);
  assertViewable(g, role);
  return g;
};

const assertFaceSearch = (g) => {
  if (!FaceService.enabled()) throw new AppError(503, 'Face search is not available yet', { code: 'FACE_SEARCH_DISABLED' });
  if (!g.face_search_enabled || g.faces_deleted_at) throw forbidden('Face search is turned off for this gallery');
};

const consent = async (user, target, ip) => {
  const g = await faceTarget(user, target);
  assertFaceSearch(g);
  await GalleryModel.giveConsent(g.id, user.id, ip);
  await audit({ actorId: user.id, action: 'gallery.face_consent', entity: 'gallery', entityId: g.id, ip });
  return { gallery_id: g.id, consented: true };
};

const withdrawConsent = async (user, target, ip) => {
  const g = await faceTarget(user, target);
  await GalleryModel.withdrawConsent(g.id, user.id);
  await audit({ actorId: user.id, action: 'gallery.face_consent_withdrawn', entity: 'gallery', entityId: g.id, ip });
  return { gallery_id: g.id, consented: false };
};

const faceSearch = async (user, target, selfie) => {
  const g = await faceTarget(user, target);
  assertFaceSearch(g);
  if (!(await GalleryModel.hasConsent(g.id, user.id))) {
    throw new AppError(403, 'Agree to face search first (POST …/face-consent)', { code: 'CONSENT_REQUIRED' });
  }
  if (!Buffer.isBuffer(selfie) || !selfie.length)
    throw new AppError(400, 'Send the selfie as the request body (image/jpeg or image/png)', { code: 'BAD_REQUEST' });
  if ((await GalleryModel.faceSearchesLastHour(g.id, user.id)) >= FACE_SEARCHES_PER_HOUR) {
    throw new AppError(429, 'Too many searches. Try again in a while.', { code: 'TOO_MANY_SEARCHES' });
  }

  const matches = await FaceService.search(g.id, selfie); // the selfie is not stored
  await GalleryModel.logEvent({ galleryId: g.id, event: 'face_search', userId: user.id, mediaCount: matches.length });
  if (!matches.length) return { matches: 0, media: [], pending: g.faces_pending };
  const score = new Map(matches.map((m) => [m.media_id, m.similarity]));
  const { media: found } = await GalleryModel.listMedia(g.id, { ids: [...score.keys()], limit: 1000, offset: 0 });
  const role = g.client_id === user.id ? 'client' : 'guest';
  const out = await Promise.all(found.map((m) => mediaView(m, role, { similarity: score.get(m.id) })));
  out.sort((a, b) => b.similarity - a.similarity);
  return { matches: out.length, media: out, pending: g.faces_pending };
};

// ─────────────────────────── Delivery status ───────────────────────────

const delivery = async (user, bookingId) => {
  const { b } = await loadBookingAsParty(user, bookingId);
  const g = await GalleryModel.findByBooking(b.id);
  const AlbumModel = require('../models/album.model');
  const album = await AlbumModel.findByBooking(b.id);
  const steps = [
    { key: 'shoot', label: 'Shoot done', done: b.status === 'completed' || !!g },
    { key: 'gallery', label: 'Photos delivered', done: g?.status === 'published', at: g?.published_at || null },
    { key: 'selection', label: 'Photos selected', done: !!g?.selection_submitted_at, at: g?.selection_submitted_at || null },
    { key: 'album', label: 'Album approved', done: album?.status === 'approved', at: album?.approved_at || null },
  ];
  return {
    booking: { id: b.id, code: b.code, status: b.status },
    expected_delivery_date: g?.expected_delivery || null,
    gallery: g
      ? { id: g.id, status: g.status, published_at: g.published_at, photo_count: g.photo_count, video_count: g.video_count }
      : null,
    album: album ? { id: album.id, status: album.status, current_version: album.current_version } : null,
    steps,
  };
};

// ─────────────────────────── Admin ───────────────────────────

const adminList = async (filters) => {
  const { galleries, total } = await GalleryModel.adminList(filters);
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  return {
    galleries: galleries.map((g) => ({
      id: g.id,
      title: g.title,
      status: g.status,
      booking: { id: g.booking_id, code: g.booking_code, status: g.booking_status, dates: g.booking_dates },
      partner: { id: g.partner_id, name: g.partner_name },
      client: { id: g.client_id, name: g.client_name },
      photo_count: g.photo_count,
      video_count: g.video_count,
      expected_delivery_date: g.expected_delivery,
      overdue: g.status === 'draft' && !!g.expected_delivery && g.expected_delivery < today,
      published_at: g.published_at,
      expires_at: g.expires_at,
      faces_indexed: g.faces_indexed,
    })),
    total,
  };
};

module.exports = {
  URL_TTL,
  create,
  forBooking,
  get,
  addFolder,
  updateFolder,
  deleteFolder,
  uploads,
  confirm,
  deleteMedia,
  updateSettings,
  publish,
  media,
  download,
  insights,
  select,
  selections,
  submitSelection,
  createShareLink,
  listShareLinks,
  revokeShareLink,
  publicGallery,
  publicMedia,
  publicDownload,
  consent,
  withdrawConsent,
  faceSearch,
  delivery,
  adminList,
};
