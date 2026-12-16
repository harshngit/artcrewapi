const router = require('express').Router();
const ctrl = require('../controllers/me.controller');
const discovery = require('../controllers/discovery.controller');
const v = require('../validations/user.validation');
const authV = require('../validations/auth.validation');
const pv = require('../validations/partner.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, authorize } = require('../middleware/auth.middleware');

router.use(authenticate);

/**
 * @swagger
 * /me:
 *   get:
 *     tags: [Me]
 *     summary: Get the signed-in user
 *     description: Profile of the token's owner. `partner` is `{id, type, status}` for partner owners, otherwise `null`.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     responses:
 *       200:
 *         description: Profile
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Me' }
 *             example:
 *               success: true
 *               message: Profile fetched
 *               data: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Lens Studio', email: 'studio@example.com', phone: '+919812345678', role: vendor_owner, status: active, profile_image: null, language: en, city_id: null, city_name: null, is_email_verified: false, is_phone_verified: false, created_at: '2026-12-15T10:30:00.000Z', partner: { id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', type: studio, status: draft } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Me]
 *     summary: Update profile
 *     description: |
 *       Send only the fields to change. Changing `email` resets `is_email_verified`.
 *       Role cannot be changed; the phone is changed with **POST /me/phone**.
 *       `profile_image` takes a `file_url` from **POST /uploads** (kind `profile`); our image URLs from
 *       someone else's folder → 422 `FOREIGN_IMAGE`.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, maxLength: 120 }
 *               email: { type: string, format: email }
 *               profile_image: { type: string, format: uri, nullable: true }
 *               language: { type: string, enum: [en, hi, pa] }
 *               area: { type: string, nullable: true, maxLength: 120, example: 'Model Town' }
 *               city_id: { type: string, format: uuid, nullable: true }
 *           example: { name: 'Harpreet Kaur', language: pa, area: 'Model Town' }
 *     responses:
 *       200:
 *         description: Updated profile
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Me' }
 *             example: { success: true, message: 'Profile updated', data: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Harpreet Kaur', language: pa, partner: null } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Me]
 *     summary: Delete my account
 *     description: Soft-deletes the account and signs out every device. The email/phone can register again afterwards.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason: { type: string, maxLength: 500 }
 *           example: { reason: 'No longer needed' }
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Your account has been deleted' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/', ctrl.getMe);
router.patch('/', v.updateMe, validate, ctrl.updateMe);
router.delete('/', v.deleteMe, validate, ctrl.deleteMe);

/**
 * @swagger
 * /me/phone:
 *   post:
 *     tags: [Me]
 *     summary: Set or change my phone (after OTP)
 *     description: |
 *       For Google sign-ups (no phone yet) and for changing the number. First verify the number with
 *       **POST /auth/otp/send** + **POST /auth/otp/verify**, then send the same phone and the `verification_token` here.
 *       Marks the phone verified. (Send your access token with /auth/otp/send too, so re-verifying your own number is allowed.)
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone, verification_token]
 *             properties:
 *               phone: { type: string, example: '9876543210' }
 *               verification_token: { type: string, example: 'eyJhbGciOiJIUzI1NiIs...' }
 *           example: { phone: '9876543210', verification_token: 'eyJhbGciOiJIUzI1NiIs...' }
 *     responses:
 *       200:
 *         description: Phone saved and verified
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Me' }
 *             example: { success: true, message: 'Phone number verified', data: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', phone: '+919876543210', is_phone_verified: true, partner: null } }
 *       400:
 *         description: INVALID_VERIFICATION_TOKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Phone verification expired or does not match this number. Verify the phone again.', code: INVALID_VERIFICATION_TOKEN }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       409:
 *         description: PHONE_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This phone number is already registered', code: PHONE_TAKEN }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/phone', authV.setPhone, validate, ctrl.setPhone);

/**
 * @swagger
 * /me/favourites:
 *   get:
 *     tags: [Discovery]
 *     summary: My saved partners
 *     description: Saved partners that are still live, newest first (partners that went offline are left out).
 *     x-roles: [customer]
 *     responses:
 *       200:
 *         description: Favourites
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/PartnerCard' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/favourites', authorize('customer'), discovery.listFavourites);

/**
 * @swagger
 * /me/favourites/{partnerId}:
 *   parameters:
 *     - { name: partnerId, in: path, required: true, schema: { type: string, format: uuid } }
 *   put:
 *     tags: [Discovery]
 *     summary: Save a partner
 *     description: Idempotent; saving twice is fine. Only live partners can be saved.
 *     x-roles: [customer]
 *     responses:
 *       200:
 *         description: Saved
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Saved to favourites', data: { partner_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', favourite: true } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Discovery]
 *     summary: Remove a saved partner
 *     description: Idempotent.
 *     x-roles: [customer]
 *     responses:
 *       200:
 *         description: Removed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Removed from favourites', data: { partner_id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', favourite: false } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.put('/favourites/:partnerId', authorize('customer'), pv.favourite, validate, discovery.addFavourite);
router.delete('/favourites/:partnerId', authorize('customer'), pv.favourite, validate, discovery.removeFavourite);

/**
 * @swagger
 * /me/password:
 *   post:
 *     tags: [Me]
 *     summary: Change password
 *     description: Needs the current password. This device stays signed in; every other device is signed out.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [current_password, new_password, confirm_password]
 *             properties:
 *               current_password: { type: string }
 *               new_password: { type: string, minLength: 8, maxLength: 64, description: At least one letter and one number }
 *               confirm_password: { type: string }
 *           example: { current_password: 'Ludhiana2026', new_password: 'NewPassw0rd', confirm_password: 'NewPassw0rd' }
 *     responses:
 *       200:
 *         description: Changed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Password changed. Other devices have been signed out.' }
 *       400:
 *         description: INVALID_CURRENT_PASSWORD or NO_PASSWORD
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Current password is incorrect', code: INVALID_CURRENT_PASSWORD }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/password', v.changePassword, validate, ctrl.changePassword);

/**
 * @swagger
 * /me/sessions:
 *   get:
 *     tags: [Me]
 *     summary: List signed-in devices
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     description: Active sessions, most recently used first. `is_current` marks this device.
 *     responses:
 *       200:
 *         description: Sessions
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Session' } }
 *             example: { success: true, message: 'Sessions fetched', data: [{ id: '5c1e2d3f-0000-4000-8000-000000000001', app: customer, platform: android, device_name: 'Pixel 8', ip_address: '203.0.113.10', last_used_at: '2026-12-15T10:30:00.000Z', created_at: '2026-12-15T10:00:00.000Z', is_current: true }] }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/sessions', ctrl.listSessions);

/**
 * @swagger
 * /me/addresses:
 *   get:
 *     tags: [Me]
 *     summary: List saved addresses
 *     description: Default address first.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     responses:
 *       200:
 *         description: Addresses
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { type: array, items: { $ref: '#/components/schemas/Address' } }
 *             example: { success: true, message: 'Addresses fetched', data: [{ id: '7d1e2d3f-0000-4000-8000-000000000001', label: Home, line1: '12, Model Town Extension', area: 'Model Town', city_name: Ludhiana, pincode: '141002', is_default: true }] }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Me]
 *     summary: Add an address
 *     description: The first address becomes the default. Up to 20 addresses.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - $ref: '#/components/schemas/AddressInput'
 *               - type: object
 *                 required: [line1]
 *           example: { label: Home, line1: '12, Model Town Extension', area: 'Model Town', city_name: Ludhiana, state: Punjab, pincode: '141002' }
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
 *                     data: { $ref: '#/components/schemas/Address' }
 *             example: { success: true, message: 'Address added', data: { id: '7d1e2d3f-0000-4000-8000-000000000001', label: Home, line1: '12, Model Town Extension', is_default: true } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/addresses', ctrl.listAddresses);
router.post('/addresses', v.createAddress, validate, ctrl.createAddress);

/**
 * @swagger
 * /me/addresses/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Me]
 *     summary: Get one address
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     description: One of the signed-in user's addresses.
 *     responses:
 *       200:
 *         description: Address
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Address' }
 *             example: { success: true, message: 'Address fetched', data: { id: '7d1e2d3f-0000-4000-8000-000000000001', label: Home, line1: '12, Model Town Extension', is_default: true } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Me]
 *     summary: Update an address
 *     description: Send only the fields to change. `is_default = true` moves the default here.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/AddressInput' }
 *           example: { landmark: 'Opp. Gurdwara', is_default: true }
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
 *                     data: { $ref: '#/components/schemas/Address' }
 *             example: { success: true, message: 'Address updated', data: { id: '7d1e2d3f-0000-4000-8000-000000000001', landmark: 'Opp. Gurdwara', is_default: true } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Me]
 *     summary: Delete an address
 *     description: Deleting the default promotes the most recent remaining address.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Address deleted' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/addresses/:id', v.addressId, validate, ctrl.getAddress);
router.patch('/addresses/:id', v.updateAddress, validate, ctrl.updateAddress);
router.delete('/addresses/:id', v.addressId, validate, ctrl.deleteAddress);

/**
 * @swagger
 * /me/preferences:
 *   get:
 *     tags: [Me]
 *     summary: Get preferences
 *     description: Users who never saved preferences get the defaults.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     responses:
 *       200:
 *         description: Preferences
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Preferences' }
 *             example: { success: true, message: 'Preferences fetched', data: { categories: [], styles: [], budget_min: null, budget_max: null, notification_settings: { push: true, sms: true, email: true, whatsapp: false }, updated_at: null } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   patch:
 *     tags: [Me]
 *     summary: Update preferences
 *     description: Send only what changes. `notification_settings` is merged key by key.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Preferences' }
 *           example: { categories: [wedding], budget_max: 150000, notification_settings: { whatsapp: true } }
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
 *                     data: { $ref: '#/components/schemas/Preferences' }
 *             example: { success: true, message: 'Preferences updated', data: { categories: [wedding], styles: [], budget_min: null, budget_max: 150000, notification_settings: { push: true, sms: true, email: true, whatsapp: true } } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/preferences', ctrl.getPreferences);
router.patch('/preferences', v.updatePreferences, validate, ctrl.updatePreferences);

/**
 * @swagger
 * /me/devices:
 *   post:
 *     tags: [Me]
 *     summary: Register a push token (FCM)
 *     description: Call after login and whenever Firebase rotates the token. Re-registering the same token is safe.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [fcm_token, platform]
 *             properties:
 *               fcm_token: { type: string }
 *               platform: { type: string, enum: [android, ios, web] }
 *               device_name: { type: string }
 *           example: { fcm_token: 'fcm-registration-token-abc123', platform: android, device_name: 'Pixel 8' }
 *     responses:
 *       200:
 *         description: Registered
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/Device' }
 *             example: { success: true, message: 'Device registered', data: { id: '9e1e2d3f-0000-4000-8000-000000000001', fcm_token: 'fcm-registration-token-abc123', platform: android, app: customer, device_name: 'Pixel 8' } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   delete:
 *     tags: [Me]
 *     summary: Remove a push token
 *     description: Stop push notifications to one token (e.g. notifications turned off on that phone).
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [fcm_token]
 *             properties:
 *               fcm_token: { type: string }
 *           example: { fcm_token: 'fcm-registration-token-abc123' }
 *     responses:
 *       200:
 *         description: Removed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Device removed' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/devices', v.registerDevice, validate, ctrl.registerDevice);
router.delete('/devices', v.removeDevice, validate, ctrl.removeDevice);

module.exports = router;
