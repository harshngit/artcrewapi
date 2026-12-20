// Review replies and reports. Mounted at /reviews and /partners/me (GET /partners/me/reviews).
const express = require('express');
const ctrl = require('../controllers/review.controller');
const v = require('../validations/review.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

const owner = [authenticate, authorize('vendor_owner')];

const reviews = express.Router();
const partnerMe = express.Router();

/**
 * @swagger
 * /reviews/{id}/reply:
 *   post:
 *     tags: [Partners]
 *     summary: Reply to a review of you
 *     description: |
 *       One public reply per review, shown under it on your profile. Phone numbers, emails and UPI IDs are hidden.
 *       The client gets a push (`review_reply`). Edit within 7 days with PATCH; delete any time.
 *       409 ALREADY_REPLIED when you already replied.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [text], properties: { text: { type: string, minLength: 2, maxLength: 1000 } } }
 *           example: { text: 'Thank you Harpreet! It was a joy to shoot your wedding.' }
 *     responses:
 *       201:
 *         description: Reply posted
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ReviewReplyResult' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Partners]
 *     summary: Edit your reply
 *     description: Within 7 days of replying (409 EDIT_WINDOW_CLOSED after that; delete and reply again instead).
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [text], properties: { text: { type: string, minLength: 2, maxLength: 1000 } } }
 *     responses:
 *       200:
 *         description: Reply updated
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ReviewReplyResult' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Partners]
 *     summary: Delete your reply
 *     description: The review shows without a reply; you can reply again.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Reply deleted
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ReviewReplyResult' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
reviews.post('/:id/reply', owner, v.reply, validate, ctrl.reply);
reviews.patch('/:id/reply', owner, v.reply, validate, ctrl.editReply);
reviews.delete('/:id/reply', owner, v.byId, validate, ctrl.deleteReply);

/**
 * @swagger
 * /reviews/{id}/report:
 *   post:
 *     tags: [Discovery]
 *     summary: Report a review
 *     description: |
 *       Flags a review for the Art Crew team: `fake`, `abusive`, `spam`, `personal_info` or `other` (note required).
 *       Partners can report reviews of themselves; clients can report any visible review except their own
 *       (409 OWN_REVIEW). Once per review (409 ALREADY_REPORTED). The review stays visible until staff decide.
 *     x-roles: [customer, vendor_owner, vendor_member]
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
 *               reason: { type: string, enum: [fake, abusive, spam, personal_info, other] }
 *               note: { type: string, maxLength: 500 }
 *           example: { reason: fake, note: 'This person never booked with us.' }
 *     responses:
 *       201:
 *         description: Reported
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Thanks, our team will look at this review', data: { review_id: '…', reported: true } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
reviews.post('/:id/report', [authenticate, authorize('customer', 'vendor_owner', 'vendor_member')], v.report, validate, ctrl.report);

/**
 * @swagger
 * /partners/me/reviews:
 *   get:
 *     tags: [Partners]
 *     summary: Reviews of me
 *     description: Your visible reviews, newest first, with your reply. `replied=false` lists the ones still waiting for a reply.
 *     x-roles: [vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *       - { name: replied, in: query, schema: { type: string, enum: ['true', 'false'] } }
 *     responses:
 *       200:
 *         description: Reviews
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Review' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
partnerMe.get('/reviews', owner, v.mine, validate, ctrl.mine);

module.exports = { reviews, partnerMe };
