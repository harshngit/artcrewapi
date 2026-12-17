// Disputes: the client or the partner of a paid booking reports a problem; support / admin investigate (booking,
// chat, internal notes), then resolve (optionally with a refund to the client) or reject, with a written resolution
// both parties see.
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const { todayIst, addDays } = require('../utils/dates');
const DisputeModel = require('../models/dispute.model');
const BookingModel = require('../models/booking.model');
const BookingService = require('./booking.service');
const Notify = require('./notification.service');

const CATEGORIES = ['no_show', 'late', 'quality', 'deliverables', 'payment', 'behaviour', 'other'];
const STATUSES = ['open', 'in_review', 'resolved', 'rejected'];
const OPEN = ['open', 'in_review'];
const WINDOW_DAYS = 30; // after the last shoot date

const notFound = () => new AppError(404, 'Dispute not found', { code: 'NOT_FOUND' });

// ─────────────────────────── Shapes ───────────────────────────

const base = (d) => ({
  id: d.id,
  code: d.code,
  status: d.status,
  category: d.category,
  description: d.description,
  raised_by_role: d.raised_by_role,
  booking: { id: d.booking_id, code: d.booking_code, status: d.booking_status, dates: d.booking_dates },
  resolution: d.resolution,
  refund_amount: d.refund_amount,
  closed_at: d.closed_at,
  created_at: d.created_at,
  updated_at: d.updated_at,
});

const partyView = (d, userId) => ({ ...base(d), raised_by_me: d.raised_by === userId });

const adminView = async (d, { withNotes = false } = {}) => ({
  ...base(d),
  raised_by: { id: d.raised_by, name: d.raised_by_name },
  client: { id: d.client_id, name: d.client_name, phone: d.client_phone },
  partner: { id: d.partner_id, user_id: d.partner_user_id, name: d.partner_name, phone: d.partner_phone },
  assigned_to: d.assigned_to ? { id: d.assigned_to, name: d.assigned_to_name } : null,
  closed_by: d.closed_by,
  ...(withNotes ? { notes: await DisputeModel.notes(d.id) } : {}),
});

// ─────────────────────────── Client / partner ───────────────────────────

const open = async (user, bookingId, { category, description }, ip) => {
  const b = await BookingModel.findById(bookingId);
  const role = b && (b.client_id === user.id ? 'client' : b.partner_user_id === user.id ? 'partner' : null);
  if (!role || !b.paid_at) throw new AppError(404, 'Booking not found', { code: 'NOT_FOUND' });
  const lastDay = b.date_list[b.date_list.length - 1];
  if (todayIst() > addDays(lastDay, WINDOW_DAYS)) {
    throw new AppError(409, `Disputes can be raised up to ${WINDOW_DAYS} days after the shoot. Contact support.`, {
      code: 'DISPUTE_WINDOW_CLOSED',
    });
  }

  let id;
  try {
    id = await withTransaction(async (db) => {
      const newId = await DisputeModel.create({ bookingId: b.id, raisedBy: user.id, role, category, description }, db);
      await audit(
        { actorId: user.id, action: 'dispute.opened', entity: 'dispute', entityId: newId, meta: { booking_id: b.id, category }, ip },
        db
      );
      return newId;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'uq_disputes_open') {
      throw new AppError(409, 'You already have an open dispute on this booking', { code: 'DISPUTE_EXISTS' });
    }
    throw err;
  }
  const d = await DisputeModel.findById(id);
  await Notify.notify([user.id], {
    type: 'dispute_opened',
    title: `We received your report ${d.code}`,
    body: 'Our support team will look into it and get back to you, usually within 2 working days.',
    data: { screen: 'dispute', dispute_id: d.id, booking_id: b.id },
  });
  return partyView(d, user.id);
};

const listMine = async (user, { limit, offset }) => {
  const { disputes, total } = await DisputeModel.listForUser(user.id, { limit, offset });
  return { disputes: disputes.map((d) => partyView(d, user.id)), total };
};

const getMine = async (user, id) => {
  const d = await DisputeModel.findById(id);
  if (!d || (d.client_id !== user.id && d.partner_user_id !== user.id)) throw notFound();
  return partyView(d, user.id);
};

// ─────────────────────────── Admin ───────────────────────────

const adminList = async (filters) => {
  const { disputes, total } = await DisputeModel.adminList(filters);
  return { disputes: await Promise.all(disputes.map((d) => adminView(d))), total };
};

const adminGet = async (id) => {
  const d = await DisputeModel.findById(id);
  if (!d) throw notFound();
  return adminView(d, { withNotes: true });
};

const addNote = async (actor, id, note, ip) => {
  const d = await DisputeModel.findById(id);
  if (!d) throw notFound();
  await DisputeModel.addNote(id, actor.id, note);
  await audit({ actorId: actor.id, action: 'admin.dispute_note', entity: 'dispute', entityId: id, ip });
  return adminView(await DisputeModel.findById(id), { withNotes: true });
};

// PATCH: assign, move to in_review, or close (resolved / rejected) with a resolution and an optional refund.
// A refund needs the admin role. Closing notifies both parties.
const update = async (actor, id, { status, assignedTo, resolution, refundAmount = 0 }, ip) => {
  const closing = ['resolved', 'rejected'].includes(status);
  if (refundAmount > 0 && actor.role !== 'admin') {
    throw new AppError(403, 'Only an admin can resolve with a refund', { code: 'FORBIDDEN' });
  }
  if (refundAmount > 0 && status !== 'resolved') {
    throw new AppError(422, 'A refund can only be given when resolving', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'refund_amount', message: 'Use status resolved' }],
    });
  }

  const before = await withTransaction(async (db) => {
    const d = await DisputeModel.findById(id, db, { forUpdate: true });
    if (!d) throw notFound();
    if (!OPEN.includes(d.status)) throw new AppError(409, `This dispute is already ${d.status}`, { code: 'DISPUTE_CLOSED' });
    if (refundAmount > 0) {
      const max = await BookingService.refundable(d.booking_id, db);
      if (refundAmount > max) {
        throw new AppError(422, `At most ₹${max.toLocaleString('en-IN')} can be refunded on this booking`, {
          code: 'REFUND_TOO_LARGE',
          errors: [{ field: 'refund_amount', message: `Maximum ₹${max}` }],
        });
      }
    }
    const fields = {};
    if (status) fields.status = status;
    if (assignedTo !== undefined) fields.assigned_to = assignedTo;
    if (closing) Object.assign(fields, { resolution, refund_amount: refundAmount, closed_by: actor.id, closed_at: new Date() });
    await DisputeModel.update(id, fields, db);
    await audit(
      {
        actorId: actor.id,
        action: closing ? `admin.dispute_${status}` : 'admin.dispute_updated',
        entity: 'dispute',
        entityId: id,
        meta: {
          status: status ? { from: d.status, to: status } : undefined,
          assigned_to: assignedTo,
          refund_amount: refundAmount || undefined,
        },
        ip,
      },
      db
    );
    return d;
  });

  if (refundAmount > 0) {
    await BookingService.manualRefund(actor, before.booking_id, { amount: refundAmount, reason: `Dispute ${before.code}` }, ip);
  }
  if (closing) {
    await Notify.notify([before.client_id, before.partner_user_id], {
      type: 'dispute_closed',
      title: `Report ${before.code} ${status === 'resolved' ? 'resolved' : 'closed'}`,
      body: resolution,
      data: { screen: 'dispute', dispute_id: id, booking_id: before.booking_id },
    });
  }
  return adminGet(id);
};

module.exports = { CATEGORIES, STATUSES, open, listMine, getMine, adminList, adminGet, addNote, update };
