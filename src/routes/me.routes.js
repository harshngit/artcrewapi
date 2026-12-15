const router = require('express').Router();
const ctrl = require('../controllers/me.controller');
const v = require('../validations/user.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate } = require('../middleware/auth.middleware');

router.use(authenticate);

// ─────────────────────────── Profile ───────────────────────────

/**
 * @swagger
 * /me:
 *   get:
 *     tags: [Me — Profile]
 *     summary: Get own profile
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Profile
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Profile fetched' }
 *                 data: { $ref: '#/components/schemas/User' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *   patch:
 *     tags: [Me — Profile]
 *     summary: Update own profile
 *     description: |
 *       Send only the fields to change. Use this for the "complete your profile" step after signup.
 *
 *       - Changing `email` marks it unverified.
 *       - `phone` and `role` cannot be changed here (**422**).
 *       - `profile_image` / `city_id` accept `null` to clear.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, example: 'Harpreet Singh' }
 *               email: { type: string, example: 'harpreet@example.com' }
 *               profile_image: { type: string, nullable: true, example: 'https://cdn.artcrew.in/u/abc.jpg' }
 *               language: { type: string, enum: [en, hi, pa], example: pa }
 *               city_id: { type: string, format: uuid, nullable: true }
 *     responses:
 *       200:
 *         description: Updated profile
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Profile updated' }
 *                 data: { $ref: '#/components/schemas/User' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *   delete:
 *     tags: [Me — Profile]
 *     summary: Delete own account (privacy / DPDP request)
 *     description: Soft-deletes the account and logs out every device. The same phone/email can sign up again later.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason: { type: string, example: 'Not using the app anymore' }
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.get('/', ctrl.getMe);
router.patch('/', v.updateMe, validate, ctrl.updateMe);
router.delete('/', v.deleteMe, validate, ctrl.deleteMe);

/**
 * @swagger
 * /me/password:
 *   post:
 *     tags: [Me — Profile]
 *     summary: Change password (staff accounts)
 *     description: Only for accounts that have a password (admin / support / finance). New password needs 8–72 chars with a letter and a number.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [current_password, new_password]
 *             properties:
 *               current_password: { type: string, example: 'Admin@12345' }
 *               new_password: { type: string, example: 'NewPass2027' }
 *     responses:
 *       200:
 *         description: Password changed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 */
router.post('/password', v.changePassword, validate, ctrl.changePassword);

/**
 * @swagger
 * /me/sessions:
 *   get:
 *     tags: [Me — Profile]
 *     summary: List devices where this account is logged in
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Active sessions, most recently used first
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Sessions fetched' }
 *                 data:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/Session' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.get('/sessions', ctrl.listSessions);

// ─────────────────────────── Addresses ───────────────────────────

/**
 * @swagger
 * /me/addresses:
 *   get:
 *     tags: [Me — Addresses]
 *     summary: List saved addresses (default first)
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Addresses
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Addresses fetched' }
 *                 data:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/Address' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *   post:
 *     tags: [Me — Addresses]
 *     summary: Add an address
 *     description: The first address is automatically the default. `is_default` true moves the default to this one. Max 20 per user.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - $ref: '#/components/schemas/AddressInput'
 *               - type: object
 *                 required: [line1]
 *     responses:
 *       201:
 *         description: Address added
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Address added' }
 *                 data: { $ref: '#/components/schemas/Address' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 */
router.get('/addresses', ctrl.listAddresses);
router.post('/addresses', v.createAddress, validate, ctrl.createAddress);

/**
 * @swagger
 * /me/addresses/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Me — Addresses]
 *     summary: Get one address
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Address
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Address fetched' }
 *                 data: { $ref: '#/components/schemas/Address' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   patch:
 *     tags: [Me — Addresses]
 *     summary: Update an address
 *     description: Send only the fields to change. `is_default` true makes it the default.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/AddressInput' }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Address updated' }
 *                 data: { $ref: '#/components/schemas/Address' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *   delete:
 *     tags: [Me — Addresses]
 *     summary: Delete an address
 *     description: If it was the default, the most recent remaining address becomes the default.
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
router.get('/addresses/:id', v.addressId, validate, ctrl.getAddress);
router.patch('/addresses/:id', v.updateAddress, validate, ctrl.updateAddress);
router.delete('/addresses/:id', v.addressId, validate, ctrl.deleteAddress);

// ─────────────────────────── Preferences ───────────────────────────

/**
 * @swagger
 * /me/preferences:
 *   get:
 *     tags: [Me — Preferences & Devices]
 *     summary: Get preferences
 *     description: Returns defaults if the user never saved any.
 *     security: [{ BearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Preferences
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Preferences fetched' }
 *                 data: { $ref: '#/components/schemas/Preferences' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *   patch:
 *     tags: [Me — Preferences & Devices]
 *     summary: Update preferences
 *     description: |
 *       Send only what changes. `categories` / `styles` replace the whole list;
 *       `notification_settings` is merged (e.g. `{ "sms": false }` keeps the other channels).
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Preferences' }
 *           example: { categories: [wedding], budget_min: 50000, budget_max: 150000, notification_settings: { sms: false } }
 *     responses:
 *       200:
 *         description: Updated preferences
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Preferences updated' }
 *                 data: { $ref: '#/components/schemas/Preferences' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 */
router.get('/preferences', ctrl.getPreferences);
router.patch('/preferences', v.updatePreferences, validate, ctrl.updatePreferences);

// ─────────────────────────── Devices ───────────────────────────

/**
 * @swagger
 * /me/devices:
 *   post:
 *     tags: [Me — Preferences & Devices]
 *     summary: Register / refresh FCM push token
 *     description: Call on every app start and whenever Firebase rotates the token. Safe to call repeatedly.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [fcm_token, platform]
 *             properties:
 *               fcm_token: { type: string, example: 'fcm-registration-token' }
 *               platform: { type: string, enum: [android, ios, web], example: android }
 *               device_name: { type: string, example: 'Pixel 8' }
 *     responses:
 *       200:
 *         description: Registered
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Device registered' }
 *                 data: { $ref: '#/components/schemas/Device' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *   delete:
 *     tags: [Me — Preferences & Devices]
 *     summary: Remove a push token
 *     description: Stops push to that token (logout already does this for the current device).
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [fcm_token]
 *             properties:
 *               fcm_token: { type: string }
 *     responses:
 *       200:
 *         description: Removed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.post('/devices', v.registerDevice, validate, ctrl.registerDevice);
router.delete('/devices', v.removeDevice, validate, ctrl.removeDevice);

module.exports = router;
