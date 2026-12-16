const router = require('express').Router();
const ctrl = require('../controllers/payment.controller');
const v = require('../validations/booking.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

/**
 * @swagger
 * /payments/verify:
 *   post:
 *     tags: [Payments]
 *     summary: Confirm a Razorpay payment
 *     description: |
 *       Send the three values Razorpay Checkout returns on success. The server checks the signature and moves the
 *       booking from `held` to `pending` (the partner is asked to accept). Safe to call more than once; the Razorpay
 *       webhook confirms the same payment too, whichever arrives first.
 *
 *       If the hold ran out while paying and someone else took the time, the booking is cancelled and the
 *       advance refunded in full (`status: cancelled`, `refund_amount` = advance).
 *     x-roles: [customer]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [razorpay_order_id, razorpay_payment_id, razorpay_signature]
 *             properties:
 *               razorpay_order_id: { type: string, example: 'order_NZ3sY1aB2cD3eF' }
 *               razorpay_payment_id: { type: string, example: 'pay_NZ3tA9bC8dE7fG' }
 *               razorpay_signature: { type: string, example: '9ef4dffbfd84f1318f6739a3ce19f9d85851857ae648f114332d8401e0949a3d' }
 *     responses:
 *       200:
 *         description: Paid; the booking is now pending
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Booking' }
 *       400:
 *         description: INVALID_SIGNATURE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Payment could not be verified', code: INVALID_SIGNATURE }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/verify', authenticate, authorize('customer'), v.verify, validate, ctrl.verify);

/**
 * @swagger
 * /payments/mock/pay:
 *   post:
 *     tags: [Payments]
 *     summary: Test mode — complete a payment without Razorpay
 *     description: |
 *       Only while the server runs with `PAYMENTS_MODE=mock` (no Razorpay keys yet); otherwise 404.
 *       Use the `order_id` from **POST /bookings**. `outcome: failure` simulates a declined payment (the hold stays,
 *       the client can retry). No money moves; refunds of mock payments complete instantly.
 *     x-roles: [customer]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [order_id]
 *             properties:
 *               order_id: { type: string, example: 'mock_order_3f2a9c1e5b7d4e8a9c217d4e5f6a8b90' }
 *               outcome: { type: string, enum: [success, failure], default: success }
 *     responses:
 *       200:
 *         description: Paid; the booking is now pending
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Booking' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       402:
 *         description: PAYMENT_FAILED (outcome failure)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Payment failed. You can try again while the slot is held.', code: PAYMENT_FAILED }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/mock/pay', authenticate, authorize('customer'), v.mockPay, validate, ctrl.mockPay);

/**
 * @swagger
 * /payments/webhook:
 *   post:
 *     tags: [Payments]
 *     summary: Razorpay webhook (Razorpay → server)
 *     description: |
 *       Not for the apps. Set this URL in the Razorpay dashboard → Webhooks with the secret in `RAZORPAY_WEBHOOK_SECRET`,
 *       events `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.
 *       Checked with the `X-Razorpay-Signature` header; each event id is applied once.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, description: 'Razorpay event payload' }
 *     responses:
 *       200:
 *         description: Accepted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: OK }
 *       400:
 *         description: INVALID_SIGNATURE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Invalid webhook signature', code: INVALID_SIGNATURE }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/webhook', ctrl.webhook);

module.exports = router;
