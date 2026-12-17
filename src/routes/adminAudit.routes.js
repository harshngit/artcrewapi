const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const v = require('../validations/admin.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate, authorize('admin'));

/**
 * @swagger
 * /admin/audit-logs:
 *   get:
 *     tags: [Admin · Audit]
 *     summary: Audit log
 *     description: |
 *       Every sensitive action, newest first: who (`actor`, null for the system), what (`action`), on what
 *       (`entity`, `entity_id`), details (`meta`) and from where (`ip`).
 *       `action` matches a prefix: `admin.` = all staff actions, `booking.` = booking changes, `admin.kyc` = KYC reviews.
 *       See one record's history with `entity` + `entity_id`.
 *     x-roles: [admin]
 *     parameters:
 *       - { name: action, in: query, schema: { type: string }, example: 'admin.' }
 *       - { name: entity, in: query, schema: { type: string }, example: booking }
 *       - { name: entity_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: actor_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: from, in: query, schema: { type: string, format: date } }
 *       - { name: to, in: query, schema: { type: string, format: date } }
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *     responses:
 *       200:
 *         description: Log entries
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: Audit log fetched, data: [{ id: '…', action: admin.kyc_approved, entity: kyc_submission, entity_id: '…', meta: { partner_id: '…' }, ip: 203.0.113.5, created_at: '…', actor: { id: '…', name: 'Ops Admin', role: admin } }], meta: { page: 1, limit: 20, total: 1, total_pages: 1 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', v.auditLogs, validate, ctrl.auditLogs);

module.exports = router;
