const router = require('express').Router();
const ctrl = require('../controllers/auth.controller');
const v = require('../validations/auth.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate } = require('../middleware/auth.middleware');
const { otpLimiter, loginLimiter } = require('../middleware/rateLimit.middleware');

/**
 * @swagger
 * /auth/otp/send:
 *   post:
 *     tags: [Auth]
 *     summary: Send OTP to mobile or email (login + signup)
 *     description: |
 *       Step 1 of login **and** signup. Send exactly one of `phone` or `email`.
 *
 *       - Phone: 10 digits (`9876543210`), `09876543210` or `+919876543210`.
 *       - Limits: 30 s between resends, 5 OTPs per hour per number/email, 20 requests per 15 min per IP.
 *       - In development (`OTP_DEV_MODE=true`) the code is returned as `dev_otp` and printed in the server log.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               phone: { type: string, example: '9876543210' }
 *               email: { type: string, example: 'harpreet@example.com' }
 *           examples:
 *             phone: { summary: By phone, value: { phone: '9876543210' } }
 *             email: { summary: By email, value: { email: 'harpreet@example.com' } }
 *     responses:
 *       200:
 *         description: OTP sent
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'OTP sent to your mobile number' }
 *                 data:
 *                   type: object
 *                   properties:
 *                     channel: { type: string, enum: [sms, email], example: sms }
 *                     expires_in: { type: integer, example: 300, description: Seconds }
 *                     resend_after: { type: integer, example: 30, description: Seconds before "Resend" can be enabled }
 *                     dev_otp: { type: string, example: '482913', description: Development only }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */
router.post('/otp/send', otpLimiter, v.sendOtp, validate, ctrl.sendOtp);

/**
 * @swagger
 * /auth/otp/verify:
 *   post:
 *     tags: [Auth]
 *     summary: Verify OTP → log in, or create the account if new
 *     description: |
 *       Step 2. **One endpoint for both login and signup.**
 *
 *       - Existing account → **200** `is_new_user: false`.
 *       - New phone/email → account is created → **201** `is_new_user: true`. Show the profile step, then call `PATCH /me`.
 *       - `app` decides the role of a new account: `customer` → customer, `vendor` → vendor_owner.
 *         An existing account can only sign in to the app that matches its role (otherwise **403**).
 *       - `name` / `language` / `city_id` are only used when the account is new.
 *       - Wrong code → **400** with `attempts_left`. After 5 wrong tries the OTP is dead → request a new one.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - type: object
 *                 required: [otp, app]
 *                 properties:
 *                   phone: { type: string, example: '9876543210' }
 *                   email: { type: string }
 *                   otp: { type: string, example: '482913' }
 *                   app: { type: string, enum: [customer, vendor], example: customer }
 *                   name: { type: string, example: 'Harpreet Singh' }
 *                   language: { type: string, enum: [en, hi, pa] }
 *                   city_id: { type: string, format: uuid }
 *               - $ref: '#/components/schemas/DeviceInfo'
 *           examples:
 *             customer:
 *               summary: Customer app
 *               value: { phone: '9876543210', otp: '482913', app: customer, name: 'Harpreet Singh', platform: android, fcm_token: 'fcm-registration-token' }
 *             vendor:
 *               summary: Vendor app
 *               value: { phone: '9876501234', otp: '482913', app: vendor, name: 'Lens & Light Studio' }
 *     responses:
 *       200:
 *         description: Logged in
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Logged in' }
 *                 data: { $ref: '#/components/schemas/LoginResult' }
 *       201:
 *         description: Account created and logged in
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Account created' }
 *                 data: { $ref: '#/components/schemas/LoginResult' }
 *       400:
 *         description: Wrong, expired or already-used OTP
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: false }
 *                 message: { type: string, example: 'Invalid OTP' }
 *                 attempts_left: { type: integer, example: 4 }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */
router.post('/otp/verify', otpLimiter, v.verifyOtp, validate, ctrl.verifyOtp);

/**
 * @swagger
 * /auth/social:
 *   post:
 *     tags: [Auth]
 *     summary: Login / signup with Google or Apple
 *     description: |
 *       Send the **ID token** from the Google / Apple sign-in SDK (not the access token).
 *
 *       - If the provider's verified email already belongs to an account, the provider is linked to it.
 *       - Apple sends the user's name only on the very first sign-in — pass it as `name`.
 *       - Server needs `GOOGLE_CLIENT_IDS` / `APPLE_CLIENT_IDS` set, otherwise **501**.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - type: object
 *                 required: [provider, id_token, app]
 *                 properties:
 *                   provider: { type: string, enum: [google, apple], example: google }
 *                   id_token: { type: string }
 *                   app: { type: string, enum: [customer, vendor], example: customer }
 *                   name: { type: string }
 *                   language: { type: string, enum: [en, hi, pa] }
 *                   city_id: { type: string, format: uuid }
 *               - $ref: '#/components/schemas/DeviceInfo'
 *     responses:
 *       200:
 *         description: Logged in
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Logged in' }
 *                 data: { $ref: '#/components/schemas/LoginResult' }
 *       201: { description: Account created — same body as 200 with is_new_user true }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       501: { description: Provider not configured on the server }
 */
router.post('/social', loginLimiter, v.social, validate, ctrl.social);

/**
 * @swagger
 * /auth/admin/login:
 *   post:
 *     tags: [Auth]
 *     summary: Admin panel login (admin / support / finance)
 *     description: Email + password. Staff accounts are created by an admin via `POST /admin/users`. 10 attempts per 15 min per IP.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - type: object
 *                 required: [email, password]
 *                 properties:
 *                   email: { type: string, example: 'admin@artcrew.in' }
 *                   password: { type: string, example: 'Admin@12345' }
 *               - $ref: '#/components/schemas/DeviceInfo'
 *     responses:
 *       200:
 *         description: Logged in
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Logged in' }
 *                 data:
 *                   type: object
 *                   properties:
 *                     user: { $ref: '#/components/schemas/User' }
 *                     tokens: { $ref: '#/components/schemas/Tokens' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */
router.post('/admin/login', loginLimiter, v.adminLogin, validate, ctrl.adminLogin);

/**
 * @swagger
 * /auth/refresh:
 *   post:
 *     tags: [Auth]
 *     summary: Get a new access token (rotates the refresh token)
 *     description: |
 *       Call when any request returns **401 "Access token expired"**, then retry that request.
 *
 *       Each refresh token works **once** — save the new `refresh_token` from the response.
 *       Sending an already-used token is treated as theft and logs that device out.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refresh_token]
 *             properties:
 *               refresh_token: { type: string }
 *     responses:
 *       200:
 *         description: New token pair
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 'Token refreshed' }
 *                 data:
 *                   type: object
 *                   properties:
 *                     tokens: { $ref: '#/components/schemas/Tokens' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.post('/refresh', v.refresh, validate, ctrl.refresh);

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     tags: [Auth]
 *     summary: Log out this device (or all devices)
 *     description: Ends the session and removes its push token. `all_devices` true logs out everywhere.
 *     security: [{ BearerAuth: [] }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               all_devices: { type: boolean, default: false }
 *     responses:
 *       200:
 *         description: Logged out
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
router.post('/logout', authenticate, v.logout, validate, ctrl.logout);

module.exports = router;
