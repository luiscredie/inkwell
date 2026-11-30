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
export const MP_MIN = { lists: 12, events: 3, trendLists: 20, trendEvents: 3 };
export const MEASURE = 'inclusão em listas de torneio (não cartas jogadas em partidas; correlação, não causa nem desempenho da carta)';

const INKS = ['Amber', 'Amethyst', 'Emerald', 'Ruby', 'Sapphire', 'Steel'];
const inksOf = (card) => String(card?.ink_color || '').split(/\s*(?:[\/,-]|\band\b)\s*/i).map((s) => s.trim()).filter((s) => INKS.includes(s));
const day = (s) => Date.parse(s + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const r3 = (x) => Math.round(x * 1000) / 1000;
const frac = (n, d) => ({ numerator: n, denominator: d, value: d ? r3(n / d) : null });

// two-proportion z: is the change in inclusion bigger than chance would give with these samples?
export function twoProportionZ(n1, d1, n2, d2) {
  if (!d1 || !d2) return null;
  const p = (n1 + n2) / (d1 + d2), se = Math.sqrt(p * (1 - p) * (1 / d1 + 1 / d2));
  return se ? (n2 / d2 - n1 / d1) / se : 0;
}

function summarize(lists, byId, from, to) {
  const inWin = lists.filter((d) => d._ev.date >= from && d._ev.date <= to);
  const events = new Set(inWin.map((d) => d.event_id)), top8 = inWin.filter((d) => d.placement != null && d.placement <= 8);
  const perEvent = new Map(); for (const d of inWin) perEvent.set(d.event_id, (perEvent.get(d.event_id) || 0) + 1);
  const archCount = new Map(), inkCount = new Map(), cards = new Map();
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
    const isTop8 = d.placement != null && d.placement <= 8;
    for (const [k, n] of copies) {
      if (!cards.has(k)) cards.set(k, { key: k, name: rep.get(k).name_en, card_id: rep.get(k).card_id, lists: 0, copies: 0, top8: 0, events: new Set(), arch: new Map(), inks: new Map() });
      const x = cards.get(k);
      x.lists++; x.copies += n; if (isTop8) x.top8++; x.events.add(d.event_id);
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
  return {
    period: { from, to }, lists: N, events: events.size, top8_lists: top8.length,
    max_event_share: r3(maxEventShare), sufficient: reasons.length === 0, reasons,
    ranking: reasons.length ? [] : ranking,                         // no ranking on insufficient evidence
    _counts: new Map(ranking.map((c) => [canonical(c.card), c])), _N: N, _events: events.size,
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
    const { _counts, _N, _events, ...pub } = s;
    out[w] = { ...pub, sources, updated_at: ds.generated_at };
  }
  // growth or decline: the last 30 days against the 30 before them, both with enough lists and events
  const cur = summarize(v.lists, byId, iso(day(end) - 29 * 864e5), end), prev = summarize(v.lists, byId, iso(day(end) - 59 * 864e5), iso(day(end) - 30 * 864e5));
  const enough = (s) => s._N >= MP_MIN.trendLists && s._events >= MP_MIN.trendEvents;
  let trends;
  if (!enough(cur) || !enough(prev)) trends = { sufficient: false, reason: `tendência exige ${MP_MIN.trendLists} listas de ${MP_MIN.trendEvents} eventos em cada período (atual ${cur._N}/${cur._events}, anterior ${prev._N}/${prev._events})`, cards: [] };
  else {
    const names = new Set([...cur._counts.keys(), ...prev._counts.keys()]), rows = [];
    // rankings are hidden when a period is insufficient; here both are sufficient, so count from the lists directly
    const count = (s, k) => s._counts.get(k)?.decks.numerator || 0;
    for (const k of names) {
      const n1 = count(prev, k), n2 = count(cur, k), z = twoProportionZ(n1, prev._N, n2, cur._N);
      const delta = n2 / cur._N - n1 / prev._N;
      const direction = z != null && Math.abs(z) >= 1.96 ? (delta > 0 ? 'subindo' : 'caindo') : 'estável';
      rows.push({ card: (cur._counts.get(k) || prev._counts.get(k)).card, previous: frac(n1, prev._N), current: frac(n2, cur._N), delta_pp: Math.round(delta * 1000) / 10, z: z == null ? null : Math.round(z * 100) / 100, direction });
    }
    trends = { sufficient: true, previous: prev.period, current: cur.period, rule: 'mudança na inclusão com |z| ≥ 1,96 (duas proporções); sem isso, estável', cards: rows.filter((r) => r.direction !== 'estável').sort((a, b) => b.delta_pp - a.delta_pp) };
  }
  return { ok: true, errors: [], warnings: v.warnings, windows: out, trends, meta };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2), i = args.indexOf('--as-of'), asOf = i >= 0 ? args.splice(i, 2)[1] : undefined;
  if (!args[0]) { console.error('uso: node tools/meta-scout/most-played.mjs DATASET.json [--as-of AAAA-MM-DD]'); process.exit(2); }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const r = mostPlayed(read(args[0]), { cards: read(path.join(root, 'site/data/cards.json')), legality: read(path.join(root, 'site/data/legality.json')) }, { asOf });
  console.log(JSON.stringify(r, null, 1)); process.exit(r.ok ? 0 : 1);
}
