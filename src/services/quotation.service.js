// Quotations (PRD 2.7): the partner prices an enquiry with free line items, an optional discount, the advance %
// and a validity date. Revising keeps the previous version in quotation_revisions. The client accepts (→ the
// same held booking + payment order as instant booking, confirmed on payment), or rejects with a reason.
const PDFDocument = require('pdfkit');
const env = require('../config/env');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const { todayIst, addDays } = require('../utils/dates');
const QuotationModel = require('../models/quotation.model');
const EnquiryModel = require('../models/enquiry.model');
const ScheduleModel = require('../models/schedule.model');
const PartnerModel = require('../models/partner.model');
const UserModel = require('../models/user.model');
const BookingService = require('./booking.service');
const EnquiryService = require('./enquiry.service');
const Notify = require('./notification.service');

const STAFF = ['admin', 'support', 'finance'];
const MAX_VALID_DAYS = 60;
const DEFAULT_VALID_DAYS = 7;
// The advance must at least cover Art Crew's commission.
const minAdvancePercent = () => Math.max(Math.ceil(env.booking.commissionPercent), 10);

const notFound = () => new AppError(404, 'Quotation not found', { code: 'NOT_FOUND' });
const invalid = (field, message) => new AppError(422, message, { code: 'VALIDATION_ERROR', errors: [{ field, message }] });
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const firstName = (n) => String(n || 'The client').split(' ')[0];

// ─────────────────────────── Shape ───────────────────────────

const serialize = (q, { role, revisions = null } = {}) => ({
  id: q.id,
  code: q.code,
  status: q.effective_status,
  revision: q.revision,
  title: q.title,
  enquiry: { id: q.enquiry_id, code: q.enquiry_code, shoot_type: q.shoot_type, location: q.location },
  partner: {
    id: q.partner_id,
    name: q.partner_name,
    type: q.partner_type,
    avatar: q.partner_avatar,
    rating: Number(q.partner_rating),
    review_count: q.partner_review_count,
    verified: q.partner_verified,
  },
  client: { id: q.client_id, name: role === 'partner' ? firstName(q.client_name) : q.client_name },
  dates: q.date_list,
  start_hour: q.start_hour,
  hours: q.hours,
  end_hour: q.start_hour === null ? null : q.start_hour + q.hours,
  items: q.items,
  subtotal: q.subtotal,
  discount: q.discount,
  total: q.total,
  advance_percent: q.advance_percent,
  advance: q.advance,
  balance: q.balance,
  valid_until: q.valid_until_date,
  terms: q.terms,
  reject_reason: q.reject_reason,
  booking: q.booking_id ? { id: q.booking_id, code: q.booking_code, status: q.booking_status } : null,
  can_accept: role === 'client' && acceptable(q),
  created_at: q.created_at,
  updated_at: q.updated_at,
  ...(revisions ? { revisions } : {}),
});

// Sent and valid, or accepted earlier but that booking was never paid (hold ran out): can be accepted (again).
const holdLapsed = (q) =>
  q.booking_status === 'expired' || (q.booking_status === 'held' && new Date(q.booking_hold_expires_at) <= new Date());
const acceptable = (q) =>
  ['open', 'quoted'].includes(q.enquiry_status) && (q.effective_status === 'sent' || (q.status === 'accepted' && holdLapsed(q)));

const roleOf = (q, user) => {
  if (q.client_id === user.id) return 'client';
  if (q.partner_user_id === user.id) return 'partner';
  if (STAFF.includes(user.role)) return 'admin';
  return null;
};

// ─────────────────────────── Pricing ───────────────────────────

// Items: [{ name, description?, quantity, unit_price }] → amounts, subtotal, total, advance, balance.
const priceOf = ({ items, discount = 0, advancePercent }) => {
  const lines = items.map((it) => {
    const quantity = Number(it.quantity) || 1;
    const unitPrice = Number(it.unit_price);
    return { name: it.name, description: it.description || null, quantity, unit_price: unitPrice, amount: quantity * unitPrice };
  });
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  if (discount >= subtotal) throw invalid('discount', 'The discount must be less than the subtotal');
  const total = subtotal - discount;
  const advance = Math.ceil((total * advancePercent) / 100);
  return { items: lines, subtotal, discount, total, advance_percent: advancePercent, advance, balance: total - advance };
};

// Dates / time for the quote (default: the enquiry's), checked against the partner's calendar.
const scheduleFor = async (partner, enquiry, body) => {
  const dates = [...new Set(body.dates || enquiry.date_list)].sort();
  const today = todayIst();
  if (dates[0] < today) throw invalid('dates', 'Quote dates must be today or later');
  let startHour = body.start_hour !== undefined ? body.start_hour : enquiry.start_hour;
  let hours = body.hours !== undefined ? body.hours : enquiry.hours;
  const schedule = await ScheduleModel.getSchedule(partner.id);
  if (!schedule) throw new AppError(409, 'Set your working hours first (PUT /partners/me/schedule)', { code: 'NOT_AVAILABLE' });

  if (partner.type === 'studio') {
    if (dates.length !== 1) throw invalid('dates', 'A studio quote is for one day');
    if (body.full_day) {
      startHour = schedule.open_hour;
      hours = schedule.close_hour - schedule.open_hour;
    }
    if (startHour == null || hours == null) throw invalid('start_hour', 'Set start_hour and hours (or full_day) for a studio');
    if (startHour < schedule.open_hour || startHour + hours > schedule.close_hour) {
      throw invalid('start_hour', `Pick hours between ${schedule.open_hour}:00 and ${schedule.close_hour}:00`);
    }
  } else {
    startHour = null;
    hours = null;
  }
  // Same rules as booking: working days, not blocked, not already booked.
  await BookingService.checkAvailability(partner, schedule, { dates, start_hour: startHour, hours });
  return { dates, start_hour: startHour, hours };
};

const validUntil = (value) => {
  const today = todayIst();
  const v = value || addDays(today, DEFAULT_VALID_DAYS);
  if (v < today) throw invalid('valid_until', 'valid_until cannot be in the past');
  if (v > addDays(today, MAX_VALID_DAYS)) throw invalid('valid_until', `A quotation can be valid for at most ${MAX_VALID_DAYS} days`);
  return v;
};

const advancePercentOf = (value, fallback) => {
  const p = value ?? fallback ?? env.booking.advancePercent;
  if (p < minAdvancePercent()) throw invalid('advance_percent', `The advance must be at least ${minAdvancePercent()}%`);
  return p;
};

// ─────────────────────────── Partner ───────────────────────────

const create = async (user, body, ip) => {
  const enquiry = await EnquiryService.loadForPartner(user, body.enquiry_id);
  if (!['open', 'quoted'].includes(enquiry.effective_status)) {
    throw new AppError(409, 'This enquiry is closed or its date has passed', { code: 'INVALID_STATUS' });
  }
  const partner = await PartnerModel.findById(enquiry.partner_id);
  const when = await scheduleFor(partner, enquiry, body);
  const money = priceOf({ items: body.items, discount: body.discount || 0, advancePercent: advancePercentOf(body.advance_percent) });

  let id;
  try {
    id = await withTransaction(async (db) => {
      const newId = await QuotationModel.create(db, {
        enquiry_id: enquiry.id,
        partner_id: partner.id,
        client_id: enquiry.client_id,
        title: body.title || `${enquiry.shoot_type} shoot`,
        ...when,
        ...money,
        valid_until: validUntil(body.valid_until),
        terms: body.terms,
      });
      await EnquiryModel.update(
        enquiry.id,
        { status: 'quoted', crm_status: enquiry.crm_status === 'new' ? 'contacted' : enquiry.crm_status },
        db
      );
      await audit(
        {
          actorId: user.id,
          action: 'quotation.sent',
          entity: 'quotation',
          entityId: newId,
          meta: { enquiry_id: enquiry.id, total: money.total },
          ip,
        },
        db
      );
      return newId;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'uq_quotations_active') {
      throw new AppError(409, 'This enquiry already has an active quotation. Revise it instead (PATCH /quotations/{id}).', {
        code: 'QUOTATION_EXISTS',
      });
    }
    throw err;
  }
  const q = await QuotationModel.findById(id);
  await Notify.notify([q.client_id], {
    type: 'quotation_received',
    title: 'New quotation',
    body: `${q.partner_name} quoted ${rupees(q.total)} for your ${q.shoot_type} shoot. Valid until ${q.valid_until_date}.`,
    data: { screen: 'quotation', quotation_id: q.id, enquiry_id: q.enquiry_id },
  });
  return serialize(q, { role: 'partner' });
};

const loadAsPartner = async (user, id, db, opts) => {
  const q = await QuotationModel.findById(id, db, opts);
  if (!q || q.partner_user_id !== user.id) throw notFound();
  return q;
};

// Negotiation: change anything; the old version is kept. Only while sent (an expired one can be revived).
const revise = async (user, id, body, ip) => {
  const current = await loadAsPartner(user, id);
  if (current.status !== 'sent') throw new AppError(409, `This quotation is ${current.effective_status}`, { code: 'INVALID_STATUS' });
  const enquiry = await EnquiryModel.findById(current.enquiry_id);
  if (!['open', 'quoted'].includes(enquiry.effective_status)) {
    throw new AppError(409, 'This enquiry is closed or its date has passed', { code: 'INVALID_STATUS' });
  }
  const partner = await PartnerModel.findById(current.partner_id);
  const when =
    body.dates || body.start_hour !== undefined || body.hours !== undefined || body.full_day
      ? await scheduleFor(partner, { ...enquiry, date_list: current.date_list, start_hour: current.start_hour, hours: current.hours }, body)
      : { dates: current.date_list, start_hour: current.start_hour, hours: current.hours };
  const money = priceOf({
    items: body.items || current.items,
    discount: body.discount !== undefined ? body.discount : current.discount,
    advancePercent: advancePercentOf(body.advance_percent, current.advance_percent),
  });

  await withTransaction(async (db) => {
    const locked = await loadAsPartner(user, id, db, { forUpdate: true });
    if (locked.status !== 'sent' || locked.revision !== current.revision) {
      throw new AppError(409, 'The quotation changed meanwhile. Reload and try again.', { code: 'CONFLICT' });
    }
    await QuotationModel.saveRevision(db, id, current.revision, serialize(current));
    await QuotationModel.update(db, id, {
      revision: current.revision + 1,
      title: body.title || current.title,
      ...when,
      ...money,
      valid_until: validUntil(body.valid_until || (current.valid_until_date >= todayIst() ? current.valid_until_date : undefined)),
      terms: body.terms !== undefined ? body.terms : current.terms,
    });
    await EnquiryModel.update(current.enquiry_id, { status: 'quoted' }, db); // also bumps last_activity_at
    await audit(
      {
        actorId: user.id,
        action: 'quotation.revised',
        entity: 'quotation',
        entityId: id,
        meta: { revision: current.revision + 1, total: money.total },
        ip,
      },
      db
    );
  });
  const q = await QuotationModel.findById(id);
  await Notify.notify([q.client_id], {
    type: 'quotation_revised',
    title: 'Quotation updated',
    body: `${q.partner_name} updated quotation ${q.code}: now ${rupees(q.total)}.`,
    data: { screen: 'quotation', quotation_id: q.id, enquiry_id: q.enquiry_id },
  });
  return get(user, id);
};

const withdraw = async (user, id, ip) => {
  await withTransaction(async (db) => {
    const q = await loadAsPartner(user, id, db, { forUpdate: true });
    if (q.status !== 'sent') throw new AppError(409, `This quotation is ${q.effective_status}`, { code: 'INVALID_STATUS' });
    await QuotationModel.update(db, id, { status: 'withdrawn' });
    await EnquiryModel.update(q.enquiry_id, { status: 'open' }, db);
    await audit({ actorId: user.id, action: 'quotation.withdrawn', entity: 'quotation', entityId: id, ip }, db);
  });
  return get(user, id);
};

// ─────────────────────────── Both sides ───────────────────────────

const get = async (user, id) => {
  const q = await QuotationModel.findById(id);
  const role = q && roleOf(q, user);
  if (!role) throw notFound();
  const revisions = (await QuotationModel.revisions(id)).map((r) => ({
    revision: r.revision,
    total: r.snapshot.total,
    advance: r.snapshot.advance,
    items: r.snapshot.items,
    discount: r.snapshot.discount,
    dates: r.snapshot.dates,
    valid_until: r.snapshot.valid_until,
    replaced_at: r.created_at,
  }));
  return serialize(q, { role, revisions });
};

// ─────────────────────────── Client ───────────────────────────

const loadAsClient = async (user, id, db, opts) => {
  const q = await QuotationModel.findById(id, db, opts);
  if (!q || q.client_id !== user.id) throw notFound();
  return q;
};

// Accept → held booking + payment order (same response as POST /bookings). Paying confirms the booking.
const accept = async (user, id, ip) => {
  const q = await loadAsClient(user, id);
  if (!acceptable(q)) {
    const why =
      q.effective_status === 'expired'
        ? 'This quotation has expired. Ask the partner to renew it.'
        : `This quotation is ${q.effective_status}`;
    throw new AppError(409, why, { code: q.effective_status === 'expired' ? 'QUOTATION_EXPIRED' : 'INVALID_STATUS' });
  }
  const enquiry = await EnquiryModel.findById(q.enquiry_id);
  const me = await UserModel.findById(user.id);
  const result = await BookingService.createFromQuote(me, q, enquiry, ip);
  await withTransaction(async (db) => {
    await QuotationModel.update(db, id, { status: 'accepted', booking_id: result.booking.id });
    await audit(
      { actorId: user.id, action: 'quotation.accepted', entity: 'quotation', entityId: id, meta: { booking_id: result.booking.id }, ip },
      db
    );
  });
  return { quotation: await get(user, id), ...result };
};

const reject = async (user, id, reason, ip) => {
  const q = await withTransaction(async (db) => {
    const row = await loadAsClient(user, id, db, { forUpdate: true });
    if (row.status !== 'sent') throw new AppError(409, `This quotation is ${row.effective_status}`, { code: 'INVALID_STATUS' });
    await QuotationModel.update(db, id, { status: 'rejected', reject_reason: reason });
    await EnquiryModel.update(row.enquiry_id, { status: 'open' }, db); // the partner may send a better one
    await audit({ actorId: user.id, action: 'quotation.rejected', entity: 'quotation', entityId: id, meta: { reason }, ip }, db);
    return row;
  });
  await Notify.notify([q.partner_user_id], {
    type: 'quotation_rejected',
    title: `Quotation ${q.code} declined`,
    body: `${firstName(q.client_name)}: ${reason}`,
    data: { screen: 'enquiry', enquiry_id: q.enquiry_id, quotation_id: q.id },
  });
  return get(user, id);
};

// GET /me/quotations/compare?ids= — 2 to 4 of my quotations side by side.
const compare = async (user, ids) => {
  const rows = await QuotationModel.findByIds(ids);
  if (rows.length !== ids.length || rows.some((q) => q.client_id !== user.id)) throw notFound();
  return ids
    .map((id) => rows.find((q) => q.id === id))
    .map((q) => ({
      id: q.id,
      code: q.code,
      status: q.effective_status,
      partner: {
        id: q.partner_id,
        name: q.partner_name,
        type: q.partner_type,
        rating: Number(q.partner_rating),
        review_count: q.partner_review_count,
        verified: q.partner_verified,
        avatar: q.partner_avatar,
      },
      title: q.title,
      dates: q.date_list,
      items: q.items.map((i) => ({ name: i.name, quantity: i.quantity, amount: i.amount })),
      subtotal: q.subtotal,
      discount: q.discount,
      total: q.total,
      advance: q.advance,
      balance: q.balance,
      valid_until: q.valid_until_date,
      can_accept: acceptable(q),
    }));
};

// ─────────────────────────── PDF ───────────────────────────

const pdf = async (user, id) => {
  const q = await get(user, id);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve({ code: q.code, buffer: Buffer.concat(chunks) }));
    doc.on('error', reject);
    const rs = (n) => `Rs. ${Number(n).toLocaleString('en-IN')}`;

    doc.fontSize(20).font('Helvetica-Bold').text(env.payments.businessName);
    doc.fontSize(10).font('Helvetica').fillColor('#555').text(`Quotation ${q.code} (revision ${q.revision})`).fillColor('#000');
    doc.moveDown();
    const meta = [
      ['From', q.partner.name],
      ['For', q.client.name],
      ['Shoot', `${q.title} (${q.enquiry.code})`],
      ['Dates', q.dates.join(', ') + (q.start_hour !== null ? `, ${q.start_hour}:00 - ${q.end_hour}:00` : '')],
      ['Location', q.enquiry.location || '-'],
      ['Valid until', q.valid_until],
      ['Status', q.status],
    ];
    for (const [k, v] of meta) doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v);
    doc.moveDown();

    const left = 48;
    const right = doc.page.width - 48;
    doc.font('Helvetica-Bold').text('Item', left, doc.y, { continued: false });
    doc
      .moveTo(left, doc.y + 2)
      .lineTo(right, doc.y + 2)
      .stroke();
    doc.moveDown(0.5).font('Helvetica');
    for (const it of q.items) {
      const y = doc.y;
      doc.text(`${it.name}${it.quantity > 1 ? ` × ${it.quantity}` : ''}`, left, y, { width: 330 });
      doc.text(rs(it.amount), left + 340, y, { width: right - left - 340, align: 'right' });
      if (it.description)
        doc.fontSize(9).fillColor('#555').text(it.description, left, doc.y, { width: 330 }).fontSize(10).fillColor('#000');
      doc.moveDown(0.3);
    }
    doc.moveDown(0.5).moveTo(left, doc.y).lineTo(right, doc.y).stroke().moveDown(0.5);
    const totals = [
      ['Subtotal', q.subtotal],
      ...(q.discount ? [['Discount', -q.discount]] : []),
      ['Total', q.total],
      [`Advance (${q.advance_percent}%, paid on Art Crew)`, q.advance],
      ['Balance (paid to the partner)', q.balance],
    ];
    for (const [k, v] of totals) {
      const y = doc.y;
      doc.font(k === 'Total' ? 'Helvetica-Bold' : 'Helvetica').text(k, left, y, { width: 330 });
      doc.text(v < 0 ? `- ${rs(-v)}` : rs(v), left + 340, y, { width: right - left - 340, align: 'right' });
    }
    if (q.terms) doc.moveDown().font('Helvetica-Bold').text('Terms', left).font('Helvetica').text(q.terms);
    doc.end();
  });
};

module.exports = { create, revise, withdraw, get, accept, reject, compare, pdf, minAdvancePercent };
