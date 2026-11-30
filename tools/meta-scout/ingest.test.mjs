// tools/meta-scout/ingest.mjs: a local batch -> schema 2 dataset, with the real catalogue and legality (site/data).
// The batches here are SYNTHETIC (example.org URLs, invented events): they test the pipeline, they are not meta data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ingest, parseListText, parseRecord, parsePlacement, resolver, archetypeOf, inksOf, safeOut } from './ingest.mjs';
import { validate } from './contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json'), REAL = read('tools/meta-scout/sources.json');
const LIST = Array.isArray(cards) ? cards : cards.cards;
const BY = new Map(LIST.map((c) => [c.card_id, c]));
// a SYNTHETIC source with an effective authorization, only for these tests: the pipeline is provider-neutral
const ORG = { id: 'org-teste', name: 'Organizador sintético', url: 'https://example.org/', kind: 'tournament_results', terms_url: 'https://example.org/terms',
  terms_checked_at: '2026-11-30', redistribution: 'link_only', authorization: { status: 'granted', basis: 'organizer_license', granted_at: '2026-11-30',
    evidence: { type: 'license', ref: 'licença sintética guardada fora do repositório', date: '2026-11-28', sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' } }, notes: 'sintético' };
const GRANTED = { sources: [ORG] };
const IDS = ['LOR13-1', 'LOR13-10', 'LOR13-11', 'LOR13-12', 'LOR13-13', 'LOR13-14', 'LOR13-15', 'LOR13-16', 'LOR13-176', 'LOR13-177', 'LOR13-178', 'LOR13-179', 'LOR13-180', 'LOR13-181', 'LOR13-182'];
const TEXT = IDS.map((id) => `4 ${BY.get(id).name_en}`).join('\n');
const EV = (i) => ({ event_id: `ev${i}`, name: `Teste sintético ${i}`, date: `2026-11-${10 + i}`, kind: 'store_championship', region: 'BR-SP', players: 32, source_id: 'org-teste', source_url: `https://example.org/t/${i}` });
const DK = (i, ev, over = {}) => ({ list_id: `l${i}`, event_id: ev, placement: 'Top8', record: '4-1-0', player: 'Alguém', list_text: TEXT, source_id: 'org-teste', source_url: `https://example.org/d/${i}`, ...over });
const CTX = (registry = GRANTED) => ({ cards, legality, registry, generatedAt: '2026-11-30T12:00:00Z' });

test('text, record and placement parsing', () => {
  assert.deepEqual(parseListText('4 Woody - Helping a Friend\n3x Stitch\n\n# comment\nlixo').lines, [{ count: 4, name: 'Woody - Helping a Friend' }, { count: 3, name: 'Stitch' }]);
  assert.deepEqual(parseListText('lixo').bad, ['lixo']);
  assert.deepEqual(parseRecord('5-1-0'), { w: 5, l: 1, d: 0 }); assert.deepEqual(parseRecord('3-2'), { w: 3, l: 2, d: 0 });
  assert.equal(parseRecord(''), null); assert.equal(parseRecord('cinco'), undefined);
  assert.equal(parsePlacement('1st'), 1); assert.equal(parsePlacement('Top 32'), 32); assert.equal(parsePlacement(3), 3); assert.equal(parsePlacement('?'), undefined);
});

test('names resolve to the printing legal on the event date; dual-ink colours split on "-" too', () => {
  const r = resolver(cards, legality);
  assert.equal(r(BY.get('LOR13-1').name_en, '2026-11-20').card_id, 'LOR13-1');
  assert.equal(r('Carta Que Não Existe', '2026-11-20'), null);
  assert.deepEqual(inksOf({ ink_color: 'Amber-Ruby' }), ['Amber', 'Ruby']);
  assert.deepEqual(inksOf({ ink_color: 'Amber, Steel' }), ['Amber', 'Steel']);
  assert.deepEqual(archetypeOf([BY.get('LOR13-176'), BY.get('LOR13-1')]), { id: 'amber-steel', method: 'rules' });
  assert.deepEqual(archetypeOf([], 'dogs'), { id: 'dogs', method: 'manual' });
});

test('a batch from an authorized source: a valid dataset, no player names, provenance kept, derived numbers with denominators', () => {
  const r = ingest({ events: [{ ...EV(1), source_ref: 'T-1' }], decklists: [DK(1, 'ev1', { source_ref: 'D-1' })] }, CTX());
  assert.equal(r.ok, true, [...r.problems, ...r.report.errors].join('\n'));
  const d = r.dataset.decklists[0];
  assert.equal(d.player, null);                                  // never kept, even when the batch has one
  assert.equal(d.placement, 8); assert.deepEqual(d.record, { w: 4, l: 1, d: 0 });
  assert.equal(d.cards.reduce((a, c) => a + c.count, 0), 60);
  assert.deepEqual(d.archetype, { id: 'amber-steel', method: 'rules' });
  assert.equal(d.source_ref, 'D-1'); assert.equal(r.dataset.events[0].source_ref, 'T-1');
  assert.deepEqual(r.report.derived.archetypes[0].share, { numerator: 1, denominator: 1 });
  assert.equal(r.report.derived.archetypes[0].tier_eligible, false);
  assert.equal('notes' in r.dataset.sources[0], false);
  assert.equal(validate(r.dataset, { cards, legality }).ok, true);   // the output stands on its own
});

test('structured cards from an API (card_id or name) are accepted like text', () => {
  const structured = IDS.map((id, i) => (i % 2 ? { card_id: id, count: 4 } : { name: BY.get(id).name_en, count: 4 }));
  const r = ingest({ events: [EV(1)], decklists: [DK(1, 'ev1', { list_text: undefined, cards: structured })] }, CTX());
  assert.equal(r.ok, true, [...r.problems, ...r.report.errors].join('\n'));
  assert.equal(r.dataset.decklists[0].cards.length, 15);
});

test('duplicates in a batch: kept once, reported', () => {
  const r = ingest({ events: [EV(1), EV(1)], decklists: [DK(1, 'ev1'), DK(1, 'ev1')] }, CTX());
  assert.equal(r.dataset.events.length, 1); assert.equal(r.dataset.decklists.length, 1);
  assert.match(r.problems.join('\n'), /evento ev1: repetido/); assert.match(r.problems.join('\n'), /lista l1: repetida/);
});

test('the real registry: Lorcanahunter pending approval, InkDecks not authorized (terms read is not permission)', () => {
  const lh = REAL.sources.find((x) => x.id === 'lorcanahunter'), ik = REAL.sources.find((x) => x.id === 'inkdecks');
  assert.equal(lh.authorization.status, 'pending_approval'); assert.deepEqual(lh.authorization.requested_scopes, ['tournaments:read', 'decks:read']);
  assert.equal(lh.authorization.requested_at, '2026-11-30'); assert.equal(lh.authorization.permits.store, null);
  assert.equal(ik.authorization.status, 'not_authorized'); assert.equal(ik.terms_checked_at, '2026-11-30'); assert.equal(ik.authorization.permits.store, false);
  for (const sid of ['lorcanahunter', 'inkdecks']) {
    const r = ingest({ events: [{ ...EV(1), source_id: sid }], decklists: [DK(1, 'ev1', { source_id: sid })] }, CTX(REAL));
    assert.equal(r.ok, false);
    assert.match(r.problems.join(), new RegExp(`fonte "${sid}" recusada: fonte sem autorização efetiva`));
    assert.equal(r.dataset.decklists.length, 0); assert.equal(r.dataset.events.length, 0);   // nothing from it enters
  }
});

test('problems are reported, not guessed: unknown source, unknown card, bad line, bad record, missing event', () => {
  const r = ingest({ events: [EV(1), { ...EV(2), source_id: 'outra' }], decklists: [
    DK(1, 'ev1', { list_text: TEXT + '\n1 Carta Inventada - Teste\nlinha estranha', record: 'x' }),
    DK(2, 'ev9'), DK(3, 'ev1', { source_id: 'outra' }),
  ] }, CTX());
  assert.equal(r.ok, false);
  const p = r.problems.join('\n');
  for (const re of [/fonte "outra" não está registrada/, /não encontrada no catálogo: "Carta Inventada - Teste"/, /linha não reconhecida: "linha estranha"/, /campanha "x" não reconhecida/, /evento ev9 ausente/]) assert.match(p, re);
});

test('the pipeline never writes under site/', () => {
  assert.throws(() => safeOut(path.join(ROOT, 'site/data/meta-decks.json')), /não pode ficar em site/);
  assert.ok(safeOut(path.join(ROOT, 'build/meta-scout/dataset.json')).endsWith(path.join('build', 'meta-scout', 'dataset.json')));
});
