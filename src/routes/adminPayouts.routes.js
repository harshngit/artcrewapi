const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin', 'finance'));

/**
 * @swagger
 * /admin/payouts/due:
 *   get:
 *     tags: [Admin · Payouts]
 *     summary: Partners Art Crew owes money to
 *     description: |
 *       Art Crew collects the advance. For every **completed** booking it owes the partner
 *       `advance − refunds − commission`. Partners with money due, biggest amount first.
 *     x-roles: [admin, finance]
 *     parameters:
 *       - { name: partner_id, in: query, schema: { type: string, format: uuid } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Partners with amount_due
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Payouts due fetched, data: [{ partner_id: '0b6a…', display_name: 'Lens Light', type: freelancer, owner_name: 'Harpreet Singh', owner_phone: '+919876543210', bookings: 3, amount_due: 15300, oldest_completed_at: '2026-12-01T12:00:00.000Z' }], meta: { page: 1, limit: 20, total: 1, total_pages: 1 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/due', v.payoutsDue, validate, ctrl.payoutsDue);

/**
 * @swagger
 * /admin/payouts/due/{partnerId}:
 *   get:
 *     tags: [Admin · Payouts]
 *     summary: One partner's due bookings and bank / UPI details
 *     description: |
 *       Each due booking with its amount, the total, and where to send it (from the partner's **approved KYC**,
 *       full account number). `payout_details` is null without approved KYC: don't pay before KYC.
 *       Viewing is audit-logged.
 *     x-roles: [admin, finance]
 *     parameters:
 *       - { name: partnerId, in: path, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Due detail
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Payout due fetched, data: { partner: { id: '0b6a…', display_name: 'Lens Light', type: freelancer, verified: true }, amount_due: 5100, bookings: [{ id: '…', code: AC1042, completed_at: '…', total: 20000, advance: 6000, refund_amount: 0, commission: 900, amount_due: 5100 }], payout_details: { method: bank, legal_name: 'Harpreet Singh', bank_account_name: 'Harpreet Singh', bank_account_number: '50100123456789', bank_ifsc: HDFC0001234, upi_id: null } } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/due/:partnerId', v.partnerDue, validate, ctrl.partnerDue);

/**
 * @swagger
 * /admin/payouts:
 *   get:
 *     tags: [Admin · Payouts]
 *     summary: Payout history
 *     description: Transfers recorded by finance, newest first, with the bookings each one covered.
 *     x-roles: [admin, finance]
 *     parameters:
 *       - { name: partner_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: from, in: query, schema: { type: string, format: date } }
 *       - { name: to, in: query, schema: { type: string, format: date } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Payouts
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Payout' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Admin · Payouts]
 *     summary: Record a payout you sent
 *     description: |
 *       After transferring the money (bank / UPI, outside the app), record it with the UTR / transaction reference.
 *       Covers `booking_ids`, or every due booking of the partner when omitted. The amount is computed by the
 *       server. The partner is notified. Audit-logged.
 *     x-roles: [admin, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [partner_id, method, reference]
 *             properties:
 *               partner_id: { type: string, format: uuid }
 *               booking_ids: { type: array, items: { type: string, format: uuid } }
 *               method: { type: string, enum: [bank, upi, other] }
 *               reference: { type: string, description: 'UTR / transaction id' }
 *               note: { type: string }
 *           example: { partner_id: '0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', method: bank, reference: 'HDFCN52026121712345678' }
 *     responses:
 *       201:
 *         description: Recorded
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Payout' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: NOTHING_DUE, or PAYOUT_MISMATCH (a booking is not due for this partner)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.payouts, validate, ctrl.payouts);
router.post('/', v.recordPayout, validate, ctrl.recordPayout);

module.exports = router;
