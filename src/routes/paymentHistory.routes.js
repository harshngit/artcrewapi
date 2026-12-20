// Payment history. Mounted at /me (client), /payments (receipts) and /partners/me (partner earnings and statements).
const express = require('express');
const ctrl = require('../controllers/paymentHistory.controller');
const v = require('../validations/paymentHistory.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const client = [authenticate, authorize('customer')];
const owner = [authenticate, authorize('vendor_owner')];

const me = express.Router();
const receipts = express.Router();
const partner = express.Router();

/**
 * @swagger
 * /me/payments:
 *   get:
 *     tags: [Payments]
 *     summary: My payments and refunds
 *     description: |
 *       Every advance paid (or failed) and every refund across your bookings, newest first. Unfinished checkouts are
 *       not listed. Refund rows carry `reason`, `expected_by` (IST date, about 7 working days after it was sent) and
 *       `refunded_at`. `receipt_url` (needs the auth header) is set when a receipt is available. Dates filter on the
 *       payment day (IST).
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *       - { name: kind, in: query, schema: { type: string, enum: [advance, refund] } }
 *       - { name: status, in: query, schema: { type: string, enum: [paid, failed, pending, processed] } }
 *       - { name: from, in: query, schema: { type: string, format: date } }
 *       - { name: to, in: query, schema: { type: string, format: date } }
 *     responses:
 *       200:
 *         description: Payments
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/PaymentHistoryItem' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/payments', client, v.myPayments, validate, ctrl.myPayments);

/**
 * @swagger
 * /me/payments/summary:
 *   get:
 *     tags: [Payments]
 *     summary: Totals for the payments screen
 *     description: Total paid, total refunded, and refunds still on the way (including ones Art Crew is retrying).
 *     x-roles: [customer]
 *     responses:
 *       200:
 *         description: Totals
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PaymentSummary' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/payments/summary', client, ctrl.mySummary);

/**
 * @swagger
 * /me/payments/{id}:
 *   get:
 *     tags: [Payments]
 *     summary: One payment or refund
 *     description: |
 *       The payment with its booking's money (total, advance, balance, refunded) and `related` rows: an advance lists
 *       its refunds; a refund shows the advance it came from.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Payment
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PaymentHistoryItem' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/payments/:id', client, v.byId, validate, ctrl.myPayment);

/**
 * @swagger
 * /me/refunds:
 *   get:
 *     tags: [Payments]
 *     summary: My refunds (tracking)
 *     description: |
 *       Refunds only, newest first, same rows as GET /me/payments?kind=refund. `pending` = on the way (show
 *       `expected_by`), `processed` = refunded (`refunded_at`), `failed` = delayed, Art Crew retries it.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *       - { name: status, in: query, schema: { type: string, enum: [pending, processed, failed] } }
 *       - { name: from, in: query, schema: { type: string, format: date } }
 *       - { name: to, in: query, schema: { type: string, format: date } }
 *     responses:
 *       200:
 *         description: Refunds
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/PaymentHistoryItem' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/refunds', client, v.myRefunds, validate, ctrl.myRefunds);

/**
 * @swagger
 * /payments/{id}/receipt:
 *   get:
 *     tags: [Payments]
 *     summary: Receipt (PDF) for a payment or refund
 *     description: |
 *       Advance receipt (number `<booking code>-A`) once paid, or refund receipt (`<booking code>-R1`, `-R2`…) once the
 *       refund is sent. Staff can download any client's receipt. 409 INVALID_STATUS for a failed payment / refund.
 *     x-roles: [customer, admin, support, finance]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: PDF
 *         content:
 *           application/pdf: { schema: { type: string, format: binary } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
receipts.get('/:id/receipt', [authenticate, authorize('customer', 'admin', 'support', 'finance')], v.byId, validate, ctrl.receipt);

/**
 * @swagger
 * /partners/me/transactions:
 *   get:
 *     tags: [Partners]
 *     summary: My money per booking
 *     description: |
 *       Every booking with a paid advance, latest shoot first. Per booking: `total`, `advance` (collected by Art Crew),
 *       `refund_amount`, `commission`, `net_payable` (Art Crew pays you: advance − refunds − commission), `balance`
 *       (you collect from the client) and `your_total` (balance + net_payable; 0 when cancelled).
 *       `payout_status`: `upcoming` (shoot not done yet), `due` (completed, not paid out), `paid` (see `payout`),
 *       `none` (cancelled, nothing owed). `from` / `to` filter on the first shoot day.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *       - { name: payout_status, in: query, schema: { type: string, enum: [upcoming, due, paid, none] } }
 *       - { name: from, in: query, schema: { type: string, format: date } }
 *       - { name: to, in: query, schema: { type: string, format: date } }
 *     responses:
 *       200:
 *         description: Transactions
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/PartnerTransaction' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
partner.get('/transactions', owner, v.transactions, validate, ctrl.transactions);

/**
 * @swagger
 * /partners/me/earnings/summary:
 *   get:
 *     tags: [Partners]
 *     summary: Earnings dashboard
 *     description: |
 *       Money **earned** from completed shoots (by completion month, IST): `this_month`, `all_time`, plus `due_now`
 *       (Art Crew owes you), `upcoming` (paid bookings not shot yet), `paid_out` with the `last_payout`, and `monthly`
 *       for the last 12 months (zero-filled, for a chart). GET /partners/me/earnings?month= stays as is: bookings
 *       received in a month.
 *     x-roles: [vendor_owner]
 *     responses:
 *       200:
 *         description: Earnings
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/EarningsSummary' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
partner.get('/earnings/summary', owner, ctrl.earningsSummary);

/**
 * @swagger
 * /partners/me/statements:
 *   get:
 *     tags: [Partners]
 *     summary: Monthly statement (PDF, Excel or JSON)
 *     description: |
 *       For `month` (YYYY-MM, IST; not in the future): bookings completed in the month with the full money breakdown,
 *       payouts received in the month, totals and what Art Crew still owed at month end. `format`: `pdf` (default),
 *       `xlsx` (sheets Summary / Bookings / Payouts) or `json` (same data, for an in-app screen). Files download as
 *       attachments; send the auth header.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - { name: month, in: query, required: true, schema: { type: string, example: '2026-12' } }
 *       - { name: format, in: query, schema: { type: string, enum: [pdf, xlsx, json], default: pdf } }
 *     responses:
 *       200:
 *         description: Statement
 *         content:
 *           application/pdf: { schema: { type: string, format: binary } }
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet: { schema: { type: string, format: binary } }
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PartnerStatement' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
partner.get('/statements', owner, v.statement, validate, ctrl.statement);

module.exports = { me, receipts, partner };
