// Support tickets: an app user raises any problem; support answers in a conversation, with internal notes,
// assignment, priority and a first-response SLA. Booking complaints that need a ruling / refund are disputes
// (dispute.service.js); tickets are for everything else (and can link a booking for context).
const pool = require('../config/db');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const { todayIst, addDays } = require('../utils/dates');
const TicketModel = require('../models/ticket.model');
const BookingModel = require('../models/booking.model');
const UserModel = require('../models/user.model');
const StorageService = require('./storage.service');
const Notify = require('./notification.service');

const STAFF = ['admin', 'support'];
const MAX_OPEN = 5;
const REOPEN_DAYS = 7;
const AUTO_CLOSE_DAYS = 7;
const URL_TTL = 60 * 60;
// First staff reply due within (hours), by priority.
const SLA_HOURS = { urgent: 1, high: 4, normal: 8, low: 24 };

const notFound = () => new AppError(404, 'Ticket not found', { code: 'NOT_FOUND' });
const badStatus = (message) => new AppError(409, message, { code: 'INVALID_STATUS' });
const dueAt = (priority, from = Date.now()) => new Date(from + SLA_HOURS[priority] * 3600000);

// ─────────────────────────── Shapes ───────────────────────────

const withUrls = (attachments) =>
  Promise.all(
    (attachments || []).map(async (a) => ({
      content_type: a.content_type,
      url: await StorageService.privateUrl(a.key, a.content_type, URL_TTL),
    }))
  );

const messageView = async (m) => ({
  id: m.id,
  author_role: m.author_role,
  author: m.author_role === 'system' ? null : m.author,
  body: m.body,
  attachments: await withUrls(m.attachments),
  ...(m.internal ? { internal: true } : {}),
  created_at: m.created_at,
});

const base = (t) => ({
  id: t.id,
  code: t.code,
  category: t.category,
  subject: t.subject,
  status: t.status,
  priority: t.priority,
  booking: t.booking_id ? { id: t.booking_id, code: t.booking_code, status: t.booking_status } : null,
  last_message_at: t.last_message_at,
  last_message_by: t.last_message_by,
  resolved_at: t.resolved_at,
  closed_at: t.closed_at,
  satisfaction_rating: t.satisfaction_rating,
  created_at: t.created_at,
});

const userView = (t) => ({
  ...base(t),
  unread: t.unread ?? (t.last_message_by === 'staff' && (!t.user_last_read_at || t.user_last_read_at < t.last_message_at)),
  can_reopen: canReopen(t),
  can_rate: ['resolved', 'closed'].includes(t.status) && !t.satisfaction_rating,
});

const staffView = (t) => ({
  ...base(t),
  user: { id: t.user_id, name: t.user_name, phone: t.user_phone, email: t.user_email, role: t.user_role },
  assigned_to: t.assigned_to ? { id: t.assigned_to, name: t.assigned_name } : null,
  first_response_due_at: t.first_response_due_at,
  first_response_at: t.first_response_at,
  overdue: t.overdue,
  awaiting_staff: !['resolved', 'closed'].includes(t.status) && t.last_message_by === 'user',
  satisfaction_comment: t.satisfaction_comment,
});

const canReopen = (t) => {
  const since = t.resolved_at || t.closed_at; // the window runs from when it was solved, not from the auto-close
  return ['resolved', 'closed'].includes(t.status) && !!since && new Date(since).getTime() > Date.now() - REOPEN_DAYS * 86400000;
};

// ─────────────────────────── Attachments ───────────────────────────

const createUploads = async (user, files) =>
  Promise.all(
    files.map((f) => StorageService.createTicketUpload({ userId: user.id, contentType: f.content_type, sizeBytes: f.size_bytes }))
  );

// Keys must be the author's own uploads and really an image / PDF.
const checkAttachments = async (user, keys = []) => {
  const prefix = StorageService.ticketPrefix(user.id);
  const errors = [];
  const out = await Promise.all(
    keys.map(async (key, i) => {
      const field = `attachments[${i}]`;
      if (!StorageService.isPrivateKey(key) || !key.startsWith(prefix))
        return errors.push({ field, message: 'Use a key from POST /tickets/uploads' });
      const head = await StorageService.readHead(key);
      if (!head) return errors.push({ field, message: 'File not uploaded yet' });
      const type = StorageService.detectType(head);
      if (!StorageService.DOC_CONTENT_TYPES[type]) return errors.push({ field, message: 'Attach images or PDFs only' });
      return { key, content_type: type };
    })
  );
  if (errors.length) throw new AppError(422, 'Some attachments could not be used', { code: 'INVALID_ATTACHMENTS', errors });
  return out;
};

// ─────────────────────────── User ───────────────────────────

// Payment / refund problems and bookings in the next 2 days are handled first.
const priorityFor = (category, booking) => {
  if (['payment', 'refund'].includes(category)) return 'high';
  if (booking && booking.date_list[0] <= addDays(todayIst(), 2) && booking.date_list[0] >= todayIst()) return 'high';
  return 'normal';
};

const create = async (user, { category, subject, description, bookingId, attachments }, ip) => {
  let booking = null;
  if (bookingId) {
    booking = await BookingModel.findById(bookingId);
    if (!booking || (booking.client_id !== user.id && booking.partner_user_id !== user.id)) {
      throw new AppError(422, 'That booking is not yours', {
        code: 'VALIDATION_ERROR',
        errors: [{ field: 'booking_id', message: 'Unknown booking' }],
      });
    }
  }
  if ((await TicketModel.openCount(user.id)) >= MAX_OPEN) {
    throw new AppError(409, `You already have ${MAX_OPEN} open tickets. Reply on one of them, or wait for them to be solved.`, {
      code: 'TOO_MANY_OPEN',
    });
  }
  const files = await checkAttachments(user, attachments);
  const priority = priorityFor(category, booking);
  const id = await withTransaction(async (db) => {
    const newId = await TicketModel.create(db, { userId: user.id, bookingId, category, subject, priority, dueAt: dueAt(priority) });
    await TicketModel.addMessage(db, { ticketId: newId, authorId: user.id, authorRole: 'user', body: description, attachments: files });
    await TicketModel.update(db, newId, { user_last_read_at: new Date() });
    await audit({ actorId: user.id, action: 'ticket.created', entity: 'ticket', entityId: newId, meta: { category, priority }, ip }, db);
    return newId;
  });
  return getMine(user, id);
};

const loadMine = async (user, id, db, opts) => {
  const t = await TicketModel.findById(id, db, opts);
  if (!t || t.user_id !== user.id) throw notFound();
  return t;
};

const listMine = async (user, { status, limit, offset }) => {
  const { tickets, total } = await TicketModel.listForUser(user.id, { status, limit, offset });
  return { tickets: tickets.map(userView), total };
};

// Opening the ticket marks staff replies as read.
const getMine = async (user, id) => {
  const t = await loadMine(user, id);
  await TicketModel.update(pool, t.id, { user_last_read_at: new Date() });
  const messages = await TicketModel.messages(t.id, { includeInternal: false });
  return { ...userView({ ...t, user_last_read_at: new Date() }), unread: false, messages: await Promise.all(messages.map(messageView)) };
};

// A user reply re-opens resolved tickets and puts the ticket back in the support queue.
const reply = async (user, id, { body, attachments }, ip) => {
  const files = await checkAttachments(user, attachments);
  const t = await withTransaction(async (db) => {
    const row = await loadMine(user, id, db, { forUpdate: true });
    if (row.status === 'closed') throw badStatus('This ticket is closed. Reopen it or raise a new one.');
    await TicketModel.addMessage(db, { ticketId: row.id, authorId: user.id, authorRole: 'user', body, attachments: files });
    await TicketModel.update(db, row.id, {
      status: 'open',
      last_message_at: new Date(),
      last_message_by: 'user',
      user_last_read_at: new Date(),
      resolved_at: null,
    });
    await audit({ actorId: user.id, action: 'ticket.user_reply', entity: 'ticket', entityId: row.id, ip }, db);
    return row;
  });
  if (t.assigned_to) {
    await Notify.notify([t.assigned_to], {
      type: 'ticket_user_reply',
      title: `New reply on ${t.code}`,
      body: String(body || 'Attachment added').slice(0, 150),
      data: { screen: 'ticket', ticket_id: t.id },
    });
  }
  return getMine(user, id);
};

const close = async (user, id, ip) => {
  await withTransaction(async (db) => {
    const t = await loadMine(user, id, db, { forUpdate: true });
    if (t.status === 'closed') throw badStatus('This ticket is already closed');
    await TicketModel.update(db, t.id, { status: 'closed', closed_at: new Date() });
    await TicketModel.addMessage(db, { ticketId: t.id, authorId: user.id, authorRole: 'system', body: 'Closed by the user' });
    await audit({ actorId: user.id, action: 'ticket.closed', entity: 'ticket', entityId: t.id, ip }, db);
  });
  return getMine(user, id);
};

const reopen = async (user, id, { reason }, ip) => {
  await withTransaction(async (db) => {
    const t = await loadMine(user, id, db, { forUpdate: true });
    if (!canReopen(t)) throw badStatus(`Tickets can be reopened within ${REOPEN_DAYS} days of being solved. Raise a new one instead.`);
    await TicketModel.update(db, t.id, {
      status: 'open',
      resolved_at: null,
      closed_at: null,
      last_message_at: new Date(),
      last_message_by: 'user',
      first_response_due_at: t.first_response_at ? t.first_response_due_at : dueAt(t.priority),
    });
    await TicketModel.addMessage(db, {
      ticketId: t.id,
      authorId: user.id,
      authorRole: 'user',
      body: reason || 'Reopened: my issue is not solved',
    });
    await audit({ actorId: user.id, action: 'ticket.reopened', entity: 'ticket', entityId: t.id, ip }, db);
  });
  return getMine(user, id);
};

// Satisfaction after the ticket is solved (once).
const rate = async (user, id, { rating, comment }, ip) => {
  await withTransaction(async (db) => {
    const t = await loadMine(user, id, db, { forUpdate: true });
    if (!['resolved', 'closed'].includes(t.status)) throw badStatus('You can rate support once the ticket is solved');
    if (t.satisfaction_rating) throw new AppError(409, 'You already rated this ticket', { code: 'ALREADY_RATED' });
    await TicketModel.update(db, t.id, { satisfaction_rating: rating, satisfaction_comment: comment || null });
    await audit({ actorId: user.id, action: 'ticket.rated', entity: 'ticket', entityId: t.id, meta: { rating }, ip }, db);
  });
  return getMine(user, id);
};

// ─────────────────────────── Staff ───────────────────────────

const requireTicket = async (id, db, opts) => {
  const t = await TicketModel.findById(id, db, opts);
  if (!t) throw notFound();
  return t;
};

const adminList = async (actor, filters) => {
  const { tickets, total } = await TicketModel.adminList({ ...filters, meId: actor.id });
  return { tickets: tickets.map(staffView), total };
};

const adminGet = async (id) => {
  const t = await requireTicket(id);
  const messages = await TicketModel.messages(t.id, { includeInternal: true });
  return { ...staffView(t), messages: await Promise.all(messages.map(messageView)) };
};

// Reply (public) or internal note. A public reply counts as the first response and waits for the user.
const staffMessage = async (actor, id, { body, attachments, internal = false }, ip) => {
  const files = await checkAttachments(actor, attachments);
  const t = await withTransaction(async (db) => {
    const row = await requireTicket(id, db, { forUpdate: true });
    if (row.status === 'closed' && !internal) throw badStatus('This ticket is closed');
    await TicketModel.addMessage(db, { ticketId: row.id, authorId: actor.id, authorRole: 'staff', body, attachments: files, internal });
    if (!internal) {
      await TicketModel.update(db, row.id, {
        status: ['open', 'in_progress'].includes(row.status) ? 'waiting_on_user' : row.status,
        last_message_at: new Date(),
        last_message_by: 'staff',
        first_response_at: row.first_response_at || new Date(),
        assigned_to: row.assigned_to || actor.id, // replying takes the ticket if nobody has it
      });
    }
    await audit(
      { actorId: actor.id, action: internal ? 'admin.ticket_note' : 'admin.ticket_reply', entity: 'ticket', entityId: row.id, ip },
      db
    );
    return row;
  });
  if (!internal) {
    await Notify.notify([t.user_id], {
      type: 'ticket_reply',
      title: `Support replied on ${t.code}`,
      body: String(body || 'An attachment was added').slice(0, 150),
      data: { screen: 'ticket', ticket_id: t.id },
    });
  }
  return adminGet(id);
};

// Assign, set priority / status. Resolving notifies the user (auto-closes after 7 days without a reply).
const adminUpdate = async (actor, id, { status, priority, assignedTo }, ip) => {
  if (assignedTo) {
    const staff = await UserModel.findById(assignedTo);
    if (!staff || !STAFF.includes(staff.role)) {
      throw new AppError(422, 'assigned_to must be an admin or support user', {
        code: 'VALIDATION_ERROR',
        errors: [{ field: 'assigned_to', message: 'Not staff' }],
      });
    }
  }
  const { before, after } = await withTransaction(async (db) => {
    const t = await requireTicket(id, db, { forUpdate: true });
    if (t.status === 'closed' && status && status !== 'closed') throw badStatus('A closed ticket can only be reopened by the user');
    const fields = {};
    const changes = [];
    if (priority && priority !== t.priority) {
      fields.priority = priority;
      if (!t.first_response_at) fields.first_response_due_at = dueAt(priority, new Date(t.created_at).getTime());
      changes.push(`priority ${t.priority} → ${priority}`);
    }
    if (assignedTo !== undefined && assignedTo !== t.assigned_to) {
      fields.assigned_to = assignedTo;
      changes.push(assignedTo ? 'assigned' : 'unassigned');
    }
    if (status && status !== t.status) {
      fields.status = status;
      if (status === 'resolved') fields.resolved_at = new Date();
      if (status === 'closed') fields.closed_at = new Date();
      changes.push(`status ${t.status} → ${status}`);
    }
    await TicketModel.update(db, t.id, fields);
    if (changes.length) {
      await TicketModel.addMessage(db, {
        ticketId: t.id,
        authorId: actor.id,
        authorRole: 'system',
        body: changes.join(', '),
        internal: true,
      });
    }
    await audit({ actorId: actor.id, action: 'admin.ticket_updated', entity: 'ticket', entityId: t.id, meta: { changes }, ip }, db);
    return { before: t, after: fields };
  });
  if (after.status === 'resolved') {
    await Notify.notify([before.user_id], {
      type: 'ticket_resolved',
      title: `${before.code} is solved`,
      body: `We've marked "${before.subject}" as solved. Not fixed? Reply within ${AUTO_CLOSE_DAYS} days to reopen it.`,
      data: { screen: 'ticket', ticket_id: before.id },
    });
  }
  if (after.assigned_to && after.assigned_to !== actor.id) {
    await Notify.notify([after.assigned_to], {
      type: 'ticket_assigned',
      title: `Ticket ${before.code} assigned to you`,
      body: before.subject,
      data: { screen: 'ticket', ticket_id: before.id },
    });
  }
  return adminGet(id);
};

const stats = () => TicketModel.stats();

// Called by jobs/reminders.js.
const autoClose = () => TicketModel.autoClose(AUTO_CLOSE_DAYS);

module.exports = {
  SLA_HOURS,
  createUploads,
  create,
  listMine,
  getMine,
  reply,
  close,
  reopen,
  rate,
  adminList,
  adminGet,
  staffMessage,
  adminUpdate,
  stats,
  autoClose,
};
