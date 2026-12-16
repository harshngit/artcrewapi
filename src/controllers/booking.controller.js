const AppError = require('../utils/AppError');
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const { todayIst } = require('../utils/dates');
const UserModel = require('../models/user.model');
const BookingModel = require('../models/booking.model');
const ReviewModel = require('../models/review.model');
const PartnerModel = require('../models/partner.model');
const BookingService = require('../services/booking.service');
const InvoiceService = require('../services/invoice.service');
const PartnerService = require('../services/partner.service');

const INPUT_KEYS = [
  'partner_id',
  'dates',
  'package_id',
  'part_ids',
  'addon_ids',
  'start_hour',
  'hours',
  'full_day',
  'shoot_type',
  'location',
  'notes',
];
const pick = (obj, keys) =>
  keys.reduce((acc, k) => {
    if (obj[k] !== undefined && obj[k] !== null) acc[k] = obj[k];
    return acc;
  }, {});

// POST /bookings/quote
const quote = async (req, res) => successResponse(res, 200, 'Price calculated', await BookingService.quote(pick(req.body, INPUT_KEYS)));

// POST /bookings
const create = async (req, res) => {
  const user = await UserModel.findById(req.user.id);
  const data = await BookingService.create(user, pick(req.body, INPUT_KEYS), req.ip);
  return successResponse(res, 201, 'Slot held. Pay the advance to send the request.', data);
};

// GET /bookings?scope=
const list = async (req, res) => {
  const pg = getPagination(req.query);
  const { bookings, total } = await BookingService.listFor(req.user, {
    scope: req.query.scope || 'all',
    from: req.query.from,
    to: req.query.to,
    limit: pg.limit,
    offset: pg.offset,
  });
  return successResponse(res, 200, 'Bookings fetched', bookings, paginationMeta(pg, total));
};

const getOne = async (req, res) => successResponse(res, 200, 'Booking fetched', await BookingService.detail(req.params.id, req.user));

const accept = async (req, res) =>
  successResponse(res, 200, 'Booking confirmed', await BookingService.accept(req.user, req.params.id, req.ip));

const decline = async (req, res) =>
  successResponse(
    res,
    200,
    'Request declined. The advance is being refunded.',
    await BookingService.decline(req.user, req.params.id, req.body.reason, req.ip)
  );

const cancel = async (req, res) =>
  successResponse(res, 200, 'Booking cancelled', await BookingService.cancel(req.user, req.params.id, req.body.reason, req.ip));

const reschedule = async (req, res) =>
  successResponse(
    res,
    200,
    'Booking moved',
    await BookingService.reschedule(req.user, req.params.id, { dates: req.body.dates, start_hour: req.body.start_hour }, req.ip)
  );

const complete = async (req, res) =>
  successResponse(res, 200, 'Marked as completed', await BookingService.complete(req.user, req.params.id, req.ip));

const review = async (req, res) =>
  successResponse(
    res,
    201,
    'Thanks for your review',
    await BookingService.review(req.user, req.params.id, { rating: req.body.rating, text: req.body.text }, req.ip)
  );

// GET /bookings/:id/invoice — PDF. The client's own contact details appear only on the client's copy.
const invoice = async (req, res) => {
  const b = await BookingService.detail(req.params.id, req.user);
  if (!b.paid_at) throw new AppError(409, 'The invoice is available once the advance is paid', { code: 'INVALID_STATUS' });
  if (b.client.id === req.user.id) {
    const me = await UserModel.findById(req.user.id);
    b.client = { ...b.client, email: me.email, phone: me.phone };
  }
  const pdf = await InvoiceService.render(b);
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `inline; filename="invoice-${b.code}.pdf"`);
  return res.send(pdf);
};

// GET /partners/:id/reviews
const partnerReviews = async (req, res) => {
  if (!(await PartnerModel.findLiveById(req.params.id))) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
  const pg = getPagination(req.query, { defaultLimit: 20, maxLimit: 50 });
  const { reviews, total } = await ReviewModel.listForPartner(req.params.id, { limit: pg.limit, offset: pg.offset });
  return successResponse(res, 200, 'Reviews fetched', reviews, paginationMeta(pg, total));
};

// GET /partners/me/earnings?month=YYYY-MM (default: this month, IST)
const earnings = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  const month = req.query.month || todayIst().slice(0, 7);
  return successResponse(res, 200, 'Earnings fetched', await BookingService.earnings(partner.id, month));
};

// ── Admin ──

// GET /admin/bookings?status=&partner_id=&client_id=
const adminList = async (req, res) => {
  const pg = getPagination(req.query);
  const { bookings, total } = await BookingModel.list({
    admin: true,
    status: req.query.status,
    adminPartnerId: req.query.partner_id,
    adminClientId: req.query.client_id,
    limit: pg.limit,
    offset: pg.offset,
  });
  const items = await BookingModel.itemsFor(bookings.map((b) => b.id));
  return successResponse(
    res,
    200,
    'Bookings fetched',
    bookings.map((b) => BookingService.serialize(b, 'admin', items[b.id] || [])),
    paginationMeta(pg, total)
  );
};

const adminGet = async (req, res) =>
  successResponse(res, 200, 'Booking fetched', await BookingService.detail(req.params.id, req.user, { role: 'admin' }));

module.exports = {
  quote,
  create,
  list,
  getOne,
  accept,
  decline,
  cancel,
  reschedule,
  complete,
  review,
  invoice,
  partnerReviews,
  earnings,
  adminList,
  adminGet,
};
