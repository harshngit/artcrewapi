const { successResponse } = require('../utils/response');
const StorageService = require('../services/storage.service');
const PartnerService = require('../services/partner.service');

// POST /uploads — returns a pre-signed URL for one image, inside the uploader's own folder.
// Partner images (portfolio, cover, avatar) need the caller's partner profile: 404 PARTNER_NOT_FOUND otherwise.
const createUpload = async (req, res) => {
  const { kind } = req.body;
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

module.exports = { createUpload, putLocal };
