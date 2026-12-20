// Phase 6: admin panel (dashboard, payments, booking actions, disputes, reviews, search vocabulary, payouts, audit)
// and the app side of disputes and payouts.
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const { todayIst } = require('../utils/dates');
const AdminModel = require('../models/admin.model');
const PayoutModel = require('../models/payout.model');
const AdminService = require('../services/admin.service');
const BookingService = require('../services/booking.service');
const DisputeService = require('../services/dispute.service');
const PartnerService = require('../services/partner.service');
const audit = require('../utils/audit');

const q = (v) => (v ? String(v).trim() : undefined);
const bool = (v) => (v === undefined ? undefined : v === 'true');

// ── Dashboard ──

const dashboard = async (req, res) =>
  successResponse(res, 200, 'Dashboard fetched', await AdminService.dashboard({ from: req.query.from, to: req.query.to }));

// ── Payments ──

const paymentFilters = (query) => ({
  kind: query.kind,
  status: query.status,
  gateway: query.gateway,
  from: query.from,
  to: query.to,
  q: q(query.q),
});

const payments = async (req, res) => {
  const pg = getPagination(req.query);
  const { payments: rows, total, totals } = await AdminModel.payments(paymentFilters(req.query), pg);
  return successResponse(res, 200, 'Payments fetched', rows, { ...paginationMeta(pg, total), totals });
};

// CSV cells: quoted, and never starting with a formula character (spreadsheet injection).
const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

// Byte-order mark first, so Excel reads ₹ and Indian names as UTF-8.
const BOM = String.fromCharCode(0xfeff);

const CSV_COLUMNS = [
  'created_at',
  'kind',
  'status',
  'amount',
  'method',
  'gateway',
  'booking_code',
  'booking_status',
  'client_name',
  'client_phone',
  'partner_name',
  'gateway_order_id',
  'gateway_payment_id',
  'gateway_refund_id',
  'failure_reason',
];

const paymentsExport = async (req, res) => {
  const rows = await AdminModel.paymentsForExport(paymentFilters(req.query));
  await audit({ actorId: req.user.id, action: 'admin.payments_exported', meta: { filters: req.query, rows: rows.length }, ip: req.ip });
  const csv = [CSV_COLUMNS.join(','), ...rows.map((r) => CSV_COLUMNS.map((c) => csvCell(r[c])).join(','))].join('\r\n');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="payments-${todayIst()}.csv"`,
    'Cache-Control': 'no-store',
  });
  return res.send(BOM + csv);
};

const retryRefund = async (req, res) =>
  successResponse(res, 200, 'Refund sent again', await BookingService.retryRefund(req.user, req.params.id, req.ip));

// ── Booking actions ──

const cancelBooking = async (req, res) =>
  successResponse(
    res,
    200,
    'Booking cancelled',
    await BookingService.adminCancel(req.user, req.params.id, { reason: req.body.reason, refundAmount: req.body.refund_amount }, req.ip)
  );

const refundBooking = async (req, res) =>
  successResponse(
    res,
    200,
    'Refund started',
    await BookingService.manualRefund(req.user, req.params.id, { amount: req.body.amount, reason: req.body.reason }, req.ip)
  );

// ── Disputes (app) ──

const openDispute = async (req, res) =>
  successResponse(
    res,
    201,
    'Dispute raised',
    await DisputeService.open(req.user, req.params.id, { category: req.body.category, description: req.body.description }, req.ip)
  );

const myDisputes = async (req, res) => {
  const pg = getPagination(req.query);
  const { disputes, total } = await DisputeService.listMine(req.user, pg);
  return successResponse(res, 200, 'Disputes fetched', disputes, paginationMeta(pg, total));
};

const myDispute = async (req, res) => successResponse(res, 200, 'Dispute fetched', await DisputeService.getMine(req.user, req.params.id));

// ── Disputes (admin) ──

const adminDisputes = async (req, res) => {
  const pg = getPagination(req.query);
  const { disputes, total } = await DisputeService.adminList({
    status: req.query.status,
    category: req.query.category,
    bookingId: req.query.booking_id,
    assignedTo: req.query.assigned_to,
    q: q(req.query.q),
    ...pg,
  });
  return successResponse(res, 200, 'Disputes fetched', disputes, paginationMeta(pg, total));
};

const adminDispute = async (req, res) => successResponse(res, 200, 'Dispute fetched', await DisputeService.adminGet(req.params.id));

const updateDispute = async (req, res) =>
  successResponse(
    res,
    200,
    'Dispute updated',
    await DisputeService.update(
      req.user,
      req.params.id,
      { status: req.body.status, assignedTo: req.body.assigned_to, resolution: req.body.resolution, refundAmount: req.body.refund_amount },
      req.ip
    )
  );

const disputeNote = async (req, res) =>
  successResponse(res, 201, 'Note added', await DisputeService.addNote(req.user, req.params.id, req.body.note, req.ip));

// ── Reviews ──

const reviews = async (req, res) => {
  const pg = getPagination(req.query);
  const { reviews: rows, total } = await AdminModel.reviews(
    {
      rating: req.query.rating && Number(req.query.rating),
      partnerId: req.query.partner_id,
      hidden: bool(req.query.hidden),
      reported: req.query.reported === 'true',
      q: q(req.query.q),
    },
    pg
  );
  return successResponse(res, 200, 'Reviews fetched', rows, paginationMeta(pg, total));
};

const moderateReview = async (req, res) =>
  successResponse(
    res,
    200,
    req.body.hidden ? 'Review hidden' : 'Review restored',
    await AdminService.moderateReview(req.user, req.params.id, { hidden: req.body.hidden, reason: req.body.reason }, req.ip)
  );

// ── Search vocabulary ──

const searchTerms = async (req, res) =>
  successResponse(res, 200, 'Search terms fetched', await AdminModel.searchTerms({ kind: req.query.kind, q: q(req.query.q) }));

const createTerm = async (req, res) =>
  successResponse(
    res,
    201,
    'Search term added',
    await AdminService.createTerm(
      req.user,
      { kind: req.body.kind, term: req.body.term, variants: req.body.variants, typeGroup: req.body.type_group },
      req.ip
    )
  );

const updateTerm = async (req, res) =>
  successResponse(
    res,
    200,
    'Search term updated',
    await AdminService.updateTerm(
      req.user,
      req.params.id,
      { term: req.body.term, variants: req.body.variants, typeGroup: req.body.type_group },
      req.ip
    )
  );

const deleteTerm = async (req, res) => {
  await AdminService.deleteTerm(req.user, req.params.id, req.ip);
  return successResponse(res, 200, 'Search term deleted');
};

// ── Payouts ──

const payoutsDue = async (req, res) => {
  const pg = getPagination(req.query);
  const { partners, total } = await AdminService.payoutsDue({ partnerId: req.query.partner_id, ...pg });
  return successResponse(res, 200, 'Payouts due fetched', partners, paginationMeta(pg, total));
};

const partnerDue = async (req, res) =>
  successResponse(res, 200, 'Payout due fetched', await AdminService.partnerDue(req.user, req.params.partnerId, req.ip));

const recordPayout = async (req, res) =>
  successResponse(
    res,
    201,
    'Payout recorded',
    await AdminService.recordPayout(
      req.user,
      {
        partnerId: req.body.partner_id,
        bookingIds: req.body.booking_ids,
        method: req.body.method,
        reference: req.body.reference,
        note: req.body.note,
      },
      req.ip
    )
  );

const payouts = async (req, res) => {
  const pg = getPagination(req.query);
  const { payouts: rows, total } = await PayoutModel.list({
    partnerId: req.query.partner_id,
    from: req.query.from,
    to: req.query.to,
    ...pg,
  });
  return successResponse(res, 200, 'Payouts fetched', rows, paginationMeta(pg, total));
};

const ownPayouts = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  const pg = getPagination(req.query);
  const { due, payouts: rows, total } = await AdminService.ownPayouts(partner.id, pg);
  return successResponse(res, 200, 'Payouts fetched', { due, payouts: rows }, paginationMeta(pg, total));
};

// ── Audit log ──

const auditLogs = async (req, res) => {
  const pg = getPagination(req.query);
  const { logs, total } = await AdminModel.auditLogs(
    {
      action: q(req.query.action),
      entity: q(req.query.entity),
      entityId: req.query.entity_id,
      actorId: req.query.actor_id,
      from: req.query.from,
      to: req.query.to,
    },
    pg
  );
  return successResponse(res, 200, 'Audit log fetched', logs, paginationMeta(pg, total));
};

module.exports = {
  dashboard,
  payments,
  paymentsExport,
  retryRefund,
  cancelBooking,
  refundBooking,
  openDispute,
  myDisputes,
  myDispute,
  adminDisputes,
  adminDispute,
  updateDispute,
  disputeNote,
  reviews,
  moderateReview,
  searchTerms,
  createTerm,
  updateTerm,
  deleteTerm,
  payoutsDue,
  partnerDue,
  recordPayout,
  payouts,
  ownPayouts,
  auditLogs,
};
