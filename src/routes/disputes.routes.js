const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('customer', 'vendor_owner'));

/**
 * @swagger
 * /disputes:
 *   get:
 *     tags: [Disputes]
 *     summary: My reported problems
 *     description: |
 *       Disputes on my bookings: raised by me (`raised_by_me: true`) or by the other side. Newest first.
 *       Raise one with **POST /bookings/{id}/disputes**.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Disputes
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Dispute' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.myDisputes, validate, ctrl.myDisputes);

/**
 * @swagger
 * /disputes/{id}:
 *   get:
 *     tags: [Disputes]
 *     summary: One dispute
 *     description: Status and, once closed, the `resolution` and any `refund_amount`.
 *     x-roles: [customer, vendor_owner]
 *     parameters:
 *       - $ref: '#/components/parameters/IdParam'
 *     responses:
 *       200:
 *         description: Dispute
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
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', v.byId, validate, ctrl.myDispute);

module.exports = router;
