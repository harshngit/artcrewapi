const bcrypt = require('bcryptjs');
const { withTransaction } = require('../config/db');
const UserModel = require('../models/user.model');
const SessionModel = require('../models/session.model');
const DeviceModel = require('../models/device.model');
const AddressModel = require('../models/address.model');
const PreferenceModel = require('../models/preference.model');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const { successResponse } = require('../utils/response');

const pick = (obj, keys) =>
  keys.reduce((acc, k) => {
    if (obj[k] !== undefined) acc[k] = obj[k];
    return acc;
  }, {});

// ─────────────────────────── Profile ───────────────────────────

// GET /me
const getMe = async (req, res) => {
  const user = await UserModel.findById(req.user.id);
  if (!user) throw new AppError(404, 'User not found');
  return successResponse(res, 200, 'Profile fetched', user);
};

// PATCH /me — name, email, profile_image, language, city_id
const updateMe = async (req, res) => {
  const fields = pick(req.body, ['name', 'email', 'profile_image', 'language', 'city_id']);
  if (!Object.keys(fields).length) throw new AppError(400, 'Nothing to update');

  const current = await UserModel.findById(req.user.id);
  if (fields.email !== undefined && fields.email !== current.email) {
    const taken = await UserModel.findBy('email', fields.email);
    if (taken) throw new AppError(409, 'This email is already used by another account');
    fields.is_email_verified = false;
  }

  const user = await UserModel.update(req.user.id, fields);
  return successResponse(res, 200, 'Profile updated', user);
};

// POST /me/password — staff accounts (or anyone who has a password set).
const changePassword = async (req, res) => {
  const hash = await UserModel.getPasswordHash(req.user.id);
  if (!hash) throw new AppError(400, 'This account does not use a password');
  if (!(await bcrypt.compare(req.body.current_password, hash))) {
    throw new AppError(400, 'Current password is incorrect');
  }

  await UserModel.update(req.user.id, { password_hash: await bcrypt.hash(req.body.new_password, 12) });
  await audit({ actorId: req.user.id, action: 'user.password_changed', entity: 'user', entityId: req.user.id, ip: req.ip });
  return successResponse(res, 200, 'Password changed');
};

// DELETE /me — account deletion request (DPDP). Soft-deletes and ends every session;
// phone/email become free to register again.
const deleteMe = async (req, res) => {
  await withTransaction(async (db) => {
    await UserModel.softDelete(req.user.id, db);
    await SessionModel.revokeAllForUser(req.user.id, db);
    await DeviceModel.deleteAllForUser(req.user.id, db);
    await audit(
      { actorId: req.user.id, action: 'user.self_deleted', entity: 'user', entityId: req.user.id, meta: { reason: req.body.reason || null }, ip: req.ip },
      db
    );
  });
  return successResponse(res, 200, 'Your account has been deleted');
};

// GET /me/sessions — devices currently logged in.
const listSessions = async (req, res) => {
  const sessions = await SessionModel.listActiveForUser(req.user.id);
  const data = sessions.map((s) => ({ ...s, is_current: s.id === req.user.sessionId }));
  return successResponse(res, 200, 'Sessions fetched', data);
};

// ─────────────────────────── Addresses ───────────────────────────

const ADDRESS_FIELDS = ['label', 'line1', 'line2', 'landmark', 'area', 'city_id', 'city_name', 'state', 'pincode', 'lat', 'lng', 'is_default'];

// GET /me/addresses
const listAddresses = async (req, res) => {
  const addresses = await AddressModel.listForUser(req.user.id);
  return successResponse(res, 200, 'Addresses fetched', addresses);
};

// GET /me/addresses/:id
const getAddress = async (req, res) => {
  const address = await AddressModel.findForUser(req.user.id, req.params.id);
  if (!address) throw new AppError(404, 'Address not found');
  return successResponse(res, 200, 'Address fetched', address);
};

// POST /me/addresses — the first address is always the default.
const createAddress = async (req, res) => {
  const data = pick(req.body, ADDRESS_FIELDS);
  const address = await withTransaction(async (db) => {
    const count = await AddressModel.countForUser(req.user.id, db);
    if (count >= 20) throw new AppError(400, 'You can save up to 20 addresses');
    if (count === 0) data.is_default = true;
    if (data.is_default) await AddressModel.clearDefault(req.user.id, db);
    return AddressModel.create(req.user.id, data, db);
  });
  return successResponse(res, 201, 'Address added', address);
};

// PATCH /me/addresses/:id
const updateAddress = async (req, res) => {
  const data = pick(req.body, ADDRESS_FIELDS);
  const address = await withTransaction(async (db) => {
    const existing = await AddressModel.findForUser(req.user.id, req.params.id, db);
    if (!existing) throw new AppError(404, 'Address not found');
    // Un-setting the only default would leave none; ignore that rather than error.
    if (data.is_default === false && existing.is_default) delete data.is_default;
    if (data.is_default) await AddressModel.clearDefault(req.user.id, db);
    return AddressModel.update(req.user.id, req.params.id, data, db);
  });
  return successResponse(res, 200, 'Address updated', address);
};

// DELETE /me/addresses/:id
const deleteAddress = async (req, res) => {
  await withTransaction(async (db) => {
    const existing = await AddressModel.findForUser(req.user.id, req.params.id, db);
    if (!existing) throw new AppError(404, 'Address not found');
    await AddressModel.softDelete(req.user.id, req.params.id, db);
    if (existing.is_default) await AddressModel.promoteLatestToDefault(req.user.id, db);
  });
  return successResponse(res, 200, 'Address deleted');
};

// ─────────────────────────── Preferences ───────────────────────────

// GET /me/preferences
const getPreferences = async (req, res) => {
  const prefs = await PreferenceModel.get(req.user.id);
  return successResponse(res, 200, 'Preferences fetched', prefs);
};

// PATCH /me/preferences
const updatePreferences = async (req, res) => {
  const data = pick(req.body, ['categories', 'styles', 'budget_min', 'budget_max', 'notification_settings']);
  if (!Object.keys(data).length) throw new AppError(400, 'Nothing to update');

  const current = await PreferenceModel.get(req.user.id);
  const min = data.budget_min !== undefined ? data.budget_min : current.budget_min;
  const max = data.budget_max !== undefined ? data.budget_max : current.budget_max;
  if (min != null && max != null && min > max) throw new AppError(422, 'budget_min cannot be greater than budget_max');

  const prefs = await PreferenceModel.upsert(req.user.id, data);
  return successResponse(res, 200, 'Preferences updated', prefs);
};

// ─────────────────────────── Devices (FCM) ───────────────────────────

// POST /me/devices
const registerDevice = async (req, res) => {
  const device = await DeviceModel.upsert({
    userId: req.user.id,
    sessionId: req.user.sessionId,
    fcmToken: req.body.fcm_token,
    platform: req.body.platform,
    app: req.user.app,
    deviceName: req.body.device_name,
  });
  return successResponse(res, 200, 'Device registered', device);
};

// DELETE /me/devices — stop push to one token (e.g. user turned off notifications on that phone).
const removeDevice = async (req, res) => {
  await DeviceModel.deleteByToken(req.user.id, req.body.fcm_token);
  return successResponse(res, 200, 'Device removed');
};

module.exports = {
  getMe,
  updateMe,
  changePassword,
  deleteMe,
  listSessions,
  listAddresses,
  getAddress,
  createAddress,
  updateAddress,
  deleteAddress,
  getPreferences,
  updatePreferences,
  registerDevice,
  removeDevice,
};
