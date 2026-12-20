// Review replies (partner), reports (app users) and report dismissal (staff).
const { successResponse } = require('../utils/response');
const { getPagination, paginationMeta } = require('../utils/pagination');
const ReviewService = require('../services/review.service');

const ok = (res, message, data, status = 200, meta) => successResponse(res, status, message, data, meta);

const reply = async (req, res) => ok(res, 'Reply posted', await ReviewService.reply(req.user, req.params.id, req.body.text, req.ip), 201);
const editReply = async (req, res) =>
  ok(res, 'Reply updated', await ReviewService.editReply(req.user, req.params.id, req.body.text, req.ip));
const deleteReply = async (req, res) => ok(res, 'Reply deleted', await ReviewService.deleteReply(req.user, req.params.id, req.ip));

const mine = async (req, res) => {
  const pg = getPagination(req.query);
  const replied = req.query.replied === undefined ? undefined : req.query.replied === 'true';
  const { reviews, total } = await ReviewService.mine(req.user, { replied, ...pg });
  return ok(res, 'Reviews fetched', reviews, 200, paginationMeta(pg, total));
};

const report = async (req, res) =>
  ok(
    res,
    'Thanks, our team will look at this review',
    await ReviewService.report(req.user, req.params.id, { reason: req.body.reason, note: req.body.note }, req.ip),
    201
  );

const dismissReports = async (req, res) =>
  ok(res, 'Reports dismissed', await ReviewService.dismissReports(req.user, req.params.id, req.ip));

module.exports = { reply, editReply, deleteReply, mine, report, dismissReports };
