// Shortlists. Mounted at /me (GET/POST /me/shortlists…) and /public/shortlists (family view by share code, no account).
const express = require('express');
const ctrl = require('../controllers/shortlist.controller');
const v = require('../validations/shortlist.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');
const { publicWriteLimiter: voteLimiter } = require('../middleware/rateLimit.middleware');

const client = [authenticate, authorize('customer')];

const me = express.Router();
const publicShortlists = express.Router();

/**
 * @swagger
 * /me/shortlists:
 *   get:
 *     tags: [Me]
 *     summary: My shortlists
 *     description: Most recently changed first, each with `partner_count`, up to 3 `preview_avatars` and `share` (null when not shared).
 *     x-roles: [customer]
 *     responses:
 *       200:
 *         description: Shortlists
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Shortlist' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Me]
 *     summary: Create a shortlist
 *     description: Up to 20 lists (409 LIMIT_REACHED). `event_date` and `category` (a category slug or any label) are optional.
 *     x-roles: [customer]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string, maxLength: 80 }
 *               event_date: { type: string, format: date }
 *               category: { type: string, maxLength: 60 }
 *           example: { name: 'Wedding photographers', event_date: '2027-02-14', category: wedding }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ShortlistDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/shortlists', client, ctrl.list);
me.post('/shortlists', client, v.create, validate, ctrl.create);

/**
 * @swagger
 * /me/shortlists/{id}:
 *   get:
 *     tags: [Me]
 *     summary: One shortlist with its partners and family votes
 *     description: |
 *       Partners newest first: the partner card, your `note`, and `votes` (`up`, `down`, `list` of name / vote /
 *       comment). Partners who are not live right now are left out until they are back.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Shortlist
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ShortlistDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Me]
 *     summary: Rename / change the date or category
 *     x-roles: [customer]
 *     description: Send any of `name`, `event_date`, `category` (null clears the date / category).
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, maxLength: 80 }
 *               event_date: { type: string, format: date, nullable: true }
 *               category: { type: string, nullable: true }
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
 *                     data: { $ref: '#/components/schemas/ShortlistDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Me]
 *     summary: Delete a shortlist
 *     description: Deletes the list, its notes and the family votes; the share link stops working.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.get('/shortlists/:id', client, v.byId, validate, ctrl.get);
me.patch('/shortlists/:id', client, v.update, validate, ctrl.update);
me.delete('/shortlists/:id', client, v.byId, validate, ctrl.remove);

/**
 * @swagger
 * /me/shortlists/{id}/partners/{partnerId}:
 *   put:
 *     tags: [Me]
 *     summary: Add a partner (or change its note)
 *     description: Idempotent. Only live partners (404 otherwise). Up to 50 per list (409 LIMIT_REACHED). Leave out `note` to keep the current one.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - { name: partnerId, in: path, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, properties: { note: { type: string, maxLength: 300, nullable: true } } }
 *           example: { note: 'Loved their candid style, check price for 2 days' }
 *     responses:
 *       200:
 *         description: The updated shortlist
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ShortlistDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Me]
 *     summary: Remove a partner from the shortlist
 *     description: Idempotent. Their family votes go too.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *       - { name: partnerId, in: path, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200:
 *         description: The updated shortlist
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/ShortlistDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.put('/shortlists/:id/partners/:partnerId', client, v.putPartner, validate, ctrl.putPartner);
me.delete('/shortlists/:id/partners/:partnerId', client, v.removePartner, validate, ctrl.removePartner);

/**
 * @swagger
 * /me/shortlists/{id}/share:
 *   post:
 *     tags: [Me]
 *     summary: Share with family (get the link)
 *     description: |
 *       Returns `{ code, url, web_path, shared_at }`. Calling again returns the same link. Anyone with the link can view
 *       the list and vote 👍 / 👎 without an account (GET /public/shortlists/{code}). Share `url` through WhatsApp etc.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Share link
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Share link ready', data: { code: 'k7Hq2mPx9a', url: 'https://api.tangoproduction.in/api/v1/public/shortlists/k7Hq2mPx9a', web_path: '/s/k7Hq2mPx9a', shared_at: '2026-12-21T10:00:00.000Z' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Me]
 *     summary: Stop sharing
 *     description: The link stops working at once. Votes already given stay. Sharing again creates a new link.
 *     x-roles: [customer]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Not shared
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
me.post('/shortlists/:id/share', client, v.byId, validate, ctrl.startSharing);
me.delete('/shortlists/:id/share', client, v.byId, validate, ctrl.stopSharing);

/**
 * @swagger
 * /public/shortlists/{code}:
 *   get:
 *     tags: [Discovery]
 *     summary: A shared shortlist (family view, no account)
 *     description: |
 *       List name, the owner's first name, event date, and the partners with the owner's notes and everyone's votes.
 *       Send your page's `voter_key` (a random id kept in the browser / app) to get `my_vote` per partner.
 *       404 when the link was stopped or the list deleted.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: code, in: path, required: true, schema: { type: string } }
 *       - { name: voter_key, in: query, schema: { type: string, minLength: 8, maxLength: 64 } }
 *     responses:
 *       200:
 *         description: Shared shortlist
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/SharedShortlist' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
publicShortlists.get('/:code', v.shared, validate, ctrl.shared);

/**
 * @swagger
 * /public/shortlists/{code}/votes:
 *   post:
 *     tags: [Discovery]
 *     summary: Vote on a partner in a shared shortlist
 *     description: |
 *       👍 (`up`) or 👎 (`down`), with your name and an optional comment. One vote per `voter_key` per partner; voting
 *       again changes it. The owner gets a notification (`shortlist_vote`) for a new vote. Returns the shared list.
 *     security: []
 *     x-roles: [public]
 *     parameters:
 *       - { name: code, in: path, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [partner_id, voter_key, voter_name, vote]
 *             properties:
 *               partner_id: { type: string, format: uuid }
 *               voter_key: { type: string, minLength: 8, maxLength: 64 }
 *               voter_name: { type: string, maxLength: 60 }
 *               vote: { type: string, enum: [up, down] }
 *               comment: { type: string, maxLength: 300 }
 *           example: { partner_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', voter_key: 'f3a9c2e17b4d', voter_name: 'Mummy', vote: up, comment: 'Their wedding album is lovely' }
 *     responses:
 *       200:
 *         description: Voted; the shared list
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/SharedShortlist' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
publicShortlists.post('/:code/votes', voteLimiter, v.vote, validate, ctrl.vote);

module.exports = { me, publicShortlists };
