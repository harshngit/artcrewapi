// Payment history (client), receipts, and partner earnings / payouts / statements.
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const HistoryService = require('../services/paymentHistory.service');
const EarningsService = require('../services/earnings.service');
const PartnerService = require('../services/partner.service');

const ok = (res, message, data, meta) => successResponse(res, 200, message, data, meta);
const range = (q) => ({ from: q.from, to: q.to });

// ── Client ──
const myPayments = async (req, res) => {
  const pg = getPagination(req.query);
  const { payments, total } = await HistoryService.list(req.user, {
    kind: req.query.kind,
    status: req.query.status,
    ...range(req.query),
    ...pg,
  });
  return ok(res, 'Payments fetched', payments, paginationMeta(pg, total));
};

const myRefunds = async (req, res) => {
  const pg = getPagination(req.query);
  const { payments, total } = await HistoryService.list(req.user, { kind: 'refund', status: req.query.status, ...range(req.query), ...pg });
  return ok(res, 'Refunds fetched', payments, paginationMeta(pg, total));
};

const mySummary = async (req, res) => ok(res, 'Payment summary fetched', await HistoryService.summary(req.user));
const myPayment = async (req, res) => ok(res, 'Payment fetched', await HistoryService.detail(req.user, req.params.id));

const receipt = async (req, res) => {
  const { pdf, filename } = await HistoryService.receipt(req.user, req.params.id);
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `inline; filename="${filename}"`);
  return res.send(pdf);
};

// ── Partner ──
const transactions = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  const pg = getPagination(req.query);
  const { transactions: rows, total } = await EarningsService.transactions(partner.id, {
    payoutStatus: req.query.payout_status,
    ...range(req.query),
    ...pg,
  });
  return ok(res, 'Transactions fetched', rows, paginationMeta(pg, total));
};

const earningsSummary = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  return ok(res, 'Earnings fetched', await EarningsService.earnings(partner.id));
};

const payout = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  return ok(res, 'Payout fetched', await EarningsService.payout(partner.id, req.params.id));
};

const statement = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  const out = await EarningsService.statement(partner, req.query.month, req.query.format || 'pdf');
  if (out.data) return ok(res, 'Statement fetched', out.data);
  res.set('Content-Type', out.contentType);
  res.set('Content-Disposition', `attachment; filename="${out.filename}"`);
  return res.send(out.file);
};

module.exports = { myPayments, myRefunds, mySummary, myPayment, receipt, transactions, earningsSummary, payout, statement };
