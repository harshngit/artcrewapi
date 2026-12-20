// Admin panel actions that are not bookings / KYC / disputes: dashboard, payouts, review moderation, search vocabulary.
const pool = require('../config/db');
const { withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const audit = require('../utils/audit');
const FieldCrypto = require('../utils/fieldCrypto');
const { todayIst, addDays } = require('../utils/dates');
const AdminModel = require('../models/admin.model');
const PayoutModel = require('../models/payout.model');
const PartnerModel = require('../models/partner.model');
const ReviewModel = require('../models/review.model');
const SearchService = require('./search.service');
const Notify = require('./notification.service');

// ─────────────────────────── Dashboard ───────────────────────────

// Default range: the last 30 days (IST) including today.
const dashboard = ({ from, to }) => {
  const end = to || todayIst();
  const start = from || addDays(end, -29);
  if (start > end) {
    throw new AppError(422, 'from must be on or before to', { code: 'VALIDATION_ERROR', errors: [{ field: 'from', message: 'After to' }] });
  }
  if (addDays(start, 366) < end) {
    throw new AppError(422, 'The range can be at most a year', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'from', message: 'Too far back' }],
    });
  }
  return AdminModel.dashboard(start, end);
};

// ─────────────────────────── Payouts ───────────────────────────

// Where to send the money: the partner's approved KYC payout details (full account number — audit-logged).
const payoutDetails = async (partnerId) => {
  const { rows } = await pool.query(
    `SELECT payout_method, bank_account_name, bank_account_enc, bank_ifsc, upi_id, legal_name
     FROM kyc_submissions WHERE partner_id = $1 AND status = 'approved' ORDER BY created_at DESC LIMIT 1`,
    [partnerId]
  );
  const k = rows[0];
  if (!k) return null;
  return {
    method: k.payout_method,
    legal_name: k.legal_name,
    bank_account_name: k.bank_account_name,
    bank_account_number: k.bank_account_enc ? FieldCrypto.decrypt(k.bank_account_enc) : null,
    bank_ifsc: k.bank_ifsc,
    upi_id: k.upi_id,
  };
};

const payoutsDue = (filters) => PayoutModel.dueByPartner(filters);

const partnerDue = async (actor, partnerId, ip) => {
  const partner = await PartnerModel.findById(partnerId);
  if (!partner) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
  const bookings = await PayoutModel.dueBookings(partnerId);
  const details = await payoutDetails(partnerId);
  await audit({ actorId: actor.id, action: 'admin.payout_details_viewed', entity: 'partner', entityId: partnerId, ip });
  return {
    partner: { id: partner.id, display_name: partner.display_name, type: partner.type, verified: partner.verified },
    amount_due: bookings.reduce((s, b) => s + b.amount_due, 0),
    bookings,
    payout_details: details,
  };
};

// Records a transfer the finance team made (bank / UPI) for some or all of a partner's due bookings.
const recordPayout = async (actor, { partnerId, bookingIds, method, reference, note }, ip) => {
  const payout = await withTransaction(async (db) => {
    const partner = await PartnerModel.findById(partnerId, db);
    if (!partner) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
    const due = await PayoutModel.dueBookings(partnerId, { ids: bookingIds || null, db, forUpdate: true });
    if (bookingIds && due.length !== new Set(bookingIds).size) {
      throw new AppError(409, 'Some bookings are not completed, already paid out, or belong to another partner', {
        code: 'PAYOUT_MISMATCH',
      });
    }
    const amount = due.reduce((s, b) => s + b.amount_due, 0);
    if (!due.length || amount <= 0) throw new AppError(409, 'Nothing is due to this partner', { code: 'NOTHING_DUE' });
    const row = await PayoutModel.create(db, {
      partnerId,
      amount,
      method,
      reference,
      note,
      paidBy: actor.id,
      bookingIds: due.map((b) => b.id),
    });
    await audit(
      {
        actorId: actor.id,
        action: 'admin.payout_recorded',
        entity: 'payout',
        entityId: row.id,
        meta: { partner_id: partnerId, amount, reference, bookings: due.map((b) => b.code) },
        ip,
      },
      db
    );
    return { row, partner, count: due.length };
  });
  await Notify.notify([payout.partner.user_id], {
    type: 'payout_sent',
    title: 'Payout sent',
    body: `₹${payout.row.amount.toLocaleString('en-IN')} for ${payout.count} booking${payout.count > 1 ? 's' : ''} was sent. Reference ${reference}.`,
    data: { screen: 'payouts', payout_id: payout.row.id },
  });
  return (await PayoutModel.list({ partnerId, limit: 1, offset: 0 })).payouts[0];
};

// Partner app: what's due and what was paid.
const ownPayouts = async (partnerId, { limit, offset }) => {
  const [bookings, history] = await Promise.all([PayoutModel.dueBookings(partnerId), PayoutModel.list({ partnerId, limit, offset })]);
  return {
    due: {
      amount: bookings.reduce((s, b) => s + b.amount_due, 0),
      bookings: bookings.map(({ id, code, completed_at: c, amount_due: a }) => ({ id, code, completed_at: c, amount_due: a })),
    },
    payouts: history.payouts.map(({ paid_by: _paidBy, partner: _partner, ...p }) => p),
    total: history.total,
  };
};

// ─────────────────────────── Reviews ───────────────────────────

const moderateReview = async (actor, id, { hidden, reason }, ip) => {
  await withTransaction(async (db) => {
    const r = await AdminModel.findReview(id, db);
    if (!r) throw new AppError(404, 'Review not found', { code: 'NOT_FOUND' });
    await AdminModel.setReviewHidden(db, id, { hidden, reason, actorId: actor.id });
    if (hidden) await ReviewModel.resolveReports(db, id, 'hidden', actor.id); // reports are answered by hiding
    await ReviewModel.recomputePartner(db, r.partner_id);
    await audit(
      {
        actorId: actor.id,
        action: hidden ? 'admin.review_hidden' : 'admin.review_restored',
        entity: 'review',
        entityId: id,
        meta: { reason: reason || null },
        ip,
      },
      db
    );
  });
  return (await AdminModel.reviews({ id }, { limit: 1, offset: 0 })).reviews[0];
};

// ─────────────────────────── Search vocabulary ───────────────────────────

const clean = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const cleanList = (list) => [...new Set((list || []).map(clean).filter(Boolean))];

const termConflict = (err) => {
  if (err.code === '23505') return new AppError(409, 'This word is already in the list', { code: 'TERM_EXISTS' });
  if (err.code === '23514') {
    return new AppError(422, 'type_group is required for type words (and only for them)', {
      code: 'VALIDATION_ERROR',
      errors: [{ field: 'type_group', message: 'studio, freelancer or creator, for kind type_word only' }],
    });
  }
  return err;
};

const createTerm = async (actor, { kind, term, variants, typeGroup }, ip) => {
  let row;
  try {
    row = await AdminModel.createSearchTerm({
      kind,
      term: clean(term),
      variants: kind === 'synonym' ? cleanList(variants) : [],
      typeGroup: kind === 'type_word' ? typeGroup : null,
    });
  } catch (err) {
    throw termConflict(err);
  }
  SearchService.clearVocabCache();
  await audit({
    actorId: actor.id,
    action: 'admin.search_term_created',
    entity: 'search_term',
    entityId: row.id,
    meta: { kind, term: row.term },
    ip,
  });
  return row;
};

const updateTerm = async (actor, id, { term, variants, typeGroup }, ip) => {
  const current = await AdminModel.findSearchTerm(id);
  if (!current) throw new AppError(404, 'Search term not found', { code: 'NOT_FOUND' });
  let row;
  try {
    row = await AdminModel.updateSearchTerm(id, {
      term: term === undefined ? undefined : clean(term),
      variants: variants === undefined || current.kind !== 'synonym' ? undefined : cleanList(variants),
      typeGroup,
    });
  } catch (err) {
    throw termConflict(err);
  }
  SearchService.clearVocabCache();
  await audit({
    actorId: actor.id,
    action: 'admin.search_term_updated',
    entity: 'search_term',
    entityId: id,
    meta: { from: current.term, to: row.term },
    ip,
  });
  return row;
};

const deleteTerm = async (actor, id, ip) => {
  const current = await AdminModel.findSearchTerm(id);
  if (!current || !(await AdminModel.deleteSearchTerm(id))) throw new AppError(404, 'Search term not found', { code: 'NOT_FOUND' });
  SearchService.clearVocabCache();
  await audit({
    actorId: actor.id,
    action: 'admin.search_term_deleted',
    entity: 'search_term',
    entityId: id,
    meta: { kind: current.kind, term: current.term },
    ip,
  });
};

module.exports = {
  dashboard,
  payoutsDue,
  partnerDue,
  recordPayout,
  ownPayouts,
  moderateReview,
  createTerm,
  updateTerm,
  deleteTerm,
};
