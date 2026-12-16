const { successResponse } = require('../utils/response');
const StorageService = require('../services/storage.service');

// POST /uploads — returns a pre-signed URL for one image.
const createUpload = async (req, res) => {
  const data = await StorageService.createUpload({
    kind: req.body.kind,
    contentType: req.body.content_type,
    sizeBytes: req.body.size_bytes,
  });
  return successResponse(res, 201, 'Upload URL created', data);
};

// PUT /uploads/local/:key?expires=&sig= — the "pre-signed" target when STORAGE_DRIVER=local.
const putLocal = async (req, res) => {
  const data = await StorageService.saveLocal({
    key: req.params.key,
    expires: req.query.expires,
    sig: req.query.sig,
    contentType: req.get('content-type'),
    body: req.body,
  });
  return successResponse(res, 200, 'Uploaded', data);
};

module.exports = { createUpload, putLocal };
