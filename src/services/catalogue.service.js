// A partner's own packages (with events, exposed as `parts`) and add-ons.
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const CatalogueModel = require('../models/catalogue.model');
const MasterModel = require('../models/master.model');
const { requireOwnPartner, serializePackage, serializeAddon, serializeGroup } = require('./partner.service');

const MAX_PACKAGES = 30;
const MAX_ADDONS = 30;

const packageNotFound = () => new AppError(404, 'Package not found', { code: 'NOT_FOUND' });
const addonNotFound = () => new AppError(404, 'Add-on not found', { code: 'NOT_FOUND' });

// Studios are booked by the hour; packages are for freelancers and creators.
const assertCanHavePackages = (partner) => {
  if (partner.type === 'studio') {
    throw new AppError(422, 'Studios are booked by the hour and cannot have packages', { code: 'PACKAGES_NOT_FOR_STUDIOS' });
  }
};

// API body → model fields. `price` is the fixed price: used when the package has no priced events (no parts, or a
// combo whose parts have no price of their own).
const packageFields = (body) => {
  const out = {};
  for (const k of [
    'group_id',
    'name',
    'occasion',
    'category',
    'badge',
    'description',
    'duration',
    'deliverables',
    'inclusions',
    'bonuses',
    'active',
    'sort_order',
    'parts',
  ]) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  if (body.price !== undefined) out.fixed_price = body.price;
  return out;
};

const invalid = (field, message) => new AppError(422, message, { code: 'VALIDATION_ERROR', errors: [{ field, message }] });
const priceRequired = () => invalid('price', 'Set a price, or add events with their own prices');

// Parts are either all priced (pick events) or all without a price (a combo, one package price).
const isCombo = (parts) => parts.length > 0 && parts.every((p) => p.price === null || p.price === undefined);
const checkParts = (parts) => {
  if (parts.length && !isCombo(parts) && parts.some((p) => p.price === null || p.price === undefined)) {
    throw invalid('parts', 'Give every part a price, or none of them (a combo sold at the package price)');
  }
};
const needsFixedPrice = (parts) => !parts.length || isCombo(parts);

// category must be an existing category slug (null clears it).
const checkCategory = async (slug) => {
  if (slug === undefined || slug === null) return;
  if (!(await MasterModel.findCategory(slug))) {
    throw invalid('category', `Unknown category "${slug}". Use a slug from GET /categories, e.g. maternity`);
  }
};

// A main package given on a sub package / add-on must be this partner's (null detaches).
const checkGroup = async (partnerId, groupId) => {
  if (groupId === undefined || groupId === null) return;
  if (!(await CatalogueModel.findGroup(partnerId, groupId))) throw invalid('group_id', 'Unknown main package');
};

// ─────────────────────────── Main packages ───────────────────────────

const MAX_GROUPS = 20;
const groupNotFound = () => new AppError(404, 'Main package not found', { code: 'NOT_FOUND' });
const GROUP_FIELDS = ['name', 'category', 'description', 'cover_url', 'facilities', 'terms', 'booking_amount', 'active', 'sort_order'];
const groupFields = (body) => Object.fromEntries(GROUP_FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));

// Each main package with its sub packages and add-ons (owner view: inactive ones too).
const listOwnGroups = async (userId) => {
  const partner = await requireOwnPartner(userId);
  const [groups, packages, addons] = await Promise.all([
    CatalogueModel.listGroups([partner.id]),
    CatalogueModel.listPackages([partner.id]),
    CatalogueModel.listAddons([partner.id]),
  ]);
  return groups.map((g) => serializeGroup(g, packages, addons, { owner: true }));
};

const getOwnGroup = async (userId, id) => {
  const partner = await requireOwnPartner(userId);
  const g = await CatalogueModel.findGroup(partner.id, id);
  if (!g) throw groupNotFound();
  const [packages, addons] = await Promise.all([CatalogueModel.listPackages([partner.id]), CatalogueModel.listAddons([partner.id])]);
  return serializeGroup(g, packages, addons, { owner: true });
};

const createGroup = async (userId, body) => {
  const partner = await requireOwnPartner(userId);
  assertCanHavePackages(partner);
  if ((await CatalogueModel.countGroups(partner.id)) >= MAX_GROUPS) {
    throw new AppError(422, `You can have up to ${MAX_GROUPS} main packages`, { code: 'LIMIT_REACHED' });
  }
  const fields = groupFields(body);
  await checkCategory(fields.category);
  const g = await CatalogueModel.createGroup(partner.id, fields);
  return getOwnGroup(userId, g.id);
};

const updateGroup = async (userId, id, body) => {
  const partner = await requireOwnPartner(userId);
  if (!(await CatalogueModel.findGroup(partner.id, id))) throw groupNotFound();
  const fields = groupFields(body);
  await checkCategory(fields.category);
  await CatalogueModel.updateGroup(partner.id, id, fields);
  return getOwnGroup(userId, id);
};

// Refused while sub packages or add-ons are still in it: move or delete them first.
const deleteGroup = async (userId, id) => {
  const partner = await requireOwnPartner(userId);
  if (!(await CatalogueModel.findGroup(partner.id, id))) throw groupNotFound();
  const usage = await CatalogueModel.groupUsage(id);
  if (usage.packages || usage.addons) {
    throw new AppError(409, 'Move or delete its sub packages and add-ons first', { code: 'GROUP_NOT_EMPTY', ...usage });
  }
  await CatalogueModel.deleteGroup(partner.id, id);
};

// ─────────────────────────── Sub packages ───────────────────────────

const listOwnPackages = async (userId) => {
  const partner = await requireOwnPartner(userId);
  return (await CatalogueModel.listPackages([partner.id])).map((k) => serializePackage(k, { owner: true }));
};

const createPackage = async (userId, body) => {
  const partner = await requireOwnPartner(userId);
  assertCanHavePackages(partner);
  if ((await CatalogueModel.countPackages(partner.id)) >= MAX_PACKAGES) {
    throw new AppError(422, `You can have up to ${MAX_PACKAGES} packages`, { code: 'LIMIT_REACHED' });
  }
  const fields = packageFields(body);
  const parts = fields.parts || [];
  checkParts(parts);
  if (needsFixedPrice(parts) && (fields.fixed_price === undefined || fields.fixed_price === null)) throw priceRequired();
  await checkCategory(fields.category);
  await checkGroup(partner.id, fields.group_id);

  const created = await withTransaction((db) => CatalogueModel.createPackage(partner.id, fields, db));
  return serializePackage(created, { owner: true });
};

const updatePackage = async (userId, id, body) => {
  const partner = await requireOwnPartner(userId);
  const existing = await CatalogueModel.findPackage(partner.id, id);
  if (!existing) throw packageNotFound();

  const fields = packageFields(body);
  const partsAfter = fields.parts !== undefined ? fields.parts : existing.parts;
  const fixedAfter = fields.fixed_price !== undefined ? fields.fixed_price : existing.fixed_price;
  checkParts(partsAfter);
  if (needsFixedPrice(partsAfter) && (fixedAfter === null || fixedAfter === undefined)) throw priceRequired();
  await checkCategory(fields.category);
  await checkGroup(partner.id, fields.group_id);

  const updated = await withTransaction((db) => CatalogueModel.updatePackage(partner.id, id, fields, db));
  return serializePackage(updated, { owner: true });
};

const deletePackage = async (userId, id) => {
  const partner = await requireOwnPartner(userId);
  if (!(await CatalogueModel.deletePackage(partner.id, id))) throw packageNotFound();
};

const listOwnAddons = async (userId) => {
  const partner = await requireOwnPartner(userId);
  return (await CatalogueModel.listAddons([partner.id])).map((a) => serializeAddon(a, { owner: true }));
};

// An add-on is for every package (no group_id / package_id), one main package (group_id) or one sub package
// (package_id). Setting one clears the other.
const checkAddonScope = async (partnerId, body, existing = null) => {
  if (body.group_id && body.package_id) throw invalid('package_id', 'Give group_id or package_id, not both');
  await checkGroup(partnerId, body.group_id);
  if (body.package_id && !(await CatalogueModel.findPackage(partnerId, body.package_id))) {
    throw invalid('package_id', 'Unknown sub package');
  }
  if (existing && body.group_id) body.package_id = null;
  if (existing && body.package_id) body.group_id = null;
};

const createAddon = async (userId, body) => {
  const partner = await requireOwnPartner(userId);
  if ((await CatalogueModel.countAddons(partner.id)) >= MAX_ADDONS) {
    throw new AppError(422, `You can have up to ${MAX_ADDONS} add-ons`, { code: 'LIMIT_REACHED' });
  }
  await checkAddonScope(partner.id, body);
  return serializeAddon(await CatalogueModel.createAddon(partner.id, body), { owner: true });
};

const updateAddon = async (userId, id, body) => {
  const partner = await requireOwnPartner(userId);
  const existing = await CatalogueModel.findAddon(partner.id, id);
  if (!existing) throw addonNotFound();
  await checkAddonScope(partner.id, body, existing);
  return serializeAddon(await CatalogueModel.updateAddon(partner.id, id, body), { owner: true });
};

const deleteAddon = async (userId, id) => {
  const partner = await requireOwnPartner(userId);
  if (!(await CatalogueModel.deleteAddon(partner.id, id))) throw addonNotFound();
};

module.exports = {
  MAX_GROUPS,
  MAX_PACKAGES,
  MAX_ADDONS,
  listOwnGroups,
  getOwnGroup,
  createGroup,
  updateGroup,
  deleteGroup,
  listOwnPackages,
  createPackage,
  updatePackage,
  deletePackage,
  listOwnAddons,
  createAddon,
  updateAddon,
  deleteAddon,
};
