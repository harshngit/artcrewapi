// Partner KYC (partner app) and KYC review (admin panel).
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const KycService = require('../services/kyc.service');
const KycModel = require('../models/kyc.model');

const SUBMIT_KEYS = [
  'legal_name',
  'aadhaar_number',
  'pan',
  'gstin',
  'payout_method',
  'bank_account_name',
  'bank_account_number',
  'bank_ifsc',
  'upi_id',
  'documents',
];

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

// ── Partner ──

// POST /partners/me/kyc/uploads
const createUpload = async (req, res) => {
  const data = await KycService.createUpload(req.user.id, {
    docType: req.body.doc_type,
    contentType: req.body.content_type,
    sizeBytes: req.body.size_bytes,
  });
  return successResponse(res, 201, 'Upload URL created', data);
};

// GET /partners/me/kyc
const getOwn = async (req, res) => successResponse(res, 200, 'KYC fetched', await KycService.getOwn(req.user.id));

// POST /partners/me/kyc
const submit = async (req, res) =>
  successResponse(res, 201, 'KYC submitted for review', await KycService.submit(req.user.id, pick(req.body, SUBMIT_KEYS), req.ip));

// ── Admin ──

// GET /admin/kyc?status=&q=&page=&limit=
const adminList = async (req, res) => {
  const pg = getPagination(req.query);
  const { submissions, total } = await KycModel.adminList({
    status: req.query.status,
    q: req.query.q ? String(req.query.q).trim() : undefined,
    limit: pg.limit,
    offset: pg.offset,
  });
  return successResponse(res, 200, 'KYC submissions fetched', submissions, paginationMeta(pg, total));
};

// GET /admin/kyc/:id
const adminGet = async (req, res) =>
  successResponse(res, 200, 'KYC submission fetched', await KycService.adminDetail(req.params.id, req.user.id, req.ip));

// POST /admin/kyc/:id/approve
const approve = async (req, res) => successResponse(res, 200, 'KYC approved', await KycService.approve(req.params.id, req.user.id, req.ip));

// POST /admin/kyc/:id/reject
const reject = async (req, res) =>
  successResponse(res, 200, 'KYC rejected', await KycService.reject(req.params.id, req.body.reason, req.user.id, req.ip));

module.exports = { createUpload, getOwn, submit, adminList, adminGet, approve, reject };
