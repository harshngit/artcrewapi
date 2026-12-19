const router = require('express').Router();
const ctrl = require('../controllers/communication.controller');
const v = require('../validations/communication.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate } = require('../middleware/auth.middleware');

router.use(authenticate);

/**
 * @swagger
 * /notifications:
 *   get:
 *     tags: [Notifications]
 *     summary: My notifications (the bell)
 *     description: |
 *       Newest first. `meta.unread` is the badge count. `unread=true` lists only unread ones.
 *       New notifications also arrive live on the WebSocket (`{ type: 'notification', notification }`) and as a
 *       push. `data.screen` says where a tap should go: `booking` (with `booking_id`), `chat` (`thread_id`), `kyc`,
 *       `dispute` (`dispute_id`), `payouts` (partner app), `enquiry` (`enquiry_id`), `quotation` (`quotation_id`),
 *       `gallery` (`gallery_id`), `album` (`album_id`).
 *
 *       Types: `booking_request`, `booking_paid`, `booking_confirmed`, `booking_declined`, `booking_cancelled`,
 *       `booking_expired`, `booking_rescheduled`, `shoot_reminder`, `review_request`, `review_received`,
 *       `refund_initiated`, `refund_processed`, `kyc_approved`, `kyc_rejected`, `dispute_opened`, `dispute_closed`,
 *       `payout_sent`, `enquiry_received`, `enquiry_declined`, `enquiry_cancelled`, `enquiry_closed`, `quotation_received`,
 *       `quotation_revised`, `quotation_rejected`, `followup_due`, `gallery_published`, `selection_submitted`, `album_ready`,
 *       `album_changes_requested`, `album_approved`.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     parameters:
 *       - { name: unread, in: query, schema: { type: string, enum: ['true', 'false'] } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Notifications (meta has page, limit, total, total_pages, unread)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Notification' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.listNotifications, validate, ctrl.listNotifications);

/**
 * @swagger
 * /notifications/read-all:
 *   post:
 *     tags: [Notifications]
 *     summary: Mark all as read
 *     description: Clears the badge. Returns how many were updated.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     responses:
 *       200:
 *         description: Done
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: All marked as read, data: { updated: 4 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/read-all', ctrl.readAllNotifications);

/**
 * @swagger
 * /notifications/{id}/read:
 *   post:
 *     tags: [Notifications]
 *     summary: Mark one as read
 *     description: Call when the user taps a notification.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Notification
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Notification' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/read', v.byId, validate, ctrl.readNotification);

module.exports = router;
