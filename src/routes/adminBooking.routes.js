const router = require('express').Router();
const ctrl = require('../controllers/booking.controller');
const commCtrl = require('../controllers/communication.controller');
const adminCtrl = require('../controllers/admin.controller');
const av = require('../validations/admin.validation');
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

/**
 * @swagger
 * /admin/bookings/{id}/cancel:
 *   post:
 *     tags: [Admin · Bookings]
 *     summary: Cancel a booking (staff)
 *     description: |
 *       Cancels a `pending` or `confirmed` booking (e.g. partner can't attend, fraud). The time is freed.
 *       Refunds the whole remaining advance unless `refund_amount` (₹) says otherwise (0 = no refund).
 *       Both sides are notified. Audit-logged.
 *     x-roles: [admin]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason]
 *             properties:
 *               reason: { type: string, minLength: 5, maxLength: 300 }
 *               refund_amount: { type: integer, minimum: 0 }
 *           example: { reason: 'Partner hospitalised, cannot attend', refund_amount: 6000 }
 *     responses:
 *       200:
 *         description: Cancelled (the booking)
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
 *       409:
 *         description: INVALID_STATUS (not pending / confirmed)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: Validation, or REFUND_TOO_LARGE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/cancel', authorize('admin'), av.adminCancel, validate, adminCtrl.cancelBooking);

/**
 * @swagger
 * /admin/bookings/{id}/refund:
 *   post:
 *     tags: [Admin · Bookings]
 *     summary: Refund part of the advance (goodwill / complaint)
 *     description: |
 *       Sends a refund of `amount` (₹) on any paid booking, without changing its status. At most what's left of the
 *       advance after earlier refunds. The client is notified. Returns the refund row (status `failed` if Razorpay
 *       refused: retry from Payments) and the booking. Audit-logged.
 *     x-roles: [admin, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount, reason]
 *             properties:
 *               amount: { type: integer, minimum: 1 }
 *               reason: { type: string, minLength: 5, maxLength: 300 }
 *           example: { amount: 2000, reason: 'Delivery was 10 days late' }
 *     responses:
 *       200:
 *         description: Refund started
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (nothing left to refund)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: Validation, or REFUND_TOO_LARGE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/refund', authorize('admin', 'finance'), av.adminRefund, validate, adminCtrl.refundBooking);

module.exports = router;
