// Meta Scout — Most Played Cards (Core Constructed), derived from a dataset that passed contract.mjs.
//
// What this measures: INCLUSION OF A CARD IN TOURNAMENT DECKLISTS. Not cards actually played in matches, not the
// card's performance, and not a cause of results: a card's presence in Top 8 lists is a correlation with the decks
// that placed, not evidence that the card wins. Every number carries its numerator, denominator, period, events,
// lists, sources and last update, so the screen can always say "x of y lists, n events, from … to …".
//
//   mostPlayed(dataset, { cards, legality }, { asOf: 'AAAA-MM-DD' })  → { ok, errors, windows, trends, meta }
//   node tools/meta-scout/most-played.mjs DATASET.json [--as-of AAAA-MM-DD]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate, canonical, MAX_EVENT_SHARE } from './contract.mjs';

export const WINDOWS = [15, 30, 60, 90];
// provisional, like MIN in contract.mjs: a ranking needs this sample in the window; a trend needs it on both sides
export const MP_MIN = { lists: 12, events: 3, trendLists: 20, trendEvents: 3, trendInclusions: 5 };
export const FDR_Q = 0.05;   // Benjamini-Hochberg false discovery rate over all the cards tested in one comparison
export const MEASURE = 'inclusão em listas de torneio (não cartas jogadas em partidas; correlação, não causa nem desempenho da carta)';

const INKS = ['Amber', 'Amethyst', 'Emerald', 'Ruby', 'Sapphire', 'Steel'];
const inksOf = (card) => String(card?.ink_color || '').split(/\s*(?:[\/,-]|\band\b)\s*/i).map((s) => s.trim()).filter((s) => INKS.includes(s));
const day = (s) => Date.parse(s + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const r3 = (x) => Math.round(x * 1000) / 1000;
const frac = (n, d) => ({ numerator: n, denominator: d, value: d ? r3(n / d) : null });

// two-proportion z (kept for reference; the trend uses the cluster-aware version below)
export function twoProportionZ(n1, d1, n2, d2) {
  if (!d1 || !d2) return null;
  const p = (n1 + n2) / (d1 + d2), se = Math.sqrt(p * (1 - p) * (1 / d1 + 1 / d2));
  return se ? (n2 / d2 - n1 / d1) / se : 0;
}

// lists of one tournament are not independent (the same field, the same local meta): the variance of a share is
// estimated by tournament (cluster-robust ratio estimator), so 10 copies of one event do not count as 10 events.
// perEvent: [{ n: lists, y: lists with the card }]
export function clusterShare(perEvent) {
  const N = perEvent.reduce((a, e) => a + e.n, 0), Y = perEvent.reduce((a, e) => a + e.y, 0), k = perEvent.length;
  if (!N || k < 2) return { p: N ? Y / N : null, variance: null, events: k };
  const p = Y / N, ss = perEvent.reduce((a, e) => a + (e.y - p * e.n) ** 2, 0);
  return { p, variance: (k / (k - 1)) * ss / (N * N), events: k };
}
const erfc = (x) => { // Abramowitz-Stegun 7.1.26, |error| < 1.5e-7
  const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return x >= 0 ? y : 2 - y;
};
export const twoSidedP = (z) => erfc(Math.abs(z) / Math.SQRT2);
// Benjamini-Hochberg: adjusted q-values (monotone), in the input order
export function benjaminiHochberg(pvalues) {
  const m = pvalues.length, idx = pvalues.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), q = new Array(m);
  let min = 1;
  for (let r = m; r >= 1; r--) { const [p, i] = idx[r - 1]; min = Math.min(min, (p * m) / r); q[i] = min; }
  return q;
}

function summarize(lists, byId, from, to) {
  const inWin = lists.filter((d) => d._ev.date >= from && d._ev.date <= to);
  const events = new Set(inWin.map((d) => d.event_id)), top8 = inWin.filter((d) => d.placement != null && d.placement <= 8);
  const perEvent = new Map(); for (const d of inWin) perEvent.set(d.event_id, (perEvent.get(d.event_id) || 0) + 1);
  const archCount = new Map(), inkCount = new Map(), cards = new Map(), archEv = new Map(), inkEv = new Map();
  const archInks = new Map();   // archetype -> its lists' ink pairs (the most common one is shown with it)
  const addEv = (m, k, ev) => { if (!m.has(k)) m.set(k, new Map()); m.get(k).set(ev, (m.get(k).get(ev) || 0) + 1); };
  for (const d of inWin) {
    const inks = new Set(); const copies = new Map(), rep = new Map();
    for (const c of d.cards) {
      const card = byId.get(c.card_id); if (!card) continue;
      for (const i of inksOf(card)) inks.add(i);
      const k = canonical(card.name_en); copies.set(k, (copies.get(k) || 0) + c.count);
      if (!rep.has(k)) rep.set(k, card);
    }
    const inkKey = INKS.filter((i) => inks.has(i)).map((i) => i.toLowerCase()).join('-') || 'sem-tinta';
    const arch = d.archetype?.id || inkKey;
    archCount.set(arch, (archCount.get(arch) || 0) + 1); inkCount.set(inkKey, (inkCount.get(inkKey) || 0) + 1);
    addEv(archEv, arch, d.event_id); addEv(inkEv, inkKey, d.event_id);
    if (!archInks.has(arch)) archInks.set(arch, new Map());
    archInks.get(arch).set(inkKey, (archInks.get(arch).get(inkKey) || 0) + 1);
    const isTop8 = d.placement != null && d.placement <= 8;
    for (const [k, n] of copies) {
      if (!cards.has(k)) cards.set(k, { key: k, name: rep.get(k).name_en, card_id: rep.get(k).card_id, lists: 0, copies: 0, top8: 0, events: new Set(), byEvent: new Map(), arch: new Map(), inks: new Map() });
      const x = cards.get(k);
      x.lists++; x.copies += n; if (isTop8) x.top8++; x.events.add(d.event_id); x.byEvent.set(d.event_id, (x.byEvent.get(d.event_id) || 0) + 1);
      x.arch.set(arch, (x.arch.get(arch) || 0) + 1); x.inks.set(inkKey, (x.inks.get(inkKey) || 0) + 1);
    }
  }
  const N = inWin.length, maxEventShare = N ? Math.max(...perEvent.values()) / N : 0;
  const sampleOk = N >= MP_MIN.lists && events.size >= MP_MIN.events;
  const reasons = [];
  if (!sampleOk) reasons.push(`amostra insuficiente: ${N}/${MP_MIN.lists} listas, ${events.size}/${MP_MIN.events} eventos`);
  if (N && maxEventShare > MAX_EVENT_SHARE) reasons.push(`concentrada em um evento: ${Math.round(maxEventShare * 100)}% das listas`);
  const ranking = [...cards.values()].map((x) => ({
    card: x.name, card_id: x.card_id,
    decks: frac(x.lists, N),                                        // % of lists that include the card
    avg_copies: r3(x.copies / x.lists),                             // among the lists that include it
    events: x.events.size,
    top8: frac(x.top8, top8.length),                                // inclusion in Top 8 lists (correlation only)
    by_archetype: Object.fromEntries([...x.arch].sort((a, b) => b[1] - a[1]).map(([a, n]) => [a, frac(n, archCount.get(a))])),
    by_inks: Object.fromEntries([...x.inks].sort((a, b) => b[1] - a[1]).map(([a, n]) => [a, frac(n, inkCount.get(a))])),
  })).sort((a, b) => b.decks.numerator - a.decks.numerator || b.avg_copies - a.avg_copies || a.card.localeCompare(b.card));
  // segments (archetypes, ink pairs): their own sample, so a filtered view knows whether it can be shown
  const segment = (count, evs, inksOf) => [...count].map(([id, n]) => {
    const per = evs.get(id), share = Math.max(...per.values()) / n, why = [];
    if (n < MP_MIN.lists || per.size < MP_MIN.events) why.push(`amostra insuficiente: ${n}/${MP_MIN.lists} listas, ${per.size}/${MP_MIN.events} eventos`);
    if (share > MAX_EVENT_SHARE) why.push(`concentrada em um evento: ${Math.round(share * 100)}% das listas`);
    return { id, ...(inksOf ? { inks: [...inksOf.get(id)].sort((a, b) => b[1] - a[1])[0][0] } : {}), lists: n, events: per.size, max_event_share: r3(share), sufficient: !why.length, reasons: why };
  }).sort((a, b) => b.lists - a.lists || a.id.localeCompare(b.id));
  return {
    period: { from, to }, lists: N, events: events.size, top8_lists: top8.length,
    archetypes: segment(archCount, archEv, archInks), ink_pairs: segment(inkCount, inkEv),
    max_event_share: r3(maxEventShare), sufficient: reasons.length === 0, reasons,
    ranking: reasons.length ? [] : ranking,                         // no ranking on insufficient evidence
    _counts: new Map(ranking.map((c) => [canonical(c.card), c])), _N: N, _events: events.size, _perEvent: perEvent,
    _byEvent: new Map([...cards.values()].map((x) => [x.key, x.byEvent])),
  };
}

export function mostPlayed(ds, ctx, { asOf, windows = WINDOWS } = {}) {
  const v = validate(ds, ctx);
  if (!v.ok) return { ok: false, errors: v.errors, windows: {}, trends: null, meta: null };
  const list = Array.isArray(ctx.cards) ? ctx.cards : ctx.cards?.cards || Object.values(ctx.cards || {});
  const byId = new Map(list.map((c) => [c.card_id, c]));
  const end = asOf || ds.generated_at.slice(0, 10);
  const sources = (ds.sources || []).map((s) => ({ id: s.id, name: s.name, url: s.url }));
  const meta = { measure: MEASURE, format: 'core', as_of: end, updated_at: ds.generated_at, sources,
    publishable: v.lists.every((d) => d._source?.authorization?.permits?.derived_stats === true && d._source?.redistribution !== 'unknown') };
  const out = {};
  for (const w of windows) {
    const s = summarize(v.lists, byId, iso(day(end) - (w - 1) * 864e5), end);
    const { _counts, _N, _events, _perEvent, _byEvent, ...pub } = s;
    out[w] = { ...pub, sources, updated_at: ds.generated_at };
  }
  // growth or decline: the last 30 days against the 30 before them. Two different measures, never swapped:
  //   field      inclusion among ALL lists — moves also when archetypes gain or lose space in the meta
  //   archetype  inclusion among the lists of ONE archetype (or one ink pair), both periods — the card's own use
  // Each needs, on both sides, enough lists and events and no single event above MAX_EVENT_SHARE; then the
  // tournament-clustered test and Benjamini-Hochberg over the cards tested in THAT scope. Otherwise only the
  // descriptive change, with the reason.
  const curFrom = iso(day(end) - 29 * 864e5), prevFrom = iso(day(end) - 59 * 864e5), prevTo = iso(day(end) - 30 * 864e5);
  const inkOfList = (d) => { const s = new Set(); for (const c of d.cards) for (const i of inksOf(byId.get(c.card_id))) s.add(i); return INKS.filter((i) => s.has(i)).map((i) => i.toLowerCase()).join('-') || 'sem-tinta'; };
  const trendOf = (lists, scope) => {
    const cur = summarize(lists, byId, curFrom, end), prev = summarize(lists, byId, prevFrom, prevTo);
    const short = (s) => [s._N < MP_MIN.trendLists || s._events < MP_MIN.trendEvents ? `${s._N}/${MP_MIN.trendLists} listas, ${s._events}/${MP_MIN.trendEvents} eventos` : null,
      s._N && s.max_event_share > MAX_EVENT_SHARE ? `${Math.round(s.max_event_share * 100)}% das listas de um só evento` : null].filter(Boolean).join(', ');
    const sc = short(cur), sp = short(prev), testOk = !sc && !sp;
    const why = testOk ? null : `sem amostra para afirmar tendência (período atual: ${sc || 'ok'}; anterior: ${sp || 'ok'}); só variação descritiva`;
    const head = { scope, previous: prev.period, current: cur.period, lists: { previous: prev._N, current: cur._N }, events: { previous: prev._events, current: cur._events } };
    if (!cur._N || !prev._N) return { ...head, sufficient: false, reason: why, tested: 0, cards: [] };
    const names = new Set([...cur._counts.keys(), ...prev._counts.keys()]), rows = [];
    const cluster = (s, k) => clusterShare([...s._perEvent].map(([ev, n]) => ({ n, y: s._byEvent.get(k)?.get(ev) || 0 })));
    for (const k of names) {
      const n1 = prev._counts.get(k)?.decks.numerator || 0, n2 = cur._counts.get(k)?.decks.numerator || 0;
      const a = cluster(prev, k), b = cluster(cur, k), delta = n2 / cur._N - n1 / prev._N;
      const testable = testOk && n1 + n2 >= MP_MIN.trendInclusions && a.variance != null && b.variance != null && a.variance + b.variance > 0;
      const z = testable ? delta / Math.sqrt(a.variance + b.variance) : null;
      rows.push({ card: (cur._counts.get(k) || prev._counts.get(k)).card, previous: frac(n1, prev._N), current: frac(n2, cur._N),
        delta_pp: Math.round(delta * 1000) / 10, z: z == null ? null : Math.round(z * 100) / 100, p: z == null ? null : twoSidedP(z), testable });
    }
    const tested = rows.filter((r) => r.testable), q = benjaminiHochberg(tested.map((r) => r.p));
    tested.forEach((r, i) => { r.q = Math.round(q[i] * 10000) / 10000; });
    for (const r of rows) {
      r.significant = r.testable && r.q <= FDR_Q;
      r.direction = r.significant ? (r.delta_pp > 0 ? 'subindo' : 'caindo') : null;   // otherwise: descriptive change only
      if (r.p != null) r.p = Math.round(r.p * 10000) / 10000;
      if (!r.testable) r.q = null;
    }
    return { ...head, sufficient: testOk, ...(why ? { reason: why } : {}), tested: tested.length,
      rule: `variância por torneio (agrupada) e Benjamini-Hochberg com FDR ${FDR_Q} sobre ${tested.length} cartas testadas neste recorte; sem isso, só a variação descritiva, sem afirmar significância`,
      cards: rows.sort((a, b) => Number(b.significant) - Number(a.significant) || Math.abs(b.delta_pp) - Math.abs(a.delta_pp) || a.card.localeCompare(b.card)) };
  };
  const trends = trendOf(v.lists, { kind: 'field', id: null });
  const inPeriods = v.lists.filter((d) => d._ev.date >= prevFrom && d._ev.date <= end);
  const segTrends = (keyOf, kind) => {
    const g = new Map(); for (const d of inPeriods) { const k = keyOf(d); if (!g.has(k)) g.set(k, []); g.get(k).push(d); }
    return Object.fromEntries([...g].sort((a, b) => a[0].localeCompare(b[0])).map(([id, L]) => [id, trendOf(L, { kind, id })]));
  };
  const segment_trends = { archetype: segTrends((d) => d.archetype?.id || inkOfList(d), 'archetype'), inks: segTrends(inkOfList, 'inks') };
  return { ok: true, errors: [], warnings: v.warnings, windows: out, trends, segment_trends, meta };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2), i = args.indexOf('--as-of'), asOf = i >= 0 ? args.splice(i, 2)[1] : undefined;
  if (!args[0]) { console.error('uso: node tools/meta-scout/most-played.mjs DATASET.json [--as-of AAAA-MM-DD]'); process.exit(2); }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const r = mostPlayed(read(args[0]), { cards: read(path.join(root, 'site/data/cards.json')), legality: read(path.join(root, 'site/data/legality.json')) }, { asOf });
  console.log(JSON.stringify(r, null, 1)); process.exit(r.ok ? 0 : 1);
}

// ---------- field profiles for Deck Fit (tools/meta-scout/deck-fit.mjs) ----------
// One profile per archetype for the window ending at asOf: the lists of that archetype, the share of them that
// include each card (alternate printings summed) and the average copies among them, with period, events,
// concentration by event, sources and last update. Same measure as above: inclusion in lists.
export function archetypeProfiles(ds, ctx, { asOf, window = 30 } = {}) {
  const v = validate(ds, ctx);
  if (!v.ok) return { ok: false, errors: v.errors, profiles: [] };
  const list = Array.isArray(ctx.cards) ? ctx.cards : ctx.cards?.cards || Object.values(ctx.cards || {});
  const byId = new Map(list.map((c) => [c.card_id, c]));
  const end = asOf || ds.generated_at.slice(0, 10), from = iso(day(end) - (window - 1) * 864e5);
  const groups = new Map();
  for (const d of v.lists) if (d._ev.date >= from && d._ev.date <= end) {
    const g = groups.get(d.archetype.id) || []; g.push(d); groups.set(d.archetype.id, g);
  }
  const profiles = [];
  for (const [archetype, L] of groups) {
    const inks = new Set(), cards = new Map(), perEvent = new Map(), sources = new Map();
    for (const d of L) {
      perEvent.set(d.event_id, (perEvent.get(d.event_id) || 0) + 1);
      if (d._source) sources.set(d._source.id, { id: d._source.id, name: d._source.name, url: d._source.url });
      const copies = new Map();
      for (const c of d.cards) {
        const card = byId.get(c.card_id); if (!card) continue;
        for (const i of inksOf(card)) inks.add(i);
        const k = canonical(card.name_en);
        if (!copies.has(k)) copies.set(k, { n: 0, card });
        copies.get(k).n += c.count;
      }
      for (const [k, { n, card }] of copies) {
        const x = cards.get(k) || { card: card.name_en, card_id: card.card_id, lists: 0, copies: 0 };
        x.lists++; x.copies += n; cards.set(k, x);
      }
    }
    profiles.push({
      schema_version: 1, format: 'core', archetype, inks: INKS.filter((i) => inks.has(i)),
      period: { from, to: end }, lists: L.length, events: perEvent.size, max_event_share: r3(Math.max(...perEvent.values()) / L.length),
      sources: [...sources.values()], updated_at: ds.generated_at,
      publishable: L.every((d) => d._source?.authorization?.permits?.derived_stats === true && d._source?.redistribution !== 'unknown'),
      cards: [...cards.values()].map((x) => ({ card: x.card, card_id: x.card_id, decks: { numerator: x.lists, denominator: L.length }, avg_copies: r3(x.copies / x.lists) }))
        .sort((a, b) => b.decks.numerator - a.decks.numerator || a.card.localeCompare(b.card)),
    });
  }
  return { ok: true, errors: [], profiles: profiles.sort((a, b) => b.lists - a.lists || a.archetype.localeCompare(b.archetype)) };
}
