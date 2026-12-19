// Galleries (delivery), selection, share links, face search and albums.
// Mounted at: /bookings (gallery / album / delivery per booking), /galleries, /public/g, /albums, /admin/galleries.
const express = require('express');
const ctrl = require('../controllers/gallery.controller');
const v = require('../validations/gallery.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const anyone = [authenticate];
const parties = [authenticate, authorize('customer', 'vendor_owner', 'admin', 'support', 'finance')];
// A selfie for face search: the raw image is the request body (never stored).
const selfie = express.raw({ type: ['image/jpeg', 'image/png'], limit: '6mb' });

const bookingRoutes = express.Router();
const galleries = express.Router();
const publicG = express.Router();
const albums = express.Router();
const admin = express.Router();

/**
 * @swagger
 * /bookings/{id}/galleries:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Galleries]
 *     summary: The booking's gallery
 *     description: An array with the gallery (or empty). The client sees it as soon as it exists; files only after **publish**.
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     responses:
 *       200:
 *         description: Galleries
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Gallery' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Galleries]
 *     summary: Create the gallery (partner)
 *     description: |
 *       One gallery per confirmed / completed booking, with folders (default "Photos"). Then upload files
 *       (POST /galleries/{id}/uploads → PUT → POST /galleries/{id}/media) and **publish** to deliver.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title: { type: string }
 *               folders: { type: array, items: { type: string } }
 *               expected_delivery_date: { type: string, format: date }
 *           example: { title: 'Harpreet & Simran · Wedding', folders: [Haldi, Wedding, Reception], expected_delivery_date: '2027-03-01' }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Gallery' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: GALLERY_EXISTS or INVALID_STATUS (booking not confirmed / completed)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
bookingRoutes.get('/:id/galleries', parties, v.byId, validate, ctrl.bookingGalleries);
bookingRoutes.post('/:id/galleries', anyone, v.create, validate, ctrl.createGallery);

/**
 * @swagger
 * /bookings/{id}/delivery:
 *   get:
 *     tags: [Galleries]
 *     summary: Delivery progress
 *     description: 'Expected date, gallery and album status, and steps: shoot done → photos delivered → photos selected → album approved.'
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Delivery
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Delivery status fetched, data: { booking: { id: '…', code: AC1042, status: completed }, expected_delivery_date: '2027-03-01', gallery: { id: '…', status: published, published_at: '…', photo_count: 640, video_count: 4 }, album: { id: '…', status: in_review, current_version: 1 }, steps: [{ key: shoot, label: Shoot done, done: true }, { key: gallery, label: Photos delivered, done: true, at: '…' }, { key: selection, label: Photos selected, done: false, at: null }, { key: album, label: Album approved, done: false, at: null }] } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
bookingRoutes.get('/:id/delivery', parties, v.byId, validate, ctrl.delivery);

/**
 * @swagger
 * /bookings/{id}/albums:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Albums]
 *     summary: The booking's album
 *     description: An array with the album (or empty), with all versions, page links (1 hour) and comments.
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     responses:
 *       200:
 *         description: Albums
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Album' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Albums]
 *     summary: Start the album (partner)
 *     description: One album per confirmed / completed booking. Then upload pages and submit version 1.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title: { type: string }
 *           example: { title: 'Wedding album, 40 pages' }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Album' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: ALBUM_EXISTS or INVALID_STATUS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
bookingRoutes.get('/:id/albums', parties, v.byId, validate, ctrl.bookingAlbums);
bookingRoutes.post('/:id/albums', [authenticate, authorize('vendor_owner')], v.createAlbum, validate, ctrl.createAlbum);

// ─────────────────────────── /galleries/{id} ───────────────────────────

/**
 * @swagger
 * /galleries/{id}:
 *   get:
 *     tags: [Galleries]
 *     summary: Gallery with folders
 *     description: Folders with file counts and a cover link, settings, face-search availability. Links last 1 hour (`url_ttl`).
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Gallery
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Gallery' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.get('/:id', anyone, v.byId, validate, ctrl.getGallery);

/**
 * @swagger
 * /galleries/{id}/settings:
 *   patch:
 *     tags: [Galleries]
 *     summary: Gallery settings (partner)
 *     description: |
 *       `downloads_allowed`, `client_can_share`, `face_search_enabled` (turning it on indexes existing photos),
 *       `album_pick_limit` (how many photos the client may mark for the album), `expires_at`, `expected_delivery_date`,
 *       `cover_media_id`, `title`.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title: { type: string }
 *               downloads_allowed: { type: boolean }
 *               client_can_share: { type: boolean }
 *               face_search_enabled: { type: boolean }
 *               album_pick_limit: { type: integer, nullable: true }
 *               expires_at: { type: string, format: date-time, nullable: true }
 *               expected_delivery_date: { type: string, format: date, nullable: true }
 *               cover_media_id: { type: string, format: uuid, nullable: true }
 *           example: { album_pick_limit: 300, downloads_allowed: true }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Gallery' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.patch('/:id/settings', anyone, v.settings, validate, ctrl.settings);

/**
 * @swagger
 * /galleries/{id}/publish:
 *   post:
 *     tags: [Galleries]
 *     summary: Deliver the gallery (partner)
 *     description: The client is notified ("Your photos are ready"). Expiry defaults to 1 year. More files can be added later.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Published
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Gallery' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: ALREADY_PUBLISHED or GALLERY_EMPTY
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.post('/:id/publish', anyone, v.byId, validate, ctrl.publish);

/**
 * @swagger
 * /galleries/{id}/folders:
 *   post:
 *     tags: [Galleries]
 *     summary: Add a folder (partner)
 *     description: e.g. Haldi, Mehendi, Wedding, Reception, Videos.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string }
 *     responses:
 *       201:
 *         description: Gallery with the new folder
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: FOLDER_EXISTS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.post('/:id/folders', anyone, v.folder, validate, ctrl.addFolder);

/**
 * @swagger
 * /galleries/{id}/folders/{folderId}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *     - { name: folderId, in: path, required: true, schema: { type: string, format: uuid } }
 *   patch:
 *     tags: [Galleries]
 *     summary: Rename / reorder a folder (partner)
 *     description: Send `name` and / or `sort_order`.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               sort_order: { type: integer }
 *     responses:
 *       200:
 *         description: Gallery
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: FOLDER_EXISTS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Galleries]
 *     summary: Delete an empty folder (partner)
 *     description: 409 FOLDER_NOT_EMPTY if it has files; the last folder cannot be deleted (LAST_FOLDER).
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Gallery
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: FOLDER_NOT_EMPTY or LAST_FOLDER
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.patch('/:id/folders/:folderId', anyone, v.updateFolder, validate, ctrl.updateFolder);
galleries.delete('/:id/folders/:folderId', anyone, v.deleteFolder, validate, ctrl.deleteFolder);

/**
 * @swagger
 * /galleries/{id}/uploads:
 *   post:
 *     tags: [Galleries]
 *     summary: Upload URLs for photos / videos (partner)
 *     description: |
 *       Up to 50 files per call, into one folder. PUT each file to its `upload_url` (no auth header, `Content-Type` as
 *       returned), then add them with POST /galleries/{id}/media. Photos (JPEG, PNG, WebP, HEIC) up to 50 MB, videos
 *       (MP4, MOV) up to 2 GB. Files are private: `galleries/{booking_id}/{folder_id}/{date}/{uuid}`.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [folder_id, files]
 *             properties:
 *               folder_id: { type: string, format: uuid }
 *               files: { type: array, items: { type: object, properties: { content_type: { type: string }, size_bytes: { type: integer } } } }
 *           example: { folder_id: '…', files: [{ content_type: image/jpeg, size_bytes: 8420000 }, { content_type: video/mp4, size_bytes: 210000000 }] }
 *     responses:
 *       201:
 *         description: One upload ticket per file (same order)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/KycUploadTicket' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.post('/:id/uploads', anyone, v.uploads, validate, ctrl.uploads);

/**
 * @swagger
 * /galleries/{id}/media:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Galleries]
 *     summary: Files (photos / videos)
 *     description: |
 *       Paged (default 60, max 200), in folder order. `folder_id` limits to one folder; `filter` = favourites, album or
 *       rejected (the client's picks). Each file has a 1-hour `url` and the client's flags. The client sees files only
 *       after publish (409 GALLERY_NOT_PUBLISHED); an expired gallery answers 410 GALLERY_EXPIRED.
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     parameters:
 *       - { name: folder_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: filter, in: query, schema: { type: string, enum: [favourites, album, rejected] } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - { name: limit, in: query, schema: { type: integer, default: 60, maximum: 200 } }
 *     responses:
 *       200:
 *         description: Files
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/GalleryMedia' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: GALLERY_NOT_PUBLISHED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       410:
 *         description: GALLERY_EXPIRED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Galleries]
 *     summary: Add uploaded files (partner)
 *     description: |
 *       After the PUTs. Each key must be an upload for this folder and really a photo / video. Photos are queued for
 *       face indexing (JPEG / PNG) when face search is on.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [folder_id, files]
 *             properties:
 *               folder_id: { type: string, format: uuid }
 *               files: { type: array, items: { type: object, properties: { key: { type: string }, size_bytes: { type: integer } } } }
 *     responses:
 *       201:
 *         description: Added files
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/GalleryMedia' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: ALREADY_ADDED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: INVALID_FILES (errors[] per file)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.get('/:id/media', anyone, v.listMedia, validate, ctrl.listMedia);
galleries.post('/:id/media', anyone, v.confirm, validate, ctrl.confirm);

/**
 * @swagger
 * /galleries/{id}/media/{mediaId}:
 *   delete:
 *     tags: [Galleries]
 *     summary: Delete a file (partner)
 *     description: Removes the file, its faces from the face index, and the stored object.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - { name: mediaId, in: path, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.delete('/:id/media/:mediaId', anyone, v.deleteMedia, validate, ctrl.deleteMedia);

/**
 * @swagger
 * /galleries/{id}/download:
 *   post:
 *     tags: [Galleries]
 *     summary: Download links
 *     description: |
 *       Signed download links (save-as, 1 hour) for a folder (`folder_id`), chosen files (`media_ids`, up to 500) or the
 *       first 500 files. The app downloads them in the background. Client only if `downloads_allowed`. Logged in insights.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               folder_id: { type: string, format: uuid }
 *               media_ids: { type: array, items: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Links
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Download links created, data: { files: [{ id: '…', kind: image, file_name: AC1042-0001.jpg, url: 'https://…' }], expires_in: 3600 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: Downloads turned off
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: GALLERY_NOT_PUBLISHED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.post('/:id/download', anyone, v.download, validate, ctrl.download);

/**
 * @swagger
 * /galleries/{id}/insights:
 *   get:
 *     tags: [Galleries]
 *     summary: Views and downloads
 *     description: Totals per event (view, download, face_search) and per share link.
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Insights
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Insights fetched, data: { events: [{ event: view, times: 42, files: 0, people: 6 }, { event: download, times: 5, files: 820, people: 3 }], share_links: [{ id: '…', label: Family, views: 30, downloads: 0, revoked_at: null }] } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.get('/:id/insights', anyone, v.byId, validate, ctrl.insights);

/**
 * @swagger
 * /galleries/{id}/selections:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Galleries]
 *     summary: Selection summary
 *     description: Counts of favourites / album picks / rejected, the album limit and when the client submitted. List the photos with GET …/media?filter=album.
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     responses:
 *       200:
 *         description: Summary
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Selection fetched, data: { favourites: 120, album: 280, rejected: 35, album_pick_limit: 300, submitted_at: null } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   put:
 *     tags: [Galleries]
 *     summary: Mark photos (client)
 *     description: |
 *       Up to 500 per call: `favourite`, `for_album`, `rejected` (only the flags you send change). Rejecting clears
 *       favourite / album and vice versa. Album picks cannot exceed `album_pick_limit` (422 ALBUM_LIMIT).
 *     x-roles: [customer]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [items]
 *             properties:
 *               items: { type: array, items: { type: object, properties: { media_id: { type: string }, favourite: { type: boolean }, for_album: { type: boolean }, rejected: { type: boolean } } } }
 *           example: { items: [{ media_id: '…', for_album: true }, { media_id: '…', rejected: true }] }
 *     responses:
 *       200:
 *         description: Summary
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: GALLERY_NOT_PUBLISHED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: Validation or ALBUM_LIMIT
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.get('/:id/selections', anyone, v.byId, validate, ctrl.getSelections);
galleries.put('/:id/selections', anyone, v.select, validate, ctrl.select);

/**
 * @swagger
 * /galleries/{id}/selections/submit:
 *   post:
 *     tags: [Galleries]
 *     summary: Send my selection to the photographer (client)
 *     description: The partner is notified to start the album. The client can still change picks afterwards.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Summary with submitted_at
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: NOTHING_SELECTED or GALLERY_NOT_PUBLISHED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.post('/:id/selections/submit', anyone, v.byId, validate, ctrl.submitSelection);

/**
 * @swagger
 * /galleries/{id}/share-links:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Galleries]
 *     summary: Share links
 *     description: Links created for family / guests, with views and status.
 *     x-roles: [customer, vendor_owner]
 *     responses:
 *       200:
 *         description: Links (without tokens)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Galleries]
 *     summary: Create a share link
 *     description: |
 *       A private link to browse the gallery without an account (`url`, `web_path` /g/{token}). The token is shown **once**.
 *       Expires after `expires_in_days` (default 30); `allow_download` only if the gallery allows downloads.
 *       Client: needs `client_can_share`.
 *     x-roles: [customer, vendor_owner]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               label: { type: string }
 *               expires_in_days: { type: integer, default: 30 }
 *               allow_download: { type: boolean, default: false }
 *           example: { label: Family WhatsApp group, expires_in_days: 60 }
 *     responses:
 *       201:
 *         description: Link
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Share link created, data: { id: '…', label: Family WhatsApp group, allow_download: false, expires_at: '…', token: 'q2Fv…', url: 'https://api.tangoproduction.in/api/v1/public/g/q2Fv…', web_path: '/g/q2Fv…' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: GALLERY_NOT_PUBLISHED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.get('/:id/share-links', anyone, v.byId, validate, ctrl.listShareLinks);
galleries.post('/:id/share-links', anyone, v.shareLink, validate, ctrl.createShareLink);

/**
 * @swagger
 * /galleries/{id}/share-links/{linkId}:
 *   delete:
 *     tags: [Galleries]
 *     summary: Revoke a share link
 *     description: The link stops working at once.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - { name: linkId, in: path, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Revoked
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.delete('/:id/share-links/:linkId', anyone, v.revokeLink, validate, ctrl.revokeShareLink);

/**
 * @swagger
 * /galleries/{id}/face-consent:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   post:
 *     tags: [Galleries]
 *     summary: Agree to face search (client)
 *     description: |
 *       Required once per gallery before the first selfie search (DPDP consent). Show a clear consent screen first:
 *       the selfie is compared with this gallery only and is not stored. Withdraw with DELETE.
 *     x-roles: [customer]
 *     responses:
 *       200:
 *         description: Consented
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: Face search turned off for this gallery
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       503:
 *         description: FACE_SEARCH_DISABLED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Galleries]
 *     summary: Withdraw face-search consent
 *     description: Further searches need consent again.
 *     x-roles: [customer]
 *     responses:
 *       200:
 *         description: Withdrawn
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.post('/:id/face-consent', anyone, v.byId, validate, ctrl.consent);
galleries.delete('/:id/face-consent', anyone, v.byId, validate, ctrl.withdrawConsent);

/**
 * @swagger
 * /galleries/{id}/face-search:
 *   post:
 *     tags: [Galleries]
 *     summary: Find my photos with a selfie (client)
 *     description: |
 *       Body = the selfie itself (`Content-Type: image/jpeg` or `image/png`, under 5 MB) — not JSON. Returns the photos
 *       the face appears in, best match first, with `similarity` (%). The selfie is **not stored**. Needs consent
 *       (POST …/face-consent). `pending` = photos still being indexed (search again later). 20 searches / hour.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         image/jpeg: { schema: { type: string, format: binary } }
 *         image/png: { schema: { type: string, format: binary } }
 *     responses:
 *       200:
 *         description: Matches
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Search done, data: { matches: 37, pending: 0, media: [{ id: '…', folder_id: '…', kind: image, url: 'https://…', similarity: 99.4, favourite: false, for_album: false, rejected: false }] } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: CONSENT_REQUIRED, or face search turned off
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       413:
 *         description: FILE_TOO_LARGE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: NO_FACE_DETECTED or INVALID_IMAGE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       429:
 *         description: TOO_MANY_SEARCHES
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       503:
 *         description: FACE_SEARCH_DISABLED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
galleries.post('/:id/face-search', anyone, selfie, v.byId, validate, ctrl.faceSearch);

// ─────────────────────────── /public/g/{token} (share links) ───────────────────────────

/**
 * @swagger
 * /public/g/{token}:
 *   get:
 *     tags: [Galleries]
 *     summary: Open a shared gallery (no login)
 *     description: |
 *       For family / guests with a share link. Title, partner, folders with covers, whether downloads are allowed, and
 *       whether face search is available (it needs a signed-in account). 404 LINK_INVALID when revoked / expired.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: token, in: path, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Gallery
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       404:
 *         description: LINK_INVALID
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
publicG.get('/:token', v.token, validate, ctrl.publicGallery);

/**
 * @swagger
 * /public/g/{token}/media:
 *   get:
 *     tags: [Galleries]
 *     summary: Files of a shared gallery (no login)
 *     description: Paged like GET /galleries/{id}/media, without the client's picks.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: token, in: path, required: true, schema: { type: string } }
 *       - { name: folder_id, in: query, schema: { type: string, format: uuid } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - { name: limit, in: query, schema: { type: integer, default: 60, maximum: 200 } }
 *     responses:
 *       200:
 *         description: Files
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       404:
 *         description: LINK_INVALID
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
publicG.get('/:token/media', v.publicMedia, validate, ctrl.publicMedia);

/**
 * @swagger
 * /public/g/{token}/download:
 *   post:
 *     tags: [Galleries]
 *     summary: Download from a shared gallery (no login)
 *     description: Only if the link was created with `allow_download` and the gallery allows downloads. Same body as POST /galleries/{id}/download.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: token, in: path, required: true, schema: { type: string } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               folder_id: { type: string, format: uuid }
 *               media_ids: { type: array, items: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Links
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       403:
 *         description: Downloads not allowed with this link
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404:
 *         description: LINK_INVALID
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
publicG.post('/:token/download', v.publicDownload, validate, ctrl.publicDownload);

/**
 * @swagger
 * /public/g/{token}/face-consent:
 *   post:
 *     tags: [Galleries]
 *     summary: Agree to face search on a shared gallery (signed in)
 *     description: Guests need an Art Crew account (any role) to search by face, per the PRD. Consent is per user per gallery.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     parameters:
 *       - { name: token, in: path, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Consented
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: Face search turned off for this gallery
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404:
 *         description: LINK_INVALID
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       503:
 *         description: FACE_SEARCH_DISABLED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
publicG.post('/:token/face-consent', anyone, v.token, validate, ctrl.consent);

/**
 * @swagger
 * /public/g/{token}/face-search:
 *   post:
 *     tags: [Galleries]
 *     summary: Find my photos in a shared gallery (signed in)
 *     description: Same as POST /galleries/{id}/face-search, for a guest with a share link and an account. Body = selfie (image/jpeg or image/png).
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     parameters:
 *       - { name: token, in: path, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         image/jpeg: { schema: { type: string, format: binary } }
 *         image/png: { schema: { type: string, format: binary } }
 *     responses:
 *       200:
 *         description: Matches
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: CONSENT_REQUIRED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404:
 *         description: LINK_INVALID
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: NO_FACE_DETECTED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       429:
 *         description: TOO_MANY_SEARCHES
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       503:
 *         description: FACE_SEARCH_DISABLED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
publicG.post('/:token/face-search', anyone, selfie, v.token, validate, ctrl.faceSearch);

// ─────────────────────────── /albums/{id} ───────────────────────────

/**
 * @swagger
 * /albums/{id}:
 *   get:
 *     tags: [Albums]
 *     summary: Album with versions and comments
 *     description: |
 *       `versions` newest first (`versions[0]` is the one under review), each with page links (1 hour). `feedback` =
 *       the client's comments per version / page. `can_review` (client) and `can_submit` (partner) drive the buttons.
 *       Status flow — draft → in_review → changes_requested → in_review → … → approved.
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Album
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Album' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
albums.get('/:id', anyone, v.byId, validate, ctrl.getAlbum);

/**
 * @swagger
 * /albums/{id}/uploads:
 *   post:
 *     tags: [Albums]
 *     summary: Upload URLs for album pages (partner)
 *     description: 'Pages / spreads as JPEG, PNG or WebP (up to 50 MB each), up to 50 per call. Private: albums/{booking_id}/{date}/{uuid}.'
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [files]
 *             properties:
 *               files: { type: array, items: { type: object, properties: { content_type: { type: string }, size_bytes: { type: integer } } } }
 *     responses:
 *       201:
 *         description: Tickets
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
albums.post('/:id/uploads', anyone, v.albumUploads, validate, ctrl.albumUploads);

/**
 * @swagger
 * /albums/{id}/versions:
 *   post:
 *     tags: [Albums]
 *     summary: Submit an album version (partner)
 *     description: |
 *       `pages` = the uploaded page keys **in order** (page 1 first). Allowed in draft or after the client requested
 *       changes. The client is notified to review.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [pages]
 *             properties:
 *               pages: { type: array, items: { type: string } }
 *               note: { type: string }
 *           example: { pages: ['albums/…/2027-03-05/….jpg', 'albums/…/2027-03-05/….jpg'], note: 'Moved the family photos to pages 12–14 as asked.' }
 *     responses:
 *       201:
 *         description: Album (status in_review)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (under review or approved)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: INVALID_PAGES
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
albums.post('/:id/versions', anyone, v.albumVersion, validate, ctrl.albumVersion);

/**
 * @swagger
 * /albums/{id}/feedback:
 *   post:
 *     tags: [Albums]
 *     summary: Request changes with page comments (client)
 *     description: Comments on pages (`page` null = about the whole album). The album goes to changes_requested and the partner is notified.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [comments]
 *             properties:
 *               comments: { type: array, items: { type: object, properties: { page: { type: integer, nullable: true }, comment: { type: string } } } }
 *           example: { comments: [{ page: 3, comment: 'Use the photo where Dadi is smiling' }, { page: null, comment: 'Please make the cover darker' }] }
 *     responses:
 *       200:
 *         description: Album (status changes_requested)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (nothing to review)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
albums.post('/:id/feedback', anyone, v.albumFeedback, validate, ctrl.albumFeedback);

/**
 * @swagger
 * /albums/{id}/approve:
 *   post:
 *     tags: [Albums]
 *     summary: Approve the album (client)
 *     description: Approves the version under review; the album is final and the partner is notified to print.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Album (approved)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
albums.post('/:id/approve', anyone, v.byId, validate, ctrl.approveAlbum);

// ─────────────────────────── Admin ───────────────────────────

/**
 * @swagger
 * /admin/galleries:
 *   get:
 *     tags: [Admin · Galleries]
 *     summary: Deliveries
 *     description: |
 *       Every gallery with booking, partner, client, file counts, expected date and `overdue` (draft past the expected
 *       delivery date). `overdue=true` lists only late ones. Open one with GET /galleries/{id} (staff can view).
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [draft, published] } }
 *       - { name: overdue, in: query, schema: { type: string, enum: ['true', 'false'] } }
 *       - { name: partner_id, in: query, schema: { type: string, format: uuid } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Galleries
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
admin.get('/', [authenticate, authorize('admin', 'support')], v.adminList, validate, ctrl.adminGalleries);

module.exports = { bookingRoutes, galleries, publicG, albums, admin };
