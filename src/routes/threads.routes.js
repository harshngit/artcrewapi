const router = require('express').Router();
const ctrl = require('../controllers/communication.controller');
const v = require('../validations/communication.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('customer', 'vendor_owner'));

/**
 * @swagger
 * /threads:
 *   get:
 *     tags: [Chat]
 *     summary: My chats
 *     description: |
 *       One chat per paid booking (`kind: booking`) and per enquiry chatted on before booking (`kind: enquiry`),
 *       latest activity first. `meta.unread_total` is the badge count for the chat tab. To open a chat use
 *       **GET /bookings/{id}/thread** or **GET /enquiries/{id}/thread**.
 *
 *       **Live updates:** connect a WebSocket to `wss://<host>/api/v1/ws?token=<access_token>`. Events (JSON):
 *       `{ type: 'message', thread_id, message }`, `{ type: 'read', thread_id, user_id, read_at }`,
 *       `{ type: 'notification', notification }`, `{ type: 'ready' }`. Send `{ type: 'ping' }` to keep it alive.
 *       The socket closes with code 4001 when the token expires: refresh and reconnect. Sending is always REST.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Chats (meta has page, limit, total, total_pages, unread_total)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/ChatThread' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.listThreads, validate, ctrl.listThreads);

/**
 * @swagger
 * /threads/{id}:
 *   get:
 *     tags: [Chat]
 *     summary: One chat
 *     description: The chat header (other person, booking, unread count, whether you can still send).
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Chat
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ChatThread' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', v.byId, validate, ctrl.getThread);

/**
 * @swagger
 * /threads/{id}/messages:
 *   get:
 *     tags: [Chat]
 *     summary: Messages (newest first)
 *     description: |
 *       Page back with `before` = `created_at` of the oldest message you have. `meta.has_more` says if there are older.
 *       Photo `image_url`s are signed links valid for 1 hour: fetch the page again after that.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - { name: before, in: query, schema: { type: string, format: date-time } }
 *       - { name: limit, in: query, schema: { type: integer, default: 30, maximum: 100 } }
 *     responses:
 *       200:
 *         description: Messages
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/ChatMessage' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Chat]
 *     summary: Send a message
 *     description: |
 *       Text (1–2000 characters) **or** a photo (`image_key` from **POST /threads/{id}/uploads**, after the PUT).
 *       Phone numbers, emails, UPI IDs and WhatsApp links are replaced with `•••` (`masked: true`) so bookings and
 *       payments stay on Art Crew. The message is delivered live to both sides; the other side gets a push if offline.
 *       Closed (409 CHAT_CLOSED) once the booking is cancelled.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               text: { type: string, maxLength: 2000 }
 *               image_key: { type: string }
 *           examples:
 *             text: { summary: Text, value: { text: 'Can we start at 10 instead of 11?' } }
 *             photo: { summary: Photo, value: { image_key: 'chats/8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f/2026-12-17/6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f.jpg' } }
 *     responses:
 *       201:
 *         description: Sent
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ChatMessage' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: CHAT_CLOSED (booking cancelled) or ALREADY_SENT (photo sent twice)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This chat is closed because the booking was cancelled', code: CHAT_CLOSED }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id/messages', v.listMessages, validate, ctrl.listMessages);
router.post('/:id/messages', v.sendMessage, validate, ctrl.sendMessage);

/**
 * @swagger
 * /threads/{id}/read:
 *   post:
 *     tags: [Chat]
 *     summary: Mark the chat as read
 *     description: "Call when the chat is open on screen. The other side receives `{ type: 'read' }` (for ticks)."
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Read
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Marked as read, data: { thread_id: 'c1d2e3f4-…', read_at: '2026-12-17T10:30:00.000Z' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/read', v.byId, validate, ctrl.readThread);

/**
 * @swagger
 * /threads/{id}/uploads:
 *   post:
 *     tags: [Chat]
 *     summary: Upload URL for a chat photo
 *     description: |
 *       Then `PUT` the image to `upload_url` (no auth header) and send `key` as `image_key` on POST messages.
 *       Chat photos are private (`chats/{booking_id}/{YYYY-MM-DD}/{uuid}.jpg`): only the two parties see them.
 *       JPEG, PNG, WebP or HEIC, up to 10 MB.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [content_type, size_bytes]
 *             properties:
 *               content_type: { type: string, enum: [image/jpeg, image/png, image/webp, image/heic] }
 *               size_bytes: { type: integer }
 *           example: { content_type: image/jpeg, size_bytes: 845120 }
 *     responses:
 *       201:
 *         description: 'Upload URL (no file_url: the photo is private)'
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/KycUploadTicket' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: CHAT_CLOSED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/uploads', v.chatUpload, validate, ctrl.chatUpload);

module.exports = router;
