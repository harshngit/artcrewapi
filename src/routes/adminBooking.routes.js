const router = require('express').Router();
const ctrl = require('../controllers/booking.controller');
const commCtrl = require('../controllers/communication.controller');
const v = require('../validations/booking.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin', 'support', 'finance'));

/**
 * @swagger
 * /admin/bookings:
 *   get:
 *     tags: [Admin · Bookings]
 *     summary: All bookings
 *     description: Every booking, newest first, with client contact and the platform's commission. Filter by status, partner or client.
 *     x-roles: [admin, support, finance]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [held, expired, pending, confirmed, completed, cancelled] } }
 *       - { name: partner_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: client_id, in: query, schema: { type: string, format: uuid } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Bookings (meta has page, limit, total, total_pages)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Booking' } }
 *                     meta: { $ref: '#/components/schemas/PaginationMeta' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.adminList, validate, ctrl.adminList);

/**
 * @swagger
 * /admin/bookings/{id}:
 *   get:
 *     tags: [Admin · Bookings]
 *     summary: Booking detail with payments and refunds
 *     description: Any booking in any status, including failed refunds that need attention (`payments[].status = failed`).
 *     x-roles: [admin, support, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Booking
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Booking' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', v.byId, validate, ctrl.adminGet);

/**
 * @swagger
 * /admin/bookings/{id}/messages:
 *   get:
 *     tags: [Admin · Bookings]
 *     summary: The booking's chat (disputes)
 *     description: |
 *       Every message between the client and the partner, oldest first, with 1-hour photo links.
 *       `thread` is null when the chat was never opened. Admin and support only; every view is audit-logged.
 *     x-roles: [admin, support]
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
 *                     data:
 *                       type: object
 *                       properties:
 *                         thread: { type: object, nullable: true }
 *                         messages: { type: array, items: { $ref: '#/components/schemas/ChatMessage' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id/messages', authorize('admin', 'support'), v.byId, validate, commCtrl.adminMessages);

module.exports = router;
