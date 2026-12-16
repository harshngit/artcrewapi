const router = require('express').Router();
const ctrl = require('../controllers/kyc.controller');
const v = require('../validations/kyc.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);

/**
 * @swagger
 * /admin/kyc:
 *   get:
 *     tags: [Admin · KYC]
 *     summary: KYC review queue
 *     description: Filter `status=pending` for the queue (oldest first). Without a status, newest first.
 *     x-roles: [admin, support]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [pending, approved, rejected] } }
 *       - { name: q, in: query, description: 'Partner name, legal name or phone contains', schema: { type: string } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Submissions (meta has page, limit, total, total_pages)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminKycRow' } }
 *                     meta: { $ref: '#/components/schemas/PaginationMeta' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', authorize('admin', 'support'), v.adminList, validate, ctrl.adminList);

/**
 * @swagger
 * /admin/kyc/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Admin · KYC]
 *     summary: One KYC submission with document links
 *     description: |
 *       Full PAN and account number, and a `view_url` per document valid for 5 minutes (`view_expires_in`):
 *       open it straight away, fetch this again for fresh links. Every view is audit-logged.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: Submission
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminKycDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', authorize('admin', 'support'), v.id, validate, ctrl.adminGet);

/**
 * @swagger
 * /admin/kyc/{id}/approve:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   post:
 *     tags: [Admin · KYC]
 *     summary: Approve KYC
 *     description: |
 *       The partner gets the verified badge. A partner waiting in `pending_kyc` goes `live` (shown in the apps).
 *       Only pending submissions. Audit-logged.
 *     x-roles: [admin]
 *     responses:
 *       200:
 *         description: Approved
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminKycDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: KYC_NOT_PENDING (already approved or rejected)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This KYC is already approved', code: KYC_NOT_PENDING, status: approved }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/approve', authorize('admin'), v.id, validate, ctrl.approve);

/**
 * @swagger
 * /admin/kyc/{id}/reject:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   post:
 *     tags: [Admin · KYC]
 *     summary: Reject KYC with a reason
 *     description: The partner sees `rejection_reason` on GET /partners/me/kyc and can submit again. Only pending submissions.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason]
 *             properties:
 *               reason: { type: string, minLength: 5, maxLength: 500 }
 *           example: { reason: 'PAN photo is blurry. Please upload a clear scan.' }
 *     responses:
 *       200:
 *         description: Rejected
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AdminKycDetail' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: KYC_NOT_PENDING
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/:id/reject', authorize('admin'), v.reject, validate, ctrl.reject);

module.exports = router;
