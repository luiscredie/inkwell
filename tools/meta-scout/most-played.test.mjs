// tools/meta-scout/most-played.mjs with SYNTHETIC datasets (example.org, invented events) and the real catalogue and
// legality: they test the calculation, they are not meta data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mostPlayed, twoProportionZ, MEASURE, WINDOWS, benjaminiHochberg, clusterShare, twoSidedP } from './most-played.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json'), CTX = { cards, legality };
const LIST = Array.isArray(cards) ? cards : cards.cards, NAME = new Map(LIST.map((c) => [c.card_id, c.name_en]));
const BASE = ['LOR13-1', 'LOR13-10', 'LOR13-11', 'LOR13-12', 'LOR13-13', 'LOR13-14', 'LOR13-15', 'LOR13-176', 'LOR13-177', 'LOR13-178', 'LOR13-179', 'LOR13-180', 'LOR13-181', 'LOR13-182'];
const X = 'LOR13-16', Y = 'LOR13-183';   // the 15th card: X or Y
const deck = (fifth, xCopies = 4) => [...BASE.map((card_id) => ({ card_id, count: 4 })), { card_id: fifth, count: xCopies }, ...(xCopies < 4 ? [{ card_id: 'LOR13-184', count: 4 - xCopies }] : [])];
const SRC = { id: 'org', name: 'Organizador sintético', url: 'https://example.org/', kind: 'tournament_results', terms_url: 'https://example.org/terms', terms_checked_at: '2026-11-01', redistribution: 'link_only',
  authorization: { status: 'granted', basis: 'organizer_license', granted_at: '2026-11-01', evidence: { type: 'license', ref: 'licença sintética', date: '2026-11-01', sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' } } };
// events: [{ date, lists: [cards…] }] → dataset
function DS(events, generated = '2026-11-30T12:00:00Z') {
  const ev = [], dl = [];
  events.forEach((e, i) => {
    ev.push({ event_id: `ev${i}`, name: `Evento sintético ${i}`, date: e.date, format: 'core', kind: 'store_championship', region: 'BR-SP', players: 64, source_id: 'org', source_url: `https://example.org/t/${i}` });
    e.lists.forEach((cs, j) => dl.push({ list_id: `l${i}-${j}`, event_id: `ev${i}`, placement: j + 1, record: { w: 4, l: 1, d: 0 }, player: null, archetype: { id: 'amber-steel', method: 'rules' }, cards: cs, source_id: 'org', source_url: `https://example.org/d/${i}/${j}` }));
  });
  return { schema_version: 2, generated_at: generated, format: 'core', sources: [structuredClone(SRC)], events: ev, decklists: dl };
}
const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('ranking: share of lists, average copies among the lists that include the card, Top 8, per archetype and inks; every window says its period and sample', () => {
  // 4 events × 4 lists in the last 15 days; X in 1 list per event with 2 copies, Y in the other 3
  const r = mostPlayed(DS(rep(4, (i) => ({ date: `2026-11-${20 + i}`, lists: rep(4, (j) => (j === 3 ? deck(X, 2) : deck(Y))) }))), CTX, { asOf: '2026-11-30' });
  assert.equal(r.ok, true, r.errors.join('\n'));
  assert.deepEqual(Object.keys(r.windows).map(Number), WINDOWS);
  const w = r.windows[15];
  assert.deepEqual(w.period, { from: '2026-11-16', to: '2026-11-30' });
  assert.equal(w.lists, 16); assert.equal(w.events, 4); assert.equal(w.top8_lists, 16); assert.equal(w.sufficient, true);
  assert.equal(w.updated_at, '2026-11-30T12:00:00Z'); assert.deepEqual(w.sources.map((s) => s.id), ['org']);
  const get = (id) => w.ranking.find((c) => c.card === NAME.get(id));
  assert.deepEqual(get('LOR13-1').decks, { numerator: 16, denominator: 16, value: 1 });
  assert.deepEqual(get(X).decks, { numerator: 4, denominator: 16, value: 0.25 }); assert.equal(get(X).avg_copies, 2);
  assert.deepEqual(get(Y).decks, { numerator: 12, denominator: 16, value: 0.75 }); assert.equal(get(Y).avg_copies, 4);
  assert.deepEqual(get(X).top8, { numerator: 4, denominator: 16, value: 0.25 });
  assert.deepEqual(get(X).by_archetype['amber-steel'], { numerator: 4, denominator: 16, value: 0.25 });
  assert.deepEqual(get(X).by_inks['amber-steel'], { numerator: 4, denominator: 16, value: 0.25 });
  assert.ok(w.ranking.indexOf(get(Y)) < w.ranking.indexOf(get(X)));
  assert.match(r.meta.measure, /não cartas jogadas/); assert.match(MEASURE, /correlação, não causa/);
  assert.equal(r.meta.publishable, true);
});

test('insufficient or concentrated evidence: no ranking, with the reason', () => {
  const few = mostPlayed(DS([{ date: '2026-11-25', lists: rep(8, () => deck(Y)) }]), CTX, { asOf: '2026-11-30' });
  assert.deepEqual(few.windows[30].ranking, []); assert.match(few.windows[30].reasons.join(), /amostra insuficiente: 8\/12 listas, 1\/3 eventos/);
  const conc = mostPlayed(DS([{ date: '2026-11-25', lists: rep(12, () => deck(Y)) }, { date: '2026-11-26', lists: [deck(Y)] }, { date: '2026-11-27', lists: [deck(X)] }]), CTX, { asOf: '2026-11-30' });
  assert.deepEqual(conc.windows[30].ranking, []); assert.match(conc.windows[30].reasons.join(), /concentrada em um evento: 86%/);
});

test('windows count only events inside them', () => {
  const r = mostPlayed(DS([...rep(3, (i) => ({ date: `2026-10-2${4 + i}`, lists: rep(5, () => deck(X)) })), ...rep(3, (i) => ({ date: `2026-11-2${i}`, lists: rep(5, () => deck(Y)) }))]), CTX, { asOf: '2026-11-30' });
  assert.equal(r.windows[15].lists, 15); assert.equal(r.windows[30].lists, 15); assert.equal(r.windows[60].lists, 30); assert.equal(r.windows[90].lists, 30);
  assert.equal(r.windows[15].ranking.some((c) => c.card === NAME.get(X)), false);
  assert.deepEqual(r.windows[90].ranking.find((c) => c.card === NAME.get(X)).decks, { numerator: 15, denominator: 30, value: 0.5 });
});

test('trends: a direction only when the change survives the tournament-clustered test and Benjamini-Hochberg', () => {
  // events on or after 2026-10-23 (Core legality in site/data); previous 30 days: X in 2 of 24 lists; last 30 days: X in 22 of 24
  const prev = rep(3, (i) => ({ date: `2026-10-2${4 + i}`, lists: rep(8, (j) => (i === 0 && j < 2 ? deck(X) : deck(Y))) }));
  const cur = rep(3, (i) => ({ date: `2026-11-1${i}`, lists: rep(8, (j) => (j < 7 || i === 0 ? deck(X) : deck(Y))) }));
  const r = mostPlayed(DS([...prev, ...cur]), CTX, { asOf: '2026-11-30' });
  assert.equal(r.trends.sufficient, true); assert.match(r.trends.rule, /Benjamini-Hochberg/);
  const row = (id) => r.trends.cards.find((c) => c.card === NAME.get(id));
  assert.equal(row(X).direction, 'subindo'); assert.equal(row(X).significant, true); assert.ok(row(X).q <= 0.05);
  assert.deepEqual([row(X).previous.numerator, row(X).current.numerator], [2, 22]);
  assert.equal(row(Y).direction, 'caindo');
  // in every list both times: no variance, not tested, only the descriptive change
  assert.deepEqual([row('LOR13-1').testable, row('LOR13-1').direction, row('LOR13-1').delta_pp], [false, null, 0]);
  assert.equal(r.trends.cards[0].significant, true);
});

test('a jump inside a single tournament is not a trend: the variance is by tournament, not by list', () => {
  const prev = rep(3, (i) => ({ date: `2026-10-2${4 + i}`, lists: rep(8, () => deck(Y)) }));
  const cur = rep(3, (i) => ({ date: `2026-11-1${i}`, lists: rep(8, () => (i === 0 ? deck(X) : deck(Y))) }));   // X: 8 lists, all from one event
  const r = mostPlayed(DS([...prev, ...cur]), CTX, { asOf: '2026-11-30' });
  const x = r.trends.cards.find((c) => c.card === NAME.get(X));
  assert.equal(x.delta_pp, 33.3); assert.equal(x.testable, true);
  assert.ok(twoProportionZ(0, 24, 8, 24) > 1.96);                            // a list-level test would call it
  assert.ok(Math.abs(x.z) < 1.96); assert.equal(x.significant, false); assert.equal(x.direction, null);
});

test('thin periods: descriptive change only, no significance claimed', () => {
  const prev = [{ date: '2026-10-25', lists: rep(6, () => deck(Y)) }];
  const cur = [{ date: '2026-11-20', lists: rep(6, () => deck(X)) }];
  const r = mostPlayed(DS([...prev, ...cur]), CTX, { asOf: '2026-11-30' });
  assert.equal(r.trends.sufficient, false); assert.match(r.trends.reason, /só variação descritiva/);
  const x = r.trends.cards.find((c) => c.card === NAME.get(X));
  assert.equal(x.delta_pp, 100); assert.deepEqual([x.testable, x.significant, x.direction, x.q], [false, false, null, null]);
  assert.equal(r.trends.tested, 0);
  const none = mostPlayed(DS(cur), CTX, { asOf: '2026-11-30' });
  assert.deepEqual(none.trends.cards, []); assert.match(none.trends.reason, /anterior: 0\/20 listas, 0\/3 eventos/);
});

test('Benjamini-Hochberg and the cluster variance', () => {
  assert.deepEqual(benjaminiHochberg([0.01, 0.04, 0.03, 0.005]).map((q) => Math.round(q * 1000) / 1000), [0.02, 0.04, 0.04, 0.02]);
  const q = benjaminiHochberg([0.04, 0.5, 0.6, 0.7, 0.8]);
  assert.ok(q[0] > 0.05);                                                    // p = 0.04 alone passes 1.96; among 5 cards it does not
  assert.ok(Math.abs(twoSidedP(1.96) - 0.05) < 0.001);
  assert.equal(clusterShare([{ n: 8, y: 8 }]).variance, null);              // one tournament: no variance estimate
  assert.equal(clusterShare([{ n: 8, y: 4 }, { n: 8, y: 4 }]).variance, 0);
  assert.ok(clusterShare([{ n: 8, y: 8 }, { n: 8, y: 0 }, { n: 8, y: 0 }]).variance > 0.1);
});

test('an invalid dataset gives no numbers', () => {
  const ds = DS([{ date: '2026-11-25', lists: [deck(Y)] }]); ds.sources[0].authorization.status = 'pending_approval';
  const r = mostPlayed(ds, CTX, { asOf: '2026-11-30' });
  assert.equal(r.ok, false); assert.match(r.errors.join(), /sem autorização efetiva/); assert.deepEqual(r.windows, {});
});

test('two-proportion z', () => {
  assert.equal(twoProportionZ(0, 0, 1, 1), null);
  assert.ok(twoProportionZ(2, 24, 22, 24) > 1.96); assert.ok(Math.abs(twoProportionZ(10, 24, 11, 24)) < 1.96);
});

// six cards tested at once: the X card alone would pass (p ≈ 0.025 < 0.05), but not after Benjamini-Hochberg
test('many cards tested at once: a raw p below 0.05 is not a trend after the false-discovery correction', () => {
  const AS = LIST.filter((c) => c.set_code === 'LOR13' && ['Amber', 'Steel'].includes(c.ink_color)).map((c) => c.card_id);
  const B9 = AS.slice(0, 9), PAIRS = [[AS[9], AS[10]], [AS[11], AS[12]], [AS[13], AS[14]], [AS[15], AS[16]], [AS[17], AS[18]]], XX = AS[19], XA = AS[20];
  const dk = (bits, x) => [...B9.map((card_id) => ({ card_id, count: 4 })), ...PAIRS.map((p, i) => ({ card_id: p[(bits >> i) & 1], count: 4 })), { card_id: x ? XX : XA, count: 4 }];
  const per = (dates, xs) => dates.map((date, e) => ({ date, lists: rep(8, (j) => dk((j * 7 + e * 3) % 32, j < xs[e])) }));
  const r = mostPlayed(DS([...per(['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'], [0, 3, 4, 0]), ...per(['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'], [4, 3, 7, 5])]), CTX, { asOf: '2026-11-30' });
  const x = r.trends.cards.find((c) => c.card === NAME.get(XX));
  assert.equal(r.trends.tested, 6);
  assert.ok(x.p < 0.05 && x.p > 0.01, `p ${x.p}`);                          // a single test would call it
  assert.ok(x.q > 0.05, `q ${x.q}`); assert.equal(x.significant, false); assert.equal(x.direction, null);
  assert.ok(x.delta_pp > 0);                                                 // the descriptive change is still shown
});

test('three events per side but fewer than 20 lists: not tested, even with a large change', () => {
  const prev = rep(3, (i) => ({ date: `2026-10-2${4 + i}`, lists: rep(5, () => deck(Y)) }));
  const cur = rep(3, (i) => ({ date: `2026-11-1${i}`, lists: rep(5, (j) => (j < 5 - i ? deck(X) : deck(Y))) }));   // X in 5, 4, 3 lists
  const r = mostPlayed(DS([...prev, ...cur]), CTX, { asOf: '2026-11-30' });
  const x = r.trends.cards.find((c) => c.card === NAME.get(X));
  assert.equal(r.trends.sufficient, false); assert.equal(x.delta_pp, 80);
  assert.equal(r.trends.tested, 0);
  assert.deepEqual([x.testable, x.significant, x.direction], [false, false, null]);
});

// #379: a card in 100% of its archetype's lists in both periods, while the archetype loses space in the meta.
// The field measure falls (the archetype is rarer); the use inside the archetype did not change: no decline there.
test('archetype trend vs field trend: a card always in its archetype is not "falling" inside it when the archetype shrinks', () => {
  const AS = LIST.filter((c) => c.set_code === 'LOR13' && ['Amber', 'Steel'].includes(c.ink_color) && /^LOR13-\d+$/.test(c.card_id)).map((c) => c.card_id);
  const RS = [...LIST.filter((c) => c.set_code === 'LOR13' && c.ink_color === 'Ruby' && /^LOR13-\d+$/.test(c.card_id)).slice(0, 8), ...LIST.filter((c) => c.set_code === 'LOR13' && c.ink_color === 'Sapphire' && /^LOR13-\d+$/.test(c.card_id)).slice(0, 7)].map((c) => c.card_id);
  const K = AS[0];
  const as = (j) => [...AS.slice(0, 14), j % 2 ? AS[14] : AS[15]].map((card_id) => ({ card_id, count: 4 }));
  const rs = () => RS.map((card_id) => ({ card_id, count: 4 }));
  const ev = [], dl = [];
  const add = (id, date, n, arch, cards) => { if (!ev.some((e) => e.event_id === id)) ev.push({ event_id: id, name: id, date, format: 'core', kind: 'store_championship', region: 'BR-SP', players: 64, source_id: 'org', source_url: `https://example.org/t/${id}` });
    for (let j = 0; j < n; j++) dl.push({ list_id: `${id}-${arch}-${j}`, event_id: id, placement: dl.filter((x) => x.event_id === id).length + 1, record: { w: 4, l: 1, d: 0 }, player: null, archetype: { id: arch, method: 'manual' }, cards: cards(j), source_id: 'org', source_url: `https://example.org/d/${id}/${arch}/${j}` }); };
  ['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'].forEach((d, e) => add(`p${e}`, d, 6, 'amber-steel', as));                    // previous: only amber-steel (24 lists)
  ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'].forEach((d, e) => { add(`c${e}`, d, 6, 'amber-steel', as); add(`c${e}`, d, 18, 'ruby-sapphire', rs); });   // now: 24 of 96
  const r = mostPlayed({ schema_version: 2, generated_at: '2026-11-30T12:00:00Z', format: 'core', sources: [structuredClone(SRC)], events: ev, decklists: dl }, CTX, { asOf: '2026-11-30' });
  assert.equal(r.ok, true, r.errors.join('\n'));
  const field = r.trends.cards.find((c) => c.card === NAME.get(K));
  assert.equal(r.trends.scope.kind, 'field');
  assert.deepEqual([field.previous.numerator, field.previous.denominator, field.current.numerator, field.current.denominator], [24, 24, 24, 96]);
  assert.ok(field.delta_pp < 0);                                              // the field measure falls…
  const inside = r.segment_trends.archetype['amber-steel'];
  assert.deepEqual(inside.scope, { kind: 'archetype', id: 'amber-steel' }); assert.equal(inside.sufficient, true);
  const k = inside.cards.find((c) => c.card === NAME.get(K));
  assert.deepEqual([k.previous.numerator, k.previous.denominator, k.current.numerator, k.current.denominator], [24, 24, 24, 24]);
  assert.equal(k.delta_pp, 0); assert.equal(k.direction, null); assert.equal(k.significant, false);   // …not inside the archetype
  assert.equal(inside.cards.some((c) => c.direction === 'caindo' && c.previous.value === 1 && c.current.value === 1), false);
  assert.deepEqual(r.segment_trends.inks['amber-steel'].cards.find((c) => c.card === NAME.get(K)).delta_pp, 0);
  // the new archetype has no previous period: descriptive only, with the reason
  const rsT = r.segment_trends.archetype['ruby-sapphire'];
  assert.equal(rsT.sufficient, false); assert.deepEqual(rsT.cards, []); assert.match(rsT.reason, /anterior: 0\/20 listas/);
});
