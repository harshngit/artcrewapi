// Enquiries, partner CRM and quotations (PRD 2.7).
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const EnquiryService = require('../services/enquiry.service');
const QuotationService = require('../services/quotation.service');

const SEND_KEYS = [
  'partner_ids',
  'shoot_type',
  'dates',
  'start_hour',
  'hours',
  'location',
  'area',
  'guests',
  'budget_min',
  'budget_max',
  'details',
  'reference_images',
];
const QUOTE_KEYS = [
  'enquiry_id',
  'title',
  'dates',
  'start_hour',
  'hours',
  'full_day',
  'items',
  'discount',
  'advance_percent',
  'valid_until',
  'terms',
];
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

// ── Client ──

const send = async (req, res) =>
  successResponse(res, 201, 'Enquiry sent', await EnquiryService.send(req.user, pick(req.body, SEND_KEYS), req.ip));

const listMine = async (req, res) => {
  const pg = getPagination(req.query);
  const { enquiries, total } = await EnquiryService.listMine(req.user, { status: req.query.status, ...pg });
  return successResponse(res, 200, 'Enquiries fetched', enquiries, paginationMeta(pg, total));
};

const getMine = async (req, res) => successResponse(res, 200, 'Enquiry fetched', await EnquiryService.getMine(req.user, req.params.id));

const cancel = async (req, res) =>
  successResponse(res, 200, 'Enquiry cancelled', await EnquiryService.cancel(req.user, req.params.id, req.body.reason, req.ip));

// ── Partner CRM ──

const inbox = async (req, res) => {
  const pg = getPagination(req.query);
  const { enquiries, total } = await EnquiryService.inbox(req.user, {
    status: req.query.status,
    crmStatus: req.query.crm_status,
    q: req.query.q ? String(req.query.q).trim() : undefined,
    ...pg,
  });
  return successResponse(res, 200, 'Enquiries fetched', enquiries, paginationMeta(pg, total));
};

const partnerGet = async (req, res) =>
  successResponse(res, 200, 'Enquiry fetched', await EnquiryService.partnerDetail(req.user, req.params.id));

const setCrm = async (req, res) =>
  successResponse(res, 200, 'Enquiry updated', await EnquiryService.setCrmStatus(req.user, req.params.id, req.body.crm_status));

const addNote = async (req, res) =>
  successResponse(res, 201, 'Note added', await EnquiryService.addNote(req.user, req.params.id, req.body.note));

const addFollowup = async (req, res) =>
  successResponse(
    res,
    201,
    'Follow-up scheduled',
    await EnquiryService.addFollowup(req.user, req.params.id, { dueAt: req.body.due_at, note: req.body.note })
  );

const followupDone = async (req, res) =>
  successResponse(res, 200, 'Follow-up done', await EnquiryService.completeFollowup(req.user, req.params.id, req.params.followupId));

const decline = async (req, res) =>
  successResponse(res, 200, 'Enquiry declined', await EnquiryService.decline(req.user, req.params.id, req.body.reason, req.ip));

const customers = async (req, res) => {
  const pg = getPagination(req.query);
  const { customers: rows, total } = await EnquiryService.customers(req.user, {
    q: req.query.q ? String(req.query.q).trim() : undefined,
    ...pg,
  });
  return successResponse(res, 200, 'Customers fetched', rows, paginationMeta(pg, total));
};

// ── Quotations ──

const createQuote = async (req, res) =>
  successResponse(res, 201, 'Quotation sent', await QuotationService.create(req.user, pick(req.body, QUOTE_KEYS), req.ip));

const getQuote = async (req, res) => successResponse(res, 200, 'Quotation fetched', await QuotationService.get(req.user, req.params.id));

const reviseQuote = async (req, res) =>
  successResponse(
    res,
    200,
    'Quotation revised',
    await QuotationService.revise(req.user, req.params.id, pick(req.body, QUOTE_KEYS), req.ip)
  );

const withdrawQuote = async (req, res) =>
  successResponse(res, 200, 'Quotation withdrawn', await QuotationService.withdraw(req.user, req.params.id, req.ip));

const acceptQuote = async (req, res) =>
  successResponse(
    res,
    201,
    'Quotation accepted: pay the advance to confirm',
    await QuotationService.accept(req.user, req.params.id, req.ip)
  );

const rejectQuote = async (req, res) =>
  successResponse(res, 200, 'Quotation declined', await QuotationService.reject(req.user, req.params.id, req.body.reason, req.ip));

const quotePdf = async (req, res) => {
  const { code, buffer } = await QuotationService.pdf(req.user, req.params.id);
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="quotation-${code}.pdf"`,
    'Cache-Control': 'private, no-store',
  });
  return res.send(buffer);
};

// Express 5: req.query is read-only, so ids is parsed here (validated in the route).
const compare = async (req, res) => {
  const ids = [
    ...new Set(
      String(req.query.ids)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
  return successResponse(res, 200, 'Quotations compared', await QuotationService.compare(req.user, ids));
};

// ── Admin ──

const adminList = async (req, res) => {
  const pg = getPagination(req.query);
  const { enquiries, total } = await EnquiryService.adminList({
    status: req.query.status,
    partnerId: req.query.partner_id,
    clientId: req.query.client_id,
    q: req.query.q ? String(req.query.q).trim() : undefined,
    ...pg,
  });
  return successResponse(res, 200, 'Enquiries fetched', enquiries, paginationMeta(pg, total));
};

module.exports = {
  send,
  listMine,
  getMine,
  cancel,
  inbox,
  partnerGet,
  setCrm,
  addNote,
  addFollowup,
  followupDone,
  decline,
  customers,
  createQuote,
  getQuote,
  reviseQuote,
  withdrawQuote,
  acceptQuote,
  rejectQuote,
  quotePdf,
  compare,
  adminList,
};
