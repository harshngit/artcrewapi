const router = require('express').Router();
const ctrl = require('../controllers/adminUser.controller');
const v = require('../validations/user.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);

/**
 * @swagger
 * /admin/users:
 *   get:
 *     tags: [Admin · Users]
 *     summary: List users
 *     description: Paginated, newest first. Filters combine with AND; `q` matches name, phone or email.
 *     x-roles: [admin, support]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *       - { name: role, in: query, schema: { type: string, enum: [customer, vendor_owner, vendor_member, admin, support, finance] } }
 *       - { name: status, in: query, schema: { type: string, enum: [active, blocked, deleted] } }
 *       - { name: city_id, in: query, schema: { type: string, format: uuid } }
 *       - { name: q, in: query, schema: { type: string }, example: harpreet }
 *       - { name: include_deleted, in: query, schema: { type: boolean, default: false } }
 *     responses:
 *       200:
 *         description: Users
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/AdminUser' } }
 *                     meta: { $ref: '#/components/schemas/PaginationMeta' }
 *             example: { success: true, message: 'Users fetched', data: [{ id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Harpreet Kaur', email: 'harpreet@example.com', phone: '+919876543210', role: customer, status: active }], meta: { page: 1, limit: 20, total: 1, total_pages: 1 } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Admin · Users]
 *     summary: Create a user
 *     description: Staff roles (admin / support / finance) need an email and a password.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [role, name]
 *             properties:
 *               role: { type: string, enum: [customer, vendor_owner, vendor_member, admin, support, finance] }
 *               name: { type: string }
 *               phone: { type: string }
 *               email: { type: string, format: email }
 *               password: { type: string, description: 'Required for staff; 8–72 chars, a letter and a number' }
 *               language: { type: string, enum: [en, hi, pa] }
 *               city_id: { type: string, format: uuid }
 *           example: { role: support, name: 'Support Agent', email: 'support1@artcrew.in', password: 'Support2026' }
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
 *                     data: { $ref: '#/components/schemas/AdminUser' }
 *             example: { success: true, message: 'User created', data: { id: '2a2b3c4d-0000-4000-8000-000000000002', name: 'Support Agent', email: 'support1@artcrew.in', role: support, status: active } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', authorize('admin', 'support'), ctrl.listUsers);
router.post('/', authorize('admin'), v.adminCreateUser, validate, ctrl.createUser);

/**
 * @swagger
 * /admin/users/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Admin · Users]
 *     summary: Get a user (with active sessions)
 *     description: Includes soft-deleted users.
 *     x-roles: [admin, support]
 *     responses:
 *       200:
 *         description: User
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       allOf:
 *                         - $ref: '#/components/schemas/AdminUser'
 *                         - type: object
 *                           properties:
 *                             active_sessions: { type: array, items: { $ref: '#/components/schemas/Session' } }
 *             example: { success: true, message: 'User fetched', data: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Harpreet Kaur', role: customer, status: active, active_sessions: [] } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Admin · Users]
 *     summary: Update a user
 *     description: Profile, role, status (active/blocked) or password. Blocking, a role change or a password reset signs the user out everywhere. You cannot change your own role or status.
 *     x-roles: [admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               role: { type: string, enum: [customer, vendor_owner, vendor_member, admin, support, finance] }
 *               status: { type: string, enum: [active, blocked] }
 *               name: { type: string }
 *               phone: { type: string, nullable: true }
 *               email: { type: string, format: email, nullable: true }
 *               password: { type: string }
 *               profile_image: { type: string, format: uri, nullable: true }
 *               language: { type: string, enum: [en, hi, pa] }
 *               city_id: { type: string, format: uuid, nullable: true }
 *           example: { status: blocked }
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
 *                     data: { $ref: '#/components/schemas/AdminUser' }
 *             example: { success: true, message: 'User updated', data: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', status: blocked } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Admin · Users]
 *     summary: Delete a user
 *     description: Soft delete + sign out everywhere. You cannot delete yourself here.
 *     x-roles: [admin]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'User deleted' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', authorize('admin', 'support'), v.adminUserId, validate, ctrl.getUser);
router.patch('/:id', authorize('admin'), v.adminUpdateUser, validate, ctrl.updateUser);
router.delete('/:id', authorize('admin'), v.adminUserId, validate, ctrl.deleteUser);

module.exports = router;
