const router = require('express').Router();
const env = require('../config/env');
const ctrl = require('../controllers/auth.controller');
const v = require('../validations/auth.validation');
const validate = require('../middleware/validate.middleware');
const featureFlag = require('../middleware/featureFlag.middleware');
const { authenticate } = require('../middleware/auth.middleware');
const { otpLimiter, loginLimiter, registerLimiter, passwordLimiter } = require('../middleware/rateLimit.middleware');

const otpEnabled = featureFlag(() => env.auth.otpLoginEnabled);
const socialEnabled = featureFlag(() => env.auth.socialEnabled);

/**
 * @swagger
 * /auth/register:
 *   post:
 *     tags: [Auth]
 *     summary: Create a client or partner account
 *     description: |
 *       Signs the user up and signs them in (returns tokens). Email **and** phone are both required.
 *
 *       - `role: customer` → a client account. `role: partner` → a partner owner account plus a
 *         partner profile in `draft` status; `partner_type` is then required.
 *       - Phone accepts `9876543210`, `09876543210` or `+919876543210`; returned as E.164.
 *       - Password: 8–64 characters with at least one letter and one number.
 *       - Email/phone verification comes later; both flags start `false`.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, phone, password, confirm_password, role]
 *             properties:
 *               name: { type: string, minLength: 2, maxLength: 80, example: 'Harpreet Kaur' }
 *               email: { type: string, format: email, example: 'harpreet@example.com' }
 *               phone: { type: string, example: '9876543210' }
 *               password: { type: string, minLength: 8, maxLength: 64, example: 'Ludhiana2026' }
 *               confirm_password: { type: string, example: 'Ludhiana2026' }
 *               role: { type: string, enum: [customer, partner], example: customer }
 *               partner_type: { type: string, enum: [studio, freelancer, creator], description: Required when role = partner }
 *               platform: { type: string, enum: [android, ios, web] }
 *               device_name: { type: string }
 *               fcm_token: { type: string }
 *           examples:
 *             client:
 *               summary: Client signup
 *               value: { name: 'Harpreet Kaur', email: 'harpreet@example.com', phone: '9876543210', password: 'Ludhiana2026', confirm_password: 'Ludhiana2026', role: customer, platform: android }
 *             partner:
 *               summary: Partner signup (studio)
 *               value: { name: 'Lens Studio', email: 'studio@example.com', phone: '9812345678', password: 'Studio2026', confirm_password: 'Studio2026', role: partner, partner_type: studio }
 *     responses:
 *       201:
 *         description: Account created and signed in
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AuthResult' }
 *             example:
 *               success: true
 *               message: Account created
 *               data:
 *                 user: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Lens Studio', email: 'studio@example.com', phone: '+919812345678', role: vendor_owner, status: active, profile_image: null, language: en, city_id: null, city_name: null, is_email_verified: false, is_phone_verified: false, created_at: '2026-12-15T10:30:00.000Z' }
 *                 partner: { id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', type: studio, status: draft }
 *                 tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'q8VbP3xT0m...', token_type: Bearer, expires_in: 900 }
 *       409:
 *         description: EMAIL_TAKEN or PHONE_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             examples:
 *               email: { value: { success: false, message: 'This email is already registered', code: EMAIL_TAKEN } }
 *               phone: { value: { success: false, message: 'This phone number is already registered', code: PHONE_TAKEN } }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/register', registerLimiter, v.register, validate, ctrl.register);

/**
 * @swagger
 * /auth/login:
 *   post:
 *     tags: [Auth]
 *     summary: Sign in with email or phone + password
 *     description: |
 *       `identifier` may be an email or a phone number (with or without +91). `app` says which app is
 *       signing in: `customer` (client app) or `partner` (partner app). A client account on the partner
 *       app (or vice versa) gets `403 WRONG_APP`. Staff use **POST /auth/admin/login**.
 *
 *       Unknown account and wrong password return the **same** `401 INVALID_CREDENTIALS`.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identifier, password, app]
 *             properties:
 *               identifier: { type: string, example: 'harpreet@example.com' }
 *               password: { type: string, example: 'Ludhiana2026' }
 *               app: { type: string, enum: [customer, partner], example: customer }
 *               platform: { type: string, enum: [android, ios, web] }
 *               device_name: { type: string }
 *               fcm_token: { type: string }
 *           examples:
 *             email: { summary: By email, value: { identifier: 'harpreet@example.com', password: 'Ludhiana2026', app: customer } }
 *             phone: { summary: By phone, value: { identifier: '9812345678', password: 'Studio2026', app: partner, platform: android, fcm_token: 'fcm-token-abc123' } }
 *     responses:
 *       200:
 *         description: Signed in
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/AuthResult' }
 *             example:
 *               success: true
 *               message: Logged in
 *               data:
 *                 user: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Harpreet Kaur', email: 'harpreet@example.com', phone: '+919876543210', role: customer, status: active, profile_image: null, language: en, city_id: null, city_name: null, is_email_verified: false, is_phone_verified: false, created_at: '2026-12-15T10:30:00.000Z' }
 *                 partner: null
 *                 tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'q8VbP3xT0m...', token_type: Bearer, expires_in: 900 }
 *       401:
 *         description: INVALID_CREDENTIALS
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Incorrect email/phone or password', code: INVALID_CREDENTIALS }
 *       403:
 *         description: ACCOUNT_BLOCKED or WRONG_APP
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             examples:
 *               blocked: { value: { success: false, message: 'Your account has been blocked. Please contact support.', code: ACCOUNT_BLOCKED } }
 *               wrongApp: { value: { success: false, message: 'This is a partner account. Please sign in with the Art Crew Partner app.', code: WRONG_APP } }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/login', loginLimiter, v.login, validate, ctrl.login);

/**
 * @swagger
 * /auth/password/forgot:
 *   post:
 *     tags: [Auth]
 *     summary: Send a password reset code
 *     description: |
 *       Always answers **200** with the same message, whether or not the account exists.
 *       If it exists and is active, a 6-digit code is sent by email (email identifier) or SMS (phone identifier).
 *       The code expires in 10 minutes and allows 5 attempts. Use the **same identifier** in /auth/password/reset.
 *
 *       Limits per identifier: 60 s between requests, 5 per hour (`429 RATE_LIMITED` with `retry_after`).
 *       Development only (`RESET_CODE_DEV_MODE=true`): the code is returned as `dev_reset_code`.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identifier]
 *             properties:
 *               identifier: { type: string, example: 'harpreet@example.com' }
 *           example: { identifier: 'harpreet@example.com' }
 *     responses:
 *       200:
 *         description: Generic acknowledgement
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         expires_in: { type: integer, example: 600 }
 *                         resend_after: { type: integer, example: 60 }
 *                         dev_reset_code: { type: string, example: '482913', description: Development only }
 *             example:
 *               success: true
 *               message: 'If an account exists for this email or phone, a reset code has been sent.'
 *               data: { expires_in: 600, resend_after: 60, dev_reset_code: '482913' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/password/forgot', passwordLimiter, v.forgotPassword, validate, ctrl.forgotPassword);

/**
 * @swagger
 * /auth/password/reset:
 *   post:
 *     tags: [Auth]
 *     summary: Set a new password with the reset code
 *     description: |
 *       On success every session of the account is signed out (all devices). No tokens are returned:
 *       send the user to the login screen.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identifier, code, new_password, confirm_password]
 *             properties:
 *               identifier: { type: string, example: 'harpreet@example.com' }
 *               code: { type: string, pattern: '^\d{6}$', example: '482913' }
 *               new_password: { type: string, example: 'NewPassw0rd' }
 *               confirm_password: { type: string, example: 'NewPassw0rd' }
 *           example: { identifier: 'harpreet@example.com', code: '482913', new_password: 'NewPassw0rd', confirm_password: 'NewPassw0rd' }
 *     responses:
 *       200:
 *         description: Password changed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Password reset. Please sign in.' }
 *       400:
 *         description: INVALID_RESET_CODE (wrong, expired, already used, or too many attempts)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This code is invalid or has expired. Request a new one.', code: INVALID_RESET_CODE }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/password/reset', passwordLimiter, v.resetPassword, validate, ctrl.resetPassword);

/**
 * @swagger
 * /auth/refresh:
 *   post:
 *     tags: [Auth]
 *     summary: Get a new access token
 *     description: |
 *       Call once when an API call returns 401. Returns a **new** refresh token: store it and discard the old one.
 *       Re-using an old refresh token signs that device out. If this call fails, sign the user out.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refresh_token]
 *             properties:
 *               refresh_token: { type: string, example: 'q8VbP3xT0m...' }
 *           example: { refresh_token: 'q8VbP3xT0m...' }
 *     responses:
 *       200:
 *         description: New token pair
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         tokens: { $ref: '#/components/schemas/AuthTokens' }
 *             example:
 *               success: true
 *               message: Token refreshed
 *               data: { tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'n3wR3fr35h...', token_type: Bearer, expires_in: 900 } }
 *       401:
 *         description: 'Refresh token invalid, reused or expired: sign the user out'
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Invalid refresh token — please log in again', code: UNAUTHORIZED }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/refresh', v.refresh, validate, ctrl.refresh);

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     tags: [Auth]
 *     summary: Sign out this device (or every device)
 *     description: Ends the current session and removes its push token. `all_devices = true` signs out everywhere.
 *     x-roles: [customer, vendor_owner, vendor_member, admin, support, finance]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               all_devices: { type: boolean, default: false }
 *           example: { all_devices: false }
 *     responses:
 *       200:
 *         description: Signed out
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'Logged out' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/logout', authenticate, v.logout, validate, ctrl.logout);

/**
 * @swagger
 * /auth/admin/login:
 *   post:
 *     tags: [Admin · Auth]
 *     summary: Staff sign-in (admin panel)
 *     description: Email + password for admin / support / finance accounts. Same message for unknown email and wrong password.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, format: email, example: 'admin@artcrew.in' }
 *               password: { type: string, example: 'your-admin-password' }
 *           example: { email: 'admin@artcrew.in', password: 'your-admin-password' }
 *     responses:
 *       200:
 *         description: Signed in
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         user: { $ref: '#/components/schemas/AdminUser' }
 *                         tokens: { $ref: '#/components/schemas/AuthTokens' }
 *             example:
 *               success: true
 *               message: Logged in
 *               data:
 *                 user: { id: '1a2b3c4d-0000-4000-8000-000000000001', name: 'Super Admin', email: 'admin@artcrew.in', role: admin, status: active }
 *                 tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'q8VbP3xT0m...', token_type: Bearer, expires_in: 900 }
 *       401:
 *         description: Wrong email or password
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Invalid email or password', code: UNAUTHORIZED }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/admin/login', loginLimiter, v.adminLogin, validate, ctrl.adminLogin);

// ─────────── Gated: OTP login and social login (off unless the flags are true) ───────────

/**
 * @swagger
 * /auth/otp/send:
 *   post:
 *     tags: [Auth]
 *     deprecated: true
 *     summary: '[Disabled] Send login OTP'
 *     description: |
 *       **Disabled by feature flag (AUTH_OTP_LOGIN_ENABLED).** Returns 404 while the flag is off. Kept for a later release.
 *
 *       Sends a 6-digit code to exactly one of `phone` / `email`. 30 s between resends, 5 per hour.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               phone: { type: string, example: '9876543210' }
 *               email: { type: string, example: 'harpreet@example.com' }
 *           example: { phone: '9876543210' }
 *     responses:
 *       200:
 *         description: OTP sent
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SuccessEnvelope' }
 *             example: { success: true, message: 'OTP sent to your mobile number', data: { channel: sms, expires_in: 300, resend_after: 30 } }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/otp/send', otpEnabled, otpLimiter, v.sendOtp, validate, ctrl.sendOtp);

/**
 * @swagger
 * /auth/otp/verify:
 *   post:
 *     tags: [Auth]
 *     deprecated: true
 *     summary: '[Disabled] Verify OTP and sign in / sign up'
 *     description: '**Disabled by feature flag (AUTH_OTP_LOGIN_ENABLED).** Returns 404 while the flag is off.'
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [otp, app]
 *             properties:
 *               phone: { type: string, example: '9876543210' }
 *               email: { type: string }
 *               otp: { type: string, example: '482913' }
 *               app: { type: string, enum: [customer, vendor] }
 *           example: { phone: '9876543210', otp: '482913', app: customer }
 *     responses:
 *       200:
 *         description: Signed in
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/OtpLoginResult' }
 *             example: { success: true, message: 'Logged in', data: { user: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', role: customer }, tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'q8VbP3xT0m...', token_type: Bearer, expires_in: 900 }, is_new_user: false } }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/otp/verify', otpEnabled, otpLimiter, v.verifyOtp, validate, ctrl.verifyOtp);

/**
 * @swagger
 * /auth/social:
 *   post:
 *     tags: [Auth]
 *     deprecated: true
 *     summary: '[Disabled] Sign in with Google / Apple'
 *     description: '**Disabled by feature flag (AUTH_SOCIAL_ENABLED).** Returns 404 while the flag is off.'
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [provider, id_token, app]
 *             properties:
 *               provider: { type: string, enum: [google, apple] }
 *               id_token: { type: string }
 *               app: { type: string, enum: [customer, vendor] }
 *           example: { provider: google, id_token: 'eyJhbGciOiJSUzI1NiIs...', app: customer }
 *     responses:
 *       200:
 *         description: Signed in
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/OtpLoginResult' }
 *             example: { success: true, message: 'Logged in', data: { user: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', role: customer }, tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'q8VbP3xT0m...', token_type: Bearer, expires_in: 900 }, is_new_user: false } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/social', socialEnabled, loginLimiter, v.social, validate, ctrl.social);

module.exports = router;
