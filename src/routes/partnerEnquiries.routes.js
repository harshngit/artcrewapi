// Partner side of enquiries (CRM inbox) and the customer list. Mounted at /partners/me.
const router = require('express').Router();
const ctrl = require('../controllers/enquiry.controller');
const v = require('../validations/enquiry.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(['/enquiries', '/customers'], authenticate, authorize('vendor_owner'));

/**
 * @swagger
 * /partners/me/enquiries:
 *   get:
 *     tags: [Enquiries]
 *     summary: My enquiry inbox (CRM)
 *     description: |
 *       Latest activity first. Filter by `status` (open, quoted, booked, declined, cancelled, closed, expired) or by your
 *       private `crm_status` (new, contacted, follow_up, converted, lost); `q` searches code, client name, shoot type.
 *       The client's phone number is never shown: reach them through chat or a masked call.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [open, quoted, booked, declined, cancelled, closed, expired] } }
 *       - { name: crm_status, in: query, schema: { type: string, enum: [new, contacted, follow_up, converted, lost] } }
 *       - { name: q, in: query, schema: { type: string } }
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
 *                     data: { type: array, items: { $ref: '#/components/schemas/PartnerEnquiry' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/enquiries', v.inbox, validate, ctrl.inbox);

/**
 * @swagger
 * /partners/me/enquiries/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Enquiries]
 *     summary: One enquiry with my notes, follow-ups and quotations
 *     description: Send a quotation with **POST /quotations**.
 *     x-roles: [vendor_owner]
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
 *                     data: { $ref: '#/components/schemas/PartnerEnquiry' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Enquiries]
 *     summary: Set my CRM status
 *     description: Private to you. Sending a quotation sets `contacted`, scheduling a follow-up sets `follow_up`, a paid booking sets `converted`.
 *     x-roles: [vendor_owner]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [crm_status]
 *             properties:
 *               crm_status: { type: string, enum: [new, contacted, follow_up, converted, lost] }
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
 *                     data: { $ref: '#/components/schemas/PartnerEnquiry' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/enquiries/:id', v.byId, validate, ctrl.partnerGet);
router.patch('/enquiries/:id', v.crm, validate, ctrl.setCrm);

/**
 * @swagger
 * /partners/me/enquiries/{id}/notes:
 *   post:
 *     tags: [Enquiries]
 *     summary: Add a private note
 *     description: Only you see your notes (the client never does).
 *     x-roles: [vendor_owner]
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
 *     responses:
 *       201:
 *         description: Enquiry with notes
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/enquiries/:id/notes', v.note, validate, ctrl.addNote);

/**
 * @swagger
 * /partners/me/enquiries/{id}/followups:
 *   post:
 *     tags: [Enquiries]
 *     summary: Schedule a follow-up reminder
 *     description: You get a notification (push + bell) at `due_at`. Mark it done with POST …/followups/{followupId}/done.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [due_at]
 *             properties:
 *               due_at: { type: string, format: date-time, example: '2026-12-20T10:00:00+05:30' }
 *               note: { type: string, maxLength: 300 }
 *     responses:
 *       201:
 *         description: Enquiry with follow-ups
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/enquiries/:id/followups', v.followup, validate, ctrl.addFollowup);

/**
 * @swagger
 * /partners/me/enquiries/{id}/followups/{followupId}/done:
 *   post:
 *     tags: [Enquiries]
 *     summary: Mark a follow-up done
 *     description: Stops its reminder if it has not gone out yet.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - { name: followupId, in: path, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: Enquiry with follow-ups
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/enquiries/:id/followups/:followupId/done', v.followupDone, validate, ctrl.followupDone);

/**
 * @swagger
 * /partners/me/enquiries/{id}/decline:
 *   post:
 *     tags: [Enquiries]
 *     summary: Decline an enquiry
 *     description: You can't take it (e.g. already booked that day). The client sees `reason`; any sent quotation is withdrawn.
 *     x-roles: [vendor_owner]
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
 *           example: { reason: 'Already booked on the 15th, sorry!' }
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
router.post('/enquiries/:id/decline', v.decline, validate, ctrl.decline);

/**
 * @swagger
 * /partners/me/customers:
 *   get:
 *     tags: [Enquiries]
 *     summary: My customers
 *     description: |
 *       Everyone who sent you an enquiry or booked you, latest first: enquiries, paid bookings, completed shoots and
 *       `repeat_customer` (more than one booking). Phone numbers are never shown (use chat or a masked call).
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - { name: q, in: query, description: Name contains, schema: { type: string } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Customers
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Customers fetched, data: [{ id: '…', name: 'Simran Kaur', avatar: null, enquiries: 2, bookings: 2, completed: 1, repeat_customer: true, last_activity_at: '…' }], meta: { page: 1, limit: 20, total: 1, total_pages: 1 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/customers', v.customers, validate, ctrl.customers);

module.exports = router;
