// Partner profiles: onboarding, editing, submit for review, and the shapes the apps receive.
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const PartnerModel = require('../models/partner.model');
const CatalogueModel = require('../models/catalogue.model');
const ScheduleModel = require('../models/schedule.model');
const ReviewModel = require('../models/review.model');
const StorageService = require('./storage.service');

// API array field → partner_tags.kind
const TAG_FIELDS = {
  specialties: 'specialty',
  amenities: 'amenity',
  equipment: 'equipment',
  niches: 'niche',
  studio_types: 'studio_type',
  search_keywords: 'search_keyword',
};

// Fields that only make sense for one partner type. Anything not listed here is allowed for every type.
const TYPE_ONLY_FIELDS = {
  studio: ['owner_name', 'size_sqft', 'sets', 'capacity', 'hourly_rate', 'min_hours', 'amenities', 'equipment', 'studio_types'],
  creator: ['handle', 'followers', 'niches'],
};
const RESTRICTED = Object.entries(TYPE_ONLY_FIELDS).flatMap(([type, fields]) => fields.map((f) => [f, type]));

const MIN_PORTFOLIO = 3;

const notFound = () => new AppError(404, 'You have no partner profile yet', { code: 'PARTNER_NOT_FOUND' });

const requireOwnPartner = async (userId) => {
  const partner = await PartnerModel.findByUserId(userId);
  if (!partner) throw notFound();
  return partner;
};

// ─────────────────────────── Shapes ───────────────────────────

const num = (v) => (v === null || v === undefined ? null : Number(v));

const serializePackage = (k, { owner = false } = {}) => ({
  id: k.id,
  group_id: k.group_id,
  name: k.name,
  occasion: k.occasion,
  category: k.category,
  badge: k.badge,
  description: k.description,
  price: k.price,
  // true: one price for the whole package, its parts are included (a combo); false: priced events to pick from.
  combo: k.parts.length > 0 && k.parts.every((p) => p.price === null),
  duration: k.duration,
  deliverables: k.deliverables,
  inclusions: k.inclusions,
  bonuses: k.bonuses,
  parts: k.parts,
  ...(owner ? { fixed_price: k.fixed_price, active: k.active, sort_order: k.sort_order, updated_at: k.updated_at } : {}),
});

// group_id / package_id: the add-on is only for that main package / sub package (both null: for everything).
const serializeAddon = (a, { owner = false } = {}) => ({
  id: a.id,
  group_id: a.group_id,
  package_id: a.package_id,
  name: a.name,
  description: a.description,
  price: a.price,
  kind: a.kind,
  ...(owner ? { active: a.active, sort_order: a.sort_order, updated_at: a.updated_at } : {}),
});

// A main package with its sub packages (each with its own add-ons) and the add-ons for the whole main package.
const serializeGroup = (g, packages, addons, { owner = false } = {}) => ({
  id: g.id,
  name: g.name,
  category: g.category,
  description: g.description,
  cover_url: g.cover_url,
  facilities: g.facilities,
  terms: g.terms,
  booking_amount: g.booking_amount,
  starting_price: packages.filter((k) => k.group_id === g.id).reduce((min, k) => (min === null || k.price < min ? k.price : min), null),
  packages: packages
    .filter((k) => k.group_id === g.id)
    .map((k) => ({
      ...serializePackage(k, { owner }),
      addons: addons.filter((a) => a.package_id === k.id).map((a) => serializeAddon(a, { owner })),
    })),
  addons: addons.filter((a) => a.group_id === g.id).map((a) => serializeAddon(a, { owner })),
  ...(owner ? { active: g.active, sort_order: g.sort_order, updated_at: g.updated_at } : {}),
});

// Listing card (search results, lists, favourites).
const cardOf = (p, tags = {}, media = {}) => ({
  id: p.id,
  type: p.type,
  name: p.display_name,
  tagline: p.tagline,
  area: p.area,
  rating: num(p.rating_avg),
  review_count: p.review_count,
  starting_price: p.starting_price ?? null,
  day_rate: p.day_rate,
  hourly_rate: p.hourly_rate,
  min_hours: p.min_hours,
  cover: media.cover || null,
  avatar: media.avatar || null,
  specialties: tags.specialty || [],
  verified: p.verified,
  experience_years: p.experience_years,
  shoots_done: p.shoots_done,
  response_time: p.response_time,
  handle: p.handle,
  followers: p.followers,
});

const buildCards = async (partners) => {
  const ids = partners.map((p) => p.id);
  const [tags, media] = await Promise.all([PartnerModel.getTags(ids, ['specialty']), PartnerModel.getMedia(ids, ['cover', 'avatar'])]);
  return partners.map((p) => cardOf(p, tags[p.id], media[p.id]));
};

// Everything the partner-profile screen needs. `owner` adds status, private fields and the submit checklist.
const buildDetail = async (p, { owner = false } = {}) => {
  const [tagsById, mediaById, schedule, groups, packages, addons, latest] = await Promise.all([
    PartnerModel.getTags([p.id]),
    PartnerModel.getMedia([p.id]),
    ScheduleModel.getSchedule(p.id),
    CatalogueModel.listGroups([p.id], { activeOnly: !owner }),
    CatalogueModel.listPackages([p.id], { activeOnly: !owner }),
    CatalogueModel.listAddons([p.id], { activeOnly: !owner }),
    ReviewModel.listForPartner(p.id, { limit: 10 }),
  ]);
  const tags = tagsById[p.id] || {};
  const media = mediaById[p.id] || { cover: null, avatar: null, portfolio: [], albums: [] };

  const detail = {
    ...cardOf(p, tags, media),
    bio: p.bio,
    address: p.address,
    lat: num(p.lat),
    lng: num(p.lng),
    owner_name: p.owner_name,
    size_sqft: p.size_sqft,
    sets: p.sets,
    capacity: p.capacity,
    portfolio: media.portfolio,
    portfolio_albums: media.albums,
    amenities: tags.amenity || [],
    equipment: tags.equipment || [],
    niches: tags.niche || [],
    studio_types: tags.studio_type || [],
    work_days: schedule ? schedule.work_days : [],
    open_hour: schedule ? schedule.open_hour : null,
    close_hour: schedule ? schedule.close_hour : null,
    // Main package → sub packages → add-ons. `packages` / `addons` below stay the flat lists of everything.
    package_groups: groups.map((g) => serializeGroup(g, packages, addons, { owner })),
    packages: packages.map((k) => serializePackage(k, { owner })),
    addons: addons.map((a) => serializeAddon(a, { owner })),
    reviews: latest.reviews, // newest 10; all of them via GET /partners/{id}/reviews
  };
  if (!owner) return detail;

  const missing = checklist(p, tags, media, schedule, packages);
  return {
    ...detail,
    status: p.status,
    search_keywords: tags.search_keyword || [],
    submitted_at: p.submitted_at,
    live_at: p.live_at,
    created_at: p.created_at,
    updated_at: p.updated_at,
    checklist: { ready: missing.length === 0, missing },
  };
};

// ─────────────────────────── Submit checklist ───────────────────────────

// What still has to be filled in before the profile can be submitted, per the sign-up steps of each type.
const checklist = (p, tags, media, schedule, packages) => {
  const missing = [];
  const need = (ok, field, message) => !ok && missing.push({ field, message });
  const activePackages = packages.filter((k) => k.active).length;

  need(p.display_name, 'display_name', p.type === 'studio' ? 'Add your studio name' : 'Add your name');
  need(p.area, 'area', 'Add your area');
  need(media.portfolio.length >= MIN_PORTFOLIO, 'portfolio', `Add at least ${MIN_PORTFOLIO} photos`);
  need(p.day_rate !== null, 'day_rate', 'Set your day rate');
  need(schedule, 'schedule', 'Set your working days and hours');

  if (p.type === 'freelancer') {
    need((tags.specialty || []).length, 'specialties', 'Pick at least one specialty');
    need(activePackages, 'packages', 'Add at least one package');
  }
  if (p.type === 'studio') {
    need(p.owner_name, 'owner_name', "Add the owner's name");
    need(p.address, 'address', 'Add the studio address');
    need(p.hourly_rate !== null, 'hourly_rate', 'Set your hourly rate');
    need(p.min_hours !== null, 'min_hours', 'Set the minimum hours per booking');
  }
  if (p.type === 'creator') {
    need(p.handle, 'handle', 'Add your Instagram handle');
    need((tags.niche || []).length, 'niches', 'Pick at least one niche');
    need(activePackages, 'packages', 'Add at least one collab package');
  }
  return missing;
};

// ─────────────────────────── Edits ───────────────────────────

const assertFieldsFitType = (type, body) => {
  const errors = RESTRICTED.filter(([field, onlyFor]) => body[field] !== undefined && onlyFor !== type).map(([field, onlyFor]) => ({
    field,
    message: `Only for ${onlyFor} partners`,
  }));
  if (errors.length) throw new AppError(422, 'Some fields do not apply to your partner type', { code: 'VALIDATION_ERROR', errors });
};

// Images from our storage must come from this partner's own folder. Ones already on the profile stay allowed
// (photos saved before the folder layout), so re-sending the current list never fails.
const assertOwnMedia = async (partner, body) => {
  const albumPhotos = body.portfolio_albums ? body.portfolio_albums.flatMap((a) => a.photos) : undefined;
  if (body.cover_url === undefined && body.avatar_url === undefined && body.portfolio === undefined && !albumPhotos) return;
  const current = (await PartnerModel.getMedia([partner.id]))[partner.id] || { cover: null, avatar: null, portfolio: [] };
  const keep = [current.cover, current.avatar, ...current.portfolio].filter(Boolean);
  const prefix = StorageService.partnerPrefix(partner.id);
  if (body.cover_url) StorageService.assertOwnUrls([body.cover_url], prefix, { field: 'cover_url', keep });
  if (body.avatar_url) StorageService.assertOwnUrls([body.avatar_url], prefix, { field: 'avatar_url', keep });
  if (body.portfolio) StorageService.assertOwnUrls(body.portfolio, prefix, { field: 'portfolio', indexed: true, keep });
  if (albumPhotos) StorageService.assertOwnUrls(albumPhotos, prefix, { field: 'portfolio_albums', keep });
};

// Applies a PATCH body to a partner inside one transaction: columns, tags and media.
const applyProfile = async (partner, body, db) => {
  await assertOwnMedia(partner, body);
  const columns = {};
  for (const c of PartnerModel.PROFILE_COLUMNS) if (body[c] !== undefined) columns[c] = body[c];
  await PartnerModel.updateProfile(partner.id, columns, db);

  for (const [field, kind] of Object.entries(TAG_FIELDS)) {
    if (body[field] !== undefined) await PartnerModel.replaceTags(partner.id, kind, body[field], db);
  }
  if (body.cover_url !== undefined) await PartnerModel.replaceMedia(partner.id, 'cover', body.cover_url ? [body.cover_url] : [], db);
  if (body.avatar_url !== undefined) await PartnerModel.replaceMedia(partner.id, 'avatar', body.avatar_url ? [body.avatar_url] : [], db);
  if (body.portfolio !== undefined) await PartnerModel.replaceMedia(partner.id, 'portfolio', body.portfolio, db);
  if (body.portfolio_albums !== undefined) await PartnerModel.replaceMedia(partner.id, 'portfolio', body.portfolio_albums, db);
};

const getOwnProfile = async (userId) => buildDetail(await requireOwnPartner(userId), { owner: true });

const updateOwnProfile = async (userId, body, ip) => {
  const partner = await requireOwnPartner(userId);
  if (partner.status === 'suspended') {
    throw new AppError(403, 'Your partner profile is suspended. Please contact support.', { code: 'PARTNER_SUSPENDED' });
  }
  assertFieldsFitType(partner.type, body);

  await withTransaction(async (db) => {
    await applyProfile(partner, body, db);
    await audit(
      {
        actorId: userId,
        action: 'partner.profile_updated',
        entity: 'partner',
        entityId: partner.id,
        meta: { fields: Object.keys(body) },
        ip,
      },
      db
    );
  });
  return buildDetail(await PartnerModel.findById(partner.id), { owner: true });
};

// POST /partners: a partner owner without a profile (e.g. signed up with Google) creates one.
const createOwnProfile = async (user, body, ip) => {
  if (user.role !== 'vendor_owner') {
    throw new AppError(403, 'Only partner accounts can create a partner profile', { code: 'FORBIDDEN' });
  }
  if (await PartnerModel.findByUserId(user.id)) {
    throw new AppError(409, 'You already have a partner profile. Use PATCH /partners/me.', { code: 'PARTNER_EXISTS' });
  }
  const { type, ...profile } = body;
  assertFieldsFitType(type, profile);

  const partnerId = await withTransaction(async (db) => {
    const partner = await PartnerModel.create({ userId: user.id, type, displayName: profile.display_name || user.name }, db);
    await applyProfile(partner, profile, db);
    await audit({ actorId: user.id, action: 'partner.created', entity: 'partner', entityId: partner.id, meta: { type }, ip }, db);
    return partner.id;
  });
  return buildDetail(await PartnerModel.findById(partnerId), { owner: true });
};

// Review → Submit. Creators go live straight away; freelancers and studios wait for KYC approval.
const submitOwnProfile = async (userId, ip) => {
  const partner = await requireOwnPartner(userId);
  if (partner.status === 'suspended') {
    throw new AppError(403, 'Your partner profile is suspended. Please contact support.', { code: 'PARTNER_SUSPENDED' });
  }
  if (partner.status !== 'draft') {
    throw new AppError(409, 'Your profile has already been submitted', { code: 'ALREADY_SUBMITTED' });
  }

  const detail = await buildDetail(partner, { owner: true });
  if (!detail.checklist.ready) {
    throw new AppError(422, 'Complete your profile before submitting', { code: 'PROFILE_INCOMPLETE', errors: detail.checklist.missing });
  }

  const next = partner.type === 'creator' ? 'live' : 'pending_kyc';
  await withTransaction(async (db) => {
    await PartnerModel.setStatus(partner.id, { status: next }, db);
    await audit({ actorId: userId, action: 'partner.submitted', entity: 'partner', entityId: partner.id, meta: { status: next }, ip }, db);
  });
  return buildDetail(await PartnerModel.findById(partner.id), { owner: true });
};

module.exports = {
  TAG_FIELDS,
  TYPE_ONLY_FIELDS,
  requireOwnPartner,
  serializePackage,
  serializeAddon,
  serializeGroup,
  cardOf,
  buildCards,
  buildDetail,
  getOwnProfile,
  updateOwnProfile,
  createOwnProfile,
  submitOwnProfile,
};
