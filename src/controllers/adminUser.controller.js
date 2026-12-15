const bcrypt = require('bcryptjs');
const env = require('../config/env');
const { withTransaction } = require('../config/db');
const UserModel = require('../models/user.model');
const SessionModel = require('../models/session.model');
const DeviceModel = require('../models/device.model');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const { ROLES } = require('../validations/user.validation');

const USER_STATUSES = ['active', 'blocked', 'deleted'];

// GET /admin/users?page=&limit=&role=&status=&city_id=&q=&include_deleted=
const listUsers = async (req, res) => {
  const pg = getPagination(req.query);
  const { role, status, city_id: cityId, q } = req.query;
  if (role && !ROLES.includes(role)) throw new AppError(422, `role must be one of ${ROLES.join(', ')}`);
  if (status && !USER_STATUSES.includes(status)) throw new AppError(422, `status must be one of ${USER_STATUSES.join(', ')}`);

  const { users, total } = await UserModel.list({
    role,
    status,
    cityId,
    q: q ? String(q).trim() : undefined,
    includeDeleted: req.query.include_deleted === 'true' || status === 'deleted',
    limit: pg.limit,
    offset: pg.offset,
  });
  return successResponse(res, 200, 'Users fetched', users, paginationMeta(pg, total));
};

// GET /admin/users/:id
const getUser = async (req, res) => {
  const user = await UserModel.findById(req.params.id, { includeDeleted: true });
  if (!user) throw new AppError(404, 'User not found');
  const sessions = await SessionModel.listActiveForUser(user.id);
  return successResponse(res, 200, 'User fetched', { ...user, active_sessions: sessions });
};

const assertIdentifiersFree = async ({ phone, email }, exceptId = null) => {
  if (phone) {
    const u = await UserModel.findBy('phone', phone);
    if (u && u.id !== exceptId) throw new AppError(409, 'Phone number is already registered');
  }
  if (email) {
    const u = await UserModel.findBy('email', email);
    if (u && u.id !== exceptId) throw new AppError(409, 'Email is already registered');
  }
};

// POST /admin/users — create any user; staff (admin/support/finance) get email + password login.
const createUser = async (req, res) => {
  const { role, name, phone, email, password, language, city_id: cityId } = req.body;
  await assertIdentifiersFree({ phone, email });

  const user = await withTransaction(async (db) => {
    const created = await UserModel.create(
      {
        role,
        name,
        phone: phone || undefined,
        email: email || undefined,
        password_hash: password ? await bcrypt.hash(password, env.bcryptRounds) : undefined,
        language,
        city_id: cityId || undefined,
        auth_provider: password ? 'password' : phone ? 'phone' : 'email',
      },
      db
    );
    await audit(
      { actorId: req.user.id, action: 'admin.user_created', entity: 'user', entityId: created.id, meta: { role }, ip: req.ip },
      db
    );
    return created;
  });

  return successResponse(res, 201, 'User created', user);
};

// PATCH /admin/users/:id — profile, role, status (active/blocked), password reset.
const updateUser = async (req, res) => {
  const target = await UserModel.findById(req.params.id);
  if (!target) throw new AppError(404, 'User not found');

  const { password, ...rest } = req.body;
  const fields = {};
  for (const key of ['name', 'phone', 'email', 'role', 'status', 'profile_image', 'language', 'city_id']) {
    if (rest[key] !== undefined) fields[key] = rest[key];
  }
  if (password) fields.password_hash = await bcrypt.hash(password, env.bcryptRounds);
  if (!Object.keys(fields).length) throw new AppError(400, 'Nothing to update');

  if (target.id === req.user.id && (fields.role || fields.status)) {
    throw new AppError(400, 'You cannot change your own role or status');
  }
  if (fields.phone === null && !(fields.email ?? target.email)) throw new AppError(422, 'User must keep a phone or email');
  if (fields.email === null && !(fields.phone ?? target.phone)) throw new AppError(422, 'User must keep a phone or email');
  await assertIdentifiersFree({ phone: fields.phone, email: fields.email }, target.id);

  if (fields.phone && fields.phone !== target.phone) fields.is_phone_verified = false;
  if (fields.email && fields.email !== target.email) fields.is_email_verified = false;

  const user = await withTransaction(async (db) => {
    const updated = await UserModel.update(target.id, fields, db);

    // Blocking, a role change or a password reset ends every existing session.
    const endSessions =
      (fields.status === 'blocked' && target.status !== 'blocked') ||
      (fields.role && fields.role !== target.role) ||
      !!fields.password_hash;
    if (endSessions) {
      await SessionModel.revokeAllForUser(target.id, db);
      await DeviceModel.deleteAllForUser(target.id, db);
    }

    const changes = Object.keys(fields).filter((k) => k !== 'password_hash');
    await audit(
      {
        actorId: req.user.id,
        action: 'admin.user_updated',
        entity: 'user',
        entityId: target.id,
        meta: {
          changed: password ? [...changes, 'password'] : changes,
          ...(fields.role ? { role: { from: target.role, to: fields.role } } : {}),
          ...(fields.status ? { status: { from: target.status, to: fields.status } } : {}),
        },
        ip: req.ip,
      },
      db
    );
    return updated;
  });

  return successResponse(res, 200, 'User updated', user);
};

// DELETE /admin/users/:id — soft delete + end all sessions.
const deleteUser = async (req, res) => {
  if (req.params.id === req.user.id) throw new AppError(400, 'You cannot delete your own account here');
  const target = await UserModel.findById(req.params.id);
  if (!target) throw new AppError(404, 'User not found');

  await withTransaction(async (db) => {
    await UserModel.softDelete(target.id, db);
    await SessionModel.revokeAllForUser(target.id, db);
    await DeviceModel.deleteAllForUser(target.id, db);
    await audit(
      { actorId: req.user.id, action: 'admin.user_deleted', entity: 'user', entityId: target.id, meta: { role: target.role }, ip: req.ip },
      db
    );
  });

  return successResponse(res, 200, 'User deleted');
};

module.exports = { listUsers, getUser, createUser, updateUser, deleteUser };
