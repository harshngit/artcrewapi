// Album proofing (PRD 2.15): the partner uploads album design pages as a version; the client reviews page by page,
// comments and requests changes (→ the partner submits the next version) or approves. Approved albums are final.
//   draft → in_review → changes_requested → in_review (v2) → … → approved
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const AlbumModel = require('../models/album.model');
const BookingModel = require('../models/booking.model');
const StorageService = require('./storage.service');
const Notify = require('./notification.service');

const STAFF = ['admin', 'support', 'finance'];
const URL_TTL = 60 * 60;
const MAX_PAGES = 200;

const notFound = () => new AppError(404, 'Album not found', { code: 'NOT_FOUND' });
const badStatus = (message) => new AppError(409, message, { code: 'INVALID_STATUS' });
const firstName = (n) => String(n || 'The client').split(' ')[0];

const roleOf = (a, user) => {
  if (a.client_id === user.id) return 'client';
  if (a.partner_user_id === user.id) return 'partner';
  if (STAFF.includes(user.role)) return 'staff';
  return null;
};

const load = async (user, albumId, roles, db, opts) => {
  const a = await AlbumModel.findById(albumId, db, opts);
  const role = a && roleOf(a, user);
  if (!role) throw notFound();
  if (!roles.includes(role)) throw new AppError(403, 'You cannot do this on this album', { code: 'FORBIDDEN' });
  return { a, role };
};

const view = async (a, role) => {
  const [versions, feedback] = await Promise.all([AlbumModel.versions(a.id), AlbumModel.feedback(a.id)]);
  const withUrls = await Promise.all(
    versions.map(async (v) => ({
      version: v.version,
      note: v.note,
      submitted_at: v.created_at,
      pages: await Promise.all(
        v.pages.map(async (p) => ({ page: p.page, url: await StorageService.privateUrl(p.key, p.content_type, URL_TTL) }))
      ),
    }))
  );
  return {
    id: a.id,
    title: a.title,
    status: a.status,
    booking: { id: a.booking_id, code: a.booking_code },
    partner: { id: a.partner_id, name: a.partner_name },
    client: { id: a.client_id, name: a.client_name },
    current_version: a.current_version,
    approved_at: a.approved_at,
    versions: withUrls, // newest first; versions[0] is the one to review
    feedback,
    can_review: role === 'client' && a.status === 'in_review',
    can_submit: role === 'partner' && ['draft', 'changes_requested'].includes(a.status),
    url_ttl: URL_TTL,
    created_at: a.created_at,
  };
};

// POST /bookings/:id/albums (partner) — one album per booking.
const create = async (user, bookingId, { title }, ip) => {
  const b = await BookingModel.findById(bookingId);
  if (!b || b.partner_user_id !== user.id || !b.paid_at) throw new AppError(404, 'Booking not found', { code: 'NOT_FOUND' });
  if (!['confirmed', 'completed'].includes(b.status)) throw badStatus('Albums are for confirmed or completed bookings');
  let id;
  try {
    id = await AlbumModel.create({ bookingId: b.id, partnerId: b.partner_id, clientId: b.client_id, title: title || `Album · ${b.code}` });
  } catch (err) {
    if (err.code === '23505') throw new AppError(409, 'This booking already has an album', { code: 'ALBUM_EXISTS' });
    throw err;
  }
  await audit({ actorId: user.id, action: 'album.created', entity: 'album', entityId: id, meta: { booking_id: b.id }, ip });
  return view(await AlbumModel.findById(id), 'partner');
};

const forBooking = async (user, bookingId) => {
  const b = await BookingModel.findById(bookingId);
  if (!b || (b.client_id !== user.id && b.partner_user_id !== user.id && !STAFF.includes(user.role))) {
    throw new AppError(404, 'Booking not found', { code: 'NOT_FOUND' });
  }
  const a = await AlbumModel.findByBooking(b.id);
  return a ? [await view(a, roleOf(a, user))] : [];
};

const get = async (user, albumId) => {
  const { a, role } = await load(user, albumId, ['client', 'partner', 'staff']);
  return view(a, role);
};

// Upload URLs for album pages (JPEG / PNG / WebP spreads), up to 50 per call.
const uploads = async (user, albumId, files) => {
  const { a } = await load(user, albumId, ['partner']);
  if (a.status === 'approved') throw badStatus('This album is approved and final');
  return Promise.all(
    files.map((f) => StorageService.createAlbumUpload({ bookingId: a.booking_id, contentType: f.content_type, sizeBytes: f.size_bytes }))
  );
};

// Submit a version: the pages in order (keys from …/uploads). The client is asked to review.
const submitVersion = async (user, albumId, { pages, note }, ip) => {
  const { a: current } = await load(user, albumId, ['partner']);
  if (!['draft', 'changes_requested'].includes(current.status)) {
    throw badStatus(current.status === 'approved' ? 'This album is approved and final' : 'The client is reviewing the current version');
  }
  if (pages.length > MAX_PAGES) throw new AppError(422, `At most ${MAX_PAGES} pages`, { code: 'VALIDATION_ERROR' });
  const prefix = StorageService.albumPrefix(current.booking_id);
  const errors = [];
  const checked = await Promise.all(
    pages.map(async (key, i) => {
      const field = `pages[${i}]`;
      if (!StorageService.isPrivateKey(key) || !key.startsWith(prefix))
        return errors.push({ field, message: 'Not an album page upload for this booking' });
      const head = await StorageService.readHead(key);
      if (!head) return errors.push({ field, message: 'Page not uploaded yet' });
      const type = StorageService.detectType(head);
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(type))
        return errors.push({ field, message: 'Pages must be JPEG, PNG or WebP' });
      return { page: i + 1, key, content_type: type };
    })
  );
  if (errors.length) throw new AppError(422, 'Some pages could not be used', { code: 'INVALID_PAGES', errors });

  const a = await withTransaction(async (db) => {
    const { a: locked } = await load(user, albumId, ['partner'], db, { forUpdate: true });
    if (!['draft', 'changes_requested'].includes(locked.status)) throw badStatus('The album changed meanwhile. Reload it.');
    const version = locked.current_version + 1;
    await AlbumModel.addVersion(db, locked.id, version, checked, note);
    await AlbumModel.update(db, locked.id, { current_version: version, status: 'in_review' });
    await audit(
      {
        actorId: user.id,
        action: 'album.version_submitted',
        entity: 'album',
        entityId: locked.id,
        meta: { version, pages: checked.length },
        ip,
      },
      db
    );
    return { ...locked, current_version: version };
  });
  await Notify.notify([a.client_id], {
    type: 'album_ready',
    title: a.current_version === 1 ? 'Your album design is ready' : `Album updated (version ${a.current_version})`,
    body: `${a.partner_name} sent ${checked.length} pages for review. Comment on any page, or approve it.`,
    data: { screen: 'album', album_id: a.id, booking_id: a.booking_id },
  });
  return get(user, albumId);
};

// The client comments on pages (page null = general) and asks for changes.
const requestChanges = async (user, albumId, comments, ip) => {
  const a = await withTransaction(async (db) => {
    const { a: locked } = await load(user, albumId, ['client'], db, { forUpdate: true });
    if (locked.status !== 'in_review') throw badStatus('There is no version waiting for your review');
    await AlbumModel.addFeedback(db, { albumId: locked.id, version: locked.current_version, authorId: user.id, comments });
    await AlbumModel.update(db, locked.id, { status: 'changes_requested' });
    await audit(
      {
        actorId: user.id,
        action: 'album.changes_requested',
        entity: 'album',
        entityId: locked.id,
        meta: { version: locked.current_version, comments: comments.length },
        ip,
      },
      db
    );
    return locked;
  });
  await Notify.notify([a.partner_user_id], {
    type: 'album_changes_requested',
    title: 'Album changes requested',
    body: `${firstName(a.client_name)} left ${comments.length} comment${comments.length > 1 ? 's' : ''} on version ${a.current_version} (${a.booking_code}).`,
    data: { screen: 'album', album_id: a.id, booking_id: a.booking_id },
  });
  return get(user, albumId);
};

const approve = async (user, albumId, ip) => {
  const a = await withTransaction(async (db) => {
    const { a: locked } = await load(user, albumId, ['client'], db, { forUpdate: true });
    if (locked.status !== 'in_review') throw badStatus('There is no version waiting for your approval');
    await AlbumModel.update(db, locked.id, { status: 'approved', approved_at: new Date() });
    await audit(
      { actorId: user.id, action: 'album.approved', entity: 'album', entityId: locked.id, meta: { version: locked.current_version }, ip },
      db
    );
    return locked;
  });
  await Notify.notify([a.partner_user_id], {
    type: 'album_approved',
    title: 'Album approved',
    body: `${firstName(a.client_name)} approved version ${a.current_version} of the album (${a.booking_code}). Go ahead and print!`,
    data: { screen: 'album', album_id: a.id, booking_id: a.booking_id },
  });
  return get(user, albumId);
};

module.exports = { create, forBooking, get, uploads, submitVersion, requestChanges, approve };
