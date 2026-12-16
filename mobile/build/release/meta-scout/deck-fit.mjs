// Meta Scout — Deck Fit (Core Constructed): how a person's deck compares with what the competitive field puts in
// lists of the same archetype, and what their collection still lacks for that. CONTRACT + CALCULATION ONLY: no
// interface, no network, no publication; it reads a deck, a collection and "field profiles" built from authorized
// data (the Most Played calculation of the Meta Scout pipeline), and in tests only SYNTHETIC profiles.
//
// What it measures: INCLUSION IN TOURNAMENT LISTS, never cards played in matches, performance or causation. A card
// common in the field is "comum nas listas", not "obrigatória"; a card rare in the field is "pouco usual", not
// "ruim". With insufficient evidence it says so and recommends nothing.
//
//   deckFit({ deck, collection, profiles, cards, legality, asOf })
import { canonical, legalityOn, MIN } from './contract.mjs';

export const FIT_RULES = {
  common: 0.75,           // a card in at least 75% of the field's lists of the archetype
  unusual: 0.10,          // a deck card in at most 10% of them
  copiesGap: 1.5,         // deck copies differ from the field's average by 1.5 or more
  minSimilarity: 0.4,     // below this cosine similarity, no comparable archetype
  maxEventShare: 0.5,     // a profile with more than half its lists from one event is not evidence
  minLists: MIN.tierLists, minEvents: MIN.tierEvents,
};
export const FIT_MEASURE = 'inclusão de cartas em listas de torneio do mesmo arquétipo (não cartas jogadas em partidas; não indica desempenho nem causa)';

const INKS = ['Amber', 'Amethyst', 'Emerald', 'Ruby', 'Sapphire', 'Steel'];
const inksOf = (card) => String(card?.ink_color || '').split(/\s*(?:[\/,-]|\band\b)\s*/i).map((s) => s.trim()).filter((s) => INKS.includes(s));
const inkKey = (set) => INKS.filter((i) => set.has(i)).map((i) => i.toLowerCase()).join('-');
const r3 = (x) => Math.round(x * 1000) / 1000;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

// ---------- field profile: the contract of what Deck Fit accepts ----------
// { schema_version: 1, format: "core", archetype: "amber-steel", inks: ["Amber","Steel"],
//   period: { from, to }, lists, events, max_event_share, sources: [{ id, name, url }], updated_at,
//   cards: [{ card, card_id, decks: { numerator, denominator }, avg_copies }] }
export function profileProblems(p) {
  const E = [];
  if (!p || typeof p !== 'object') return ['perfil ausente'];
  if (p.schema_version !== 1) E.push('schema_version deve ser 1');
  if (p.format !== 'core') E.push('só Core Constructed');
  if (!p.archetype) E.push('archetype obrigatório');
  if (!Array.isArray(p.inks) || !p.inks.length || p.inks.length > 2 || p.inks.some((i) => !INKS.includes(i))) E.push('inks: uma ou duas tintas válidas');
  if (!isDate(p.period?.from) || !isDate(p.period?.to) || p.period.from > p.period.to) E.push('period { from, to } obrigatório');
  if (!Number.isInteger(p.lists) || p.lists < 1) E.push('lists (número de listas analisadas) obrigatório');
  if (!Number.isInteger(p.events) || p.events < 1) E.push('events (número de eventos) obrigatório');
  if (typeof p.max_event_share !== 'number' || !(p.max_event_share >= 0 && p.max_event_share <= 1)) E.push('max_event_share (concentração por evento) obrigatório');
  if (!Array.isArray(p.sources) || !p.sources.length || p.sources.some((s) => !s?.id || !s?.url)) E.push('sources com id e url obrigatórias');
  if (!p.updated_at || Number.isNaN(Date.parse(p.updated_at))) E.push('updated_at obrigatório');
  if (!Array.isArray(p.cards) || !p.cards.length) E.push('cards obrigatório');
  for (const [i, c] of (p.cards || []).entries()) {
    const at = `cards[${i}]`;
    if (!c.card) E.push(`${at}: card (nome) obrigatório`);
    const n = c.decks?.numerator, d = c.decks?.denominator;
    if (!Number.isInteger(n) || !Number.isInteger(d) || n < 0 || n > d) E.push(`${at}: decks { numerator, denominator } inválido`);
    else if (d !== p.lists) E.push(`${at}: o denominador (${d}) deve ser o número de listas do perfil (${p.lists})`);
    if (n > 0 && (typeof c.avg_copies !== 'number' || !(c.avg_copies >= 1 && c.avg_copies <= 4))) E.push(`${at}: avg_copies entre 1 e 4`);
  }
  return E;
}
export function profileEvidence(p) {
  const why = [];
  if (p.lists < FIT_RULES.minLists || p.events < FIT_RULES.minEvents) why.push(`amostra insuficiente: ${p.lists}/${FIT_RULES.minLists} listas, ${p.events}/${FIT_RULES.minEvents} eventos`);
  if (p.max_event_share > FIT_RULES.maxEventShare) why.push(`concentrada em um evento: ${Math.round(p.max_event_share * 100)}% das listas`);
  return why;
}

// ---------- the deck ----------
function readDeck(deck, cards, legality, asOf) {
  const list = Array.isArray(cards) ? cards : cards?.cards || Object.values(cards || {});
  const byId = new Map(list.map((c) => [c.card_id, c]));
  const L = legalityOn(asOf, legality), legal = new Set(L?.legal_sets || []);
  const issues = [], byName = new Map(), inks = new Set();
  let total = 0;
  for (const { card_id, count } of deck?.cards || []) {
    const c = byId.get(card_id);
    if (!c) { issues.push(`carta fora do catálogo: ${card_id}`); continue; }
    if (!Number.isInteger(count) || count < 1) { issues.push(`contagem inválida: ${c.name_en}`); continue; }
    if (L && !legal.has(c.set_code)) issues.push(`fora do Core em ${asOf}: ${c.name_en} (${c.set_code})`);
    for (const i of inksOf(c)) inks.add(i);
    const k = canonical(c.name_en);                       // alternate printings are the same card
    const x = byName.get(k) || { card: c.name_en, card_id: c.card_id, count: 0 };
    x.count += count; byName.set(k, x); total += count;
  }
  const minSize = L?.minimum_deck_size ?? 60, maxCopies = L?.default_copy_limit ?? 4, maxInks = L?.maximum_ink_colors ?? 2;
  if (total < minSize) issues.push(`o deck tem ${total} cartas (mínimo ${minSize})`);
  for (const x of byName.values()) if (x.count > maxCopies) issues.push(`${x.card}: ${x.count} cópias (máximo ${maxCopies})`);
  if (inks.size > maxInks) issues.push(`o deck usa ${inks.size} tintas (máximo ${maxInks})`);
  return { byName, inks, total, issues };
}

function cosine(deckNames, profile) {
  let dot = 0, a = 0, b = 0;
  const share = new Map(profile.cards.map((c) => [canonical(c.card), c.decks.numerator / c.decks.denominator]));
  for (const [k, s] of share) { b += s * s; if (deckNames.has(k)) dot += s; }
  a = deckNames.size;
  return a && b ? dot / Math.sqrt(a * b) : 0;
}

// ---------- Deck Fit ----------
export function deckFit({ deck, collection = null, profiles = [], cards, legality, asOf }) {
  const meta = { measure: FIT_MEASURE, format: 'core', as_of: asOf, rules: FIT_RULES };
  const D = readDeck(deck, cards, legality, asOf);
  if (D.issues.length) return { ok: false, status: 'deck_invalido', issues: D.issues, meta };
  const bad = profiles.map((p, i) => ({ i, e: profileProblems(p) })).filter((x) => x.e.length);
  if (bad.length) return { ok: false, status: 'perfil_invalido', issues: bad.flatMap((x) => x.e.map((m) => `perfil ${profiles[x.i]?.archetype ?? x.i}: ${m}`)), meta };
  const key = inkKey(D.inks);
  const candidates = profiles.filter((p) => inkKey(new Set(p.inks)) === key)
    .map((p) => ({ p, similarity: r3(cosine(new Set(D.byName.keys()), p)) })).sort((a, b) => b.similarity - a.similarity);
  if (!candidates.length || candidates[0].similarity < FIT_RULES.minSimilarity)
    return { ok: true, status: 'sem_arquetipo_comparavel', reason: candidates.length ? `semelhança ${candidates[0].similarity} abaixo de ${FIT_RULES.minSimilarity}` : `nenhum perfil com as tintas ${key || '(nenhuma)'}`, candidates: candidates.map((c) => ({ archetype: c.p.archetype, similarity: c.similarity })), meta };
  const { p, similarity } = candidates[0];
  const evidence = { archetype: p.archetype, period: p.period, lists: p.lists, events: p.events, max_event_share: p.max_event_share, sources: p.sources, updated_at: p.updated_at, similarity };
  const weak = profileEvidence(p);
  if (weak.length) return { ok: true, status: 'evidencia_insuficiente', reasons: weak, evidence, meta };

  const owned = new Map();
  if (collection) {
    const list = Array.isArray(cards) ? cards : cards?.cards || Object.values(cards || {});
    const byId = new Map(list.map((c) => [c.card_id, c]));
    for (const [id, n] of Object.entries(collection)) { const c = byId.get(id); if (c && Number.isInteger(n) && n > 0) { const k = canonical(c.name_en); owned.set(k, (owned.get(k) || 0) + n); } }
  }
  const field = new Map(p.cards.map((c) => [canonical(c.card), c]));
  const share = (c) => ({ numerator: c.decks.numerator, denominator: c.decks.denominator, value: r3(c.decks.numerator / c.decks.denominator) });
  const common_missing = [], copies = [], unusual = [];
  for (const [k, c] of field) {
    const s = c.decks.numerator / c.decks.denominator, mine = D.byName.get(k)?.count || 0;
    if (s < FIT_RULES.common) continue;
    if (!mine) {
      const typical = Math.min(4, Math.max(1, Math.round(c.avg_copies)));
      const have = owned.get(k) || 0;
      common_missing.push({ card: c.card, card_id: c.card_id ?? null, field_share: share(c), field_avg_copies: c.avg_copies, typical_copies: typical,
        ...(collection ? { owned: have, to_acquire: Math.max(0, typical - have) } : {}) });
    } else if (Math.abs(mine - c.avg_copies) >= FIT_RULES.copiesGap) {
      copies.push({ card: c.card, card_id: c.card_id ?? null, in_deck: mine, field_avg_copies: c.avg_copies, field_share: share(c) });
    }
  }
  for (const [k, x] of D.byName) {
    const c = field.get(k), s = c ? c.decks.numerator / c.decks.denominator : 0;
    if (s <= FIT_RULES.unusual) unusual.push({ card: x.card, card_id: x.card_id, in_deck: x.count, field_share: c ? share(c) : { numerator: 0, denominator: p.lists, value: 0 }, note: 'pouco usual nas listas deste arquétipo; não indica que a carta seja ruim' });
  }
  const byShare = (a, b) => b.field_share.value - a.field_share.value || a.card.localeCompare(b.card);
  return {
    ok: true, status: 'comparado', evidence, meta,
    summary: {
      common_in_field: [...field.values()].filter((c) => c.decks.numerator / c.decks.denominator >= FIT_RULES.common).length,
      common_in_deck: [...field.entries()].filter(([k, c]) => c.decks.numerator / c.decks.denominator >= FIT_RULES.common && D.byName.has(k)).length,
    },
    common_missing: common_missing.sort(byShare), copies: copies.sort(byShare), unusual: unusual.sort((a, b) => a.field_share.value - b.field_share.value || a.card.localeCompare(b.card)),
    ...(collection ? { to_acquire_total: common_missing.reduce((a, x) => a + x.to_acquire, 0) } : {}),
  };
}
