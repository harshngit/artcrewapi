// Enquiries (PRD 2.7): a client sends a requirement to up to MAX_PARTNERS partners; each partner sees it in their
// inbox, tracks it with a private CRM status, notes and follow-up reminders, then sends a quotation
// (quotation.service.js) or declines. Client contact details stay hidden from the partner until a booking is paid.
const crypto = require('crypto');
const env = require('../config/env');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const { todayIst, addDays } = require('../utils/dates');
const EnquiryModel = require('../models/enquiry.model');
const QuotationModel = require('../models/quotation.model');
const PartnerModel = require('../models/partner.model');
const BookingModel = require('../models/booking.model');
const StorageService = require('./storage.service');
const Notify = require('./notification.service');
const { requireOwnPartner } = require('./partner.service');

const MAX_PARTNERS = 5;
const MAX_PER_DAY = 30;
const ACTIVE = ['open', 'quoted'];

const notFound = () => new AppError(404, 'Enquiry not found', { code: 'NOT_FOUND' });
const badStatus = (message) => new AppError(409, message, { code: 'INVALID_STATUS' });
const dateText = (d) =>
  new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
const firstName = (n) => String(n || 'A client').split(' ')[0];

// ─────────────────────────── Shapes ───────────────────────────

const quotationSummary = (q) =>
  q && {
    id: q.id,
    code: q.code,
    status: q.status === 'sent' && q.valid_until < todayIst() ? 'expired' : q.status,
    total: q.total,
    advance: q.advance,
    valid_until: q.valid_until,
    revision: q.revision,
    updated_at: q.updated_at,
  };

const base = (e) => ({
  id: e.id,
  code: e.code,
  group_id: e.group_id,
  status: e.effective_status,
  shoot_type: e.shoot_type,
  dates: e.date_list,
  start_hour: e.start_hour,
  hours: e.hours,
  location: e.location,
  area: e.area,
  guests: e.guests,
  budget_min: e.budget_min,
  budget_max: e.budget_max,
  details: e.details,
  reference_images: e.reference_images,
  decline_reason: e.decline_reason,
  closed_reason: e.closed_reason,
  booking_id: e.booking_id,
  quotation: quotationSummary(e.latest_quotation),
  last_activity_at: e.last_activity_at,
  created_at: e.created_at,
});

const clientView = (e) => ({
  ...base(e),
  partner: {
    id: e.partner_id,
    name: e.partner_name,
    type: e.partner_type,
    area: e.partner_area,
    avatar: e.partner_avatar,
    rating: Number(e.partner_rating),
    review_count: e.partner_review_count,
  },
});

// Phone / email only once the client has booked this partner.
const partnerView = (e) => ({
  ...base(e),
  crm_status: e.crm_status,
  client: {
    id: e.client_id,
    name: e.client_name,
    avatar: e.client_avatar,
    phone: e.booking_id && e.status === 'booked' ? e.client_phone : null,
  },
});

// ─────────────────────────── Client ───────────────────────────

const assertDates = (dates) => {
  const today = todayIst();
  const last = addDays(today, env.booking.maxDaysAhead);
  for (const d of dates) {
    if (d < today)
      throw new AppError(422, `${d} is in the past`, { code: 'VALIDATION_ERROR', errors: [{ field: 'dates', message: 'Past date' }] });
    if (d > last) {
      throw new AppError(422, `Enquiries can be up to ${env.booking.maxDaysAhead} days ahead`, {
        code: 'VALIDATION_ERROR',
        errors: [{ field: 'dates', message: 'Too far ahead' }],
      });
    }
  }
};

// POST /enquiries — one enquiry per partner, all in one group.
const send = async (user, body, ip) => {
  const partnerIds = [...new Set(body.partner_ids)];
  if (partnerIds.length > MAX_PARTNERS) {
    throw new AppError(422, `Send to at most ${MAX_PARTNERS} partners at a time`, {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'partner_ids', message: 'Too many' }],
    });
  }
  const dates = [...new Set(body.dates)].sort();
  assertDates(dates);
  if (body.reference_images?.length) {
    StorageService.assertOwnUrls(body.reference_images, StorageService.userPrefix(user.id), { field: 'reference_images', indexed: true });
  }

  const live = await PartnerModel.findLiveByIds(partnerIds);
  const missing = partnerIds.filter((id) => !live.some((p) => p.id === id));
  if (missing.length) {
    throw new AppError(422, 'Some partners are not taking enquiries', { code: 'PARTNER_UNAVAILABLE', partner_ids: missing });
  }
  const existing = await EnquiryModel.activeWith(user.id, partnerIds);
  if (existing.length) {
    throw new AppError(409, 'You already have an open enquiry with some of these partners', {
      code: 'ENQUIRY_EXISTS',
      partner_ids: existing,
    });
  }
  if ((await EnquiryModel.sentInLastDay(user.id)) + partnerIds.length > MAX_PER_DAY) {
    throw new AppError(429, 'You have sent many enquiries today. Please try again tomorrow.', { code: 'ENQUIRY_LIMIT' });
  }

  const groupId = crypto.randomUUID();
  let ids;
  try {
    ids = await withTransaction(async (db) => {
      const created = await EnquiryModel.createMany(db, { groupId, clientId: user.id, partnerIds, fields: { ...body, dates } });
      await audit(
        {
          actorId: user.id,
          action: 'enquiry.sent',
          entity: 'enquiry',
          entityId: created[0],
          meta: { group_id: groupId, partners: partnerIds.length },
          ip,
        },
        db
      );
      return created;
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'uq_enquiries_active') {
      throw new AppError(409, 'You already have an open enquiry with some of these partners', { code: 'ENQUIRY_EXISTS' });
    }
    throw err;
  }

  const rows = await EnquiryModel.findByIds(ids);
  for (const e of rows) {
    await Notify.notify([e.partner_user_id], {
      type: 'enquiry_received',
      title: 'New enquiry',
      body: `${firstName(e.client_name)} is looking for a ${e.shoot_type} shoot on ${dateText(e.date_list[0])}. Send a quotation.`,
      data: { screen: 'enquiry', enquiry_id: e.id },
    });
  }
  return rows.map(clientView);
};

const loadForClient = async (user, id, db, opts) => {
  const e = await EnquiryModel.findById(id, db, opts);
  if (!e || e.client_id !== user.id) throw notFound();
  return e;
};

const listMine = async (user, { status, limit, offset }) => {
  const { enquiries, total } = await EnquiryModel.list({ clientId: user.id, status, limit, offset });
  return { enquiries: enquiries.map(clientView), total };
};

const getMine = async (user, id) => {
  const e = await loadForClient(user, id);
  return { ...clientView(e), quotations: (await QuotationModel.listForEnquiry(e.id)).map((q) => quotationSummary(q)) };
};

// The client withdraws (e.g. plans changed). Any sent quotation is closed.
const cancel = async (user, id, reason, ip) => {
  const e = await withTransaction(async (db) => {
    const row = await loadForClient(user, id, db, { forUpdate: true });
    if (!ACTIVE.includes(row.status)) throw badStatus('This enquiry is already closed');
    await EnquiryModel.update(row.id, { status: 'cancelled', crm_status: 'lost', closed_reason: reason || 'Cancelled by the client' }, db);
    await QuotationModel.closeForEnquiries(db, [row.id], 'rejected', 'Enquiry cancelled by the client');
    await audit(
      { actorId: user.id, action: 'enquiry.cancelled', entity: 'enquiry', entityId: row.id, meta: { reason: reason || null }, ip },
      db
    );
    return row;
  });
  await Notify.notify([e.partner_user_id], {
    type: 'enquiry_cancelled',
    title: `Enquiry ${e.code} cancelled`,
    body: `${firstName(e.client_name)} cancelled the ${e.shoot_type} enquiry.`,
    data: { screen: 'enquiry', enquiry_id: e.id },
  });
  return getMine(user, id);
};

// ─────────────────────────── Partner ───────────────────────────

const loadForPartner = async (user, id, db, opts) => {
  const partner = await requireOwnPartner(user.id);
  const e = await EnquiryModel.findById(id, db, opts);
  if (!e || e.partner_id !== partner.id) throw notFound();
  return e;
};

const inbox = async (user, { status, crmStatus, q, limit, offset }) => {
  const partner = await requireOwnPartner(user.id);
  const { enquiries, total } = await EnquiryModel.list({ partnerId: partner.id, status, crmStatus, q, limit, offset });
  return { enquiries: enquiries.map(partnerView), total };
};

const partnerDetail = async (user, id) => {
  const e = await loadForPartner(user, id);
  const [notes, followups, quotations] = await Promise.all([
    EnquiryModel.notes(e.id),
    EnquiryModel.followups(e.id),
    QuotationModel.listForEnquiry(e.id),
  ]);
  return { ...partnerView(e), notes, followups, quotations: quotations.map((q) => quotationSummary(q)) };
};

const setCrmStatus = async (user, id, crmStatus) => {
  const e = await loadForPartner(user, id);
  await EnquiryModel.update(e.id, { crm_status: crmStatus });
  return partnerDetail(user, id);
};

const addNote = async (user, id, note) => {
  const e = await loadForPartner(user, id);
  await EnquiryModel.addNote(e.id, user.id, note);
  return partnerDetail(user, id);
};

const addFollowup = async (user, id, { dueAt, note }) => {
  const e = await loadForPartner(user, id);
  if (new Date(dueAt) <= new Date()) {
    throw new AppError(422, 'Pick a time in the future', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'due_at', message: 'In the past' }],
    });
  }
  await EnquiryModel.addFollowup(e.id, { dueAt, note });
  if (e.crm_status === 'new' || e.crm_status === 'contacted') await EnquiryModel.update(e.id, { crm_status: 'follow_up' });
  return partnerDetail(user, id);
};

const completeFollowup = async (user, id, followupId) => {
  const e = await loadForPartner(user, id);
  if (!(await EnquiryModel.completeFollowup(e.id, followupId))) throw new AppError(404, 'Follow-up not found', { code: 'NOT_FOUND' });
  return partnerDetail(user, id);
};

// The partner can't take it. Any sent quotation is withdrawn.
const decline = async (user, id, reason, ip) => {
  const e = await withTransaction(async (db) => {
    const row = await loadForPartner(user, id, db, { forUpdate: true });
    if (!ACTIVE.includes(row.status)) throw badStatus('This enquiry is already closed');
    await EnquiryModel.update(row.id, { status: 'declined', crm_status: 'lost', decline_reason: reason }, db);
    await QuotationModel.closeForEnquiries(db, [row.id], 'withdrawn');
    await audit({ actorId: user.id, action: 'enquiry.declined', entity: 'enquiry', entityId: row.id, meta: { reason }, ip }, db);
    return row;
  });
  await Notify.notify([e.client_id], {
    type: 'enquiry_declined',
    title: `${e.partner_name} can't take this one`,
    body: reason,
    data: { screen: 'enquiry', enquiry_id: e.id },
  });
  return partnerDetail(user, id);
};

const customers = async (user, { q, limit, offset }) => {
  const partner = await requireOwnPartner(user.id);
  return EnquiryModel.customers(partner.id, { q, limit, offset });
};

// ─────────────────────────── Booking paid (called by booking.service) ───────────────────────────

// A booking from a quotation was paid: that enquiry is booked; the client's other enquiries of the same request
// close (and their partners are told).
const onBooked = async (bookingId) => {
  const b = await BookingModel.findById(bookingId);
  if (!b || !b.quotation_id) return;
  const closed = await withTransaction(async (db) => {
    const q = await QuotationModel.findById(b.quotation_id, db);
    const e = await EnquiryModel.findById(q.enquiry_id, db, { forUpdate: true });
    await EnquiryModel.update(e.id, { status: 'booked', crm_status: 'converted', booking_id: b.id }, db);
    const others = await EnquiryModel.activeInGroup(db, e.group_id, e.id);
    for (const o of others) {
      await EnquiryModel.update(o.id, { status: 'closed', crm_status: 'lost', closed_reason: 'The client booked another partner' }, db);
    }
    await QuotationModel.closeForEnquiries(
      db,
      others.map((o) => o.id),
      'rejected',
      'The client booked another partner'
    );
    return others.map((o) => o.id);
  });
  for (const e of closed.length ? await EnquiryModel.findByIds(closed) : []) {
    await Notify.notify([e.partner_user_id], {
      type: 'enquiry_closed',
      title: `Enquiry ${e.code} closed`,
      body: `${firstName(e.client_name)} went with another partner this time.`,
      data: { screen: 'enquiry', enquiry_id: e.id },
    });
  }
};

// ─────────────────────────── Admin ───────────────────────────

const adminList = async ({ status, partnerId, clientId, q, limit, offset }) => {
  const { enquiries, total } = await EnquiryModel.list({ partnerId, clientId, status, q, limit, offset });
  return {
    enquiries: enquiries.map((e) => ({
      ...clientView(e),
      crm_status: e.crm_status,
      client: { id: e.client_id, name: e.client_name, phone: e.client_phone },
    })),
    total,
  };
};

module.exports = {
  MAX_PARTNERS,
  quotationSummary,
  send,
  listMine,
  getMine,
  cancel,
  inbox,
  partnerDetail,
  setCrmStatus,
  addNote,
  addFollowup,
  completeFollowup,
  decline,
  customers,
  onBooked,
  adminList,
  loadForPartner,
  loadForClient,
};
