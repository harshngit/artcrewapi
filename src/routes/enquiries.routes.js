// Client side of enquiries: send, list, detail, cancel; compare quotations.
// Mounted at /api/v1 root paths /enquiries and /me (see routes/index.js).
const express = require('express');
const ctrl = require('../controllers/enquiry.controller');
const v = require('../validations/enquiry.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');
const commCtrl = require('../controllers/communication.controller');

const client = [authenticate, authorize('customer')];

// ─────────────────────────── /enquiries ───────────────────────────
const enquiries = express.Router();

/**
 * @swagger
 * /enquiries:
 *   post:
 *     tags: [Enquiries]
 *     summary: Send an enquiry to 1–5 partners
 *     description: |
 *       For shoots that need a custom price (weddings, events, multi-day). Each partner gets their own enquiry
 *       (same `group_id`) and is notified; they reply with a quotation. Book the one you like by accepting it; the
 *       others close automatically once you pay.
 *       - `dates`: 1–10 days, today or later. Studios: add `start_hour` + `hours` if you know them.
 *       - `reference_images`: up to 10 photos from **POST /uploads** with `kind: reference`.
 *       - One open enquiry per partner at a time (409 ENQUIRY_EXISTS); at most 30 a day (429 ENQUIRY_LIMIT).
 *       Your phone number is not shown to partners until you book.
 *     x-roles: [customer]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [partner_ids, shoot_type, dates, details]
 *             properties:
 *               partner_ids: { type: array, minItems: 1, maxItems: 5, items: { type: string, format: uuid } }
 *               shoot_type: { type: string, example: Wedding }
 *               dates: { type: array, items: { type: string, format: date } }
 *               start_hour: { type: integer, minimum: 0, maximum: 23 }
 *               hours: { type: integer, minimum: 1, maximum: 24 }
 *               location: { type: string }
 *               area: { type: string }
 *               guests: { type: integer }
 *               budget_min: { type: integer }
 *               budget_max: { type: integer }
 *               details: { type: string, minLength: 10, maxLength: 2000 }
 *               reference_images: { type: array, maxItems: 10, items: { type: string } }
 *           example: { partner_ids: ['0b6a5f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b'], shoot_type: Wedding, dates: ['2027-02-14', '2027-02-15'], location: 'Hotel Park Plaza, Ludhiana', guests: 400, budget_min: 80000, budget_max: 150000, details: 'Haldi on the 14th, wedding + reception on the 15th. Need candid + traditional, a highlight video and a 40-page album.' }
 *     responses:
 *       201:
 *         description: One enquiry per partner
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Enquiry' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409:
 *         description: ENQUIRY_EXISTS (partner_ids lists which)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: Validation, PARTNER_UNAVAILABLE (partner_ids lists which), FOREIGN_IMAGE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *       429:
 *         description: ENQUIRY_LIMIT
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
enquiries.post('/', client, v.send, validate, ctrl.send);

/**
 * @swagger
 * /enquiries/{id}:
 *   get:
 *     tags: [Enquiries]
 *     summary: One of my enquiries, with its quotations
 *     description: The enquiry, the partner, and every quotation it received (newest first). Open one with GET /quotations/{id}.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Enquiry
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Enquiry' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
enquiries.get('/:id', client, v.byId, validate, ctrl.getMine);

/**
 * @swagger
 * /enquiries/{id}/thread:
 *   get:
 *     tags: [Chat]
 *     summary: Chat before booking (on an enquiry)
 *     description: |
 *       Opens (creating if needed) the chat between the client and the partner about this enquiry, for both sides.
 *       Then use the usual /threads/{id}/… endpoints (messages, photos, read) and the WebSocket; it also shows in
 *       GET /threads with `kind: enquiry`. Phone numbers, emails and UPI IDs are hidden in messages.
 *       `can_send` is false once the enquiry is booked (continue in the booking chat), declined, cancelled, closed
 *       or expired; sending then returns 409 CHAT_CLOSED.
 *     x-roles: [customer, vendor_owner]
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
 *                     data: { $ref: '#/components/schemas/ChatThread' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
enquiries.get('/:id/thread', [authenticate, authorize('customer', 'vendor_owner')], v.byId, validate, commCtrl.enquiryThread);

/**
 * @swagger
 * /enquiries/{id}/cancel:
 *   post:
 *     tags: [Enquiries]
 *     summary: Cancel my enquiry
 *     description: Plans changed. Open or quoted enquiries only; any pending quotation is closed and the partner is told.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason: { type: string, maxLength: 300 }
 *     responses:
 *       200:
 *         description: Cancelled
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Enquiry' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
enquiries.post('/:id/cancel', client, v.cancel, validate, ctrl.cancel);

// ─────────────────────────── /me ───────────────────────────
const me = express.Router();

/**
 * @swagger
 * /me/enquiries:
 *   get:
 *     tags: [Enquiries]
 *     summary: My enquiries
 *     description: |
 *       Latest activity first, each with the partner and its latest `quotation` summary.
 *       `status`: `open` (waiting for a quote), `quoted`, `booked`, `declined` (by the partner), `cancelled` (by you),
 *       `closed` (you booked another partner), `expired` (the date passed).
 *     x-roles: [customer]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [open, quoted, booked, declined, cancelled, closed, expired] } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Enquiries
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Enquiry' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/enquiries', client, v.list, validate, ctrl.listMine);

/**
 * @swagger
 * /me/quotations/compare:
 *   get:
 *     tags: [Quotations]
 *     summary: Compare 2–4 of my quotations
 *     description: Side by side, in the order of `ids`. Partner rating, line items, totals, advance, validity.
 *     x-roles: [customer]
 *     parameters:
 *       - { name: ids, in: query, required: true, description: 'Comma-separated quotation ids', schema: { type: string } }
 *     responses:
 *       200:
 *         description: Quotations
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/quotations/compare', client, v.compare, validate, ctrl.compare);

module.exports = { enquiries, me };
