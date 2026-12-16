// A partner's own packages (with events, exposed as `parts`) and add-ons.
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const CatalogueModel = require('../models/catalogue.model');
const { requireOwnPartner, serializePackage, serializeAddon } = require('./partner.service');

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

// API body → model fields. `price` is the fixed price, used only when the package has no events.
const packageFields = (body) => {
  const out = {};
  for (const k of ['name', 'occasion', 'duration', 'deliverables', 'inclusions', 'bonuses', 'active', 'sort_order', 'parts']) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  if (body.price !== undefined) out.fixed_price = body.price;
  return out;
};

const priceRequired = () =>
  new AppError(422, 'Set a price, or add events with their own prices', {
    code: 'VALIDATION_ERROR',
    errors: [{ field: 'price', message: 'Set a price, or add events with their own prices' }],
  });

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
  if (!(fields.parts && fields.parts.length) && fields.fixed_price === undefined) throw priceRequired();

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
  if (!partsAfter.length && (fixedAfter === null || fixedAfter === undefined)) throw priceRequired();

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

const createAddon = async (userId, body) => {
  const partner = await requireOwnPartner(userId);
  if ((await CatalogueModel.countAddons(partner.id)) >= MAX_ADDONS) {
    throw new AppError(422, `You can have up to ${MAX_ADDONS} add-ons`, { code: 'LIMIT_REACHED' });
  }
  return serializeAddon(await CatalogueModel.createAddon(partner.id, body), { owner: true });
};

const updateAddon = async (userId, id, body) => {
  const partner = await requireOwnPartner(userId);
  if (!(await CatalogueModel.findAddon(partner.id, id))) throw addonNotFound();
  return serializeAddon(await CatalogueModel.updateAddon(partner.id, id, body), { owner: true });
};

const deleteAddon = async (userId, id) => {
  const partner = await requireOwnPartner(userId);
  if (!(await CatalogueModel.deleteAddon(partner.id, id))) throw addonNotFound();
};

module.exports = {
  MAX_PACKAGES,
  MAX_ADDONS,
  listOwnPackages,
  createPackage,
  updatePackage,
  deletePackage,
  listOwnAddons,
  createAddon,
  updateAddon,
  deleteAddon,
};
