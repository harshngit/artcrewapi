const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const reviewCtrl = require('../controllers/review.controller');
const rv = require('../validations/review.validation');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin', 'support'));

/**
 * @swagger
 * /admin/reviews:
 *   get:
 *     tags: [Admin · Reviews]
 *     summary: All reviews
 *     description: |
 *       Newest first, including hidden ones. Filter low ratings (`rating=1`) or `hidden=true`; `q` searches text and names.
 *       `reported=true` lists reviews with open reports (most reported first); each row has `open_reports`, `reports`
 *       (reason, note, reporter role) and the partner's `reply`. Hiding a review closes its reports; to keep it, dismiss them.
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: rating, in: query, schema: { type: integer, minimum: 1, maximum: 5 } }
 *       - { name: partner_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: hidden, in: query, schema: { type: string, enum: ['true', 'false'] } }
 *       - { name: reported, in: query, schema: { type: string, enum: ['true', 'false'] } }
 *       - { name: q, in: query, schema: { type: string } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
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
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminReview' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.adminReviews, validate, ctrl.reviews);

/**
 * @swagger
 * /admin/reviews/{id}:
 *   patch:
 *     tags: [Admin · Reviews]
 *     summary: Hide or restore a review
 *     description: |
 *       Hide abusive / fake / off-topic reviews (`reason` required). Hidden reviews disappear from the apps and stop
 *       counting in the partner's rating, which is recalculated at once. Restore with `{ hidden: false }`. Audit-logged.
 *     x-roles: [admin, support]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [hidden]
 *             properties:
 *               hidden: { type: boolean }
 *               reason: { type: string, maxLength: 300 }
 *           example: { hidden: true, reason: 'Abusive language' }
 *     responses:
 *       200:
 *         description: Review
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminReview' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.patch('/:id', v.moderateReview, validate, ctrl.moderateReview);

/**
 * @swagger
 * /admin/reviews/{id}/reports/dismiss:
 *   post:
 *     tags: [Admin · Reviews]
 *     summary: Keep a reported review (dismiss its reports)
 *     description: Closes the open reports as dismissed; the review stays visible. To remove it instead, PATCH with hidden true (that closes the reports too). 409 NO_OPEN_REPORTS when there are none.
 *     x-roles: [admin, support]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Review with dismissed_reports (count)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminReview' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/reports/dismiss', rv.byId, validate, reviewCtrl.dismissReports);

module.exports = router;
