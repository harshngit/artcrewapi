const router = require('express').Router();
const ctrl = require('../controllers/auth.controller');
const v = require('../validations/auth.validation');
const validate = require('../middleware/validate.middleware');
const { authenticate, optionalAuth } = require('../middleware/auth.middleware');
const { otpLimiter, loginLimiter, registerLimiter, passwordLimiter } = require('../middleware/rateLimit.middleware');

/**
 * @swagger
 * /auth/config:
 *   get:
 *     tags: [Auth]
 *     summary: Which sign-in / sign-up options are on
 *     description: |
 *       Call at app start to decide which screens to show.
 *       - `signup_phone_otp_required: false` → skip the OTP step: sign-up is name, email, phone, password
 *         (the phone is saved unverified). `true` → OTP send / verify before **POST /auth/register**.
 *       - `phone_otp_available` → whether **POST /auth/otp/send** can deliver codes at all (SMS provider configured).
 *       - `google_sign_in` → show "Continue with Google".
 *       - `apple_sign_in` → show "Sign in with Apple" (iOS; required by the App Store when Google sign-in is offered).
 *       - Login is always email or phone + password (**POST /auth/login**).
 *     security: []
 *     x-roles: [public]
 *     responses:
 *       200:
 *         description: Options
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
 *                         password_login: { type: boolean, example: true }
 *                         signup_phone_otp_required: { type: boolean, example: false }
 *                         phone_otp_available: { type: boolean, example: false }
 *                         google_sign_in: { type: boolean, example: false }
 *                         apple_sign_in: { type: boolean, example: false }
 *             example: { success: true, message: 'Auth options', data: { password_login: true, signup_phone_otp_required: false, phone_otp_available: false, google_sign_in: false, apple_sign_in: false } }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/config', ctrl.config);

/**
 * @swagger
 * /auth/otp/send:
 *   post:
 *     tags: [Auth]
 *     summary: Send an SMS code to verify a phone number
 *     description: |
 *       Sign-up step "mobile + OTP". Sends a 6-digit code to `phone`; then call **POST /auth/otp/verify**.
 *
 *       - **409 PHONE_TAKEN** when the number already belongs to an account: send the user to login instead.
 *         (A signed-in caller may re-verify their own number.)
 *       - Limits per number: 30 s between sends, 5 per hour (`429 RATE_LIMITED` with `retry_after`); 20 per 15 min per IP.
 *       - The code expires in 5 minutes. Development only: returned as `dev_otp`.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone]
 *             properties:
 *               phone: { type: string, example: '9876543210' }
 *           example: { phone: '9876543210' }
 *     responses:
 *       200:
 *         description: Code sent
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/OtpSent' }
 *             example: { success: true, message: 'Code sent to your mobile number', data: { expires_in: 300, resend_after: 30, dev_otp: '482913' } }
 *       409:
 *         description: PHONE_TAKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'This phone number is already registered', code: PHONE_TAKEN }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       502:
 *         description: SMS_FAILED (SMS provider error; let the user retry)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Could not send the SMS. Please try again in a moment.', code: SMS_FAILED }
 *       503:
 *         description: SMS_NOT_CONFIGURED (no SMS provider yet; check GET /auth/config before showing the OTP step)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Phone verification is not available yet', code: SMS_NOT_CONFIGURED }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/otp/send', otpLimiter, optionalAuth, v.sendOtp, validate, ctrl.sendOtp);

/**
 * @swagger
 * /auth/otp/verify:
 *   post:
 *     tags: [Auth]
 *     summary: Check the SMS code and get a verification_token
 *     description: |
 *       Returns a `verification_token` valid for 15 minutes. Send it with the **same phone** to
 *       **POST /auth/register** (sign-up) or **POST /me/phone** (add / change phone when signed in).
 *
 *       Errors: `OTP_INVALID` (wrong code, with `attempts_left`), `OTP_EXPIRED` (expired / not requested / used),
 *       `OTP_TOO_MANY_ATTEMPTS` (5 wrong tries: request a new code).
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone, code]
 *             properties:
 *               phone: { type: string, example: '9876543210' }
 *               code: { type: string, pattern: '^\d{6}$', example: '482913' }
 *           example: { phone: '9876543210', code: '482913' }
 *     responses:
 *       200:
 *         description: Phone verified
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/PhoneVerified' }
 *             example: { success: true, message: 'Phone number verified', data: { verification_token: 'eyJhbGciOiJIUzI1NiIs...', expires_in: 900 } }
 *       400:
 *         description: OTP_INVALID or OTP_EXPIRED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             examples:
 *               invalid: { value: { success: false, message: 'Incorrect code', code: OTP_INVALID, attempts_left: 4 } }
 *               expired: { value: { success: false, message: 'This code has expired. Request a new one.', code: OTP_EXPIRED } }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429:
 *         description: OTP_TOO_MANY_ATTEMPTS, or the per-IP limit
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Too many wrong attempts. Request a new code.', code: OTP_TOO_MANY_ATTEMPTS }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/otp/verify', otpLimiter, v.verifyOtp, validate, ctrl.verifyOtp);

/**
 * @swagger
 * /auth/register:
 *   post:
 *     tags: [Auth]
 *     summary: Create a client or partner account
 *     description: |
 *       Signs the user up and signs them in (returns tokens). Email **and** phone are both required.
 *
 *       Check **GET /auth/config** first:
 *       - `signup_phone_otp_required: false` (no SMS provider yet) → just send the fields; `verification_token` is
 *         optional and the phone is saved unverified (`is_phone_verified: false`).
 *       - `true` → **POST /auth/otp/send** → **POST /auth/otp/verify** → this call with the `verification_token`.
 *         Without a valid token for this exact phone: `422 PHONE_NOT_VERIFIED` / `400 INVALID_VERIFICATION_TOKEN`.
 *
 *       - `role: customer` → a client account. `role: partner` → a partner owner account plus a
 *         partner profile in `draft` status; `partner_type` is then required.
 *       - Phone accepts `9876543210`, `09876543210` or `+919876543210`; returned as E.164.
 *       - Password: 8–64 characters with at least one letter and one number.
 *       - Email verification comes later (`is_email_verified` starts `false`).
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
 *               verification_token: { type: string, example: 'eyJhbGciOiJIUzI1NiIs...', description: 'From POST /auth/otp/verify for this phone. Required only when GET /auth/config says signup_phone_otp_required.' }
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
 *               value: { name: 'Harpreet Kaur', email: 'harpreet@example.com', phone: '9876543210', verification_token: 'eyJhbGciOiJIUzI1NiIs...', password: 'Ludhiana2026', confirm_password: 'Ludhiana2026', role: customer, platform: android }
 *             partner:
 *               summary: Partner signup (studio)
 *               value: { name: 'Lens Studio', email: 'studio@example.com', phone: '9812345678', verification_token: 'eyJhbGciOiJIUzI1NiIs...', password: 'Studio2026', confirm_password: 'Studio2026', role: partner, partner_type: studio }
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
 *                 user: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Lens Studio', email: 'studio@example.com', phone: '+919812345678', role: vendor_owner, status: active, profile_image: null, language: en, area: null, city_id: null, city_name: null, is_email_verified: false, is_phone_verified: true, created_at: '2026-12-15T10:30:00.000Z' }
 *                 partner: { id: '8b1d3c2e-5f4a-4e6b-9c7d-0a1b2c3d4e5f', type: studio, status: draft }
 *                 tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'q8VbP3xT0m...', token_type: Bearer, expires_in: 900 }
 *       400:
 *         description: INVALID_VERIFICATION_TOKEN (expired, or issued for a different phone)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Phone verification expired or does not match this number. Verify the phone again.', code: INVALID_VERIFICATION_TOKEN }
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
 *     summary: Sign in with email or phone + password (all app users)
 *     description: |
 *       One login for clients and partners. `identifier` may be an email or a phone number (with or without +91).
 *       After login, route by `data.user.role`: `customer` → client screens; `vendor_owner` → partner screens
 *       (use `data.partner.type` and `data.partner.status`).
 *
 *       Unknown account, wrong password, and staff accounts all return the **same** `401 INVALID_CREDENTIALS`.
 *       Staff sign in through **POST /auth/admin/login**.
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identifier, password]
 *             properties:
 *               identifier: { type: string, example: 'harpreet@example.com' }
 *               password: { type: string, example: 'Ludhiana2026' }
 *               app: { type: string, deprecated: true, description: 'ignored; routing is by user.role' }
 *               platform: { type: string, enum: [android, ios, web] }
 *               device_name: { type: string }
 *               fcm_token: { type: string }
 *           examples:
 *             email: { summary: By email, value: { identifier: 'harpreet@example.com', password: 'Ludhiana2026' } }
 *             phone: { summary: By phone, value: { identifier: '9812345678', password: 'Studio2026', platform: android, fcm_token: 'fcm-token-abc123' } }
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
 *         description: ACCOUNT_BLOCKED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Your account has been blocked. Please contact support.', code: ACCOUNT_BLOCKED }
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

/**
 * @swagger
 * /auth/google:
 *   post:
 *     tags: [Auth]
 *     summary: Continue with Google (log in, or sign up on first use)
 *     description: |
 *       Send the **ID token** from the Google Sign-In SDK (not the access token). The server checks it against
 *       `GOOGLE_CLIENT_IDS` (Android, iOS and web client IDs).
 *
 *       - Existing Google account → **200**. Same email already registered with a password → Google is linked to it.
 *       - New account → **201**, `is_new_user: true`. `role` / `partner_type` choose the account type (default customer).
 *       - Google does not give a phone number: `user.phone` is `null` and `is_phone_verified` is `false`. Before the first
 *         booking, verify one with **POST /auth/otp/send** + **POST /auth/otp/verify** + **POST /me/phone**.
 *       - Staff accounts cannot use Google (403).
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id_token]
 *             properties:
 *               id_token: { type: string, example: 'eyJhbGciOiJSUzI1NiIs...' }
 *               role: { type: string, enum: [customer, partner], default: customer, description: 'New accounts only' }
 *               partner_type: { type: string, enum: [studio, freelancer, creator], description: 'Required when role = partner' }
 *               platform: { type: string, enum: [android, ios, web] }
 *               device_name: { type: string }
 *               fcm_token: { type: string }
 *           examples:
 *             client: { summary: Client, value: { id_token: 'eyJhbGciOiJSUzI1NiIs...', platform: android } }
 *             partner: { summary: New freelancer, value: { id_token: 'eyJhbGciOiJSUzI1NiIs...', role: partner, partner_type: freelancer } }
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
 *                     data: { $ref: '#/components/schemas/GoogleAuthResult' }
 *             example:
 *               success: true
 *               message: Logged in
 *               data:
 *                 user: { id: '3f6c2a8e-1b7d-4c55-9a43-8f0e2d1c7b90', name: 'Harpreet Kaur', email: 'harpreet@gmail.com', phone: null, role: customer, status: active, profile_image: 'https://lh3.googleusercontent.com/a/abc', language: en, area: null, city_id: null, city_name: null, is_email_verified: true, is_phone_verified: false, created_at: '2026-12-15T10:30:00.000Z' }
 *                 partner: null
 *                 tokens: { access_token: 'eyJhbGciOi...', refresh_token: 'q8VbP3xT0m...', token_type: Bearer, expires_in: 900 }
 *                 is_new_user: false
 *       201:
 *         description: Account created and signed in (same body, is_new_user true)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/GoogleAuthResult' }
 *       400:
 *         description: GOOGLE_EMAIL_UNVERIFIED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Your Google account has no verified email address', code: GOOGLE_EMAIL_UNVERIFIED }
 *       401:
 *         description: INVALID_GOOGLE_TOKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Google sign-in failed. Please try again.', code: INVALID_GOOGLE_TOKEN }
 *       403:
 *         description: ACCOUNT_BLOCKED, or a staff account
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Your account has been blocked. Please contact support.', code: ACCOUNT_BLOCKED }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       501:
 *         description: GOOGLE_NOT_CONFIGURED (server has no GOOGLE_CLIENT_IDS)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Google sign-in is not configured on the server', code: GOOGLE_NOT_CONFIGURED }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/google', loginLimiter, v.google, validate, ctrl.google);

/**
 * @swagger
 * /auth/apple:
 *   post:
 *     tags: [Auth]
 *     summary: Sign in with Apple (log in, or sign up on first use)
 *     description: |
 *       Send the **identity token** (`identityToken`) from Sign in with Apple. The server checks Apple's signature and
 *       that the token was issued for `APPLE_CLIENT_IDS` (the iOS Bundle ID / Services ID).
 *
 *       - Apple gives the user's **name only on the very first sign-in**, and only to the app: send it as `name` then.
 *       - If you passed a nonce to Apple (its SHA-256), send the **raw** `nonce` too; it is checked.
 *       - Existing Apple account → **200**. Same email already registered → Apple is linked to it.
 *       - New account → **201**, `is_new_user: true`. `role` / `partner_type` choose the account type (default customer).
 *         Needs an email: request the email scope ("Hide My Email" relay addresses are fine); without one
 *         → 400 APPLE_EMAIL_REQUIRED.
 *       - Apple does not give a phone number: verify one before the first booking (POST /auth/otp/* + POST /me/phone).
 *       - Staff accounts cannot use Apple (403).
 *     security: []
 *     x-roles: [public]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [identity_token]
 *             properties:
 *               identity_token: { type: string, example: 'eyJraWQiOiJXNldjT0tCIiwiYWxnIjoiUlMyNTYifQ...' }
 *               nonce: { type: string, description: 'The raw nonce, if you gave Apple its SHA-256' }
 *               name: { type: string, description: 'First sign-in only: the name Apple returned to the app' }
 *               role: { type: string, enum: [customer, partner], default: customer, description: 'New accounts only' }
 *               partner_type: { type: string, enum: [studio, freelancer, creator], description: 'Required when role = partner' }
 *               platform: { type: string, enum: [android, ios, web] }
 *               device_name: { type: string }
 *               fcm_token: { type: string }
 *           examples:
 *             first: { summary: First sign-in (client), value: { identity_token: 'eyJraWQi...', nonce: 'r4nd0m-n0nce', name: 'Harpreet Kaur', platform: ios } }
 *             again: { summary: Later sign-ins, value: { identity_token: 'eyJraWQi...', platform: ios } }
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
 *                     data: { $ref: '#/components/schemas/GoogleAuthResult' }
 *       201:
 *         description: Account created and signed in (same body, is_new_user true)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessEnvelope'
 *                 - type: object
 *                   properties:
 *                     data: { $ref: '#/components/schemas/GoogleAuthResult' }
 *       400:
 *         description: APPLE_EMAIL_REQUIRED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         description: INVALID_APPLE_TOKEN
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Apple sign-in failed. Please try again.', code: INVALID_APPLE_TOKEN }
 *       403:
 *         description: ACCOUNT_BLOCKED, or a staff account
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       422: { $ref: '#/components/responses/ValidationError' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       501:
 *         description: APPLE_NOT_CONFIGURED (server has no APPLE_CLIENT_IDS)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *             example: { success: false, message: 'Apple sign-in is not configured on the server', code: APPLE_NOT_CONFIGURED }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.post('/apple', loginLimiter, v.apple, validate, ctrl.apple);

module.exports = router;
