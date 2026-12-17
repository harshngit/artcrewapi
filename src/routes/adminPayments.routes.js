const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin', 'finance'));

/**
 * @swagger
 * /admin/payments:
 *   get:
 *     tags: [Admin · Payments]
 *     summary: All payments and refunds
 *     description: |
 *       Advances (`kind: advance`) and refunds (`kind: refund`), newest first, with the booking, client and partner.
 *       `meta.totals` has ₹ collected (paid advances) and refunded (not failed) for the same filters.
 *       Failed refunds (`kind=refund&status=failed`) can be sent again with **POST /admin/payments/{id}/retry-refund**.
 *       `q` matches booking code, Razorpay order / payment / refund id, client name or phone.
 *     x-roles: [admin, finance]
 *     parameters:
 *       - { name: kind, in: query, schema: { type: string, enum: [advance, refund] } }
 *       - { name: status, in: query, schema: { type: string, enum: [created, paid, failed, pending, processed] } }
 *       - { name: gateway, in: query, schema: { type: string, enum: [razorpay, mock] } }
 *       - { name: from, in: query, schema: { type: string, format: date } }
 *       - { name: to, in: query, schema: { type: string, format: date } }
 *       - { name: q, in: query, schema: { type: string } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Payments (meta has page, limit, total, total_pages, totals)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminPayment' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.payments, validate, ctrl.payments);

/**
 * @swagger
 * /admin/payments/export:
 *   get:
 *     tags: [Admin · Payments]
 *     summary: Download payments as CSV
 *     description: Same filters as GET /admin/payments, up to 10,000 rows, opens in Excel / Google Sheets. Audit-logged.
 *     x-roles: [admin, finance]
 *     parameters:
 *       - { name: kind, in: query, schema: { type: string, enum: [advance, refund] } }
 *       - { name: status, in: query, schema: { type: string, enum: [created, paid, failed, pending, processed] } }
 *       - { name: from, in: query, schema: { type: string, format: date } }
 *       - { name: to, in: query, schema: { type: string, format: date } }
 *       - { name: q, in: query, schema: { type: string } }
 *     responses:
 *       200:
 *         description: CSV file
 *         content:
 *           text/csv: { schema: { type: string } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/export', v.payments, validate, ctrl.paymentsExport);

/**
 * @swagger
 * /admin/payments/{id}/retry-refund:
 *   post:
 *     tags: [Admin · Payments]
 *     summary: Send a failed refund again
 *     description: Only refunds with `status failed`. Updates the same row; on success the status becomes pending / processed.
 *     x-roles: [admin, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Sent again
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (not a failed refund)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       502:
 *         description: REFUND_FAILED (Razorpay refused again; see failure_reason)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/retry-refund', v.byId, validate, ctrl.retryRefund);

module.exports = router;
