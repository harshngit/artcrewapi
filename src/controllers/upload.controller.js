const AppError = require('../utils/AppError');
const { successResponse } = require('../utils/response');
const StorageService = require('../services/storage.service');
const PartnerService = require('../services/partner.service');

// POST /uploads — returns a pre-signed URL for one image, inside the uploader's own folder.
// Partner images (portfolio, cover, avatar) need the caller's partner profile: 404 PARTNER_NOT_FOUND otherwise.
const createUpload = async (req, res) => {
  const { kind } = req.body;
  if (kind === 'cms' && req.user.role !== 'admin') {
    throw new AppError(403, 'Only admins can upload site images', { code: 'FORBIDDEN' });
  }
  const partnerId = StorageService.PARTNER_KINDS.includes(kind) ? (await PartnerService.requireOwnPartner(req.user.id)).id : null;
  const data = await StorageService.createUpload({
    kind,
    contentType: req.body.content_type,
    sizeBytes: req.body.size_bytes,
    userId: req.user.id,
    partnerId,
  });
  return successResponse(res, 201, 'Upload URL created', data);
};

// PUT /uploads/local/<key>?expires=&sig= — the "pre-signed" target when STORAGE_DRIVER=local.
// The key has folders, so the route captures it with a wildcard (an array of path segments).
const putLocal = async (req, res) => {
  const data = await StorageService.saveLocal({
    key: [].concat(req.params.key).join('/'),
    expires: req.query.expires,
    sig: req.query.sig,
    contentType: req.get('content-type'),
    body: req.body,
  });
  return successResponse(res, 200, 'Uploaded', data);
};

// GET /uploads/private/<key>?expires=&sig= — a KYC document through a signed, short-lived link (local driver).
const getPrivate = async (req, res) => {
  const { file, contentType } = await StorageService.openPrivateLocal({
    key: [].concat(req.params.key).join('/'),
    expires: req.query.expires,
    sig: req.query.sig,
  });
  res.set({
    'Content-Type': contentType,
    'Content-Disposition': 'inline',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  return res.sendFile(file, (err) => {
    if (err && !res.headersSent) res.status(404).json({ success: false, message: 'File not found', code: 'NOT_FOUND' });
  });
};

module.exports = { createUpload, putLocal, getPrivate };
