// tools/meta-scout/deck-fit.mjs with SYNTHETIC field profiles (example.org, invented numbers) and the real catalogue
// and legality: they test the calculation, they are not meta data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deckFit, profileProblems, FIT_MEASURE } from './deck-fit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json');
const LIST = Array.isArray(cards) ? cards : cards.cards, NAME = new Map(LIST.map((c) => [c.card_id, c.name_en]));
const AS = LIST.filter((c) => c.set_code === 'LOR13' && ['Amber', 'Steel'].includes(c.ink_color) && c.card_id !== 'LOR13-247').map((c) => c.card_id);
const DECK15 = AS.slice(0, 15), OTHER = AS.slice(15, 20);
const deck = (ids = DECK15, n = 4) => ({ cards: ids.map((card_id) => ({ card_id, count: n })) });
const SRC = [{ id: 'org', name: 'Organizador sintético', url: 'https://example.org/' }];
// profile: shares per card id as [numerator, avg copies] over `lists`
function P(rows, over = {}) {
  const lists = over.lists ?? 40;
  return { schema_version: 1, format: 'core', archetype: 'amber-steel', inks: ['Amber', 'Steel'], period: { from: '2026-11-01', to: '2026-11-30' }, lists, events: 6, max_event_share: 0.2,
    sources: SRC, updated_at: '2026-11-30T12:00:00Z', ...over,
    cards: Object.entries(rows).map(([id, [n, avg]]) => ({ card: NAME.get(id), card_id: id, decks: { numerator: n, denominator: lists }, avg_copies: avg })) };
}
// the field: the first 12 of the deck in almost every list, 3 of them rarely; two cards common that the deck lacks
const FIELD = () => P({ ...Object.fromEntries(DECK15.slice(0, 12).map((id) => [id, [38, 4]])), [DECK15[12]]: [3, 2], [DECK15[13]]: [2, 1], [DECK15[14]]: [36, 1.5], [OTHER[0]]: [34, 3.8], [OTHER[1]]: [31, 2.2] });
const CTX = { cards, legality, asOf: '2026-11-30' };

test('common cards the deck lacks, copy gaps and unusual cards, each with numerator, denominator and the profile evidence', () => {
  const r = deckFit({ deck: deck(), profiles: [FIELD()], ...CTX });
  assert.equal(r.status, 'comparado');
  assert.deepEqual(r.common_missing.map((x) => x.card), [NAME.get(OTHER[0]), NAME.get(OTHER[1])]);
  assert.deepEqual(r.common_missing[0].field_share, { numerator: 34, denominator: 40, value: 0.85 }); assert.equal(r.common_missing[0].typical_copies, 4);
  assert.deepEqual(r.copies.map((x) => [x.card, x.in_deck, x.field_avg_copies]), [[NAME.get(DECK15[14]), 4, 1.5]]);
  assert.deepEqual(r.unusual.map((x) => x.card), [NAME.get(DECK15[13]), NAME.get(DECK15[12])]);
  assert.match(r.unusual[0].note, /não indica que a carta seja ruim/);
  assert.deepEqual(r.summary, { common_in_field: 15, common_in_deck: 13 });
  assert.deepEqual(r.evidence.period, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual([r.evidence.lists, r.evidence.events, r.evidence.updated_at, r.evidence.sources[0].id], [40, 6, '2026-11-30T12:00:00Z', 'org']);
  assert.equal(r.meta.measure, FIT_MEASURE); assert.match(FIT_MEASURE, /não cartas jogadas/);
  assert.equal('to_acquire_total' in r, false);
});

test('the collection: what is still to acquire, counting every printing the person owns', () => {
  const coll = { [OTHER[0]]: 1, [OTHER[1]]: 5 };
  const r = deckFit({ deck: deck(), collection: coll, profiles: [FIELD()], ...CTX });
  const m = Object.fromEntries(r.common_missing.map((x) => [x.card, [x.typical_copies, x.owned, x.to_acquire]]));
  assert.deepEqual(m[NAME.get(OTHER[0])], [4, 1, 3]); assert.deepEqual(m[NAME.get(OTHER[1])], [2, 5, 0]);
  assert.equal(r.to_acquire_total, 3);
  // the deck without Violet Parr (LOR13-176); the field plays it; the person owns 2 of its other printing (LOR13-247)
  const ids = DECK15.map((id) => (id === 'LOR13-176' ? OTHER[2] : id));
  assert.equal(ids.includes('LOR13-176'), false);
  const field = P({ ...Object.fromEntries(ids.map((id) => [id, [38, 4]])), 'LOR13-176': [36, 3] });
  const alt = deckFit({ deck: deck(ids), collection: { 'LOR13-247': 2 }, profiles: [field], ...CTX });
  assert.deepEqual(alt.common_missing.map((x) => [x.card_id, x.typical_copies, x.owned, x.to_acquire]), [['LOR13-176', 3, 2, 1]]);
});

test('alternate printings in the deck count as the same card', () => {
  assert.ok(DECK15.includes('LOR13-176'));
  const ids = DECK15.map((id) => (id === 'LOR13-176' ? 'LOR13-247' : id));   // the deck has the other printing
  const field = P(Object.fromEntries(DECK15.map((id) => [id, [38, 4]])));
  const r = deckFit({ deck: deck(ids), profiles: [field], ...CTX });
  assert.equal(r.status, 'comparado'); assert.equal(r.common_missing.length, 0, JSON.stringify(r.common_missing));
});

test('insufficient or concentrated evidence: nothing recommended, with the reason', () => {
  const few = deckFit({ deck: deck(), profiles: [P({ ...Object.fromEntries(DECK15.map((id) => [id, [8, 4]])) }, { lists: 8, events: 2 })], ...CTX });
  assert.equal(few.status, 'evidencia_insuficiente'); assert.match(few.reasons.join(), /8\/12 listas, 2\/3 eventos/);
  assert.equal('common_missing' in few, false);
  const conc = deckFit({ deck: deck(), profiles: [{ ...FIELD(), max_event_share: 0.7 }], ...CTX });
  assert.equal(conc.status, 'evidencia_insuficiente'); assert.match(conc.reasons.join(), /concentrada em um evento: 70%/);
});

test('the right archetype: same inks, most similar; none when the inks differ or nothing is close enough', () => {
  const other = { ...P(Object.fromEntries(OTHER.map((id) => [id, [38, 4]]))), archetype: 'amber-steel-outro' };
  const r = deckFit({ deck: deck(), profiles: [other, FIELD()], ...CTX });
  assert.equal(r.evidence.archetype, 'amber-steel');
  const ruby = { ...FIELD(), archetype: 'amber-ruby', inks: ['Amber', 'Ruby'] };
  const none = deckFit({ deck: deck(), profiles: [ruby], ...CTX });
  assert.equal(none.status, 'sem_arquetipo_comparavel'); assert.match(none.reason, /nenhum perfil com as tintas amber-steel/);
  const far = deckFit({ deck: deck(), profiles: [other], ...CTX });
  assert.equal(far.status, 'sem_arquetipo_comparavel'); assert.match(far.reason, /semelhança 0 abaixo de 0.4/);
});

test('an invalid deck is reported, not analysed', () => {
  const r = deckFit({ deck: { cards: [...deck().cards, { card_id: DECK15[0], count: 1 }, { card_id: 'LOR13-109', count: 4 }, { card_id: 'NAO-EXISTE', count: 1 }] }, profiles: [FIELD()], ...CTX });
  assert.equal(r.status, 'deck_invalido');
  for (const re of [/5 cópias \(máximo 4\)/, /3 tintas \(máximo 2\)/, /fora do catálogo: NAO-EXISTE/]) assert.match(r.issues.join('\n'), re);
  assert.match(deckFit({ deck: deck(DECK15.slice(0, 10)), profiles: [FIELD()], ...CTX }).issues.join(), /40 cartas \(mínimo 60\)/);
  const old = LIST.find((c) => c.set_code === 'LOR1');
  if (old) assert.match(deckFit({ deck: { cards: [...deck(DECK15.slice(0, 14)).cards, { card_id: old.card_id, count: 4 }] }, profiles: [FIELD()], ...CTX }).issues.join(), /fora do Core/);
});

test('profile contract: invalid profiles are refused before any comparison', () => {
  const p = FIELD();
  assert.deepEqual(profileProblems(p), []);
  const cases = [[{ format: 'infinity' }, /só Core/], [{ period: null }, /period/], [{ sources: [] }, /sources/], [{ updated_at: null }, /updated_at/], [{ max_event_share: null }, /max_event_share/], [{ inks: ['Amber', 'Steel', 'Ruby'] }, /inks/]];
  for (const [over, re] of cases) assert.match(profileProblems({ ...p, ...over }).join(), re);
  const wrongDen = structuredClone(p); wrongDen.cards[0].decks.denominator = 39;
  assert.match(profileProblems(wrongDen).join(), /denominador \(39\) deve ser o número de listas do perfil \(40\)/);
  const over = structuredClone(p); over.cards[0].decks.numerator = 41;
  assert.match(profileProblems(over).join(), /decks \{ numerator, denominator \} inválido/);
  const r = deckFit({ deck: deck(), profiles: [wrongDen], ...CTX });
  assert.equal(r.status, 'perfil_invalido');
});

// end to end with the Most Played calculation: a SYNTHETIC validated dataset → field profiles → Deck Fit
test('profiles exported by most-played.mjs are accepted by Deck Fit and compared', async () => {
  const { archetypeProfiles } = await import('./most-played.mjs');
  const SRCX = { id: 'org', name: 'Organizador sintético', url: 'https://example.org/', kind: 'tournament_results', terms_url: 'https://example.org/terms', terms_checked_at: '2026-11-01', redistribution: 'link_only',
    authorization: { status: 'granted', basis: 'api_agreement', granted_at: '2026-11-01', evidence: { type: 'api_approval', ref: 'https://example.org/a', date: '2026-11-01' }, permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' } } };
  const base = DECK15.slice(0, 14), X = OTHER[0], Y = DECK15[14];
  const ev = [], dl = [];
  for (let e = 0; e < 4; e++) {
    ev.push({ event_id: `e${e}`, name: `Evento sintético ${e}`, date: `2026-11-1${e}`, format: 'core', kind: 'store_championship', region: 'BR-SP', players: 32, source_id: 'org', source_url: `https://example.org/t/${e}` });
    for (let j = 0; j < 4; j++) dl.push({ list_id: `l${e}${j}`, event_id: `e${e}`, placement: j + 1, record: { w: 4, l: 1, d: 0 }, player: null, archetype: { id: 'amber-steel', method: 'rules' },
      cards: [...base.map((card_id) => ({ card_id, count: 4 })), { card_id: j < 3 ? X : Y, count: 4 }], source_id: 'org', source_url: `https://example.org/d/${e}/${j}` });
  }
  const ds = { schema_version: 2, generated_at: '2026-11-30T12:00:00Z', format: 'core', sources: [SRCX], events: ev, decklists: dl };
  const r = archetypeProfiles(ds, { cards, legality }, { asOf: '2026-11-30', window: 30 });
  assert.equal(r.ok, true, r.errors.join('\n')); assert.equal(r.profiles.length, 1);
  const p = r.profiles[0];
  assert.deepEqual(profileProblems(p), []);
  assert.deepEqual([p.archetype, p.inks, p.lists, p.events, p.max_event_share, p.publishable], ['amber-steel', ['Amber', 'Steel'], 16, 4, 0.25, true]);
  assert.deepEqual(p.period, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(p.cards.find((c) => c.card_id === X).decks, { numerator: 12, denominator: 16 });
  const fit = deckFit({ deck: deck(DECK15), profiles: r.profiles, ...CTX });   // the deck plays Y instead of X
  assert.equal(fit.status, 'comparado');
  assert.deepEqual(fit.common_missing.map((x) => [x.card_id, x.field_share.numerator, x.field_share.denominator]), [[X, 12, 16]]);
  assert.equal(fit.unusual.length, 0);                                       // Y is in 4 of 16 lists: 25%, not unusual
  const pending = structuredClone(ds); pending.sources[0].authorization.status = 'pending_approval';
  assert.equal(archetypeProfiles(pending, { cards, legality }, { asOf: '2026-11-30' }).ok, false);   // no profile from an unauthorized source
});
