const express = require('express');
const env = require('../config/env');
const ctrl = require('../controllers/upload.controller');
const v = require('../validations/partner.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate } = require('../middleware/auth.middleware');

const router = express.Router();

/**
 * @swagger
 * /uploads:
 *   post:
 *     tags: [Uploads]
 *     summary: Get a pre-signed URL to upload one image
 *     description: |
 *       1. Call this with the file's type and size.
 *       2. `PUT` the raw file bytes to `upload_url` with the returned `headers` (Content-Type). No auth header on the PUT.
 *       3. Save `file_url` where it belongs: `portfolio` / `cover_url` / `avatar_url` on PATCH /partners/me,
 *          or `profile_image` on PATCH /me.
 *
 *       JPEG, PNG, WebP or HEIC, up to 10 MB (UPLOAD_MAX_MB). The URL expires in 15 minutes and works once.
 *       `kind`: `portfolio`, `cover`, `avatar` (partner images — needs your partner profile), `profile` (user photo) `reference` (inspiration photos for an enquiry) or `cms` (admin only: category icons, banners; stored at `cms/{YYYY-MM-DD}/{uuid}.jpg`).
 *
 *       Files are stored in the uploader's own folder, by IST day:
 *       `users/{user_id}/profile/{YYYY-MM-DD}/{uuid}.jpg` and
 *       `partners/{partner_id}/{portfolio|cover|avatar}/{YYYY-MM-DD}/{uuid}.jpg`.
 *       PATCH /me and PATCH /partners/me only accept our image URLs from your own folder (422 FOREIGN_IMAGE).
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [kind, content_type, size_bytes]
 *             properties:
 *               kind: { type: string, enum: [portfolio, cover, avatar, profile, reference, cms] }
 *               content_type: { type: string, enum: [image/jpeg, image/png, image/webp, image/heic] }
 *               size_bytes: { type: integer, example: 845120 }
 *           example: { kind: portfolio, content_type: image/jpeg, size_bytes: 845120 }
 *     responses:
 *       201:
 *         description: Upload URL
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/UploadTicket' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404:
 *         description: PARTNER_NOT_FOUND — partner image kinds need a partner profile (POST /partners/me first)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'You have no partner profile yet', code: PARTNER_NOT_FOUND }
 *       422:
 *         description: Validation or FILE_TOO_LARGE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *             example: { success: false, message: 'Images can be at most 10 MB', code: FILE_TOO_LARGE, errors: [{ field: size_bytes, message: 'File is too large' }] }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/', authenticate, v.createUpload, validate, ctrl.createUpload);

/**
 * @swagger
 * /uploads/local/{key}:
 *   put:
 *     tags: [Uploads]
 *     summary: Upload target for local storage (use the URL from POST /uploads)
 *     description: |
 *       Do not build this URL yourself: PUT to the exact `upload_url` returned by **POST /uploads**. It only exists
 *       while the server stores files locally (STORAGE_DRIVER=local); with S3 / R2 the URL points to the bucket instead.
 *       The body is the raw image; `Content-Type` must match what was requested. The file must really be that image type.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: key, in: path, required: true, description: 'Object key with folders, e.g. partners/{id}/portfolio/2026-12-17/{uuid}.jpg', schema: { type: string } }
 *       - { name: expires, in: query, required: true, schema: { type: integer } }
 *       - { name: sig, in: query, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         image/jpeg: { schema: { type: string, format: binary } }
 *         image/png: { schema: { type: string, format: binary } }
 *         image/webp: { schema: { type: string, format: binary } }
 *         image/heic: { schema: { type: string, format: binary } }
 *     responses:
 *       200:
 *         description: Stored
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Uploaded, data: { key: 'partners/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/portfolio/2026-12-17/6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f.jpg', file_url: 'https://api.artcrew.in/files/partners/0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/portfolio/2026-12-17/6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f.jpg', size_bytes: 845120 } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       403:
 *         description: INVALID_UPLOAD_URL (wrong signature, expired, or Content-Type differs)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Upload link is invalid or has expired. Ask for a new one.', code: INVALID_UPLOAD_URL }
 *       409:
 *         description: ALREADY_UPLOADED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This upload link was already used', code: ALREADY_UPLOADED }
 *       413:
 *         description: FILE_TOO_LARGE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'File is too large', code: FILE_TOO_LARGE }
 *       422:
 *         description: |
 *           INVALID_IMAGE — the bytes are not the declared type. `detected_type` says what the file really is
 *           (null if it is no allowed image). Typical cause: the type was guessed from the file name, e.g. image_picker
 *           re-encodes to JPEG but keeps the ".png" name. Detect the type from the file's first bytes instead.
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Declared image/png but the file is a JPEG. Send content_type image/jpeg.', code: INVALID_IMAGE, declared_type: image/png, detected_type: image/jpeg }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
// Only local storage receives bytes here; with S3 the body is never read (so no big buffer in production).
const LOCAL_BODY_LIMIT =
  env.storage.driver === 'local' ? Math.max(env.storage.maxUploadBytes, env.storage.galleryMaxVideoBytes) + 1024 : 1024;
router.put('/local/*key', express.raw({ type: () => true, limit: LOCAL_BODY_LIMIT }), ctrl.putLocal);

/**
 * @swagger
 * /uploads/private/{key}:
 *   get:
 *     tags: [Uploads]
 *     summary: View a private file (KYC document) through a signed link
 *     description: |
 *       Do not build this URL yourself: use a `view_url` from **GET /admin/kyc/{id}**. Valid for 5 minutes.
 *       Only exists while the server stores files locally (STORAGE_DRIVER=local); with S3 `view_url` is a
 *       pre-signed S3 link instead. Never cached.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: key, in: path, required: true, description: 'kyc/{partner_id}/{doc_type}/{YYYY-MM-DD}/{uuid}.pdf', schema: { type: string } }
 *       - { name: expires, in: query, required: true, schema: { type: integer } }
 *       - { name: sig, in: query, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: The file
 *         content:
 *           application/pdf: { schema: { type: string, format: binary } }
 *           image/jpeg: { schema: { type: string, format: binary } }
 *       403:
 *         description: INVALID_FILE_URL (wrong signature or expired)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This link is invalid or has expired', code: INVALID_FILE_URL }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/private/*key', ctrl.getPrivate);

module.exports = router;
