// Master data, home feed and search suggestions.
// Category names come in English, Hindi and Punjabi: `?lang=hi|pa` picks `name`; `names` always has all three.
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const MasterModel = require('../models/master.model');
const PartnerModel = require('../models/partner.model');
const { buildCards } = require('./partner.service');

const LANGS = ['en', 'hi', 'pa'];
const HOME_TTL_MS = 60 * 1000;
const homeCache = new Map(); // `${citySlug}:${lang}` → { at, data }

const clearHomeCache = () => homeCache.clear();
const pickLang = (lang) => (LANGS.includes(lang) ? lang : 'en');

// ─────────────────────────── Shapes ───────────────────────────

const categoryView = (c, lang = 'en', { admin = false } = {}) => ({
  id: c.id,
  slug: c.slug,
  name: (lang === 'hi' && c.name_hi) || (lang === 'pa' && c.name_pa) || c.name,
  names: { en: c.name, hi: c.name_hi, pa: c.name_pa },
  icon_url: c.icon_url,
  image_url: c.image_url,
  partner_types: c.partner_types,
  ...(c.partner_count !== undefined ? { partner_count: c.partner_count } : {}),
  ...(admin ? { keywords: c.keywords, sort_order: c.sort_order, is_active: c.is_active, updated_at: c.updated_at } : {}),
});

const cityView = (c, { admin = false } = {}) => ({
  id: c.id,
  name: c.name,
  slug: c.slug,
  state: c.state,
  ...(c.partner_count !== undefined ? { partner_count: c.partner_count } : {}),
  ...(admin ? { code: c.code, is_active: c.is_active, sort_order: c.sort_order, updated_at: c.updated_at } : {}),
});

const bannerView = (b) => ({
  id: b.id,
  title: b.title,
  subtitle: b.subtitle,
  image_url: b.image_url,
  link: b.link_type === 'none' ? null : { type: b.link_type, value: b.link_value },
});

// ─────────────────────────── Lookups ───────────────────────────

// ?city= slug or id; default: the first active city (Ludhiana at launch).
const resolveCity = async (city) => {
  if (city) {
    const c = await MasterModel.findCity(city);
    if (!c || !c.is_active) throw new AppError(404, 'City not found', { code: 'CITY_NOT_FOUND' });
    return c;
  }
  const [first] = await MasterModel.listCities();
  if (!first) throw new AppError(404, 'No active city', { code: 'CITY_NOT_FOUND' });
  return first;
};

// GET /partners?category= : a category slug expands to its name + keywords; anything else is matched as a tag.
const categoryTerms = async (category) => {
  const c = await MasterModel.findCategory(category);
  if (!c) return { terms: [category.toLowerCase()], types: null };
  return { terms: [c.name.toLowerCase(), ...c.keywords], types: c.partner_types };
};

// ─────────────────────────── Public ───────────────────────────

const categories = async ({ lang, type, city }) => {
  const c = city ? await resolveCity(city) : null;
  const rows = await MasterModel.listCategories({ type: type || null, cityId: c ? c.id : null });
  return rows.map((r) => categoryView(r, pickLang(lang)));
};

const cities = async () => (await MasterModel.listCities()).map((c) => cityView(c));

const SECTIONS = [
  { key: 'featured', title: 'Featured', section: 'featured' },
  { key: 'top_rated', title: 'Top rated', section: 'top_rated' },
  { key: 'photographers', title: 'Popular photographers', section: 'popular', type: 'freelancer' },
  { key: 'studios', title: 'Studios', section: 'popular', type: 'studio' },
  { key: 'creators', title: 'Content creators', section: 'popular', type: 'creator' },
  { key: 'new', title: 'New on Art Crew', section: 'new' },
];

// GET /home — everything the home screen needs in one call. Cached per city + language for a minute.
const home = async ({ city, lang }) => {
  const c = await resolveCity(city);
  const l = pickLang(lang);
  const cacheKey = `${c.slug}:${l}`;
  const hit = homeCache.get(cacheKey);
  if (hit && Date.now() - hit.at < HOME_TTL_MS) return hit.data;

  const [banners, cats, ...partnerLists] = await Promise.all([
    MasterModel.liveBanners(c.id),
    MasterModel.listCategories({ cityId: c.id }),
    ...SECTIONS.map((s) => MasterModel.homePartners({ cityId: c.id, section: s.section, type: s.type || null })),
  ]);
  const cardsPerSection = await Promise.all(partnerLists.map((list) => buildCards(list)));
  const data = {
    city: cityView(c),
    banners: banners.map(bannerView),
    categories: cats.map((r) => categoryView(r, l)),
    sections: SECTIONS.map((s, i) => ({ key: s.key, title: s.title, type: s.type || null, partners: cardsPerSection[i] })).filter(
      (s) => s.partners.length
    ),
  };
  homeCache.set(cacheKey, { at: Date.now(), data });
  return data;
};

const likeSafe = (s) => s.replace(/[\\%_]/g, '');

// GET /search/suggest?q= — partners, categories and areas as the user types.
const suggest = async ({ q, city, lang }) => {
  const term = likeSafe(q.trim());
  const c = city ? await resolveCity(city) : null;
  if (term.length < 2) return { partners: [], categories: [], areas: [] };
  const out = await MasterModel.suggest(term, c ? c.id : null);
  return {
    partners: out.partners,
    categories: out.categories.map((r) => ({ slug: r.slug, name: categoryView(r, pickLang(lang)).name, icon_url: r.icon_url })),
    areas: out.areas,
  };
};

// ─────────────────────────── Admin ───────────────────────────

const conflict = (err, what) => {
  if (err.code === '23505') return new AppError(409, `A ${what} with this slug already exists`, { code: 'SLUG_TAKEN' });
  if (err.code === '23514') return new AppError(422, `Invalid ${what} values`, { code: 'VALIDATION_ERROR' });
  return err;
};

const lowerList = (list) => (list === undefined ? undefined : [...new Set(list.map((k) => k.trim().toLowerCase()).filter(Boolean))]);

const adminCategories = async () =>
  (await MasterModel.listCategories({ activeOnly: false })).map((c) => categoryView(c, 'en', { admin: true }));

const saveCategory = async (actor, id, body, ip) => {
  const fields = { ...body, keywords: lowerList(body.keywords) };
  let row;
  try {
    if (id) {
      const current = await MasterModel.findCategory(id); // id or slug
      if (!current) throw new AppError(404, 'Category not found', { code: 'NOT_FOUND' });
      row = await MasterModel.updateCategory(current.id, fields);
    } else {
      row = await MasterModel.createCategory(fields);
    }
  } catch (err) {
    throw conflict(err, 'category');
  }
  clearHomeCache();
  await audit({
    actorId: actor.id,
    action: id ? 'admin.category_updated' : 'admin.category_created',
    entity: 'category',
    entityId: row.id,
    meta: { slug: row.slug },
    ip,
  });
  return categoryView({ ...row, partner_count: undefined }, 'en', { admin: true });
};

const deleteCategory = async (actor, id, ip) => {
  const c = await MasterModel.findCategory(id);
  if (!c || !(await MasterModel.deleteCategory(c.id))) throw new AppError(404, 'Category not found', { code: 'NOT_FOUND' });
  clearHomeCache();
  await audit({ actorId: actor.id, action: 'admin.category_deleted', entity: 'category', entityId: c.id, meta: { slug: c.slug }, ip });
};

const adminCities = async () => (await MasterModel.listCities({ activeOnly: false })).map((c) => cityView(c, { admin: true }));

const saveCity = async (actor, id, body, ip) => {
  const fields = { ...body, ...(body.code ? { code: body.code.toUpperCase() } : {}) };
  let row;
  try {
    if (id) {
      const current = await MasterModel.findCity(id);
      if (!current) throw new AppError(404, 'City not found', { code: 'NOT_FOUND' });
      if (fields.is_active === false && (await MasterModel.listCities()).filter((c) => c.id !== current.id).length === 0) {
        throw new AppError(409, 'At least one city must stay active', { code: 'LAST_CITY' });
      }
      row = await MasterModel.updateCity(id, fields);
    } else {
      row = await MasterModel.createCity(fields);
    }
  } catch (err) {
    throw conflict(err, 'city');
  }
  clearHomeCache();
  await audit({
    actorId: actor.id,
    action: id ? 'admin.city_updated' : 'admin.city_created',
    entity: 'city',
    entityId: row.id,
    meta: { slug: row.slug },
    ip,
  });
  return cityView(row, { admin: true });
};

const adminBannerView = (b) => ({
  ...bannerView(b),
  link_type: b.link_type,
  link_value: b.link_value,
  city_id: b.city_id,
  starts_at: b.starts_at,
  ends_at: b.ends_at,
  sort_order: b.sort_order,
  is_active: b.is_active,
  updated_at: b.updated_at,
});

const adminBanners = async ({ cityId }) => (await MasterModel.listBanners({ cityId })).map(adminBannerView);

// Links must point at something real (partner id / category slug) so the app never opens a dead screen.
const checkLink = async ({ link_type: type, link_value: value }) => {
  if (!type || type === 'none') return;
  const bad = (message) => new AppError(422, message, { code: 'VALIDATION_ERROR', errors: [{ field: 'link_value', message }] });
  if (!value) throw bad('link_value is required for this link_type');
  if (type === 'partner' && !(await PartnerModel.findLiveByIds([value]).catch(() => [])).length) throw bad('No live partner with this id');
  if (type === 'category' && !(await MasterModel.findCategory(value))) throw bad('No category with this slug');
  if (type === 'url' && !/^https:\/\//.test(value)) throw bad('URL links must start with https://');
};

const saveBanner = async (actor, id, body, ip) => {
  let current = null;
  if (id) {
    current = await MasterModel.findBanner(id);
    if (!current) throw new AppError(404, 'Banner not found', { code: 'NOT_FOUND' });
  }
  const merged = { link_type: current?.link_type, link_value: current?.link_value, ...body };
  if (merged.link_type === 'none') merged.link_value = null;
  await checkLink(merged);
  if (body.city_id && !(await MasterModel.findCity(body.city_id))) {
    throw new AppError(422, 'City not found', { code: 'VALIDATION_ERROR', errors: [{ field: 'city_id', message: 'Unknown city' }] });
  }
  let row;
  try {
    const fields = { ...body, link_value: merged.link_value };
    row = id ? await MasterModel.updateBanner(id, fields) : await MasterModel.createBanner(fields);
  } catch (err) {
    throw conflict(err, 'banner');
  }
  clearHomeCache();
  await audit({ actorId: actor.id, action: id ? 'admin.banner_updated' : 'admin.banner_created', entity: 'banner', entityId: row.id, ip });
  return adminBannerView(row);
};

const deleteBanner = async (actor, id, ip) => {
  if (!(await MasterModel.deleteBanner(id))) throw new AppError(404, 'Banner not found', { code: 'NOT_FOUND' });
  clearHomeCache();
  await audit({ actorId: actor.id, action: 'admin.banner_deleted', entity: 'banner', entityId: id, ip });
};

module.exports = {
  LANGS,
  clearHomeCache,
  resolveCity,
  categoryTerms,
  categories,
  cities,
  home,
  suggest,
  adminCategories,
  saveCategory,
  deleteCategory,
  adminCities,
  saveCity,
  adminBanners,
  saveBanner,
  deleteBanner,
};
