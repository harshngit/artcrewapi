// Galleries, selection, share links, face search, delivery status and albums.
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const GalleryService = require('../services/gallery.service');
const AlbumService = require('../services/album.service');

const ok = (res, message, data, status = 200, meta) => successResponse(res, status, message, data, meta);
const pageOf = (req) => getPagination(req.query, { defaultLimit: 60, maxLimit: 200 });

// ── Booking-scoped ──
const createGallery = async (req, res) =>
  ok(
    res,
    'Gallery created',
    await GalleryService.create(
      req.user,
      req.params.id,
      { title: req.body.title, folders: req.body.folders, expectedDeliveryDate: req.body.expected_delivery_date },
      req.ip
    ),
    201
  );
const bookingGalleries = async (req, res) => ok(res, 'Galleries fetched', await GalleryService.forBooking(req.user, req.params.id));
const delivery = async (req, res) => ok(res, 'Delivery status fetched', await GalleryService.delivery(req.user, req.params.id));
const createAlbum = async (req, res) =>
  ok(res, 'Album created', await AlbumService.create(req.user, req.params.id, { title: req.body.title }, req.ip), 201);
const bookingAlbums = async (req, res) => ok(res, 'Albums fetched', await AlbumService.forBooking(req.user, req.params.id));

// ── Gallery ──
const getGallery = async (req, res) => ok(res, 'Gallery fetched', await GalleryService.get(req.user, req.params.id));
const settings = async (req, res) =>
  ok(res, 'Gallery updated', await GalleryService.updateSettings(req.user, req.params.id, req.body, req.ip));
const publish = async (req, res) => ok(res, 'Gallery published', await GalleryService.publish(req.user, req.params.id, req.ip));
const addFolder = async (req, res) => ok(res, 'Folder added', await GalleryService.addFolder(req.user, req.params.id, req.body.name), 201);
const updateFolder = async (req, res) =>
  ok(
    res,
    'Folder updated',
    await GalleryService.updateFolder(req.user, req.params.id, req.params.folderId, { name: req.body.name, sortOrder: req.body.sort_order })
  );
const deleteFolder = async (req, res) =>
  ok(res, 'Folder deleted', await GalleryService.deleteFolder(req.user, req.params.id, req.params.folderId));
const uploads = async (req, res) =>
  ok(
    res,
    'Upload URLs created',
    await GalleryService.uploads(req.user, req.params.id, { folderId: req.body.folder_id, files: req.body.files }),
    201
  );
const confirm = async (req, res) =>
  ok(
    res,
    'Files added',
    await GalleryService.confirm(req.user, req.params.id, { folderId: req.body.folder_id, files: req.body.files }, req.ip),
    201
  );
const listMedia = async (req, res) => {
  const pg = pageOf(req);
  const { media, total } = await GalleryService.media(req.user, req.params.id, {
    folderId: req.query.folder_id,
    filter: req.query.filter,
    ...pg,
  });
  return ok(res, 'Files fetched', media, 200, paginationMeta(pg, total));
};
const deleteMedia = async (req, res) => {
  await GalleryService.deleteMedia(req.user, req.params.id, req.params.mediaId, req.ip);
  return ok(res, 'File deleted');
};
const download = async (req, res) =>
  ok(
    res,
    'Download links created',
    await GalleryService.download(req.user, req.params.id, { folderId: req.body.folder_id, mediaIds: req.body.media_ids })
  );
const insights = async (req, res) => ok(res, 'Insights fetched', await GalleryService.insights(req.user, req.params.id));

// ── Selection ──
const getSelections = async (req, res) => ok(res, 'Selection fetched', await GalleryService.selections(req.user, req.params.id));
const select = async (req, res) => ok(res, 'Selection saved', await GalleryService.select(req.user, req.params.id, req.body.items));
const submitSelection = async (req, res) =>
  ok(res, 'Selection sent to your photographer', await GalleryService.submitSelection(req.user, req.params.id, req.ip));

// ── Share links ──
const createShareLink = async (req, res) =>
  ok(
    res,
    'Share link created',
    await GalleryService.createShareLink(
      req.user,
      req.params.id,
      { label: req.body.label, expiresInDays: req.body.expires_in_days, allowDownload: req.body.allow_download },
      req.ip
    ),
    201
  );
const listShareLinks = async (req, res) => ok(res, 'Share links fetched', await GalleryService.listShareLinks(req.user, req.params.id));
const revokeShareLink = async (req, res) => {
  await GalleryService.revokeShareLink(req.user, req.params.id, req.params.linkId, req.ip);
  return ok(res, 'Share link revoked');
};

// ── Face search (own gallery or via a share link) ──
const target = (req) => (req.params.token ? { token: req.params.token } : { galleryId: req.params.id });
const consent = async (req, res) => ok(res, 'Face search turned on for you', await GalleryService.consent(req.user, target(req), req.ip));
const withdrawConsent = async (req, res) =>
  ok(res, 'Face search turned off for you', await GalleryService.withdrawConsent(req.user, target(req), req.ip));
const faceSearch = async (req, res) => ok(res, 'Search done', await GalleryService.faceSearch(req.user, target(req), req.body));

// ── Public share link ──
const publicGallery = async (req, res) => ok(res, 'Gallery fetched', await GalleryService.publicGallery(req.params.token));
const publicMedia = async (req, res) => {
  const pg = pageOf(req);
  const { media, total } = await GalleryService.publicMedia(req.params.token, { folderId: req.query.folder_id, ...pg });
  return ok(res, 'Files fetched', media, 200, paginationMeta(pg, total));
};
const publicDownload = async (req, res) =>
  ok(
    res,
    'Download links created',
    await GalleryService.publicDownload(req.params.token, { folderId: req.body.folder_id, mediaIds: req.body.media_ids })
  );

// ── Albums ──
const getAlbum = async (req, res) => ok(res, 'Album fetched', await AlbumService.get(req.user, req.params.id));
const albumUploads = async (req, res) =>
  ok(res, 'Upload URLs created', await AlbumService.uploads(req.user, req.params.id, req.body.files), 201);
const albumVersion = async (req, res) =>
  ok(
    res,
    'Album sent for review',
    await AlbumService.submitVersion(req.user, req.params.id, { pages: req.body.pages, note: req.body.note }, req.ip),
    201
  );
const albumFeedback = async (req, res) =>
  ok(res, 'Changes requested', await AlbumService.requestChanges(req.user, req.params.id, req.body.comments, req.ip));
const approveAlbum = async (req, res) => ok(res, 'Album approved', await AlbumService.approve(req.user, req.params.id, req.ip));

// ── Admin ──
const adminGalleries = async (req, res) => {
  const pg = getPagination(req.query);
  const { galleries, total } = await GalleryService.adminList({
    status: req.query.status,
    overdue: req.query.overdue === 'true',
    partnerId: req.query.partner_id,
    ...pg,
  });
  return ok(res, 'Galleries fetched', galleries, 200, paginationMeta(pg, total));
};

module.exports = {
  createGallery,
  bookingGalleries,
  delivery,
  createAlbum,
  bookingAlbums,
  getGallery,
  settings,
  publish,
  addFolder,
  updateFolder,
  deleteFolder,
  uploads,
  confirm,
  listMedia,
  deleteMedia,
  download,
  insights,
  getSelections,
  select,
  submitSelection,
  createShareLink,
  listShareLinks,
  revokeShareLink,
  consent,
  withdrawConsent,
  faceSearch,
  publicGallery,
  publicMedia,
  publicDownload,
  getAlbum,
  albumUploads,
  albumVersion,
  albumFeedback,
  approveAlbum,
  adminGalleries,
};
