const router = require('express').Router();
const ctrl = require('../controllers/adminPartner.controller');
const v = require('../validations/partner.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);

/**
 * @swagger
 * /admin/partners:
 *   get:
 *     tags: [Admin · Partners]
 *     summary: List partner profiles
 *     description: Review queue. Filter `status=pending_kyc` for profiles waiting for approval. Newest submissions first.
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [draft, pending_kyc, live, suspended] } }
 *       - { name: type, in: query, schema: { type: string, enum: [studio, freelancer, creator] } }
 *       - { name: q, in: query, description: 'Name, email or phone contains', schema: { type: string } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Partners (meta has page, limit, total, total_pages)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminPartnerRow' } }
 *                     meta: { $ref: '#/components/schemas/PaginationMeta' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', authorize('admin', 'support'), v.adminListPartners, validate, ctrl.list);

/**
 * @swagger
 * /admin/partners/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Admin · Partners]
 *     summary: Partner profile (any status)
 *     description: The full profile as the partner sees it, plus the owner account.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: Partner
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       allOf:
 *                         - $ref: '#/components/schemas/PartnerOwn'
 *                         - type: object
 *                           properties:
 *                             kyc: { type: object, description: 'Latest KYC submission; review it at GET /admin/kyc/{submission_id}', properties: { status: { type: string, enum: [not_submitted, pending, approved, rejected] }, submission_id: { type: string, nullable: true } } }
 *                             owner: { type: object, properties: { id: { type: string }, name: { type: string }, email: { type: string }, phone: { type: string }, status: { type: string }, is_phone_verified: { type: boolean } } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Admin · Partners]
 *     summary: Approve, suspend or send back a partner
 *     description: |
 *       Approve after checking documents: `{ status: live, verified: true }`. Only live partners appear in the apps.
 *       Suspend: `{ status: suspended }`. Ask for changes: `{ status: draft, reason }`. Every change is audit-logged.
 *       Freelancers and studios normally go live through **POST /admin/kyc/{id}/approve**, which also sets `verified`.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status: { type: string, enum: [draft, pending_kyc, live, suspended] }
 *               verified: { type: boolean }
 *               featured_until: { type: string, format: date-time, nullable: true, description: 'Show first in the home feed Featured section until then; null stops it' }
 *               reason: { type: string, maxLength: 300 }
 *           examples:
 *             approve: { summary: Approve, value: { status: live, verified: true } }
 *             feature: { summary: Feature on home for 30 days, value: { featured_until: '2027-01-17T23:59:59+05:30' } }
 *             suspend: { summary: Suspend, value: { status: suspended, reason: 'Repeated no-shows' } }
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
 *                     data: { $ref: '#/components/schemas/PartnerOwn' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', authorize('admin', 'support'), v.partnerId, validate, ctrl.getOne);
router.patch('/:id', authorize('admin'), v.adminUpdatePartner, validate, ctrl.update);

module.exports = router;
