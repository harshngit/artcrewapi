// Admin review of partner profiles. Document review is in /admin/kyc (kyc.controller.js).
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const PartnerModel = require('../models/partner.model');
const UserModel = require('../models/user.model');
const PartnerService = require('../services/partner.service');
const KycModel = require('../models/kyc.model');
const MasterService = require('../services/master.service');

// GET /admin/partners?status=&type=&q=&page=&limit=
const list = async (req, res) => {
  const pg = getPagination(req.query);
  const { partners, total } = await PartnerModel.adminList({
    status: req.query.status,
    type: req.query.type,
    q: req.query.q ? String(req.query.q).trim() : undefined,
    limit: pg.limit,
    offset: pg.offset,
  });
  return successResponse(res, 200, 'Partners fetched', partners, paginationMeta(pg, total));
};

const ownerView = async (partner) => {
  const [detail, owner, kyc] = await Promise.all([
    PartnerService.buildDetail(partner, { owner: true }),
    UserModel.findById(partner.user_id, { includeDeleted: true }),
    KycModel.latestForPartner(partner.id),
  ]);
  return {
    ...detail,
    verified: partner.verified,
    featured_until: partner.featured_until,
    kyc: { status: kyc ? kyc.status : 'not_submitted', submission_id: kyc ? kyc.id : null },
    owner: owner && {
      id: owner.id,
      name: owner.name,
      email: owner.email,
      phone: owner.phone,
      status: owner.status,
      is_phone_verified: owner.is_phone_verified,
    },
  };
};

// GET /admin/partners/:id
const getOne = async (req, res) => {
  const partner = await PartnerModel.findById(req.params.id);
  if (!partner) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
  return successResponse(res, 200, 'Partner fetched', await ownerView(partner));
};

// PATCH /admin/partners/:id — approve (status live + verified), suspend, send back to draft.
const update = async (req, res) => {
  const partner = await PartnerModel.findById(req.params.id);
  if (!partner) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
  const { status, verified, reason, featured_until: featuredUntil } = req.body;

  const updated = await withTransaction(async (db) => {
    let row = await PartnerModel.setStatus(partner.id, { status, verified }, db);
    if (featuredUntil !== undefined) row = await PartnerModel.setFeatured(partner.id, featuredUntil, db);
    await audit(
      {
        actorId: req.user.id,
        action: 'admin.partner_updated',
        entity: 'partner',
        entityId: partner.id,
        meta: {
          ...(status !== undefined ? { status: { from: partner.status, to: status } } : {}),
          ...(verified !== undefined ? { verified: { from: partner.verified, to: verified } } : {}),
          ...(featuredUntil !== undefined ? { featured_until: featuredUntil } : {}),
          reason: reason || null,
        },
        ip: req.ip,
      },
      db
    );
    return row;
  });
  MasterService.clearHomeCache();
  return successResponse(res, 200, 'Partner updated', await ownerView(updated));
};

module.exports = { list, getOne, update };
