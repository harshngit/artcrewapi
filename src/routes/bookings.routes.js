const router = require('express').Router();
const ctrl = require('../controllers/booking.controller');
const commCtrl = require('../controllers/communication.controller');
const adminCtrl = require('../controllers/admin.controller');
const av = require('../validations/admin.validation');
const v = require('../validations/booking.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const client = [authenticate, authorize('customer')];
const partner = [authenticate, authorize('vendor_owner')];
const either = [authenticate, authorize('customer', 'vendor_owner')];

/**
 * @swagger
 * /bookings/quote:
 *   post:
 *     tags: [Bookings]
 *     summary: Price a booking before paying
 *     description: |
 *       Booking-flow price. The server prices everything from the partner's current rates, packages and add-ons
 *       and checks the time is free. Same body as **POST /bookings**; nothing is held.
 *
 *       Total = package price (or the chosen events), or hourly rate × hours, or day rate (× days); plus add-ons.
 *       Advance = ceil(30% of total), paid in the app. Balance = the rest, paid to the partner directly.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/BookingInput' }
 *           examples:
 *             studio: { summary: 'Studio, 3 hours', value: { partner_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', dates: ['2027-02-14'], start_hour: 11, hours: 3, addon_ids: [] } }
 *             package: { summary: 'Freelancer package, two events', value: { partner_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', dates: ['2027-02-13', '2027-02-14'], package_id: '5d7e9f10-2a3b-4c5d-8e9f-0a1b2c3d4e5f', part_ids: ['6e8f0a21-3b4c-4d5e-9f0a-1b2c3d4e5f60'] } }
 *     responses:
 *       200:
 *         description: Price
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Quote' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: NOT_AVAILABLE (not a working day / blocked) or SLOT_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: '2027-02-14 is already booked', code: SLOT_TAKEN }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/quote', v.bookingInput, validate, ctrl.quote);

/**
 * @swagger
 * /bookings:
 *   post:
 *     tags: [Bookings]
 *     summary: Hold the slot and start paying the advance
 *     description: |
 *       Re-prices and re-checks everything, **holds the time for 10 minutes** (status `held`) and creates a payment order.
 *       Then pay with the returned `payment`:
 *       - `gateway: razorpay` → open Razorpay Checkout (key_id, order_id, amount_paise…), then send its result to
 *         **POST /payments/verify**.
 *       - `gateway: mock` (test mode, no keys yet) → **POST /payments/mock/pay** with `order_id`.
 *
 *       Once paid the booking is `pending` and the partner has 24 hours to accept; otherwise it is auto-declined and
 *       refunded. Not paid in 10 minutes → the hold expires and the time is freed.
 *       Two clients can never hold the same time: the second gets `409 SLOT_TAKEN`.
 *     x-roles: [customer]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/BookingInput' }
 *           example: { partner_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', dates: ['2027-02-14'], package_id: '5d7e9f10-2a3b-4c5d-8e9f-0a1b2c3d4e5f', addon_ids: [], shoot_type: Birthday, location: 'Model Town, Ludhiana', notes: 'Cake cutting at 7 pm' }
 *     responses:
 *       201:
 *         description: Held; pay the advance next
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
 *                         booking: { $ref: '#/components/schemas/Booking' }
 *                         payment: { $ref: '#/components/schemas/Checkout' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403:
 *         description: Not a client account, or PHONE_NOT_VERIFIED (only when SMS verification is on)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Verify your phone number before booking', code: PHONE_NOT_VERIFIED }
 *       409:
 *         description: SLOT_TAKEN or NOT_AVAILABLE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'That time was just booked by someone else. Pick another slot.', code: SLOT_TAKEN }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       502:
 *         description: PAYMENT_GATEWAY_ERROR (Razorpay could not create the order; the hold is released)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Payment gateway error: Bad request', code: PAYMENT_GATEWAY_ERROR }
 *       503:
 *         description: PAYMENTS_NOT_CONFIGURED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Online payments are not available yet', code: PAYMENTS_NOT_CONFIGURED }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   get:
 *     tags: [Bookings]
 *     summary: My bookings (client or partner)
 *     description: |
 *       Client: own bookings (expired holds left out). Partner: bookings of my profile once paid.
 *       `scope`: `upcoming` (sorted by date), `past` (newest first), `requests` (partner: waiting for accept / decline),
 *       `all` (default, newest first). `from` / `to` narrow to shoot dates (calendar month view).
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - { name: scope, in: query, schema: { type: string, enum: [upcoming, past, requests, all], default: all } }
 *       - $ref: '#/components/parameters/FromParam'
 *       - $ref: '#/components/parameters/ToParam'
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
router.post('/', client, v.bookingInput, validate, ctrl.create);
router.get('/', either, v.list, validate, ctrl.list);

/**
 * @swagger
 * /bookings/{id}:
 *   get:
 *     tags: [Bookings]
 *     summary: Booking detail
 *     description: Everything the booking-detail screen needs, plus `actions` (which buttons to show) and `payments`.
 *     x-roles: [customer, vendor_owner]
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
router.get('/:id', either, v.byId, validate, ctrl.getOne);

/**
 * @swagger
 * /bookings/{id}/accept:
 *   post:
 *     tags: [Bookings]
 *     summary: Accept a request (partner)
 *     description: '`pending` → `confirmed`. Only while the request is pending (24 hours after payment).'
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Confirmed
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
 *         description: INVALID_STATUS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Only new requests can be accepted', code: INVALID_STATUS }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/accept', partner, v.byId, validate, ctrl.accept);

/**
 * @swagger
 * /bookings/{id}/decline:
 *   post:
 *     tags: [Bookings]
 *     summary: Decline a request (partner)
 *     description: '`pending` → `cancelled`; the client gets the full advance back. The time is freed.'
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason: { type: string, maxLength: 300, example: 'Already booked offline that day' }
 *     responses:
 *       200:
 *         description: Declined and refunded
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
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/decline', partner, v.withReason, validate, ctrl.decline);

/**
 * @swagger
 * /bookings/{id}/cancel:
 *   post:
 *     tags: [Bookings]
 *     summary: Cancel a booking (client or partner)
 *     description: |
 *       - **Client**, `held` (not paid yet) → released, nothing to refund.
 *       - **Client**, `pending` → full refund.
 *       - **Client**, `confirmed` → refund by policy: 100% if 7+ days before the shoot, 50% if 48 hours to 7 days,
 *         nothing within 48 hours. The booking's `cancel_preview` shows the amount before cancelling.
 *       - **Partner**, `confirmed` → full refund to the client. (A pending request is declined instead.)
 *     x-roles: [customer, vendor_owner]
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
 *         description: Cancelled; `refund_amount` shows what is refunded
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
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/cancel', either, v.withReason, validate, ctrl.cancel);

/**
 * @swagger
 * /bookings/{id}/reschedule:
 *   post:
 *     tags: [Bookings]
 *     summary: Move a booking to other dates / time (client)
 *     description: |
 *       Same duration and price, new free time. Allowed for `pending` and `confirmed` bookings up to 48 hours before the
 *       shoot. Send as many `dates` as the booking has; studios hourly may also send a new `start_hour`.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [dates]
 *             properties:
 *               dates: { type: array, items: { type: string, format: date } }
 *               start_hour: { type: integer, minimum: 0, maximum: 23 }
 *           example: { dates: ['2027-02-21'], start_hour: 12 }
 *     responses:
 *       200:
 *         description: Moved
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
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/reschedule', client, v.reschedule, validate, ctrl.reschedule);

/**
 * @swagger
 * /bookings/{id}/complete:
 *   post:
 *     tags: [Bookings]
 *     summary: Mark the shoot done (partner)
 *     description: '`confirmed` → `completed`, on or after the first shoot date. The client can then review.'
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Completed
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
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/complete', partner, v.byId, validate, ctrl.complete);

/**
 * @swagger
 * /bookings/{id}/review:
 *   post:
 *     tags: [Bookings]
 *     summary: Review a completed booking (client)
 *     description: Once per booking. Updates the partner's rating and review count; shows on their profile.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [rating]
 *             properties:
 *               rating: { type: integer, minimum: 1, maximum: 5 }
 *               text: { type: string, maxLength: 1000 }
 *           example: { rating: 5, text: 'Lovely candid shots, delivered on time.' }
 *     responses:
 *       201:
 *         description: Reviewed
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
 *         description: ALREADY_REVIEWED or INVALID_STATUS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'You have already reviewed this booking', code: ALREADY_REVIEWED }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/review', client, v.review, validate, ctrl.review);

/**
 * @swagger
 * /bookings/{id}/invoice:
 *   get:
 *     tags: [Bookings]
 *     summary: Invoice / advance receipt (PDF)
 *     description: Available once the advance is paid. The client's copy carries their email and phone; the partner's does not.
 *     x-roles: [customer, vendor_owner]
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
router.get('/:id/invoice', either, v.byId, validate, ctrl.invoice);

/**
 * @swagger
 * /bookings/{id}/thread:
 *   get:
 *     tags: [Chat]
 *     summary: The chat of a booking
 *     description: |
 *       Opens (creating if needed) the booking's chat: use it for the "Chat" button on a booking.
 *       Available once the advance is paid (409 CHAT_NOT_AVAILABLE before). Then use /threads/{id}/… .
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
 *       409:
 *         description: CHAT_NOT_AVAILABLE (not paid yet)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Chat opens once the advance is paid', code: CHAT_NOT_AVAILABLE }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id/thread', either, v.byId, validate, commCtrl.bookingThread);

/**
 * @swagger
 * /bookings/{id}/call:
 *   post:
 *     tags: [Bookings]
 *     summary: Call the other side (masked number)
 *     description: |
 *       Your phone rings first from Art Crew's number; pick up and you're connected to the client / partner.
 *       Neither side sees the other's real number. Upcoming bookings only (`pending`, `confirmed`).
 *       One call per minute per booking (429 CALL_TOO_SOON). Calls are limited to `max_minutes`.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Connecting
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Connecting your call, data: { status: connecting, caller_id: '08047112233', message: 'Your phone will ring in a few seconds. Pick up to be connected.', max_minutes: 30 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: CALL_NOT_AVAILABLE (booking not upcoming, or the other side has no phone)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: PHONE_REQUIRED (add your phone first) or validation
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       429:
 *         description: CALL_TOO_SOON
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       502:
 *         description: CALL_FAILED (the calling provider refused)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       503:
 *         description: CALLS_NOT_CONFIGURED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/call', either, v.byId, validate, commCtrl.call);

/**
 * @swagger
 * /bookings/{id}/disputes:
 *   post:
 *     tags: [Disputes]
 *     summary: Report a problem with a booking
 *     description: |
 *       The client or the partner of a **paid** booking, up to 30 days after the last shoot date.
 *       One open report per booking per side (409 DISPUTE_EXISTS). Support investigates (they can read the chat) and
 *       closes it with a written resolution both sides see, sometimes with a refund. You get a notification at each step.
 *
 *       `category`: `no_show`, `late`, `quality`, `deliverables` (photos late / missing), `payment`, `behaviour`, `other`.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [category, description]
 *             properties:
 *               category: { type: string, enum: [no_show, late, quality, deliverables, payment, behaviour, other] }
 *               description: { type: string, minLength: 20, maxLength: 2000 }
 *           example: { category: late, description: 'The photographer arrived 2 hours late and we missed the haldi ceremony.' }
 *     responses:
 *       201:
 *         description: Raised (status open)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Dispute' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: DISPUTE_EXISTS or DISPUTE_WINDOW_CLOSED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'You already have an open dispute on this booking', code: DISPUTE_EXISTS }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/disputes', either, av.openDispute, validate, adminCtrl.openDispute);

module.exports = router;
