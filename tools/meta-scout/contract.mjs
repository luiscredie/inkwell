// Meta Scout P0 — the contract of competitive evidence for Core Constructed (docs/meta-scout-contrato.md).
//
// A dataset of tournaments and decklists is checked here before anything is shown: the catalogue (site/data/cards.json),
// the format's legality on the event's date (site/data/legality.json), 60 cards, the copy limit per canonical card,
// two inks, duplicates, sources with their terms checked AND an effective authorization (reading the terms is not
// permission). What the screen may say about the meta (share of an
// archetype, a tier, a win rate) is derived here from numerators and denominators, never typed by hand; a tier or a
// win rate exists only above the minimum sample, otherwise it is null with the reason.
//
// No collection, no scraping, no network: this validates a dataset someone assembled from allowed sources.
//   node tools/meta-scout/contract.mjs DATASET.json      → report (exit 1 when it is not valid)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Minimum samples (a decision of the owner; changing them is changing the contract)
export const MIN = {
  tierLists: 12,        // a tier needs at least this many tournament lists of the archetype…
  tierEvents: 3,        // …from at least this many different events
  winRateMatches: 100,  // a win rate needs this many matches with a known result…
  winRateEvents: 3,     // …from at least this many events
};
export const EVENT_KINDS = ['local', 'store_championship', 'set_championship', 'regional', 'national', 'continental', 'worlds', 'online_organized'];
export const REDISTRIBUTION = ['allowed', 'link_only', 'unknown'];
// a source's authorization: only "granted", with a date and permission to store, lets its data into a dataset
export const AUTH_STATUS = ['granted', 'pending_approval', 'not_authorized', 'not_requested'];
export const AUTH_BASIS = ['api_agreement', 'written_permission', 'organizer_license', 'open_license'];
// evidence quality beyond the minimums: an archetype whose lists come mostly from one event is not a tier
export const MAX_EVENT_SHARE = 0.5;
// a written permission or an organizer's licence may have no public terms page: then the evidence must be a kept,
// verifiable document (its SHA-256), not a URL
export const PRIVATE_BASIS = ['written_permission', 'organizer_license'];
export const EVIDENCE_TYPES = ['api_terms', 'api_approval', 'email', 'contract', 'signed_document', 'license'];
export function authorizationProblem(s) {
  const a = s?.authorization;
  if (!a || typeof a !== 'object') return 'autorização da fonte ausente (authorization)';
  if (!AUTH_STATUS.includes(a.status)) return `authorization.status deve ser ${AUTH_STATUS.join(' | ')}`;
  if (a.status !== 'granted') return `fonte sem autorização efetiva (status: ${a.status}); termos lidos não são permissão`;
  if (!AUTH_BASIS.includes(a.basis)) return `authorization.basis deve ser ${AUTH_BASIS.join(' | ')}`;
  if (!isDate(a.granted_at)) return 'authorization.granted_at (data da autorização) é obrigatório';
  const ev = a.evidence;
  if (!ev || typeof ev !== 'object' || !EVIDENCE_TYPES.includes(ev.type) || !ev.ref || !isDate(ev.date))
    return `authorization.evidence verificável é obrigatória: { type: ${EVIDENCE_TYPES.join(' | ')}, ref, date }`;
  if (PRIVATE_BASIS.includes(a.basis) && !/^[0-9a-f]{64}$/.test(String(ev.sha256 || '')))
    return 'permissão escrita ou licença de organizador: evidence.sha256 do documento guardado (fora do repositório) é obrigatório';
  if (!PRIVATE_BASIS.includes(a.basis) && !isUrl(ev.ref)) return 'evidence.ref deve ser o endereço dos termos ou da aprovação (basis público)';
  if (a.permits?.store !== true) return 'a autorização não permite armazenar os dados (permits.store)';
  if (![true, false].includes(a.permits?.derived_stats)) return 'a autorização deve dizer explicitamente se permite estatísticas derivadas (permits.derived_stats: true | false)';
  return null;
}
// terms: required for public bases; a written permission or licence without a public page is covered by its evidence
const termsRequired = (s) => !(s?.authorization?.status === 'granted' && PRIVATE_BASIS.includes(s.authorization.basis));
const DERIVED_KEYS = ['tier', 'win_rate', 'winrate', 'share', 'meta_share'];

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const isIso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
const isUrl = (s) => { try { return ['https:', 'http:'].includes(new URL(s).protocol); } catch { return false; } };
const intOrNull = (v) => v === null || (Number.isInteger(v) && v >= 0);

// one card, one identity: printings of the same card (alternate art, Enchanted, promos…) count together
export const canonical = (name) => String(name || '').replace(/\s*\((?:Alternate Art|Enchanted|Epic|Iconic|Promo|Disney Lorcana Challenge|[^)]*Art[^)]*)\)\s*$/i, '').trim().toLowerCase();

export function catalogue(cards) {
  const list = Array.isArray(cards) ? cards : Array.isArray(cards?.cards) ? cards.cards : Object.values(cards || {});
  const byId = new Map(list.map((c) => [c.card_id, c]));
  const setsByName = new Map();
  for (const c of list) { const k = canonical(c.name_en); if (!setsByName.has(k)) setsByName.set(k, new Set()); setsByName.get(k).add(c.set_code); }
  return { byId, setsByName };
}

// legality on a date: the dataset may carry earlier versions; without one that covers the date, it cannot be checked
export function legalityOn(date, legality, extra = []) {
  const versions = [...extra, { ...legality.formats.core, source: 'site/data/legality.json' }].filter((v) => v && v.legal_sets)
    .sort((a, b) => String(b.effective_from || '').localeCompare(String(a.effective_from || '')));
  return versions.find((v) => v.effective_from && v.effective_from <= date && (!v.effective_until || date <= v.effective_until)) || null;
}

function hasDerived(obj, at, out) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (DERIVED_KEYS.includes(k)) out.push(`${at}.${k}: participação, tier e taxa de vitória são calculados, não informados à mão`);
    if (v && typeof v === 'object') hasDerived(v, `${at}.${k}`, out);
  }
}

export function validate(ds, { cards, legality }) {
  const errors = [], warnings = [], E = (m) => errors.push(m), W = (m) => warnings.push(m);
  if (!ds || typeof ds !== 'object') return { ok: false, errors: ['o arquivo não é um objeto JSON'], warnings, derived: null };
  if (ds.schema_version !== 2) E(`schema_version deve ser 2 (veio ${ds.schema_version})`);
  if (ds.format !== 'core') E(`formato "${ds.format}": este contrato é só para Core Constructed`);
  if (!isIso(ds.generated_at)) E('generated_at ausente ou inválido');
  hasDerived({ events: ds.events, decklists: ds.decklists, archetypes: ds.archetypes }, 'dataset', errors);
  const cat = catalogue(cards);

  // sources: identified, with their terms checked; "unknown" redistribution keeps the lists out of the site
  const S = new Map();
  for (const [i, s] of (ds.sources || []).entries()) {
    const at = `sources[${i}]`;
    if (!s.id || S.has(s.id)) { E(`${at}: id ausente ou repetido`); continue; }
    S.set(s.id, s);
    if (!s.name || !isUrl(s.url)) E(`${at} (${s.id}): nome e URL obrigatórios`);
    if (!['tournament_results', 'decklists', 'community'].includes(s.kind)) E(`${at} (${s.id}): kind inválido (${s.kind})`);
    if (termsRequired(s) && (!isDate(s.terms_checked_at) || !isUrl(s.terms_url))) E(`${at} (${s.id}): termos de uso conferidos (terms_url, terms_checked_at) são obrigatórios`);
    if (!REDISTRIBUTION.includes(s.redistribution)) E(`${at} (${s.id}): redistribution deve ser ${REDISTRIBUTION.join(' | ')}`);
    else if (s.redistribution === 'unknown') W(`${s.id}: redistribuição desconhecida — as listas desta fonte não podem ir para o site`);
    const ap = authorizationProblem(s); if (ap) E(`${at} (${s.id}): ${ap}`);
    else if (s.authorization.permits?.derived_stats !== true) W(`${s.id}: a autorização não confirma divulgar estatísticas derivadas — calcular localmente, não publicar`);
  }

  // events
  const EV = new Map(), today = (ds.generated_at || '').slice(0, 10);
  for (const [i, e] of (ds.events || []).entries()) {
    const at = `events[${i}]`;
    if (!e.event_id || EV.has(e.event_id)) { E(`${at}: event_id ausente ou repetido`); continue; }
    EV.set(e.event_id, e);
    if (!e.name) E(`${at} (${e.event_id}): nome obrigatório`);
    if (!isDate(e.date)) E(`${at} (${e.event_id}): data inválida`);
    else if (today && e.date > today) E(`${at} (${e.event_id}): data ${e.date} depois de generated_at`);
    if (e.format !== 'core') E(`${at} (${e.event_id}): formato "${e.format}" não é Core`);
    if (!EVENT_KINDS.includes(e.kind)) E(`${at} (${e.event_id}): kind deve ser ${EVENT_KINDS.join(' | ')}`);
    if (!intOrNull(e.players)) E(`${at} (${e.event_id}): players deve ser inteiro ou null`);
    if (!S.has(e.source_id)) E(`${at} (${e.event_id}): fonte ${e.source_id} não declarada`);
    else if (S.get(e.source_id).kind === 'community') E(`${at} (${e.event_id}): um evento precisa de fonte de resultados ou listas, não "community"`);
    if (!isUrl(e.source_url)) E(`${at} (${e.event_id}): source_url obrigatório (a página do resultado)`);
    if (isDate(e.date)) {
      const L = legalityOn(e.date, legality, ds.legality_versions || []);
      if (!L) E(`${at} (${e.event_id}): legalidade não verificável em ${e.date} (nenhuma versão de site/data/legality.json ou legality_versions cobre a data)`);
      else e._legal = L;
    }
  }

  // decklists
  const lists = [], seenList = new Set(), seenPlace = new Set(), seenCards = new Map();
  for (const [i, d] of (ds.decklists || []).entries()) {
    const at = `decklists[${i}]`, id = d.list_id || `#${i}`, bad = (m) => E(`${at} (${id}): ${m}`);
    if (!d.list_id || seenList.has(d.list_id)) { bad('list_id ausente ou repetido'); continue; }
    seenList.add(d.list_id);
    const ev = EV.get(d.event_id);
    if (!ev) { bad(`evento ${d.event_id} não declarado`); continue; }
    if (!S.has(d.source_id)) bad(`fonte ${d.source_id} não declarada`);
    if (!isUrl(d.source_url)) bad('source_url obrigatório (a lista publicada)');
    if (!(d.placement === null || (Number.isInteger(d.placement) && d.placement >= 1))) bad('placement deve ser inteiro ≥ 1 ou null');
    const rec = d.record;
    if (rec !== null && rec !== undefined && !(['w', 'l', 'd'].every((k) => Number.isInteger(rec[k]) && rec[k] >= 0))) bad('record deve ser {w, l, d} inteiros ou null');
    if (d.placement == null && rec == null) bad('sem colocação nem campanha: não é evidência de torneio');
    if (!d.archetype?.id || !['manual', 'rules'].includes(d.archetype?.method)) bad('archetype {id, method: manual | rules} obrigatório');
    if (ev.players != null && d.placement != null && d.placement > ev.players) bad(`colocação ${d.placement} maior que o número de jogadores (${ev.players})`);
    const key = `${d.event_id}#${d.placement}`;
    if (d.placement != null && seenPlace.has(key) && !d.tie) W(`${id}: colocação ${d.placement} repetida no evento ${d.event_id} (marque tie: true se for empate)`);
    seenPlace.add(key);
    // the cards: catalogue, 60, copies per canonical card, inks, legality on the event's date
    const cs = Array.isArray(d.cards) ? d.cards : [];
    let total = 0; const copies = new Map(), inks = new Set(); let catalogueOk = true;
    for (const c of cs) {
      if (!Number.isInteger(c.count) || c.count < 1) { bad(`contagem inválida para ${c.card_id}`); continue; }
      const card = cat.byId.get(c.card_id);
      if (!card) { bad(`carta ${c.card_id} fora do catálogo`); catalogueOk = false; continue; }
      total += c.count;
      const k = canonical(card.name_en); copies.set(k, (copies.get(k) || 0) + c.count);
      if (card.ink_color) for (const ink of String(card.ink_color).split(/\s*[\/,-]\s*|\s+and\s+/i)) if (ink) inks.add(ink.trim());
    }
    const L = ev._legal;
    const min = L?.minimum_deck_size ?? 60, lim = L?.default_copy_limit ?? 4, maxInks = L?.maximum_ink_colors ?? 2;
    if (total < min) bad(`${total} cartas; o mínimo é ${min}`);
    for (const [k, n] of copies) { const cap = L?.copy_limit_overrides?.[k] ?? lim; if (n > cap) bad(`${n} cópias de "${k}" (limite ${cap})`); }
    if (inks.size > maxInks) bad(`${inks.size} tintas (${[...inks].join(', ')}); o máximo é ${maxInks}`);
    if (L && catalogueOk) {
      const legal = new Set(L.legal_sets), banned = new Set((L.banned_card_ids || [])), bannedNames = new Set((L.banned_full_names || []).map(canonical));
      for (const c of cs) {
        const card = cat.byId.get(c.card_id); if (!card) continue;
        const k = canonical(card.name_en);
        if (![...(cat.setsByName.get(k) || [])].some((s) => legal.has(s))) bad(`"${card.name_en}" não é legal em Core em ${ev.date} (nenhuma impressão nos sets ${L.legal_sets.join(', ')})`);
        if (banned.has(c.card_id) || bannedNames.has(k)) bad(`"${card.name_en}" banida em ${ev.date}`);
      }
    }
    const sig = cs.map((c) => `${c.card_id}:${c.count}`).sort().join('|');
    if (sig && seenCards.has(`${d.event_id}|${sig}`)) W(`${id}: lista idêntica a ${seenCards.get(`${d.event_id}|${sig}`)} no mesmo evento (duplicata?)`);
    seenCards.set(`${d.event_id}|${sig}`, id);
    lists.push({ ...d, _ev: ev, _source: S.get(d.source_id) });
  }
  if (!lists.length) W('nenhuma lista de torneio: o Meta Scout continua mostrando só listas populares, com aviso');
  const derived = errors.length ? null : derive(lists, EV);
  return { ok: errors.length === 0, errors, warnings, derived, lists: errors.length ? [] : lists };
}

// what the screen may say, from numerators and denominators
export function derive(lists, EV) {
  const total = lists.length, events = new Set(lists.map((d) => d.event_id)).size;
  const by = new Map();
  for (const d of lists) { const k = d.archetype.id; if (!by.has(k)) by.set(k, []); by.get(k).push(d); }
  const archetypes = [...by.entries()].map(([id, L]) => {
    const ev = new Set(L.map((d) => d.event_id)).size;
    const rec = L.filter((d) => d.record).reduce((a, d) => ({ w: a.w + d.record.w, l: a.l + d.record.l, d: a.d + d.record.d, events: a.events.add(d.event_id) }), { w: 0, l: 0, d: 0, events: new Set() });
    const matches = rec.w + rec.l + rec.d;
    const perEvent = new Map(); for (const d of L) perEvent.set(d.event_id, (perEvent.get(d.event_id) || 0) + 1);
    const maxEventShare = Math.max(...perEvent.values()) / L.length;
    const sampleOk = L.length >= MIN.tierLists && ev >= MIN.tierEvents, spreadOk = maxEventShare <= MAX_EVENT_SHARE;
    const tierOk = sampleOk && spreadOk;
    const wrOk = matches >= MIN.winRateMatches && rec.events.size >= MIN.winRateEvents;
    return {
      archetype: id, lists: L.length, events: ev,
      share: { numerator: L.length, denominator: total },                     // of the tournament lists in the dataset
      top8: L.filter((d) => d.placement != null && d.placement <= 8).length,
      max_event_share: Math.round(maxEventShare * 1000) / 1000,
      tier_eligible: tierOk, tier_reason: tierOk ? null : !sampleOk ? `amostra insuficiente: ${L.length}/${MIN.tierLists} listas, ${ev}/${MIN.tierEvents} eventos`
        : `concentrada em um evento: ${Math.round(maxEventShare * 100)}% das listas (máximo ${MAX_EVENT_SHARE * 100}%)`,
      win_rate: wrOk ? Math.round((rec.w / matches) * 1000) / 1000 : null,
      win_rate_basis: { wins: rec.w, losses: rec.l, draws: rec.d, matches, events: rec.events.size },
      win_rate_reason: wrOk ? null : `amostra insuficiente: ${matches}/${MIN.winRateMatches} partidas com resultado, ${rec.events.size}/${MIN.winRateEvents} eventos`,
      publishable: L.every((d) => d._source?.redistribution !== 'unknown' && d._source?.authorization?.permits?.derived_stats === true),
    };
  }).sort((a, b) => b.lists - a.lists || a.archetype.localeCompare(b.archetype));
  const dates = [...EV.values()].map((e) => e.date).sort();
  return { lists: total, events, window: { from: dates[0] || null, to: dates.at(-1) || null }, archetypes };
}

// the manifest entry the site expects for an artefact (sha256 and bytes)
export const manifestEntry = (buf) => ({ sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length });

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = process.argv[2];
  if (!file) { console.error('uso: node tools/meta-scout/contract.mjs DATASET.json'); process.exit(2); }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const buf = fs.readFileSync(file);
  const r = validate(JSON.parse(buf), { cards: read(path.join(root, 'site/data/cards.json')), legality: read(path.join(root, 'site/data/legality.json')) });
  console.log(JSON.stringify({ ok: r.ok, errors: r.errors, warnings: r.warnings, derived: r.derived, manifest: manifestEntry(buf) }, null, 1));
  process.exit(r.ok ? 0 : 1);
}
