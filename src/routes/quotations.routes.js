const router = require('express').Router();
const ctrl = require('../controllers/enquiry.controller');
const v = require('../validations/enquiry.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const partner = [authenticate, authorize('vendor_owner')];
const client = [authenticate, authorize('customer')];
const anyone = [authenticate, authorize('customer', 'vendor_owner', 'admin', 'support', 'finance')];

/**
 * @swagger
 * /quotations:
 *   post:
 *     tags: [Quotations]
 *     summary: Send a quotation for an enquiry
 *     description: |
 *       Free line items (`quantity` × `unit_price`, whole ₹), an optional `discount`, the `advance_percent` the client
 *       pays on Art Crew (default 30; at least the commission %), and `valid_until` (default 7 days, at most 60).
 *       `dates` default to the enquiry's; studios need `start_hour` + `hours` (or `full_day: true`).
 *       The dates must be free in your calendar (409 NOT_AVAILABLE / SLOT_TAKEN otherwise).
 *       One active quotation per enquiry: revise it with PATCH (409 QUOTATION_EXISTS).
 *       When the client accepts and pays, the booking is **confirmed at once**: no accept step for you.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/QuotationInput' }
 *           example:
 *             enquiry_id: '3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f'
 *             title: 'Wedding: Haldi + Wedding + Reception'
 *             items:
 *               - { name: 'Candid + traditional photography (2 days)', quantity: 2, unit_price: 35000 }
 *               - { name: 'Highlight video (4–5 min)', unit_price: 25000 }
 *               - { name: '40-page album', unit_price: 15000 }
 *             discount: 10000
 *             advance_percent: 30
 *             valid_until: '2026-12-31'
 *             terms: 'Raw photos within 7 days, edited album within 45 days.'
 *     responses:
 *       201:
 *         description: Sent (the client is notified)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Quotation' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: QUOTATION_EXISTS, INVALID_STATUS (enquiry closed), NOT_AVAILABLE / SLOT_TAKEN (dates not free)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/', partner, v.createQuote, validate, ctrl.createQuote);

/**
 * @swagger
 * /quotations/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Quotations]
 *     summary: One quotation with its revision history
 *     description: |
 *       For the client, the partner, or staff. `status`: `sent`, `accepted`, `rejected`, `withdrawn`, `expired`
 *       (past `valid_until`). `can_accept` tells the client app whether to show **Accept**. `revisions` lists earlier
 *       versions (newest first).
 *     x-roles: [customer, vendor_owner, admin, support, finance]
 *     responses:
 *       200:
 *         description: Quotation
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Quotation' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Quotations]
 *     summary: Revise a quotation (negotiation)
 *     description: |
 *       Send only what changes (same fields as POST, without enquiry_id). The previous version is kept in `revisions`,
 *       `revision` goes up and the client is notified. Only while `sent`; an expired one can be renewed with a new
 *       `valid_until`.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/QuotationInput' }
 *           example: { discount: 15000, valid_until: '2027-01-07' }
 *     responses:
 *       200:
 *         description: Revised
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Quotation' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', anyone, v.byId, validate, ctrl.getQuote);
router.patch('/:id', partner, v.reviseQuote, validate, ctrl.reviseQuote);

/**
 * @swagger
 * /quotations/{id}/withdraw:
 *   post:
 *     tags: [Quotations]
 *     summary: Withdraw my quotation
 *     description: Only while `sent`. The enquiry goes back to `open`, so you can send a new one.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Withdrawn
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/withdraw', partner, v.byId, validate, ctrl.withdrawQuote);

/**
 * @swagger
 * /quotations/{id}/accept:
 *   post:
 *     tags: [Quotations]
 *     summary: Accept a quotation and pay the advance
 *     description: |
 *       Same as **POST /bookings**: holds the dates for 10 minutes and returns `booking` + `payment` (open Razorpay
 *       Checkout, then **POST /payments/verify**). Once paid, the booking is **confirmed** straight away and your
 *       other enquiries from the same request close. If you don't pay in time you can accept again while the
 *       quotation is valid. Needs a verified phone (403 PHONE_NOT_VERIFIED).
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       201:
 *         description: '{ quotation, booking, payment }'
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: PHONE_NOT_VERIFIED, or not a client
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: QUOTATION_EXPIRED, INVALID_STATUS, NOT_AVAILABLE / SLOT_TAKEN (the partner got booked meanwhile)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       503:
 *         description: PAYMENTS_DISABLED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/accept', client, v.byId, validate, ctrl.acceptQuote);

/**
 * @swagger
 * /quotations/{id}/reject:
 *   post:
 *     tags: [Quotations]
 *     summary: Decline a quotation
 *     description: The partner sees `reason` and may send a better one (the enquiry goes back to `open`).
 *     x-roles: [customer]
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
 *               reason: { type: string, maxLength: 300 }
 *           example: { reason: 'Over our budget, can you do it for ₹1,00,000?' }
 *     responses:
 *       200:
 *         description: Declined
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/reject', client, v.rejectQuote, validate, ctrl.rejectQuote);

/**
 * @swagger
 * /quotations/{id}/pdf:
 *   get:
 *     tags: [Quotations]
 *     summary: Quotation as PDF
 *     description: For the client, the partner or staff. Share or print.
 *     x-roles: [customer, vendor_owner, admin, support, finance]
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
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id/pdf', anyone, v.byId, validate, ctrl.quotePdf);

module.exports = router;
