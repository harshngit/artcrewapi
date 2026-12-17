const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin', 'support'));

/**
 * @swagger
 * /admin/disputes:
 *   get:
 *     tags: [Admin · Disputes]
 *     summary: Dispute queue
 *     description: |
 *       Open and in-review disputes first. `status=open` lists oldest first (work queue).
 *       `q` matches the dispute code (D1001), booking code, client or partner name.
 *       For the booking's chat use **GET /admin/bookings/{id}/messages**.
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [open, in_review, resolved, rejected] } }
 *       - { name: category, in: query, schema: { type: string, enum: [no_show, late, quality, deliverables, payment, behaviour, other] } }
 *       - { name: booking_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: assigned_to, in: query, schema: { type: string, format: uuid } }
 *       - { name: q, in: query, schema: { type: string } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Disputes
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminDispute' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.adminDisputes, validate, ctrl.adminDisputes);

/**
 * @swagger
 * /admin/disputes/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Admin · Disputes]
 *     summary: One dispute with internal notes
 *     description: Includes both parties' contact numbers and the staff-only `notes`.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: Dispute
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminDispute' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Admin · Disputes]
 *     summary: Assign, review, resolve or reject
 *     description: |
 *       - Take it: `{ status: in_review, assigned_to: <staff id> }`.
 *       - Close: `{ status: resolved | rejected, resolution }`. Both parties are notified with `resolution`.
 *       - Resolve with a refund to the client: add `refund_amount` (₹, **admin only**, at most what's left of the advance).
 *       Closed disputes cannot be changed (409 DISPUTE_CLOSED).
 *     x-roles: [admin, support]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status: { type: string, enum: [in_review, resolved, rejected] }
 *               assigned_to: { type: string, format: uuid, nullable: true }
 *               resolution: { type: string, maxLength: 2000 }
 *               refund_amount: { type: integer, minimum: 0 }
 *           examples:
 *             take: { summary: Take it, value: { status: in_review, assigned_to: '5b56…' } }
 *             resolve: { summary: Resolve with refund, value: { status: resolved, resolution: 'The photographer arrived 2 hours late. ₹3,000 refunded.', refund_amount: 3000 } }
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
 *                     data: { $ref: '#/components/schemas/AdminDispute' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: Not staff, or support trying to give a refund
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: DISPUTE_CLOSED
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
router.get('/:id', v.byId, validate, ctrl.adminDispute);
router.patch('/:id', v.updateDispute, validate, ctrl.updateDispute);

/**
 * @swagger
 * /admin/disputes/{id}/notes:
 *   post:
 *     tags: [Admin · Disputes]
 *     summary: Add an internal note
 *     description: Staff-only notes (calls made, evidence checked). Never shown to the client or partner.
 *     x-roles: [admin, support]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [note]
 *             properties:
 *               note: { type: string, maxLength: 2000 }
 *           example: { note: 'Called the partner: says traffic. Client confirms 2h delay.' }
 *     responses:
 *       201:
 *         description: Dispute with notes
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminDispute' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/notes', v.disputeNote, validate, ctrl.disputeNote);

module.exports = router;
