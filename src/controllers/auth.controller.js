const bcrypt = require('bcryptjs');
const env = require('../config/env');
const AuthService = require('../services/auth.service');
const PasswordService = require('../services/password.service');
const PhoneVerification = require('../services/phoneVerification.service');
const UserModel = require('../models/user.model');
const AppError = require('../utils/AppError');
const { successResponse } = require('../utils/response');

const deviceFromRequest = (req) => ({
  platform: req.body.platform,
  deviceName: req.body.device_name,
  fcmToken: req.body.fcm_token,
  userAgent: req.get('user-agent'),
  ip: req.ip,
});

// GET /auth/config — which sign-in / sign-up options this server offers right now. The app reads it at startup.
const config = async (req, res) =>
  successResponse(res, 200, 'Auth options', {
    password_login: true,
    signup_phone_otp_required: env.auth.signupPhoneOtpRequired,
    phone_otp_available: PhoneVerification.canSendCodes(),
    google_sign_in: env.google.clientIds.length > 0,
    apple_sign_in: env.apple.clientIds.length > 0,
  });

// POST /auth/otp/send — SMS code to verify a phone (sign-up, or adding a phone later when signed in).
const sendOtp = async (req, res) => {
  const result = await PhoneVerification.sendCode({ phone: req.body.phone, userId: req.user ? req.user.id : null, ip: req.ip });
  return successResponse(res, 200, 'Code sent to your mobile number', result);
};

// POST /auth/otp/verify — checks the code and returns a short-lived verification_token for /auth/register or /me/phone.
const verifyOtp = async (req, res) => {
  const result = await PhoneVerification.verifyCode({ phone: req.body.phone, code: req.body.code });
  return successResponse(res, 200, 'Phone number verified', result);
};

// POST /auth/google — log in, or sign up on first use.
const google = async (req, res) => {
  const result = await AuthService.loginWithGoogle({
    idToken: req.body.id_token,
    role: req.body.role,
    partnerType: req.body.partner_type,
    device: deviceFromRequest(req),
  });
  return successResponse(res, result.is_new_user ? 201 : 200, result.is_new_user ? 'Account created' : 'Logged in', result);
};

// POST /auth/apple — log in, or sign up on first use.
const apple = async (req, res) => {
  const result = await AuthService.loginWithApple({
    identityToken: req.body.identity_token,
    nonce: req.body.nonce,
    name: req.body.name,
    role: req.body.role,
    partnerType: req.body.partner_type,
    device: deviceFromRequest(req),
  });
  return successResponse(res, result.is_new_user ? 201 : 200, result.is_new_user ? 'Account created' : 'Logged in', result);
};

// POST /auth/admin/login — email + password for admin / support / finance staff.
const adminLogin = async (req, res) => {
  const { email, password } = req.body;
  const user = await UserModel.findStaffByEmailWithPassword(email);

  // Same message for unknown email and wrong password, so emails can't be enumerated.
  const ok = user && user.password_hash && (await bcrypt.compare(password, user.password_hash));
  if (!ok) throw new AppError(401, 'Invalid email or password');

  delete user.password_hash;
  AuthService.assertCanUseApp(user, 'admin');
  const tokens = await AuthService.issueSession(user, { app: 'admin', ...deviceFromRequest(req) });
  return successResponse(res, 200, 'Logged in', { user, tokens });
};

// POST /auth/refresh
const refresh = async (req, res) => {
  const tokens = await AuthService.refresh(req.body.refresh_token);
  return successResponse(res, 200, 'Token refreshed', { tokens });
};

// POST /auth/logout — current device, or every device with { all_devices: true }.
const logout = async (req, res) => {
  await AuthService.logout({
    userId: req.user.id,
    sessionId: req.user.sessionId,
    allDevices: req.body.all_devices === true,
  });
  return successResponse(res, 200, req.body.all_devices ? 'Logged out from all devices' : 'Logged out');
};

// ─────────────────────────── M1 password auth ───────────────────────────

// POST /auth/register
const register = async (req, res) => {
  const { name, email, phone, password, role, partner_type: partnerType, verification_token: verificationToken } = req.body;
  const result = await PasswordService.register({
    name,
    email,
    phone,
    password,
    role,
    partnerType,
    verificationToken,
    device: deviceFromRequest(req),
  });
  return successResponse(res, 201, 'Account created', result);
};

// POST /auth/login — one login for every app user; `app` in the body is ignored (routing is by user.role).
const login = async (req, res) => {
  const { identifier, identifier_type: identifierType, password } = req.body;
  const result = await PasswordService.login({ identifierType, identifier, password, device: deviceFromRequest(req) });
  return successResponse(res, 200, 'Logged in', result);
};

const FORGOT_MESSAGE = 'If an account exists for this email or phone, a reset code has been sent.';

// POST /auth/password/forgot — always 200 with the same message.
const forgotPassword = async (req, res) => {
  const { identifier, identifier_type: identifierType } = req.body;
  const data = await PasswordService.forgotPassword({ identifierType, identifier, ip: req.ip });
  return successResponse(res, 200, FORGOT_MESSAGE, {
    expires_in: env.reset.expiryMinutes * 60,
    resend_after: env.reset.resendSeconds,
    ...data,
  });
};

// POST /auth/password/reset
const resetPassword = async (req, res) => {
  const { identifier, identifier_type: identifierType, code, new_password: newPassword } = req.body;
  await PasswordService.resetPassword({ identifierType, identifier, code, newPassword, ip: req.ip });
  return successResponse(res, 200, 'Password reset. Please sign in.');
};

module.exports = { config, sendOtp, verifyOtp, google, apple, adminLogin, refresh, logout, register, login, forgotPassword, resetPassword };
