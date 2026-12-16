// GET /search: "kids photographer", "haldi", "mehndi reels", "product studio".
//
// Same behaviour as the app's AppState.search():
//   - stop words are dropped ("near", "best", "ludhiana")
//   - type words ("studio", "photographer", "influencer") choose which group comes first but never filter
//   - each remaining term is expanded with its synonyms (kids → child, toddler, baby, cake smash)
//   - every term must match somewhere in the partner (profile, tags, packages, events)
//   - ranking: matches in name / tagline / specialties beat matches buried in bio or packages, then rating, then distance
//   - package hits: when a term matches an event inside a package (Haldi in "Wedding Functions"), that event is returned
//     with its own price
// The vocabulary lives in the search_terms table (ops-editable) and is cached for a minute.
const pool = require('../config/db');
const PartnerModel = require('../models/partner.model');
const CatalogueModel = require('../models/catalogue.model');
const { buildCards, serializePackage } = require('./partner.service');

const VOCAB_TTL_MS = 60 * 1000;
const MAX_PARTNERS = 60;
const MAX_PACKAGE_HITS = 30;
const FUZZY_MIN_LENGTH = 5;
const FUZZY_THRESHOLD = 0.6;

const GROUP_BY_TYPE = { studio: 'studios', freelancer: 'freelancers', creator: 'creators' };
const DEFAULT_ORDER = ['packages', 'studios', 'freelancers', 'creators'];

let vocab = null;
let vocabLoadedAt = 0;

const clearVocabCache = () => {
  vocab = null;
};

const loadVocab = async () => {
  if (vocab && Date.now() - vocabLoadedAt < VOCAB_TTL_MS) return vocab;
  const { rows } = await pool.query('SELECT kind, lower(term) AS term, variants, type_group FROM search_terms');
  const next = { groups: [], stopwords: new Set(), typeWords: new Map(), phrases: [] };
  for (const r of rows) {
    if (r.kind === 'stopword') next.stopwords.add(r.term);
    else if (r.kind === 'type_word') next.typeWords.set(r.term, r.type_group);
    else next.groups.push([r.term, ...r.variants.map((v) => v.toLowerCase())]);
  }
  // Multi-word synonyms ("anand karaj", "cake smash") are matched as phrases before splitting into words.
  next.phrases = [...new Set(next.groups.flat().filter((w) => w.includes(' ')))].sort((a, b) => b.length - a.length);
  vocab = next;
  vocabLoadedAt = Date.now();
  return vocab;
};

const singular = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

const normalize = (q) =>
  String(q)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// → { terms: [{ term, variants }], typeGroups: ['freelancer', ...] }
const parseQuery = (q, v) => {
  let text = ` ${normalize(q)} `;
  const raw = [];
  for (const phrase of v.phrases) {
    if (text.includes(` ${phrase} `)) {
      raw.push(phrase);
      text = text.split(` ${phrase} `).join(' ');
    }
  }

  const typeGroups = [];
  for (const word of text.split(' ').filter(Boolean)) {
    const one = singular(word);
    if (v.stopwords.has(word) || v.stopwords.has(one)) continue;
    const group = v.typeWords.get(word) || v.typeWords.get(one);
    if (group) {
      if (!typeGroups.includes(group)) typeGroups.push(group);
      continue;
    }
    raw.push(word);
  }

  const terms = [];
  for (const term of [...new Set(raw)]) {
    const variants = new Set([term, singular(term)]);
    for (const g of v.groups) if (g.includes(term) || g.includes(singular(term))) g.forEach((w) => variants.add(w));
    terms.push({ term, variants: [...variants] });
  }
  return { terms, typeGroups };
};

const likeEscape = (s) => s.replace(/[\\%_]/g, '\\$&');

// Ranked ids of live partners matching every term.
const findPartnerIds = async ({ terms, area, lat, lng }) => {
  const params = [];
  const p = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  const where = [];
  const scores = [];
  for (const { term, variants } of terms) {
    const patterns = p(variants.map((x) => `%${likeEscape(x)}%`));
    const hi = `hi LIKE ANY(${patterns}::text[])`;
    const lo = `lo LIKE ANY(${patterns}::text[])`;
    const fuzzy =
      !term.includes(' ') && term.length >= FUZZY_MIN_LENGTH ? `word_similarity(${p(term)}, hi || ' ' || lo) >= ${FUZZY_THRESHOLD}` : null;
    where.push(`(${hi} OR ${lo}${fuzzy ? ` OR ${fuzzy}` : ''})`);
    scores.push(`CASE WHEN ${hi} THEN 3 WHEN ${lo} THEN 1 ELSE 0.5 END`);
  }

  const areaSql = area ? `AND p.area ILIKE '%' || ${p(likeEscape(area))} || '%'` : '';
  let distanceSql = 'NULL::float8';
  if (lat !== undefined && lng !== undefined) {
    const la = p(lat);
    const ln = p(lng);
    distanceSql = `6371 * acos(LEAST(1, cos(radians(${la})) * cos(radians(lat)) * cos(radians(lng) - radians(${ln}))
                                    + sin(radians(${la})) * sin(radians(lat))))`;
  }

  const { rows } = await pool.query(
    `WITH docs AS (
       SELECT p.id, p.rating_avg, p.review_count, p.lat, p.lng,
              lower(concat_ws(' ', p.display_name, p.tagline,
                (SELECT string_agg(t.value, ' ') FROM partner_tags t
                 WHERE t.partner_id = p.id AND t.kind IN ('specialty', 'niche', 'studio_type')))) AS hi,
              lower(concat_ws(' ', p.bio, p.area, p.handle,
                (SELECT string_agg(t.value, ' ') FROM partner_tags t
                 WHERE t.partner_id = p.id AND t.kind IN ('amenity', 'equipment', 'search_keyword')),
                (SELECT string_agg(concat_ws(' ', k.name, k.occasion, k.inclusions::text,
                          (SELECT string_agg(e.name, ' ') FROM package_events e WHERE e.package_id = k.id)), ' ')
                 FROM packages k WHERE k.partner_id = p.id AND k.active AND k.deleted_at IS NULL))) AS lo
       FROM partners p JOIN users u ON u.id = p.user_id
       WHERE ${PartnerModel.LIVE_SQL} ${areaSql}
     )
     SELECT id, ${scores.length ? scores.join(' + ') : '0'} AS score, ${distanceSql} AS distance_km
     FROM docs
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY score DESC, rating_avg DESC, distance_km ASC NULLS LAST, review_count DESC, id
     LIMIT ${MAX_PARTNERS}`,
    params
  );
  return rows;
};

const textMatches = (text, terms) => {
  const t = String(text || '').toLowerCase();
  return terms.some(({ variants }) => variants.some((v) => t.includes(v)));
};

// Packages (and events inside packages) of the matched partners that match a term, in partner rank order.
const findPackageHits = async (rankedIds, terms, cardsById) => {
  if (!terms.length || !rankedIds.length) return [];
  const packages = await CatalogueModel.listPackages(rankedIds, { activeOnly: true });
  const byPartner = new Map();
  for (const k of packages) (byPartner.get(k.partner_id) || byPartner.set(k.partner_id, []).get(k.partner_id)).push(k);

  const hits = [];
  for (const id of rankedIds) {
    for (const k of byPartner.get(id) || []) {
      const part = k.parts.find((x) => textMatches(x.name, terms)) || null;
      const pkgText = [k.name, k.occasion, ...(k.inclusions || [])].join(' ');
      if (!part && !textMatches(pkgText, terms)) continue;
      const card = cardsById.get(id);
      hits.push({
        ...serializePackage(k),
        matched_part: part,
        display_price: part ? part.price : k.price,
        partner: {
          id: card.id,
          type: card.type,
          name: card.name,
          area: card.area,
          rating: card.rating,
          cover: card.cover,
          avatar: card.avatar,
          verified: card.verified,
        },
      });
      if (hits.length >= MAX_PACKAGE_HITS) return hits;
    }
  }
  return hits;
};

const search = async ({ q, area, lat, lng }) => {
  const v = await loadVocab();
  const { terms, typeGroups } = parseQuery(q, v);

  const ranked = await findPartnerIds({ terms, area, lat, lng });
  const rankedIds = ranked.map((r) => r.id);
  const rows = await PartnerModel.findLiveByIds(rankedIds);
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const ordered = rankedIds.map((id) => rowById.get(id)).filter(Boolean);

  const cards = await buildCards(ordered);
  const distance = new Map(ranked.map((r) => [r.id, r.distance_km === null ? null : Math.round(r.distance_km * 10) / 10]));
  const cardsById = new Map(cards.map((c) => [c.id, { ...c, distance_km: distance.get(c.id) }]));

  const result = { packages: [], studios: [], freelancers: [], creators: [] };
  for (const id of rankedIds) {
    const card = cardsById.get(id);
    if (card) result[GROUP_BY_TYPE[card.type]].push(card);
  }
  result.packages = await findPackageHits(rankedIds, terms, cardsById);

  const preferred = typeGroups.map((g) => GROUP_BY_TYPE[g]);
  return {
    query: q,
    terms: terms.map((t) => t.term),
    group_order: [...preferred, ...DEFAULT_ORDER.filter((g) => !preferred.includes(g))],
    ...result,
  };
};

module.exports = { search, parseQuery, loadVocab, clearVocabCache };
