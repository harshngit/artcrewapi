// Categories, cities, home feed, search suggestions (public) and their admin management.
const { successResponse } = require('../utils/response');
const MasterService = require('../services/master.service');

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
const CATEGORY_KEYS = [
  'slug',
  'name',
  'name_hi',
  'name_pa',
  'icon_url',
  'image_url',
  'partner_types',
  'keywords',
  'sort_order',
  'is_active',
];
const CITY_KEYS = ['name', 'slug', 'state', 'code', 'sort_order', 'is_active'];
const BANNER_KEYS = [
  'title',
  'subtitle',
  'image_url',
  'link_type',
  'link_value',
  'city_id',
  'starts_at',
  'ends_at',
  'sort_order',
  'is_active',
];

// ── Public ──

const categories = async (req, res) =>
  successResponse(
    res,
    200,
    'Categories fetched',
    await MasterService.categories({
      lang: req.query.lang,
      type: req.query.type === 'photographer' ? 'freelancer' : req.query.type,
      city: req.query.city,
    })
  );

const cities = async (req, res) => successResponse(res, 200, 'Cities fetched', await MasterService.cities());

const home = async (req, res) =>
  successResponse(res, 200, 'Home fetched', await MasterService.home({ city: req.query.city, lang: req.query.lang }));

const suggest = async (req, res) =>
  successResponse(
    res,
    200,
    'Suggestions fetched',
    await MasterService.suggest({ q: String(req.query.q), city: req.query.city, lang: req.query.lang })
  );

// ── Admin ──

const adminCategories = async (req, res) => successResponse(res, 200, 'Categories fetched', await MasterService.adminCategories());
const createCategory = async (req, res) =>
  successResponse(res, 201, 'Category created', await MasterService.saveCategory(req.user, null, pick(req.body, CATEGORY_KEYS), req.ip));
const updateCategory = async (req, res) =>
  successResponse(
    res,
    200,
    'Category updated',
    await MasterService.saveCategory(req.user, req.params.id, pick(req.body, CATEGORY_KEYS), req.ip)
  );
const deleteCategory = async (req, res) => {
  await MasterService.deleteCategory(req.user, req.params.id, req.ip);
  return successResponse(res, 200, 'Category deleted');
};

const adminCities = async (req, res) => successResponse(res, 200, 'Cities fetched', await MasterService.adminCities());
const createCity = async (req, res) =>
  successResponse(res, 201, 'City created', await MasterService.saveCity(req.user, null, pick(req.body, CITY_KEYS), req.ip));
const updateCity = async (req, res) =>
  successResponse(res, 200, 'City updated', await MasterService.saveCity(req.user, req.params.id, pick(req.body, CITY_KEYS), req.ip));

const adminBanners = async (req, res) =>
  successResponse(res, 200, 'Banners fetched', await MasterService.adminBanners({ cityId: req.query.city_id }));
const createBanner = async (req, res) =>
  successResponse(res, 201, 'Banner created', await MasterService.saveBanner(req.user, null, pick(req.body, BANNER_KEYS), req.ip));
const updateBanner = async (req, res) =>
  successResponse(res, 200, 'Banner updated', await MasterService.saveBanner(req.user, req.params.id, pick(req.body, BANNER_KEYS), req.ip));
const deleteBanner = async (req, res) => {
  await MasterService.deleteBanner(req.user, req.params.id, req.ip);
  return successResponse(res, 200, 'Banner deleted');
};

module.exports = {
  categories,
  cities,
  home,
  suggest,
  adminCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  adminCities,
  createCity,
  updateCity,
  adminBanners,
  createBanner,
  updateBanner,
  deleteBanner,
};
