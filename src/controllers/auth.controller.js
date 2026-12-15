const bcrypt = require('bcryptjs');
const AuthService = require('../services/auth.service');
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

// POST /auth/otp/send
const sendOtp = async (req, res) => {
  const { phone, email } = req.body;
  const result = await AuthService.sendOtp({
    identifier: phone || email,
    channel: phone ? 'sms' : 'email',
    ip: req.ip,
  });
  return successResponse(res, 200, `OTP sent to your ${phone ? 'mobile number' : 'email'}`, result);
};

// POST /auth/otp/verify — logs in, or signs up if the number/email is new.
const verifyOtp = async (req, res) => {
  const { phone, email, otp, app, name, language, city_id: cityId } = req.body;
  const result = await AuthService.loginWithOtp({
    phone,
    email,
    otp,
    app,
    name,
    language,
    cityId,
    device: deviceFromRequest(req),
  });
  return successResponse(res, result.is_new_user ? 201 : 200, result.is_new_user ? 'Account created' : 'Logged in', result);
};

// POST /auth/social
const social = async (req, res) => {
  const { provider, id_token: idToken, app, name, language, city_id: cityId } = req.body;
  const result = await AuthService.loginWithSocial({
    provider,
    idToken,
    app,
    name,
    language,
    cityId,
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

module.exports = { sendOtp, verifyOtp, social, adminLogin, refresh, logout };
