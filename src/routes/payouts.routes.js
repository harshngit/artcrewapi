const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const historyCtrl = require('../controllers/paymentHistory.controller');
const historyV = require('../validations/paymentHistory.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('vendor_owner'));

/**
 * @swagger
 * /partners/me/payouts:
 *   get:
 *     tags: [Partners]
 *     summary: My payouts from Art Crew
 *     description: |
 *       Art Crew collects the client's advance. After each completed shoot it owes you
 *       `advance − refunds − commission`; the rest (the balance) you collect from the client directly.
 *       `due` is what Art Crew owes you now (per booking); `payouts` are transfers already sent, newest first,
 *       with the bank / UPI reference.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Due and paid
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Payouts fetched, data: { due: { amount: 5100, bookings: [{ id: '…', code: AC1042, completed_at: '…', amount_due: 5100 }] }, payouts: [{ id: '…', amount: 10200, method: bank, reference: 'HDFCN52026121712345678', note: null, paid_at: '…', bookings: [{ id: '…', code: AC1031 }] }] }, meta: { page: 1, limit: 20, total: 1, total_pages: 1 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.pageOnly, validate, ctrl.ownPayouts);

/**
 * @swagger
 * /partners/me/payouts/{id}:
 *   get:
 *     tags: [Partners]
 *     summary: One payout with the bookings it covered
 *     description: The transfer (amount, method, UTR reference, note, date) and each booking it paid, with its money breakdown.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Payout
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PartnerPayoutDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', historyV.byId, validate, historyCtrl.payout);

module.exports = router;
