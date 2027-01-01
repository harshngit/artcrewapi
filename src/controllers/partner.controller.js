const AppError = require('../utils/AppError');
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const { todayIst, addDays } = require('../utils/dates');
const PartnerModel = require('../models/partner.model');
const UserModel = require('../models/user.model');
const ScheduleModel = require('../models/schedule.model');
const PartnerService = require('../services/partner.service');
const MasterService = require('../services/master.service');
const CatalogueService = require('../services/catalogue.service');
const AvailabilityService = require('../services/availability.service');

const PROFILE_KEYS = [
  ...PartnerModel.PROFILE_COLUMNS,
  ...Object.keys(PartnerService.TAG_FIELDS),
  'cover_url',
  'avatar_url',
  'portfolio',
  'portfolio_albums',
];

const pick = (obj, keys) =>
  keys.reduce((acc, k) => {
    if (obj[k] !== undefined) acc[k] = obj[k];
    return acc;
  }, {});

const nothingToUpdate = () => new AppError(400, 'Nothing to update', { code: 'BAD_REQUEST' });

// ─────────────────────────── Own profile ───────────────────────────

// GET /partners/me
const getMe = async (req, res) => successResponse(res, 200, 'Partner profile fetched', await PartnerService.getOwnProfile(req.user.id));

// POST /partners
const createMe = async (req, res) => {
  const body = pick(req.body, ['type', ...PROFILE_KEYS]);
  const { name } = await UserModel.findById(req.user.id);
  const profile = await PartnerService.createOwnProfile({ id: req.user.id, role: req.user.role, name }, body, req.ip);
  return successResponse(res, 201, 'Partner profile created', profile);
};

// PATCH /partners/me
const updateMe = async (req, res) => {
  const body = pick(req.body, PROFILE_KEYS);
  if (!Object.keys(body).length) throw nothingToUpdate();
  return successResponse(res, 200, 'Partner profile updated', await PartnerService.updateOwnProfile(req.user.id, body, req.ip));
};

// POST /partners/me/submit
const submitMe = async (req, res) => {
  const profile = await PartnerService.submitOwnProfile(req.user.id, req.ip);
  const message =
    profile.status === 'live' ? 'Your profile is live' : 'Submitted. Your profile goes live once your documents are approved.';
  return successResponse(res, 200, message, profile);
};

// ─────────────────────────── Schedule + days off ───────────────────────────

// PUT /partners/me/schedule
const putSchedule = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  const schedule = await ScheduleModel.upsertSchedule(partner.id, {
    work_days: [...new Set(req.body.work_days.map(Number))].sort(),
    open_hour: req.body.open_hour,
    close_hour: req.body.close_hour,
  });
  return successResponse(res, 200, 'Schedule saved', schedule);
};

// GET /partners/me/blocks?from=&to=  (default: today → +1 year)
const listBlocks = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  const from = req.query.from || todayIst();
  const to = req.query.to || addDays(from, 365);
  return successResponse(res, 200, 'Days off fetched', await ScheduleModel.listBlocks(partner.id, from, to));
};

// POST /partners/me/blocks
const addBlocks = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  const blocks = await ScheduleModel.addBlocks(partner.id, [...new Set(req.body.dates)], req.body.reason);
  return successResponse(res, 201, 'Days blocked', blocks);
};

// DELETE /partners/me/blocks/:date
const removeBlock = async (req, res) => {
  const partner = await PartnerService.requireOwnPartner(req.user.id);
  if (!(await ScheduleModel.removeBlock(partner.id, req.params.date))) {
    throw new AppError(404, 'That day is not blocked', { code: 'NOT_FOUND' });
  }
  return successResponse(res, 200, 'Day unblocked');
};

// ─────────────────────────── Packages + add-ons ───────────────────────────

const PACKAGE_KEYS = [
  'group_id',
  'name',
  'occasion',
  'category',
  'badge',
  'description',
  'price',
  'duration',
  'deliverables',
  'inclusions',
  'bonuses',
  'active',
  'sort_order',
  'parts',
];
const ADDON_KEYS = ['group_id', 'package_id', 'name', 'description', 'price', 'kind', 'active', 'sort_order'];
const GROUP_KEYS = ['name', 'category', 'description', 'cover_url', 'facilities', 'terms', 'booking_amount', 'active', 'sort_order'];
const cleanGroup = (body) => {
  if (Array.isArray(body.facilities))
    body.facilities = body.facilities.map((x) => ({ name: x.name, description: x.description ?? null, optional: !!x.optional }));
  if (Array.isArray(body.terms)) body.terms = body.terms.map((x) => ({ title: x.title, points: x.points }));
  return body;
};

// Keeps only known keys of events and deliverables so nothing else reaches the JSON columns. count is optional.
const cleanDeliverables = (list) =>
  Array.isArray(list)
    ? list.map((d) => (d.count === undefined || d.count === null ? { label: d.label } : { count: d.count, label: d.label }))
    : list;
const cleanParts = (body) => {
  if (body.deliverables !== undefined) body.deliverables = cleanDeliverables(body.deliverables);
  if (Array.isArray(body.parts)) {
    body.parts = body.parts.map((x) => {
      const part = pick(x, ['name', 'price', 'duration', 'deliverables', 'inclusions']);
      if (part.deliverables !== undefined) part.deliverables = cleanDeliverables(part.deliverables);
      return part;
    });
  }
  return body;
};

const listPackages = async (req, res) => successResponse(res, 200, 'Packages fetched', await CatalogueService.listOwnPackages(req.user.id));

const createPackage = async (req, res) => {
  const pkg = await CatalogueService.createPackage(req.user.id, cleanParts(pick(req.body, PACKAGE_KEYS)));
  return successResponse(res, 201, 'Package created', pkg);
};

const updatePackage = async (req, res) => {
  const body = cleanParts(pick(req.body, PACKAGE_KEYS));
  if (!Object.keys(body).length) throw nothingToUpdate();
  return successResponse(res, 200, 'Package updated', await CatalogueService.updatePackage(req.user.id, req.params.id, body));
};

const deletePackage = async (req, res) => {
  await CatalogueService.deletePackage(req.user.id, req.params.id);
  return successResponse(res, 200, 'Package deleted');
};

const listGroups = async (req, res) =>
  successResponse(res, 200, 'Main packages fetched', await CatalogueService.listOwnGroups(req.user.id));
const getGroup = async (req, res) =>
  successResponse(res, 200, 'Main package fetched', await CatalogueService.getOwnGroup(req.user.id, req.params.id));
const createGroup = async (req, res) =>
  successResponse(
    res,
    201,
    'Main package created',
    await CatalogueService.createGroup(req.user.id, cleanGroup(pick(req.body, GROUP_KEYS)))
  );
const updateGroup = async (req, res) => {
  const body = cleanGroup(pick(req.body, GROUP_KEYS));
  if (!Object.keys(body).length) throw nothingToUpdate();
  return successResponse(res, 200, 'Main package updated', await CatalogueService.updateGroup(req.user.id, req.params.id, body));
};
const deleteGroup = async (req, res) => {
  await CatalogueService.deleteGroup(req.user.id, req.params.id);
  return successResponse(res, 200, 'Main package deleted');
};

const listAddons = async (req, res) => successResponse(res, 200, 'Add-ons fetched', await CatalogueService.listOwnAddons(req.user.id));

const createAddon = async (req, res) =>
  successResponse(res, 201, 'Add-on created', await CatalogueService.createAddon(req.user.id, pick(req.body, ADDON_KEYS)));

const updateAddon = async (req, res) => {
  const body = pick(req.body, ADDON_KEYS);
  if (!Object.keys(body).length) throw nothingToUpdate();
  return successResponse(res, 200, 'Add-on updated', await CatalogueService.updateAddon(req.user.id, req.params.id, body));
};

const deleteAddon = async (req, res) => {
  await CatalogueService.deleteAddon(req.user.id, req.params.id);
  return successResponse(res, 200, 'Add-on deleted');
};

// ─────────────────────────── Public ───────────────────────────

// GET /partners?city=&type=&area=&category=&price_min=&price_max=&sort=&page=&limit=
// category: a category slug (wedding, baby-kids …) matches its name + keywords; any other text matches a tag.
const list = async (req, res) => {
  const q = req.query;
  const pg = getPagination(q);
  const category = q.category ? await MasterService.categoryTerms(String(q.category).trim()) : null;
  const city = q.city ? await MasterService.resolveCity(String(q.city).trim()) : null;
  const { partners, total } = await PartnerModel.listLive({
    type: q.type === 'photographer' ? 'freelancer' : q.type, // the app's name for freelancers
    cityId: city ? city.id : undefined,
    area: q.area ? String(q.area).trim() : undefined,
    categoryTerms: category ? category.terms : undefined,
    categoryTypes: category ? category.types : undefined,
    priceMin: q.price_min !== undefined ? Number(q.price_min) : undefined,
    priceMax: q.price_max !== undefined ? Number(q.price_max) : undefined,
    sort: q.sort,
    limit: pg.limit,
    offset: pg.offset,
  });
  return successResponse(res, 200, 'Partners fetched', await PartnerService.buildCards(partners), paginationMeta(pg, total));
};

// GET /partners/:id
const getOne = async (req, res) => {
  const partner = await PartnerModel.findLiveById(req.params.id);
  if (!partner) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
  return successResponse(res, 200, 'Partner fetched', await PartnerService.buildDetail(partner));
};

// GET /partners/:id/availability?from=&to=
const availability = async (req, res) => {
  const data = await AvailabilityService.getAvailability(req.params.id, { from: req.query.from, to: req.query.to });
  return successResponse(res, 200, 'Availability fetched', data);
};

module.exports = {
  getMe,
  createMe,
  updateMe,
  submitMe,
  putSchedule,
  listBlocks,
  addBlocks,
  removeBlock,
  listPackages,
  createPackage,
  updatePackage,
  deletePackage,
  listAddons,
  listGroups,
  getGroup,
  createGroup,
  updateGroup,
  deleteGroup,
  createAddon,
  updateAddon,
  deleteAddon,
  list,
  getOne,
  availability,
};
