// Support tickets. Mounted at /tickets, /me (GET /me/tickets) and /admin/tickets.
const express = require('express');
const ctrl = require('../controllers/ticket.controller');
const v = require('../validations/ticket.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const appUser = [authenticate, authorize('customer', 'vendor_owner', 'vendor_member')];
const staff = [authenticate, authorize('admin', 'support')];

const tickets = express.Router();
const me = express.Router();
const admin = express.Router();

/**
 * @swagger
 * /tickets/uploads:
 *   post:
 *     tags: [Support]
 *     summary: Upload URLs for screenshots / PDFs
 *     description: |
 *       Up to 5 files (JPEG, PNG, WebP, HEIC or PDF, up to 10 MB). PUT each file to `upload_url` (no auth header), then
 *       send the `key`s as `attachments` when raising the ticket or replying. Private: tickets/{your_id}/{date}/{uuid}.
 *       Staff use the same endpoint for their attachments.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [files]
 *             properties:
 *               files: { type: array, items: { type: object, properties: { content_type: { type: string }, size_bytes: { type: integer } } } }
 *           example: { files: [{ content_type: image/png, size_bytes: 240000 }] }
 *     responses:
 *       201:
 *         description: One ticket per file
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/KycUploadTicket' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
tickets.post(
  '/uploads',
  [authenticate, authorize('customer', 'vendor_owner', 'vendor_member', 'admin', 'support')],
  v.uploads,
  validate,
  ctrl.uploads
);

/**
 * @swagger
 * /tickets:
 *   post:
 *     tags: [Support]
 *     summary: Raise a support ticket
 *     description: |
 *       For any problem: `booking`, `payment`, `refund`, `account`, `partner_onboarding`, `app_bug`, `other`.
 *       Link one of your bookings with `booking_id` for context. Payment / refund problems and bookings in the next 2
 *       days get high priority. At most 5 open tickets at a time (409 TOO_MANY_OPEN).
 *       For a ruling or refund on a booking (no-show, quality), raise a **dispute** instead (POST /bookings/{id}/disputes).
 *     x-roles: [customer, vendor_owner, vendor_member]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [category, subject, description]
 *             properties:
 *               category: { type: string, enum: [booking, payment, refund, account, partner_onboarding, app_bug, other] }
 *               subject: { type: string, minLength: 5, maxLength: 150 }
 *               description: { type: string, minLength: 10, maxLength: 4000 }
 *               booking_id: { type: string, format: uuid }
 *               attachments: { type: array, items: { type: string }, maxItems: 5 }
 *           example: { category: payment, subject: 'Money deducted but booking shows unpaid', description: 'I paid ₹6,000 by UPI at 4:10 pm, the amount left my account but the booking still says pay now.', booking_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', attachments: ['tickets/…/2026-12-20/….png'] }
 *     responses:
 *       201:
 *         description: Ticket with its first message
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Ticket' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409:
 *         description: TOO_MANY_OPEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422:
 *         description: Validation or INVALID_ATTACHMENTS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ValidationErrorResponse' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
tickets.post('/', appUser, v.create, validate, ctrl.create);

/**
 * @swagger
 * /tickets/{id}:
 *   get:
 *     tags: [Support]
 *     summary: One of my tickets with the conversation
 *     description: Messages oldest first (support replies and system events; internal staff notes are hidden). Attachment links last 1 hour. Opening it marks replies as read.
 *     x-roles: [customer, vendor_owner, vendor_member]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Ticket
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Ticket' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
tickets.get('/:id', appUser, v.byId, validate, ctrl.getMine);

/**
 * @swagger
 * /tickets/{id}/messages:
 *   post:
 *     tags: [Support]
 *     summary: Reply on my ticket
 *     description: A message and / or attachments. Replying on a solved ticket reopens it. Closed tickets need POST …/reopen.
 *     x-roles: [customer, vendor_owner, vendor_member]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               body: { type: string, maxLength: 4000 }
 *               attachments: { type: array, items: { type: string } }
 *           example: { body: 'Here is the UPI transaction screenshot.', attachments: ['tickets/…/2026-12-20/….jpg'] }
 *     responses:
 *       201:
 *         description: Ticket
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (closed)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
tickets.post('/:id/messages', appUser, v.reply, validate, ctrl.reply);

/**
 * @swagger
 * /tickets/{id}/close:
 *   post:
 *     tags: [Support]
 *     summary: Close my ticket (solved)
 *     description: The user confirms the issue is solved.
 *     x-roles: [customer, vendor_owner, vendor_member]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Ticket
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
tickets.post('/:id/close', appUser, v.byId, validate, ctrl.close);

/**
 * @swagger
 * /tickets/{id}/reopen:
 *   post:
 *     tags: [Support]
 *     summary: Reopen a solved / closed ticket
 *     description: Within 7 days of being solved or closed (`can_reopen`). After that, raise a new ticket.
 *     x-roles: [customer, vendor_owner, vendor_member]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason: { type: string, maxLength: 1000 }
 *     responses:
 *       200:
 *         description: Ticket (open)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (not solved, or more than 7 days ago)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
tickets.post('/:id/reopen', appUser, v.reopen, validate, ctrl.reopen);

/**
 * @swagger
 * /tickets/{id}/feedback:
 *   post:
 *     tags: [Support]
 *     summary: Rate the support (1–5)
 *     description: Once, after the ticket is solved or closed (`can_rate`).
 *     x-roles: [customer, vendor_owner, vendor_member]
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
 *               comment: { type: string, maxLength: 500 }
 *           example: { rating: 5, comment: 'Quick help, thanks!' }
 *     responses:
 *       200:
 *         description: Ticket
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS or ALREADY_RATED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
tickets.post('/:id/feedback', appUser, v.rate, validate, ctrl.rate);

/**
 * @swagger
 * /me/tickets:
 *   get:
 *     tags: [Support]
 *     summary: My tickets
 *     description: Latest activity first. `unread` = support replied and you have not opened it yet (show a dot).
 *     x-roles: [customer, vendor_owner, vendor_member]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [open, in_progress, waiting_on_user, resolved, closed] } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Tickets
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Ticket' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/tickets', appUser, v.list, validate, ctrl.listMine);

// ─────────────────────────── Staff ───────────────────────────

/**
 * @swagger
 * /admin/tickets:
 *   get:
 *     tags: [Admin · Support]
 *     summary: Support queue
 *     description: |
 *       Open work first: overdue (first reply late), then by priority and deadline. `status=active` = everything not
 *       solved / closed. `assigned`: `me`, `unassigned` or a staff id. `awaiting_staff` = the user replied last.
 *       `q` matches ticket code, subject, user name or phone.
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [active, open, in_progress, waiting_on_user, resolved, closed] } }
 *       - { name: priority, in: query, schema: { type: string, enum: [low, normal, high, urgent] } }
 *       - { name: category, in: query, schema: { type: string, enum: [booking, payment, refund, account, partner_onboarding, app_bug, other] } }
 *       - { name: assigned, in: query, schema: { type: string }, example: me }
 *       - { name: overdue, in: query, schema: { type: string, enum: ['true', 'false'] } }
 *       - { name: q, in: query, schema: { type: string } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Tickets
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminTicket' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
admin.get('/', staff, v.adminList, validate, ctrl.adminList);

/**
 * @swagger
 * /admin/tickets/stats:
 *   get:
 *     tags: [Admin · Support]
 *     summary: Support numbers
 *     description: Counts by status, unassigned, overdue (first reply late), solved in 30 days, average first-response time (30 days), average rating (90 days), open by category.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: Stats
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Ticket stats fetched, data: { open: 12, in_progress: 4, waiting_on_user: 7, unassigned: 3, overdue: 2, resolved_30d: 140, avg_first_response_minutes: 95, avg_rating: 4.6, open_by_category: [{ category: payment, open: 6 }] } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
admin.get('/stats', staff, ctrl.stats);

/**
 * @swagger
 * /admin/tickets/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Admin · Support]
 *     summary: Ticket with the full conversation
 *     description: Includes internal notes (`internal true`) and system events, the user's contact and the linked booking.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: Ticket
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminTicket' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Admin · Support]
 *     summary: Assign, prioritise, change status
 *     description: |
 *       `assigned_to` (staff id, null = unassign; the assignee is notified), `priority` (resets the first-reply deadline
 *       if not answered yet), `status`. Resolving notifies the user; it auto-closes after 7 days without a reply.
 *       Every change is logged in the conversation as an internal system event.
 *     x-roles: [admin, support]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status: { type: string, enum: [open, in_progress, waiting_on_user, resolved, closed] }
 *               priority: { type: string, enum: [low, normal, high, urgent] }
 *               assigned_to: { type: string, format: uuid, nullable: true }
 *           examples:
 *             take: { summary: Take it, value: { status: in_progress, assigned_to: '<your user id>' } }
 *             solve: { summary: Solve, value: { status: resolved } }
 *     responses:
 *       200:
 *         description: Ticket
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (closed tickets are reopened by the user)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
admin.get('/:id', staff, v.byId, validate, ctrl.adminGet);
admin.patch('/:id', staff, v.adminUpdate, validate, ctrl.adminUpdate);

/**
 * @swagger
 * /admin/tickets/{id}/messages:
 *   post:
 *     tags: [Admin · Support]
 *     summary: Reply to the user, or add an internal note
 *     description: |
 *       `internal: true` = a note only staff see. A public reply notifies the user, counts as the first response (SLA),
 *       sets the ticket to waiting_on_user and assigns it to you if nobody has it. Attachments: keys from POST /tickets/uploads.
 *     x-roles: [admin, support]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               body: { type: string, maxLength: 4000 }
 *               attachments: { type: array, items: { type: string } }
 *               internal: { type: boolean, default: false }
 *           examples:
 *             reply: { summary: Reply, value: { body: 'We checked with Razorpay: the payment is captured and your booking is now confirmed.' } }
 *             note: { summary: Internal note, value: { body: 'Razorpay pay_Nx… captured at 16:11, webhook was late.', internal: true } }
 *     responses:
 *       201:
 *         description: Ticket
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: INVALID_STATUS (closed)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
admin.post('/:id/messages', staff, v.staffMessage, validate, ctrl.staffMessage);

module.exports = { tickets, me, admin };
