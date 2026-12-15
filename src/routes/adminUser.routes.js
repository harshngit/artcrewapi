const router = require('express').Router();
const ctrl = require('../controllers/adminUser.controller');
const v = require('../validations/user.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);

// Support agents can look users up; only admins can change them.

/**
 * @swagger
 * /admin/users:
 *   get:
 *     tags: [Admin — Users]
 *     summary: List / search users
 *     description: "Roles: **admin, support**. Deleted users are hidden unless `include_deleted=true` or `status=deleted`."
 *     security: [{ BearerAuth: [] }]
 *     parameters:
 *       - $ref: '#/components/parameters/PageParam'
 *       - $ref: '#/components/parameters/LimitParam'
 *       - name: role
 *         in: query
 *         schema: { type: string, enum: [customer, vendor_owner, vendor_member, admin, support, finance] }
 *       - name: status
 *         in: query
 *         schema: { type: string, enum: [active, blocked, deleted] }
 *       - name: city_id
 *         in: query
 *         schema: { type: string, format: uuid }
 *       - name: q
 *         in: query
 *         description: Search in name, phone, email
 *         schema: { type: string, example: '98765' }
 *       - name: include_deleted
 *         in: query
 *         schema: { type: boolean, default: false }
 *     responses:
 *       200:
 *         description: Paginated users
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Users fetched' }
 *                 data:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/User' }
 *                 meta: { $ref: '#/components/schemas/PaginationMeta' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *   post:
 *     tags: [Admin — Users]
 *     summary: Create a user
 *     description: |
 *       Role: **admin**.
 *
 *       - Staff roles (`admin`, `support`, `finance`) need **email + password**; they log in via `/auth/admin/login`.
 *       - Other roles need phone or email; they log in with OTP.
 *     security: [{ BearerAuth: [] }]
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
 *               email: { type: string }
 *               password: { type: string, description: 'Required for staff roles; 8–72 chars, a letter and a number' }
 *               language: { type: string, enum: [en, hi, pa] }
 *               city_id: { type: string, format: uuid }
 *           examples:
 *             support:
 *               summary: Support agent
 *               value: { role: support, name: 'Simran Kaur', email: 'simran@artcrew.in', password: 'Support2026' }
 *             vendor:
 *               summary: Vendor owner (logs in with OTP)
 *               value: { role: vendor_owner, name: 'Lens & Light Studio', phone: '9876501234' }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'User created' }
 *                 data: { $ref: '#/components/schemas/User' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 */
router.get('/', authorize('admin', 'support'), ctrl.listUsers);
router.post('/', authorize('admin'), v.adminCreateUser, validate, ctrl.createUser);

/**
 * @swagger
 * /admin/users/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Admin — Users]
 *     summary: Get a user with their active sessions
 *     description: "Roles: **admin, support**. Also returns deleted users."
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: User
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'User fetched' }
 *                 data:
 *                   allOf:
 *                     - $ref: '#/components/schemas/User'
 *                     - type: object
 *                       properties:
 *                         active_sessions:
 *                           type: array
 *                           items: { $ref: '#/components/schemas/Session' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   patch:
 *     tags: [Admin — Users]
 *     summary: Update / block / change role / reset password
 *     description: |
 *       Role: **admin**. Send only the fields to change.
 *
 *       - **Blocking, a role change or a password reset logs the user out of every device.**
 *       - You cannot change your own role or status.
 *       - Every change is written to the audit log.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               phone: { type: string, nullable: true }
 *               email: { type: string, nullable: true }
 *               role: { type: string, enum: [customer, vendor_owner, vendor_member, admin, support, finance] }
 *               status: { type: string, enum: [active, blocked] }
 *               password: { type: string }
 *               profile_image: { type: string, nullable: true }
 *               language: { type: string, enum: [en, hi, pa] }
 *               city_id: { type: string, format: uuid, nullable: true }
 *           examples:
 *             block: { summary: Block user, value: { status: blocked } }
 *             unblock: { summary: Unblock user, value: { status: active } }
 *             resetPassword: { summary: Reset staff password, value: { password: 'Temp2026pass' } }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'User updated' }
 *                 data: { $ref: '#/components/schemas/User' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *   delete:
 *     tags: [Admin — Users]
 *     summary: Soft-delete a user
 *     description: "Role: **admin**. Logs the user out everywhere. You cannot delete yourself."
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/:id', authorize('admin', 'support'), v.adminUserId, validate, ctrl.getUser);
router.patch('/:id', authorize('admin'), v.adminUpdateUser, validate, ctrl.updateUser);
router.delete('/:id', authorize('admin'), v.adminUserId, validate, ctrl.deleteUser);

module.exports = router;
