// tools/meta-scout/most-played.mjs with SYNTHETIC datasets (example.org, invented events) and the real catalogue and
// legality: they test the calculation, they are not meta data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mostPlayed, twoProportionZ, MEASURE, WINDOWS } from './most-played.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json'), CTX = { cards, legality };
const LIST = Array.isArray(cards) ? cards : cards.cards, NAME = new Map(LIST.map((c) => [c.card_id, c.name_en]));
const BASE = ['LOR13-1', 'LOR13-10', 'LOR13-11', 'LOR13-12', 'LOR13-13', 'LOR13-14', 'LOR13-15', 'LOR13-176', 'LOR13-177', 'LOR13-178', 'LOR13-179', 'LOR13-180', 'LOR13-181', 'LOR13-182'];
const X = 'LOR13-16', Y = 'LOR13-183';   // the 15th card: X or Y
const deck = (fifth, xCopies = 4) => [...BASE.map((card_id) => ({ card_id, count: 4 })), { card_id: fifth, count: xCopies }, ...(xCopies < 4 ? [{ card_id: 'LOR13-184', count: 4 - xCopies }] : [])];
const SRC = { id: 'org', name: 'Organizador sintético', url: 'https://example.org/', kind: 'tournament_results', terms_url: 'https://example.org/terms', terms_checked_at: '2026-11-01', redistribution: 'link_only',
  authorization: { status: 'granted', basis: 'organizer_license', granted_at: '2026-11-01', evidence: 'teste sintético', permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' } } };
// events: [{ date, lists: [cards…] }] → dataset
function DS(events, generated = '2026-11-30T12:00:00Z') {
  const ev = [], dl = [];
  events.forEach((e, i) => {
    ev.push({ event_id: `ev${i}`, name: `Evento sintético ${i}`, date: e.date, format: 'core', kind: 'store_championship', region: 'BR-SP', players: 64, source_id: 'org', source_url: `https://example.org/t/${i}` });
    e.lists.forEach((cs, j) => dl.push({ list_id: `l${i}-${j}`, event_id: `ev${i}`, placement: j + 1, record: { w: 4, l: 1, d: 0 }, player: null, archetype: { id: 'amber-steel', method: 'rules' }, cards: cs, source_id: 'org', source_url: `https://example.org/d/${i}/${j}` }));
  });
  return { schema_version: 2, generated_at: generated, format: 'core', sources: [SRC], events: ev, decklists: dl };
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

test('trends: growth and decline only when the change is beyond chance, with both periods sufficient', () => {
  // events on or after 2026-10-23 (Core legality in site/data); previous 30 days: X in 2 of 24 lists; last 30 days: X in 22 of 24
  const prev = rep(3, (i) => ({ date: `2026-10-2${4 + i}`, lists: rep(8, (j) => (i === 0 && j < 2 ? deck(X) : deck(Y))) }));
  const cur = rep(3, (i) => ({ date: `2026-11-1${i}`, lists: rep(8, (j) => (j < 7 || i === 0 ? deck(X) : deck(Y))) }));
  const r = mostPlayed(DS([...prev, ...cur]), CTX, { asOf: '2026-11-30' });
  assert.equal(r.trends.sufficient, true);
  const tx = r.trends.cards.find((c) => c.card === NAME.get(X)), ty = r.trends.cards.find((c) => c.card === NAME.get(Y));
  assert.equal(tx.direction, 'subindo'); assert.deepEqual([tx.previous.numerator, tx.current.numerator], [2, 22]);
  assert.equal(ty.direction, 'caindo');
  assert.equal(r.trends.cards.some((c) => c.card === NAME.get('LOR13-1')), false);   // in every list both times: stable, not listed
  const thin = mostPlayed(DS(cur), CTX, { asOf: '2026-11-30' });
  assert.equal(thin.trends.sufficient, false); assert.match(thin.trends.reason, /anterior 0\/0/);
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
