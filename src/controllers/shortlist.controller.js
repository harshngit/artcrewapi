// Shortlists (client) and the shared family view (no account).
const { successResponse } = require('../utils/response');
const ShortlistService = require('../services/shortlist.service');

const ok = (res, message, data, status = 200) => successResponse(res, status, message, data);
const details = (b) => ({ name: b.name, eventDate: b.event_date, category: b.category });

const list = async (req, res) => ok(res, 'Shortlists fetched', await ShortlistService.list(req.user));
const create = async (req, res) => ok(res, 'Shortlist created', await ShortlistService.create(req.user, details(req.body)), 201);
const get = async (req, res) => ok(res, 'Shortlist fetched', await ShortlistService.get(req.user, req.params.id));
const update = async (req, res) => ok(res, 'Shortlist updated', await ShortlistService.update(req.user, req.params.id, details(req.body)));
const remove = async (req, res) => ok(res, 'Shortlist deleted', await ShortlistService.remove(req.user, req.params.id));
const putPartner = async (req, res) =>
  ok(res, 'Saved to shortlist', await ShortlistService.putPartner(req.user, req.params.id, req.params.partnerId, req.body.note));
const removePartner = async (req, res) =>
  ok(res, 'Removed from shortlist', await ShortlistService.removePartner(req.user, req.params.id, req.params.partnerId));
const startSharing = async (req, res) => ok(res, 'Share link ready', await ShortlistService.startSharing(req.user, req.params.id));
const stopSharing = async (req, res) => ok(res, 'Sharing stopped', await ShortlistService.stopSharing(req.user, req.params.id));

const shared = async (req, res) =>
  ok(res, 'Shortlist fetched', await ShortlistService.shared(req.params.code, req.query.voter_key || null));
const vote = async (req, res) =>
  ok(
    res,
    'Thanks for voting',
    await ShortlistService.vote(req.params.code, {
      partnerId: req.body.partner_id,
      voterKey: req.body.voter_key,
      voterName: req.body.voter_name,
      vote: req.body.vote,
      comment: req.body.comment,
    })
  );

module.exports = { list, create, get, update, remove, putPartner, removePartner, startSharing, stopSharing, shared, vote };
