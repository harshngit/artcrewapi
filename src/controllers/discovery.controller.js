// Search and favourites.
const AppError = require('../utils/AppError');
const { successResponse } = require('../utils/response');
const PartnerModel = require('../models/partner.model');
const FavouriteModel = require('../models/favourite.model');
const PartnerService = require('../services/partner.service');
const SearchService = require('../services/search.service');

// GET /search?q=&area=&lat=&lng=
const search = async (req, res) => {
  const { q, area, lat, lng } = req.query;
  const data = await SearchService.search({
    q: String(q).trim(),
    area: area ? String(area).trim() : undefined,
    lat: lat !== undefined ? Number(lat) : undefined,
    lng: lng !== undefined ? Number(lng) : undefined,
  });
  return successResponse(res, 200, 'Search results', data);
};

// GET /me/favourites — saved partners that are still live, newest first.
const listFavourites = async (req, res) => {
  const ids = await FavouriteModel.listPartnerIds(req.user.id);
  const rows = await PartnerModel.findLiveByIds(ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const cards = await PartnerService.buildCards(ids.map((id) => byId.get(id)).filter(Boolean));
  return successResponse(res, 200, 'Favourites fetched', cards);
};

// PUT /me/favourites/:partnerId — idempotent.
const addFavourite = async (req, res) => {
  if (!(await PartnerModel.findLiveById(req.params.partnerId))) {
    throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
  }
  const added = await FavouriteModel.add(req.user.id, req.params.partnerId);
  return successResponse(res, 200, added ? 'Saved to favourites' : 'Already in favourites', {
    partner_id: req.params.partnerId,
    favourite: true,
  });
};

// DELETE /me/favourites/:partnerId — idempotent.
const removeFavourite = async (req, res) => {
  await FavouriteModel.remove(req.user.id, req.params.partnerId);
  return successResponse(res, 200, 'Removed from favourites', { partner_id: req.params.partnerId, favourite: false });
};

module.exports = { search, listFavourites, addFavourite, removeFavourite };
