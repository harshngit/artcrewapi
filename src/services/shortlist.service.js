// Shortlists: the client groups partners into named lists ("Wedding photographers"), with a note per partner, and
// can share a list with family by link. Family members open it without an account and vote 👍 / 👎 per partner.
// Only live partners are shown; a partner who goes offline stays in the list and shows again when back.
const crypto = require('crypto');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const ShortlistModel = require('../models/shortlist.model');
const PartnerModel = require('../models/partner.model');
const PartnerService = require('./partner.service');
const Notify = require('./notification.service');

const MAX_LISTS = 20;
const MAX_PARTNERS = 50;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

const notFound = () => new AppError(404, 'Shortlist not found', { code: 'NOT_FOUND' });
const firstName = (n) =>
  String(n || 'Someone')
    .trim()
    .split(/\s+/)[0];

const newCode = () => Array.from(crypto.randomBytes(10), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
const share = (s) =>
  s.share_code
    ? {
        code: s.share_code,
        url: `${env.publicBaseUrl}/api/v1/public/shortlists/${s.share_code}`,
        web_path: `/s/${s.share_code}`,
        shared_at: s.shared_at,
      }
    : null;

const loadOwn = async (user, id) => {
  const s = await ShortlistModel.findById(id);
  if (!s || s.user_id !== user.id) throw notFound();
  return s;
};

// Partner cards (live only) with the owner's note and the family's votes. `voterKey` (family view) adds my_vote.
const partnersWithVotes = async (s, { voterKey } = {}) => {
  const [items, votes] = await Promise.all([ShortlistModel.items(s.id), ShortlistModel.votes(s.id)]);
  const live = new Map((await PartnerModel.findLiveByIds(items.map((i) => i.partner_id))).map((p) => [p.id, p]));
  const shown = items.filter((i) => live.has(i.partner_id));
  const cards = await PartnerService.buildCards(shown.map((i) => live.get(i.partner_id)));
  const cardById = new Map(cards.map((c) => [c.id, c]));
  return shown.map((i) => {
    const forPartner = votes.filter((v) => v.partner_id === i.partner_id);
    const own = voterKey ? forPartner.find((v) => v.voter_key === voterKey) : null;
    return {
      partner: cardById.get(i.partner_id),
      note: i.note,
      added_at: i.added_at,
      votes: {
        up: forPartner.filter((v) => v.vote === 1).length,
        down: forPartner.filter((v) => v.vote === -1).length,
        list: forPartner.map((v) => ({ name: v.voter_name, vote: v.vote === 1 ? 'up' : 'down', comment: v.comment, at: v.updated_at })),
      },
      ...(voterKey !== undefined ? { my_vote: own ? (own.vote === 1 ? 'up' : 'down') : null } : {}),
    };
  });
};

const summary = (s) => ({
  id: s.id,
  name: s.name,
  event_date: s.event_date,
  category: s.category,
  share: share(s),
  created_at: s.created_at,
  updated_at: s.updated_at,
});

// ─────────────────────────── Owner ───────────────────────────

const list = async (user) =>
  (await ShortlistModel.listForUser(user.id)).map((s) => ({
    ...summary(s),
    partner_count: s.partner_count,
    preview_avatars: s.preview_avatars,
  }));

const create = async (user, { name, eventDate, category }) => {
  if ((await ShortlistModel.countForUser(user.id)) >= MAX_LISTS) {
    throw new AppError(409, `You can have up to ${MAX_LISTS} shortlists. Delete one first.`, { code: 'LIMIT_REACHED' });
  }
  const s = await ShortlistModel.create({ userId: user.id, name, eventDate, category });
  return get(user, s.id);
};

const get = async (user, id) => {
  const s = await loadOwn(user, id);
  const partners = await partnersWithVotes(s);
  return { ...summary(s), partner_count: partners.length, partners };
};

const update = async (user, id, { name, eventDate, category }) => {
  await loadOwn(user, id);
  const fields = {};
  if (name !== undefined) fields.name = name;
  if (eventDate !== undefined) fields.event_date = eventDate;
  if (category !== undefined) fields.category = category;
  await ShortlistModel.update(id, fields);
  return get(user, id);
};

const remove = async (user, id) => {
  await loadOwn(user, id);
  await ShortlistModel.remove(id);
  return { id, deleted: true };
};

// PUT: add a partner, or change its note. Idempotent.
const putPartner = async (user, id, partnerId, note) => {
  const s = await loadOwn(user, id);
  if (!(await PartnerModel.findLiveById(partnerId))) throw new AppError(404, 'Partner not found', { code: 'NOT_FOUND' });
  if (!(await ShortlistModel.hasItem(s.id, partnerId)) && (await ShortlistModel.countItems(s.id)) >= MAX_PARTNERS) {
    throw new AppError(409, `A shortlist can hold up to ${MAX_PARTNERS} partners`, { code: 'LIMIT_REACHED' });
  }
  await ShortlistModel.upsertItem(s.id, partnerId, note);
  await ShortlistModel.touch(s.id);
  return get(user, id);
};

const removePartner = async (user, id, partnerId) => {
  const s = await loadOwn(user, id);
  await ShortlistModel.removeItem(s.id, partnerId);
  await ShortlistModel.touch(s.id);
  return get(user, id);
};

// Creates the share link (kept if it exists). Stopping sharing deletes the code; sharing again gives a new one.
const startSharing = async (user, id) => {
  const s = await loadOwn(user, id);
  if (!s.share_code) await ShortlistModel.update(s.id, { share_code: newCode(), shared_at: new Date() });
  return share(await ShortlistModel.findById(s.id));
};

const stopSharing = async (user, id) => {
  const s = await loadOwn(user, id);
  await ShortlistModel.update(s.id, { share_code: null, shared_at: null });
  return { id: s.id, share: null };
};

// ─────────────────────────── Family (no account) ───────────────────────────

const loadShared = async (code) => {
  const s = await ShortlistModel.findByCode(code);
  if (!s) throw new AppError(404, 'This shortlist is not shared any more', { code: 'NOT_FOUND' });
  return s;
};

// `voterKey`: the family member's own key (kept by their browser), to show which way they voted.
const shared = async (code, voterKey = null) => {
  const s = await loadShared(code);
  const partners = await partnersWithVotes(s, { voterKey });
  return { name: s.name, event_date: s.event_date, category: s.category, owner_name: firstName(s.owner_name), partners };
};

const vote = async (code, { partnerId, voterKey, voterName, vote: choice, comment }) => {
  const s = await loadShared(code);
  if (!(await ShortlistModel.hasItem(s.id, partnerId))) {
    throw new AppError(404, 'This partner is not in the shortlist', { code: 'NOT_FOUND' });
  }
  const isNew = await ShortlistModel.upsertVote({
    shortlistId: s.id,
    partnerId,
    voterKey,
    voterName: voterName.trim(),
    vote: choice === 'up' ? 1 : -1,
    comment: comment?.trim(),
  });
  if (isNew) {
    const p = await PartnerModel.findLiveById(partnerId);
    await Notify.notify([s.user_id], {
      type: 'shortlist_vote',
      title: `${voterName.trim()} voted on "${s.name}"`,
      body: `${choice === 'up' ? '👍' : '👎'} ${p?.display_name || 'a partner'}${comment ? `: ${comment.trim().slice(0, 100)}` : ''}`,
      data: { screen: 'shortlist', shortlist_id: s.id, partner_id: partnerId },
    });
  }
  return shared(code, voterKey);
};

module.exports = {
  MAX_LISTS,
  MAX_PARTNERS,
  list,
  create,
  get,
  update,
  remove,
  putPartner,
  removePartner,
  startSharing,
  stopSharing,
  shared,
  vote,
};
