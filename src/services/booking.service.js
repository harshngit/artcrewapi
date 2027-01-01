// Bookings: price → hold → pay → partner decides → shoot → review.
//
//   held       slots / dates locked for BOOKING_HOLD_MINUTES while the client pays the advance
//   pending    advance paid; the partner accepts or declines within BOOKING_RESPONSE_HOURS (else auto-declined)
//   confirmed  partner accepted
//   completed  partner marked the shoot done (on or after the first date); the client can review
//   expired    hold ran out unpaid (no money moved)
//   cancelled  declined, auto-declined or cancelled; the advance is refunded per the policy
//
// The server recomputes every price and availability check; nothing the app sends about money is trusted.
// Double-booking is impossible: lock rows (booking_dates / booking_slots) have unique keys, written in a transaction.
const env = require('../config/env');
const pool = require('../config/db');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const logger = require('../utils/logger');
const { todayIst, currentHourIst, addDays, isoWeekday } = require('../utils/dates');
const BookingModel = require('../models/booking.model');
const PaymentModel = require('../models/payment.model');
const ReviewModel = require('../models/review.model');
const PartnerModel = require('../models/partner.model');
const CatalogueModel = require('../models/catalogue.model');
const ScheduleModel = require('../models/schedule.model');
const Gateway = require('./paymentGateway.service');
const Notify = require('./notification.service');
const ChatModel = require('../models/chat.model');

const STAFF = ['admin', 'support', 'finance'];
const LOCK_CONSTRAINTS = new Set(['booking_dates_pkey', 'booking_slots_pkey']);

// ─────────────────────────── Errors ───────────────────────────

const invalid = (field, message, code = 'VALIDATION_ERROR') => new AppError(422, message, { code, errors: [{ field, message }] });
const notFound = () => new AppError(404, 'Booking not found', { code: 'NOT_FOUND' });
const slotTaken = (message = 'That time was just booked by someone else. Pick another slot.') =>
  new AppError(409, message, { code: 'SLOT_TAKEN' });
const notAvailable = (message) => new AppError(409, message, { code: 'NOT_AVAILABLE' });
const badStatus = (message) => new AppError(409, message, { code: 'INVALID_STATUS' });

const isLockConflict = (err) => err && err.code === '23505' && LOCK_CONSTRAINTS.has(err.constraint);

// ─────────────────────────── Time helpers ───────────────────────────

const pad = (n) => String(n).padStart(2, '0');
// Start of the shoot as a real instant (IST). Day bookings start at the beginning of the day.
const startsAt = (date, hour) => Date.parse(`${date}T${pad(hour || 0)}:00:00+05:30`);
const hoursUntil = (b) => (startsAt(b.date_list[0], b.start_hour) - Date.now()) / 3600000;

// ─────────────────────────── Pricing ───────────────────────────

const percentOf = (amount, percent) => Math.ceil((amount * percent) / 100);

// Builds the priced booking from the request. Throws 422 with the offending field.
const price = async (partner, schedule, input) => {
  const today = todayIst();
  const lastDay = addDays(today, env.booking.maxDaysAhead);
  const dates = [...new Set(input.dates)].sort();
  for (const d of dates) {
    if (d < today) throw invalid('dates', `${d} is in the past`);
    if (d > lastDay) throw invalid('dates', `Bookings open at most ${env.booking.maxDaysAhead} days ahead`);
  }
  if (!schedule) throw notAvailable('This partner has not set working hours yet');

  const items = [];
  let kind;
  let startHour = null;
  let hours = null;
  let pkg = null;

  if (partner.type === 'studio') {
    if (input.package_id) throw invalid('package_id', 'Studios are booked by the hour, not by package');
    if (dates.length !== 1) throw invalid('dates', 'Book one day at a time for a studio');
    if (input.full_day) {
      if (partner.day_rate === null) throw invalid('full_day', 'This studio does not take full-day bookings');
      kind = 'full_day';
      startHour = schedule.open_hour;
      hours = schedule.close_hour - schedule.open_hour;
      items.push({ kind: 'day', name: 'Full day', unit_price: partner.day_rate, quantity: 1, amount: partner.day_rate });
    } else {
      if (input.start_hour === undefined || input.hours === undefined) {
        throw invalid('start_hour', 'Pick a start time and number of hours, or a full day');
      }
      if (partner.hourly_rate === null) throw invalid('hours', 'This studio has no hourly rate');
      kind = 'hourly';
      startHour = input.start_hour;
      hours = input.hours;
      const min = partner.min_hours || 1;
      if (hours < min) throw invalid('hours', `Book at least ${min} hours`);
      if (startHour < schedule.open_hour || startHour + hours > schedule.close_hour) {
        throw invalid('start_hour', `Pick hours between ${schedule.open_hour}:00 and ${schedule.close_hour}:00`);
      }
      if (dates[0] === today && startHour <= currentHourIst()) throw invalid('start_hour', 'That time has already started');
      items.push({
        kind: 'hours',
        name: `Studio time (${hours} h)`,
        unit_price: partner.hourly_rate,
        quantity: hours,
        amount: partner.hourly_rate * hours,
      });
    }
  } else {
    if (input.start_hour !== undefined || input.hours !== undefined || input.full_day) {
      throw invalid('start_hour', 'Only studios are booked by the hour; pick dates');
    }
    if (input.package_id) {
      pkg = await CatalogueModel.findPackage(partner.id, input.package_id);
      if (!pkg || !pkg.active) throw invalid('package_id', 'That package is not available');
      kind = 'package';
      const partIds = [...new Set(input.part_ids || [])];
      // A combo (parts without their own price) is booked whole, at the package price.
      const pickable = pkg.parts.filter((p) => p.price !== null);
      if (partIds.length && !pickable.length) throw invalid('part_ids', 'This package has no events to choose from');
      const chosen = partIds.length ? pickable.filter((p) => partIds.includes(p.id)) : pickable;
      if (chosen.length !== (partIds.length || pickable.length)) throw invalid('part_ids', 'Some events are not part of this package');
      if (chosen.length) {
        items.push({ kind: 'package', ref_id: pkg.id, name: pkg.name, unit_price: 0, quantity: 1, amount: 0 });
        for (const p of chosen)
          items.push({ kind: 'event', ref_id: p.id, name: p.name, unit_price: p.price, quantity: 1, amount: p.price });
      } else {
        items.push({ kind: 'package', ref_id: pkg.id, name: pkg.name, unit_price: pkg.price, quantity: 1, amount: pkg.price });
      }
    } else {
      if (input.part_ids && input.part_ids.length) throw invalid('package_id', 'Pick the package the events belong to');
      if (partner.day_rate === null) throw invalid('package_id', 'Pick one of the packages');
      kind = 'day';
      items.push({
        kind: 'day',
        name: dates.length > 1 ? `Day rate × ${dates.length} days` : 'Day rate',
        unit_price: partner.day_rate,
        quantity: dates.length,
        amount: partner.day_rate * dates.length,
      });
    }
  }

  const subtotal = items.reduce((s, it) => s + it.amount, 0);
  const addonIds = [...new Set(input.addon_ids || [])];
  let addonsTotal = 0;
  if (addonIds.length) {
    // An add-on for one main package / sub package only goes with that package.
    const fits = (a) => (!a.group_id && !a.package_id) || (pkg && (a.package_id === pkg.id || (a.group_id && a.group_id === pkg.group_id)));
    const addons = (await CatalogueModel.listAddons([partner.id], { activeOnly: true })).filter((a) => addonIds.includes(a.id));
    if (addons.length !== addonIds.length) throw invalid('addon_ids', 'Some add-ons are not available');
    if (!addons.every(fits)) throw invalid('addon_ids', 'Some add-ons are not available with this package');
    for (const a of addons) {
      items.push({ kind: 'addon', ref_id: a.id, name: a.name, unit_price: a.price, quantity: 1, amount: a.price });
      addonsTotal += a.price;
    }
  }

  const total = subtotal + addonsTotal;
  const advance = percentOf(total, env.booking.advancePercent);
  return {
    partner,
    kind,
    dates,
    start_hour: startHour,
    hours,
    package: pkg ? { id: pkg.id, name: pkg.name } : null,
    items,
    subtotal,
    addons_total: addonsTotal,
    total,
    advance,
    balance: total - advance,
    advance_percent: env.booking.advancePercent,
    commission_percent: env.booking.commissionPercent,
    commission: Math.round((total * env.booking.commissionPercent) / 100),
  };
};

// Working day, not blocked, not already booked. `excludeBookingId` = the booking being moved.
const checkAvailability = async (partner, schedule, q, excludeBookingId = null) => {
  const from = q.dates[0];
  const to = q.dates[q.dates.length - 1];
  for (const d of q.dates) {
    if (!schedule.work_days.includes(isoWeekday(d))) throw notAvailable(`${d} is not a working day for this partner`);
  }
  const blocked = new Set((await ScheduleModel.listBlocks(partner.id, from, to)).map((b) => b.date));
  for (const d of q.dates) if (blocked.has(d)) throw notAvailable(`${d} is not available`);

  const busy = await BookingModel.busy(partner.id, from, to, excludeBookingId);
  if (q.start_hour !== null) {
    const taken = (busy[q.dates[0]] || { hours: [] }).hours;
    const wanted = Array.from({ length: q.hours }, (_, i) => q.start_hour + i);
    if (wanted.some((h) => taken.includes(h))) throw slotTaken('Some of those hours are already booked');
  } else {
    const day = q.dates.find((d) => busy[d]);
    if (day) throw slotTaken(`${day} is already booked`);
  }
};

const loadLivePartner = async (partnerId) => {
  const partner = await PartnerModel.findLiveById(partnerId);
  if (!partner) throw invalid('partner_id', 'This partner is not taking bookings', 'PARTNER_UNAVAILABLE');
  return partner;
};

const serializeQuote = (q) => ({
  partner_id: q.partner.id,
  kind: q.kind,
  dates: q.dates,
  start_hour: q.start_hour,
  hours: q.hours,
  end_hour: q.start_hour === null ? null : q.start_hour + q.hours,
  package: q.package,
  items: q.items.map(({ kind, ref_id: refId, name, unit_price: unit, quantity, amount }) => ({
    kind,
    ref_id: refId || null,
    name,
    unit_price: unit,
    quantity,
    amount,
  })),
  subtotal: q.subtotal,
  addons_total: q.addons_total,
  total: q.total,
  advance: q.advance,
  balance: q.balance,
  advance_percent: q.advance_percent,
});

const quote = async (input) => {
  const partner = await loadLivePartner(input.partner_id);
  const schedule = await ScheduleModel.getSchedule(partner.id);
  const q = await price(partner, schedule, input);
  await checkAvailability(partner, schedule, q);
  return serializeQuote(q);
};

// ─────────────────────────── Shape returned to the apps ───────────────────────────

const viewerRole = (b, user) => {
  if (b.client_id === user.id) return 'client';
  if (b.partner_user_id === user.id) return 'partner';
  if (STAFF.includes(user.role)) return 'admin';
  return null;
};

// Refund the client would get if they cancelled now (only meaningful once paid).
const refundPreview = (b) => {
  if (b.status === 'pending') return { refund_percent: 100, refund_amount: b.advance };
  const h = hoursUntil(b);
  const r = env.booking.refund;
  const percent = h >= r.fullDays * 24 ? 100 : h >= r.partialHours ? r.partialPercent : 0;
  return { refund_percent: percent, refund_amount: Math.floor((b.advance * percent) / 100) };
};

const actionsFor = (b, role) => {
  const holdLive = b.status === 'held' && new Date(b.hold_expires_at) > new Date();
  const started = b.date_list[0] <= todayIst();
  const paid = !!b.paid_at;
  const none = {
    pay: false,
    cancel: false,
    reschedule: false,
    review: false,
    accept: false,
    decline: false,
    complete: false,
    invoice: false,
  };
  if (role === 'client') {
    return {
      ...none,
      pay: holdLive,
      cancel: holdLive || ['pending', 'confirmed'].includes(b.status),
      reschedule: ['pending', 'confirmed'].includes(b.status) && hoursUntil(b) >= env.booking.refund.partialHours,
      review: b.status === 'completed' && !b.reviewed,
      invoice: paid,
    };
  }
  if (role === 'partner') {
    return {
      ...none,
      accept: b.status === 'pending',
      decline: b.status === 'pending',
      cancel: b.status === 'confirmed',
      complete: b.status === 'confirmed' && started,
      invoice: paid,
    };
  }
  return { ...none, invoice: paid };
};

const serialize = (b, role, items = []) => {
  const out = {
    id: b.id,
    code: b.code,
    status: b.status === 'held' && new Date(b.hold_expires_at) <= new Date() ? 'expired' : b.status,
    kind: b.kind,
    shoot_type: b.shoot_type,
    partner: {
      id: b.partner_id,
      type: b.partner_type,
      name: b.partner_name,
      area: b.partner_area,
      avatar: b.partner_avatar,
      cover: b.partner_cover,
    },
    client: { id: b.client_id, name: b.client_name, avatar: b.client_avatar },
    package: b.package_id ? { id: b.package_id, name: b.package_name } : null,
    dates: b.date_list,
    start_hour: b.start_hour,
    hours: b.hours,
    end_hour: b.start_hour === null ? null : b.start_hour + b.hours,
    location: b.location,
    notes: b.notes,
    items,
    subtotal: b.subtotal,
    addons_total: b.addons_total,
    total: b.total,
    advance: b.advance,
    balance: b.balance,
    refund_amount: b.refund_amount,
    hold_expires_at: b.hold_expires_at,
    paid_at: b.paid_at,
    respond_by: b.respond_by,
    accepted_at: b.accepted_at,
    completed_at: b.completed_at,
    cancelled_at: b.cancelled_at,
    cancelled_by: b.cancelled_by,
    cancel_reason: b.cancel_reason,
    rescheduled_at: b.rescheduled_at,
    reviewed: b.reviewed,
    created_at: b.created_at,
    actions: actionsFor(b, role),
  };
  if (role === 'client' && ['pending', 'confirmed'].includes(b.status)) out.cancel_preview = refundPreview(b);
  if (role === 'partner' || role === 'admin') {
    out.earnings = {
      commission_percent: Number(b.commission_percent),
      commission: b.commission,
      payout_from_platform: Math.max(b.advance - b.refund_amount - b.commission, 0),
      balance_to_collect: b.balance,
    };
  }
  if (role === 'admin') out.client = { ...out.client, email: b.client_email, phone: b.client_phone };
  return out;
};

const detail = async (bookingId, user, { role: forcedRole } = {}) => {
  const b = await BookingModel.findById(bookingId);
  if (!b) throw notFound();
  const role = forcedRole || viewerRole(b, user);
  if (!role || (role === 'partner' && ['held', 'expired'].includes(b.status))) throw notFound();
  const items = (await BookingModel.itemsFor([b.id]))[b.id] || [];
  const out = serialize(b, role, items);
  const payments = await PaymentModel.listForBooking(b.id);
  out.payments = payments
    .filter((p) => p.status !== 'created' || role !== 'partner')
    .map((p) => ({ kind: p.kind, amount: p.amount, status: p.status, method: p.method, gateway: p.gateway, created_at: p.created_at }));
  return out;
};

const listFor = async (user, { scope, from, to, limit, offset }) => {
  let filter = {};
  let role = 'admin';
  if (user.role === 'customer') {
    filter = { clientId: user.id };
    role = 'client';
  } else if (user.role === 'vendor_owner') {
    const partner = await PartnerModel.findByUserId(user.id);
    if (!partner) return { bookings: [], total: 0 };
    filter = { partnerId: partner.id };
    role = 'partner';
  }
  const { bookings, total } = await BookingModel.list({ ...filter, scope, from, to, limit, offset });
  const items = await BookingModel.itemsFor(bookings.map((b) => b.id));
  return { bookings: bookings.map((b) => serialize(b, role, items[b.id] || [])), total };
};

// ─────────────────────────── Create (hold + payment order) ───────────────────────────

const assertCanBook = (user) => {
  if (env.auth.signupPhoneOtpRequired && !user.is_phone_verified) {
    throw new AppError(403, 'Verify your phone number before booking', { code: 'PHONE_NOT_VERIFIED' });
  }
  Gateway.assertEnabled();
};

// POST /bookings — instant booking, priced from the partner's rates / packages.
const create = async (user, input, ip) => {
  assertCanBook(user);
  const partner = await loadLivePartner(input.partner_id);
  const schedule = await ScheduleModel.getSchedule(partner.id);
  const q = await price(partner, schedule, input);
  await checkAvailability(partner, schedule, q);
  return holdAndOrder(
    user,
    partner,
    q,
    { shootType: input.shoot_type || (q.package && q.package.name) || null, location: input.location, notes: input.notes },
    ip
  );
};

// A booking from an accepted quotation: dates, time and price come from the quote (items as quoted).
// Paying it confirms it straight away (see confirmAdvance): the partner already agreed to this price.
const createFromQuote = async (user, quotation, enquiry, ip) => {
  assertCanBook(user);
  const partner = await loadLivePartner(quotation.partner_id);
  const schedule = await ScheduleModel.getSchedule(partner.id);
  if (!schedule) throw notAvailable('This partner has not set working hours yet');
  // date_list: 'YYYY-MM-DD' strings (the raw DATE[] column parses to JS Dates).
  const dates = [...quotation.date_list].sort();
  if (dates[0] < todayIst()) throw invalid('dates', 'The quoted date has passed. Ask the partner for a new quotation.');

  const items = quotation.items.map((it) => ({
    kind: 'quote',
    name: it.name.slice(0, 160),
    unit_price: it.unit_price,
    quantity: it.quantity,
    amount: it.amount,
  }));
  if (quotation.discount > 0) {
    items.push({
      kind: 'quote',
      name: `Discount (−₹${quotation.discount.toLocaleString('en-IN')})`,
      unit_price: 0,
      quantity: 1,
      amount: 0,
    });
  }
  const q = {
    partner,
    kind: 'quote',
    dates,
    start_hour: quotation.start_hour,
    hours: quotation.hours,
    package: null,
    items,
    subtotal: quotation.total,
    addons_total: 0,
    total: quotation.total,
    advance: quotation.advance,
    balance: quotation.balance,
    advance_percent: quotation.advance_percent,
    commission_percent: env.booking.commissionPercent,
    commission: Math.round((quotation.total * env.booking.commissionPercent) / 100),
  };
  await checkAvailability(partner, schedule, q);
  return holdAndOrder(user, partner, q, { shootType: enquiry.shoot_type, location: enquiry.location, quotationId: quotation.id }, ip);
};

// Holds the time for HOLD minutes and creates the payment order for the advance.
const holdAndOrder = async (user, partner, q, { shootType = null, location = null, notes = null, quotationId = null }, ip) => {
  let bookingId;
  try {
    bookingId = await withTransaction(async (db) => {
      await BookingModel.expireHolds(db, partner.id);
      const id = await BookingModel.create(db, {
        client_id: user.id,
        partner_id: partner.id,
        package_id: q.package ? q.package.id : null,
        kind: q.kind,
        status: 'held',
        quotation_id: quotationId,
        shoot_type: shootType,
        dates: q.dates,
        start_hour: q.start_hour,
        hours: q.hours,
        location: location || null,
        notes: notes || null,
        subtotal: q.subtotal,
        addons_total: q.addons_total,
        total: q.total,
        advance: q.advance,
        balance: q.balance,
        advance_percent: q.advance_percent,
        commission_percent: q.commission_percent,
        commission: q.commission,
        hold_expires_at: new Date(Date.now() + env.booking.holdMinutes * 60000),
      });
      await BookingModel.insertItems(db, id, q.items);
      await BookingModel.insertLocks(db, {
        id,
        partner_id: partner.id,
        partner_type: partner.type,
        kind: q.kind,
        dates: q.dates,
        start_hour: q.start_hour,
        hours: q.hours,
      });
      await audit(
        { actorId: user.id, action: 'booking.held', entity: 'booking', entityId: id, meta: { total: q.total, advance: q.advance }, ip },
        db
      );
      return id;
    });
  } catch (err) {
    if (isLockConflict(err)) throw slotTaken();
    throw err;
  }

  const booking = await BookingModel.findById(bookingId);
  let order;
  try {
    order = await Gateway.createOrder({ amount: q.advance, receipt: booking.code, notes: { booking_id: bookingId } });
  } catch (err) {
    await withTransaction(async (db) => {
      await BookingModel.update(db, bookingId, { status: 'expired' });
      await BookingModel.deleteLocks(db, bookingId);
    });
    throw err;
  }
  await PaymentModel.createAdvance(pool, { bookingId, gateway: order.gateway, orderId: order.order_id, amount: q.advance });

  return {
    booking: await detail(bookingId, user, { role: 'client' }),
    payment: Gateway.checkout({ orderId: order.order_id, amount: q.advance, booking, user }),
  };
};

// ─────────────────────────── Refunds ───────────────────────────

// Sends a refund of the paid advance through the gateway. Never throws: a failed refund is recorded for staff.
const refundAdvance = async (bookingId, amount, reason) => {
  if (amount <= 0) return null;
  const paid = await PaymentModel.findPaidAdvance(pool, bookingId);
  if (!paid) return null;
  try {
    const r = await Gateway.refund({
      gateway: paid.gateway,
      paymentId: paid.gateway_payment_id,
      amount,
      notes: { booking_id: bookingId, reason },
    });
    return await PaymentModel.createRefund(pool, {
      bookingId,
      gateway: paid.gateway,
      paymentId: paid.gateway_payment_id,
      amount,
      refundId: r.refund_id,
      status: r.status,
      reason,
    });
  } catch (err) {
    logger.error(`[refund] booking ${bookingId} failed:`, err?.error?.description || err.message);
    return PaymentModel.createRefund(pool, {
      bookingId,
      gateway: paid.gateway,
      paymentId: paid.gateway_payment_id,
      amount,
      status: 'failed',
      failureReason: String(err?.error?.description || err.message).slice(0, 300),
      reason,
    });
  }
};

// ─────────────────────────── Payment confirmed (verify / webhook / mock) ───────────────────────────

// Idempotent: the app's verify call and Razorpay's webhook can both arrive, in any order.
const confirmAdvance = async ({ orderId, paymentId, method, source }) => {
  let refund = null;
  let event = null; // 'paid' | 'slot_lost', notified after commit
  const bookingId = await withTransaction(async (db) => {
    const pay = await PaymentModel.findAdvanceByOrder(db, orderId, { forUpdate: true });
    if (!pay) throw new AppError(404, 'Payment not found', { code: 'PAYMENT_NOT_FOUND' });
    if (pay.status === 'paid') return pay.booking_id;
    await PaymentModel.update(db, pay.id, { status: 'paid', gateway_payment_id: paymentId, method: method || null, failure_reason: null });

    const b = await BookingModel.findById(pay.booking_id, db, { forUpdate: true });
    if (!['held', 'expired'].includes(b.status) || b.cancelled_by === 'client') {
      // Paid twice / after a cancellation: give the money back.
      refund = { amount: pay.amount, reason: `Payment received for a ${b.cancelled_by === 'client' ? 'cancelled' : b.status} booking` };
      if (['expired', 'cancelled'].includes(b.status)) {
        await BookingModel.update(db, b.id, { paid_at: new Date(), refund_amount: b.refund_amount + pay.amount });
      }
      return b.id;
    }

    // Keep the time if the hold is still ours; otherwise try to take it again (the hold may have run out mid-payment).
    let ours = b.status === 'held' && (await BookingModel.hasLocks(db, b.id));
    if (!ours) {
      await BookingModel.expireHolds(db, b.partner_id);
      await db.query('SAVEPOINT relock');
      try {
        await BookingModel.insertLocks(db, { ...b, dates: b.date_list });
        ours = true;
      } catch (err) {
        if (!isLockConflict(err)) throw err;
        await db.query('ROLLBACK TO SAVEPOINT relock');
      }
    }

    const now = new Date();
    if (ours && b.quotation_id) {
      // From an accepted quotation: the partner already agreed, so it is confirmed at once.
      await BookingModel.update(db, b.id, { status: 'confirmed', paid_at: now, hold_expires_at: null, accepted_at: now });
      await audit({ action: 'booking.paid', entity: 'booking', entityId: b.id, meta: { order_id: orderId, source, quotation: true } }, db);
      await ChatModel.ensureForBooking(b.id, db);
      event = 'quote_paid';
    } else if (ours) {
      await BookingModel.update(db, b.id, {
        status: 'pending',
        paid_at: now,
        hold_expires_at: null,
        respond_by: new Date(now.getTime() + env.booking.responseHours * 3600000),
      });
      await audit({ action: 'booking.paid', entity: 'booking', entityId: b.id, meta: { order_id: orderId, source } }, db);
      await ChatModel.ensureForBooking(b.id, db); // chat opens once the advance is paid
      event = 'paid';
    } else {
      await BookingModel.update(db, b.id, {
        status: 'cancelled',
        paid_at: now,
        cancelled_at: now,
        cancelled_by: 'system',
        cancel_reason: 'The time was booked by someone else before the payment completed',
        refund_amount: b.advance,
      });
      await audit({ action: 'booking.cancelled', entity: 'booking', entityId: b.id, meta: { reason: 'slot_lost_before_payment' } }, db);
      refund = { amount: b.advance, reason: 'Slot taken before payment completed' };
      event = 'slot_lost';
    }
    return b.id;
  });
  if (refund) await refundAdvance(bookingId, refund.amount, refund.reason);
  if (event) await Notify.bookingEvent(event, bookingId);
  // Loaded here: enquiry.service depends on this module.
  if (event === 'quote_paid') await require('./enquiry.service').onBooked(bookingId);
  return bookingId;
};

// POST /payments/verify — the Razorpay Checkout success handler's three values.
const verifyCheckout = async (user, { orderId, paymentId, signature }) => {
  const pay = await PaymentModel.findAdvanceByOrder(pool, orderId);
  if (!pay) throw new AppError(404, 'Payment not found', { code: 'PAYMENT_NOT_FOUND' });
  const b = await BookingModel.findById(pay.booking_id);
  if (b.client_id !== user.id) throw new AppError(404, 'Payment not found', { code: 'PAYMENT_NOT_FOUND' });
  if (pay.gateway !== 'razorpay' || !Gateway.checkoutSignatureValid({ orderId, paymentId, signature })) {
    throw new AppError(400, 'Payment could not be verified', { code: 'INVALID_SIGNATURE' });
  }
  await confirmAdvance({ orderId, paymentId, method: await Gateway.paymentMethod(paymentId), source: 'verify' });
  return detail(b.id, user, { role: 'client' });
};

// POST /payments/mock/pay — mock mode only: completes (or fails) the payment the app would make in Razorpay Checkout.
const mockPay = async (user, { orderId, outcome = 'success' }) => {
  if (Gateway.mode() !== 'mock') throw new AppError(404, 'Not found', { code: 'NOT_FOUND' });
  const pay = await PaymentModel.findAdvanceByOrder(pool, orderId);
  if (!pay || pay.gateway !== 'mock') throw new AppError(404, 'Payment not found', { code: 'PAYMENT_NOT_FOUND' });
  const b = await BookingModel.findById(pay.booking_id);
  if (b.client_id !== user.id) throw new AppError(404, 'Payment not found', { code: 'PAYMENT_NOT_FOUND' });
  if (outcome === 'failure') {
    await PaymentModel.update(pool, pay.id, { status: 'failed', failure_reason: 'Mock payment declined' });
    throw new AppError(402, 'Payment failed. You can try again while the slot is held.', { code: 'PAYMENT_FAILED' });
  }
  await confirmAdvance({ orderId, paymentId: `mock_pay_${Date.now()}`, method: 'upi', source: 'mock' });
  return detail(b.id, user, { role: 'client' });
};

// Razorpay webhook events. Unknown events are acknowledged and ignored.
const handleWebhook = async (event) => {
  const payment = event.payload?.payment?.entity;
  const refund = event.payload?.refund?.entity;
  switch (event.event) {
    case 'payment.captured':
    case 'order.paid':
      if (payment?.order_id)
        await confirmAdvance({ orderId: payment.order_id, paymentId: payment.id, method: payment.method, source: 'webhook' });
      break;
    case 'payment.failed':
      if (payment?.order_id) {
        const pay = await PaymentModel.findAdvanceByOrder(pool, payment.order_id);
        if (pay && pay.status === 'created') {
          await PaymentModel.update(pool, pay.id, {
            status: 'failed',
            failure_reason: String(payment.error_description || 'failed').slice(0, 300),
          });
        }
      }
      break;
    case 'refund.processed':
    case 'refund.failed':
      if (refund?.id) {
        const status = event.event === 'refund.processed' ? 'processed' : 'failed';
        const { rows } = await pool.query(
          `UPDATE payments SET status = $2 WHERE gateway_refund_id = $1 AND kind = 'refund' AND status <> $2
           RETURNING booking_id, amount`,
          [refund.id, status]
        );
        if (rows[0] && status === 'processed')
          await Notify.bookingEvent('refund_processed', rows[0].booking_id, { amount: rows[0].amount });
      }
      break;
    default:
      break;
  }
};

// ─────────────────────────── Status changes ───────────────────────────

// Loads + row-locks a booking inside a transaction and checks the caller may act on it as `role`.
const lockFor = async (db, bookingId, user, roles) => {
  const b = await BookingModel.findById(bookingId, db, { forUpdate: true });
  if (!b) throw notFound();
  const role = viewerRole(b, user);
  if (!role || (role === 'partner' && ['held', 'expired'].includes(b.status))) throw notFound();
  if (!roles.includes(role)) throw new AppError(403, 'You cannot do this on this booking', { code: 'FORBIDDEN' });
  return { b, role };
};

// Cancels inside the transaction; the refund is sent after commit.
const cancelIn = async (db, b, { by, reason, refundAmount, action, actorId, ip }) => {
  const now = new Date();
  await BookingModel.update(db, b.id, {
    status: 'cancelled',
    cancelled_at: now,
    cancelled_by: by,
    cancel_reason: reason || null,
    refund_amount: refundAmount,
  });
  await BookingModel.deleteLocks(db, b.id);
  await audit({ actorId, action, entity: 'booking', entityId: b.id, meta: { by, refund: refundAmount, reason: reason || null }, ip }, db);
};

const accept = async (user, bookingId, ip) => {
  await withTransaction(async (db) => {
    const { b } = await lockFor(db, bookingId, user, ['partner']);
    if (b.status !== 'pending') throw badStatus('Only new requests can be accepted');
    await BookingModel.update(db, b.id, { status: 'confirmed', accepted_at: new Date() });
    await audit({ actorId: user.id, action: 'booking.accepted', entity: 'booking', entityId: b.id, ip }, db);
  });
  await Notify.bookingEvent('accepted', bookingId);
  return detail(bookingId, user);
};

const decline = async (user, bookingId, reason, ip) => {
  const b = await withTransaction(async (db) => {
    const { b: row } = await lockFor(db, bookingId, user, ['partner']);
    if (row.status !== 'pending') throw badStatus('Only new requests can be declined');
    await cancelIn(db, row, { by: 'partner', reason, refundAmount: row.advance, action: 'booking.declined', actorId: user.id, ip });
    return row;
  });
  await refundAdvance(b.id, b.advance, 'Declined by partner');
  await Notify.bookingEvent('declined', bookingId);
  return detail(bookingId, user);
};

// Client: held → expired (nothing paid); pending → full refund; confirmed → refund policy.
// Partner: confirmed → full refund to the client (a pending request is declined instead).
const cancel = async (user, bookingId, reason, ip) => {
  const result = await withTransaction(async (db) => {
    const { b, role } = await lockFor(db, bookingId, user, ['client', 'partner']);
    if (role === 'client') {
      if (b.status === 'held') {
        // Marked as cancelled by the client so a payment that still completes is refunded, not revived.
        await BookingModel.update(db, b.id, {
          status: 'expired',
          cancelled_by: 'client',
          cancelled_at: new Date(),
          cancel_reason: reason || null,
        });
        await BookingModel.deleteLocks(db, b.id);
        return { b, refund: 0, event: null };
      }
      if (!['pending', 'confirmed'].includes(b.status)) throw badStatus('This booking can no longer be cancelled');
      const { refund_amount: refund } = refundPreview(b);
      await cancelIn(db, b, { by: 'client', reason, refundAmount: refund, action: 'booking.cancelled', actorId: user.id, ip });
      return { b, refund, event: 'cancelled_by_client' };
    }
    if (b.status === 'pending') throw badStatus('Decline the request instead');
    if (b.status !== 'confirmed') throw badStatus('This booking can no longer be cancelled');
    await cancelIn(db, b, { by: 'partner', reason, refundAmount: b.advance, action: 'booking.cancelled', actorId: user.id, ip });
    return { b, refund: b.advance, event: 'cancelled_by_partner' };
  });
  await refundAdvance(result.b.id, result.refund, 'Booking cancelled');
  if (result.event) await Notify.bookingEvent(result.event, bookingId);
  return detail(bookingId, user);
};

const complete = async (user, bookingId, ip) => {
  await withTransaction(async (db) => {
    const { b } = await lockFor(db, bookingId, user, ['partner']);
    if (b.status !== 'confirmed') throw badStatus('Only confirmed bookings can be completed');
    if (b.date_list[0] > todayIst()) throw badStatus('You can mark the shoot done on or after its date');
    await BookingModel.update(db, b.id, { status: 'completed', completed_at: new Date() });
    await db.query('UPDATE partners SET shoots_done = shoots_done + 1 WHERE id = $1', [b.partner_id]);
    await audit({ actorId: user.id, action: 'booking.completed', entity: 'booking', entityId: b.id, ip }, db);
  });
  await Notify.bookingEvent('completed', bookingId);
  return detail(bookingId, user);
};

// Client moves the shoot to another free date / time. Same duration, same price; at least the partial-refund
// window (48 h by default) before the current start.
const reschedule = async (user, bookingId, input, ip) => {
  const current = await BookingModel.findById(bookingId);
  if (!current || current.client_id !== user.id) throw notFound();
  if (!['pending', 'confirmed'].includes(current.status)) throw badStatus('Only upcoming bookings can be moved');
  if (hoursUntil(current) < env.booking.refund.partialHours) {
    throw badStatus(`Bookings can be moved up to ${env.booking.refund.partialHours} hours before the shoot`);
  }

  const partner = await PartnerModel.findById(current.partner_id);
  const schedule = await ScheduleModel.getSchedule(partner.id);
  const dates = [...new Set(input.dates)].sort();
  if (dates.length !== current.date_list.length) throw invalid('dates', `Pick ${current.date_list.length} date(s), as in the booking`);
  const today = todayIst();
  if (dates[0] < today) throw invalid('dates', 'Pick a future date');
  if (dates[dates.length - 1] > addDays(today, env.booking.maxDaysAhead)) throw invalid('dates', 'That date is too far ahead');

  let startHour = current.start_hour;
  let hours = current.hours;
  if (current.kind === 'hourly') {
    startHour = input.start_hour === undefined ? current.start_hour : input.start_hour;
    if (startHour < schedule.open_hour || startHour + hours > schedule.close_hour) {
      throw invalid('start_hour', `Pick hours between ${schedule.open_hour}:00 and ${schedule.close_hour}:00`);
    }
    if (dates[0] === today && startHour <= currentHourIst()) throw invalid('start_hour', 'That time has already started');
  } else if (current.kind === 'full_day') {
    startHour = schedule.open_hour;
    hours = schedule.close_hour - schedule.open_hour;
  }
  const q = { dates, start_hour: partner.type === 'studio' ? startHour : null, hours: partner.type === 'studio' ? hours : null };
  await checkAvailability(partner, schedule, q, current.id);

  try {
    await withTransaction(async (db) => {
      const { b } = await lockFor(db, bookingId, user, ['client']);
      if (!['pending', 'confirmed'].includes(b.status)) throw badStatus('Only upcoming bookings can be moved');
      await BookingModel.deleteLocks(db, b.id);
      await BookingModel.update(db, b.id, { dates, start_hour: q.start_hour, hours: q.hours, rescheduled_at: new Date() });
      await BookingModel.insertLocks(db, { ...b, dates, start_hour: q.start_hour, hours: q.hours });
      // Day-before / same-day reminders go out again for the new date.
      await db.query("DELETE FROM booking_reminders WHERE booking_id = $1 AND kind IN ('shoot_tomorrow', 'shoot_today')", [b.id]);
      await audit(
        { actorId: user.id, action: 'booking.rescheduled', entity: 'booking', entityId: b.id, meta: { from: b.date_list, to: dates }, ip },
        db
      );
    });
  } catch (err) {
    if (isLockConflict(err)) throw slotTaken();
    throw err;
  }
  await Notify.bookingEvent('rescheduled', bookingId);
  return detail(bookingId, user);
};

const review = async (user, bookingId, { rating, text }, ip) => {
  await withTransaction(async (db) => {
    const { b } = await lockFor(db, bookingId, user, ['client']);
    if (b.status !== 'completed') throw badStatus('You can review a booking once the shoot is done');
    if (b.reviewed) throw new AppError(409, 'You have already reviewed this booking', { code: 'ALREADY_REVIEWED' });
    await ReviewModel.create(db, { bookingId: b.id, clientId: user.id, partnerId: b.partner_id, rating, text });
    await ReviewModel.recomputePartner(db, b.partner_id);
    await audit({ actorId: user.id, action: 'booking.reviewed', entity: 'booking', entityId: b.id, meta: { rating }, ip }, db);
  });
  await Notify.bookingEvent('reviewed', bookingId, { rating });
  return detail(bookingId, user);
};

// ─────────────────────────── Admin ───────────────────────────

// What can still be refunded: the paid advance minus refunds already sent (failed ones don't count).
const refundable = async (bookingId, db = pool) => {
  const paid = await PaymentModel.findPaidAdvance(db, bookingId);
  if (!paid) return 0;
  return Math.max(paid.amount - (await PaymentModel.refundedTotal(db, bookingId)), 0);
};

const tooMuch = (max) =>
  invalid('refund_amount', `At most ₹${max.toLocaleString('en-IN')} can be refunded on this booking`, 'REFUND_TOO_LARGE');

// Staff cancel a pending / confirmed booking. Refund defaults to the whole advance; refundAmount overrides it.
const adminCancel = async (actor, bookingId, { reason, refundAmount }, ip) => {
  const result = await withTransaction(async (db) => {
    const b = await BookingModel.findById(bookingId, db, { forUpdate: true });
    if (!b) throw notFound();
    if (!['pending', 'confirmed'].includes(b.status)) throw badStatus('Only pending or confirmed bookings can be cancelled');
    const max = await refundable(b.id, db);
    const refund = refundAmount === undefined ? max : refundAmount;
    if (refund > max) throw tooMuch(max);
    await cancelIn(db, b, { by: 'admin', reason, refundAmount: refund, action: 'admin.booking_cancelled', actorId: actor.id, ip });
    return refund;
  });
  await refundAdvance(bookingId, result, `Cancelled by Art Crew: ${reason}`);
  await Notify.bookingEvent('cancelled_by_admin', bookingId);
  return detail(bookingId, actor, { role: 'admin' });
};

// A refund on top of whatever was already refunded (goodwill, dispute outcome). Any paid booking.
const manualRefund = async (actor, bookingId, { amount, reason }, ip) => {
  await withTransaction(async (db) => {
    const b = await BookingModel.findById(bookingId, db, { forUpdate: true });
    if (!b) throw notFound();
    const max = await refundable(b.id, db);
    if (!max) throw badStatus('Nothing left to refund on this booking');
    if (amount > max) throw tooMuch(max);
    await BookingModel.update(db, b.id, { refund_amount: b.refund_amount + amount });
    await audit({ actorId: actor.id, action: 'admin.refund', entity: 'booking', entityId: b.id, meta: { amount, reason }, ip }, db);
  });
  const refund = await refundAdvance(bookingId, amount, reason);
  await Notify.bookingEvent('refund_initiated', bookingId, { amount });
  return { refund, booking: await detail(bookingId, actor, { role: 'admin' }) };
};

// Sends a failed refund again (same row). Returns the updated payment.
const retryRefund = async (actor, paymentId, ip) => {
  const row = await PaymentModel.findById(pool, paymentId);
  if (!row || row.kind !== 'refund') throw new AppError(404, 'Refund not found', { code: 'NOT_FOUND' });
  if (row.status !== 'failed') throw badStatus('Only failed refunds can be retried');
  const paid = await PaymentModel.findPaidAdvance(pool, row.booking_id);
  if (!paid) throw badStatus('The booking has no paid advance');
  try {
    const r = await Gateway.refund({
      gateway: paid.gateway,
      paymentId: paid.gateway_payment_id,
      amount: row.amount,
      notes: { booking_id: row.booking_id, reason: 'Retry' },
    });
    await PaymentModel.update(pool, row.id, { status: r.status, gateway_refund_id: r.refund_id, failure_reason: null });
  } catch (err) {
    await PaymentModel.update(pool, row.id, { failure_reason: String(err?.error?.description || err.message).slice(0, 300) });
    await audit({ actorId: actor.id, action: 'admin.refund_retry_failed', entity: 'payment', entityId: row.id, ip });
    throw new AppError(502, 'The payment gateway refused the refund again', { code: 'REFUND_FAILED' });
  }
  await audit({ actorId: actor.id, action: 'admin.refund_retried', entity: 'payment', entityId: row.id, ip });
  return PaymentModel.findById(pool, row.id);
};

// ─────────────────────────── Background sweep ───────────────────────────

// Expires unpaid holds and auto-declines requests the partner did not answer in time (full refund).
const sweep = async () => {
  const expired = await withTransaction((db) => BookingModel.expireHolds(db));
  let declined = 0;
  for (const id of await BookingModel.overdueRequests()) {
    const b = await withTransaction(async (db) => {
      const row = await BookingModel.findById(id, db, { forUpdate: true });
      if (!row || row.status !== 'pending' || new Date(row.respond_by) > new Date()) return null;
      await cancelIn(db, row, {
        by: 'system',
        reason: `The partner did not respond within ${env.booking.responseHours} hours`,
        refundAmount: row.advance,
        action: 'booking.auto_declined',
      });
      return row;
    });
    if (b) {
      declined += 1;
      await refundAdvance(b.id, b.advance, 'Partner did not respond');
      await Notify.bookingEvent('auto_declined', b.id);
    }
  }
  return { expired: expired.length, declined };
};

// ─────────────────────────── Earnings ───────────────────────────

const earnings = async (partnerId, month) => {
  const row = await BookingModel.earnings(partnerId, month);
  return {
    month,
    commission_percent: env.booking.commissionPercent,
    ...row,
    payout_from_platform: Math.max(row.advance_collected - row.commission, 0),
  };
};

module.exports = {
  quote,
  create,
  createFromQuote,
  checkAvailability,
  loadLivePartner,
  detail,
  listFor,
  confirmAdvance,
  verifyCheckout,
  mockPay,
  handleWebhook,
  accept,
  decline,
  cancel,
  complete,
  reschedule,
  review,
  sweep,
  earnings,
  refundPreview,
  refundable,
  refundAdvance,
  adminCancel,
  manualRefund,
  retryRefund,
  serialize,
};
