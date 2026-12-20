// Review replies (the partner answers a review once, publicly) and reports (anyone signed in flags a review for staff).
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const ReviewModel = require('../models/review.model');
const AdminModel = require('../models/admin.model');
const PartnerService = require('./partner.service');
const ChatService = require('./chat.service');
const Notify = require('./notification.service');

const EDIT_DAYS = 7;

const notFound = () => new AppError(404, 'Review not found', { code: 'NOT_FOUND' });

// Contact details are hidden in public replies, as in chat.
const clean = (text) => ChatService.mask(text.trim()).text;

// The partner's own visible review, row-locked.
const loadOwn = async (user, id, db) => {
  const r = await ReviewModel.findWithParties(id, db, { forUpdate: true });
  if (!r || r.hidden || r.partner_user_id !== user.id) throw notFound();
  return r;
};

const replyView = (r) => (r.reply ? { text: r.reply, at: r.reply_at, edited_at: r.reply_edited_at } : null);
const current = async (id) => {
  const r = await ReviewModel.findWithParties(id);
  return { review_id: r.id, rating: r.rating, text: r.text, reply: replyView(r), can_edit_reply: canEdit(r) };
};
const canEdit = (r) => !!r.reply_at && new Date(r.reply_at).getTime() > Date.now() - EDIT_DAYS * 86400000;

const reply = async (user, id, text, ip) => {
  const r = await withTransaction(async (db) => {
    const row = await loadOwn(user, id, db);
    if (row.reply) throw new AppError(409, 'You already replied. Edit your reply instead.', { code: 'ALREADY_REPLIED' });
    await ReviewModel.setReply(db, row.id, clean(text));
    await audit({ actorId: user.id, action: 'review.replied', entity: 'review', entityId: row.id, ip }, db);
    return row;
  });
  await Notify.notify([r.client_id], {
    type: 'review_reply',
    title: `${r.partner_name} replied to your review`,
    body: clean(text).slice(0, 150),
    data: { screen: 'partner_reviews', partner_id: r.partner_id, review_id: r.id },
  });
  return current(id);
};

const editReply = async (user, id, text, ip) => {
  await withTransaction(async (db) => {
    const r = await loadOwn(user, id, db);
    if (!r.reply) throw new AppError(404, 'There is no reply to edit', { code: 'NOT_FOUND' });
    if (!canEdit(r)) {
      throw new AppError(409, `Replies can be edited for ${EDIT_DAYS} days. Delete it and reply again instead.`, {
        code: 'EDIT_WINDOW_CLOSED',
      });
    }
    await ReviewModel.setReply(db, r.id, clean(text), { edited: true });
    await audit({ actorId: user.id, action: 'review.reply_edited', entity: 'review', entityId: r.id, ip }, db);
  });
  return current(id);
};

const deleteReply = async (user, id, ip) => {
  await withTransaction(async (db) => {
    const r = await loadOwn(user, id, db);
    if (!r.reply) throw new AppError(404, 'There is no reply to delete', { code: 'NOT_FOUND' });
    await ReviewModel.setReply(db, r.id, null);
    await audit({ actorId: user.id, action: 'review.reply_deleted', entity: 'review', entityId: r.id, ip }, db);
  });
  return current(id);
};

// The partner's own reviews (visible ones), newest first. replied=false → the ones still waiting for a reply.
const mine = async (user, { replied, limit, offset }) => {
  const partner = await PartnerService.requireOwnPartner(user.id);
  return ReviewModel.listForPartner(partner.id, { replied, limit, offset });
};

const report = async (user, id, { reason, note }, ip) => {
  const r = await ReviewModel.findWithParties(id);
  if (!r || r.hidden) throw notFound();
  if (r.client_id === user.id) throw new AppError(409, 'You cannot report your own review', { code: 'OWN_REVIEW' });
  if (!(await ReviewModel.addReport({ reviewId: r.id, reporterId: user.id, reason, note }))) {
    throw new AppError(409, 'You already reported this review', { code: 'ALREADY_REPORTED' });
  }
  await audit({ actorId: user.id, action: 'review.reported', entity: 'review', entityId: r.id, meta: { reason }, ip });
  return { review_id: r.id, reported: true };
};

// Staff: keep the review and close its open reports.
const dismissReports = async (actor, id, ip) => {
  const closed = await withTransaction(async (db) => {
    const r = await AdminModel.findReview(id, db);
    if (!r) throw notFound();
    const n = await ReviewModel.resolveReports(db, r.id, 'dismissed', actor.id);
    if (!n) throw new AppError(409, 'This review has no open reports', { code: 'NO_OPEN_REPORTS' });
    await audit(
      { actorId: actor.id, action: 'admin.review_reports_dismissed', entity: 'review', entityId: r.id, meta: { reports: n }, ip },
      db
    );
    return n;
  });
  const row = (await AdminModel.reviews({ id }, { limit: 1, offset: 0 })).reviews[0];
  return { ...row, dismissed_reports: closed };
};

module.exports = { reply, editReply, deleteReply, mine, report, dismissReports, EDIT_DAYS };
