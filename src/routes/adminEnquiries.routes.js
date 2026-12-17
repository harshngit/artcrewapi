const router = require('express').Router();
const ctrl = require('../controllers/enquiry.controller');
const v = require('../validations/enquiry.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin', 'support'));

/**
 * @swagger
 * /admin/enquiries:
 *   get:
 *     tags: [Admin · Enquiries]
 *     summary: All enquiries
 *     description: |
 *       Latest activity first, with client (incl. phone), partner, CRM status and latest quotation summary.
 *       Open a quotation with GET /quotations/{id} (staff can read any).
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [open, quoted, booked, declined, cancelled, closed, expired] } }
 *       - { name: partner_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: client_id, in: query, schema: { type: string, format: uuid } }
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
 *                     data: { type: array, items: { $ref: '#/components/schemas/Enquiry' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.adminList, validate, ctrl.adminList);

module.exports = router;
