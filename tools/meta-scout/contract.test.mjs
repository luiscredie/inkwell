// tools/meta-scout/contract.mjs against the real catalogue and legality (site/data), with small datasets built here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validate, canonical, legalityOn, MIN } from './contract.mjs';
import { manifestEntry } from './contract-cli.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cards = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/cards.json'), 'utf8'));
const legality = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/legality.json'), 'utf8'));
const CTX = { cards, legality };

// Amber/Steel from Set 13 (legal in Core since 2026-10-23): 15 cards × 4 = 60
const AMBER = Array.from({ length: 8 }, (_, i) => `LOR13-${[1, 10, 11, 12, 13, 14, 15, 16][i]}`), STEEL = Array.from({ length: 7 }, (_, i) => `LOR13-${176 + i}`);
const LIST = () => [...AMBER, ...STEEL].map((card_id) => ({ card_id, count: 4 }));
const AUTH = (over = {}) => ({ status: 'granted', basis: 'api_agreement', granted_at: '2026-11-28', evidence: { type: 'api_approval', ref: 'https://example.org/aprovacao', date: '2026-11-28' }, scopes: ['tournaments:read'], permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' }, ...over });
const SRC = (over = {}) => ({ id: 'org', name: 'Organizador X', url: 'https://example.org/results', kind: 'tournament_results', terms_url: 'https://example.org/terms', terms_checked_at: '2026-11-28', redistribution: 'link_only', authorization: AUTH(), ...over });
const EVENT = (i, over = {}) => ({ event_id: `ev${i}`, name: `Store Championship ${i}`, date: `2026-11-${String(10 + i).padStart(2, '0')}`, format: 'core', kind: 'store_championship', region: 'BR-SP', players: 32, source_id: 'org', source_url: `https://example.org/results/${i}`, ...over });
const DECK = (i, ev, over = {}) => ({ list_id: `l${i}`, event_id: ev, placement: (i % 8) + 1, record: { w: 4, l: 1, d: 0 }, player: null, archetype: { id: 'amber-steel', method: 'manual' }, cards: LIST(), source_id: 'org', source_url: `https://example.org/lists/${i}`, ...over });
const DS = (over = {}) => ({ schema_version: 2, generated_at: '2026-11-28T12:00:00Z', format: 'core', sources: [SRC()], events: [EVENT(1)], decklists: [DECK(1, 'ev1')], ...over });

test('a valid tournament dataset: derived share with its denominator, no tier and no win rate below the minimum', () => {
  const r = validate(DS(), CTX);
  assert.equal(r.ok, true, r.errors.join('\n'));
  const a = r.derived.archetypes[0];
  assert.deepEqual(a.share, { numerator: 1, denominator: 1 });
  assert.equal(a.tier_eligible, false); assert.match(a.tier_reason, /amostra insuficiente: 1\/12 listas, 1\/3 eventos/);
  assert.equal(a.win_rate, null); assert.match(a.win_rate_reason, /5\/100 partidas/);
  assert.deepEqual(r.derived.window, { from: '2026-11-11', to: '2026-11-11' });
});

test('tier and win rate only above the minimum sample, computed from records', () => {
  const events = [1, 2, 3, 4].map((i) => EVENT(i)), decks = [];
  for (let i = 0; i < 24; i++) decks.push(DECK(i, `ev${(i % 4) + 1}`, { record: { w: 3, l: 2, d: 0 } }));
  const r = validate(DS({ events, decklists: decks }), CTX);
  assert.equal(r.ok, true, r.errors.join('\n'));
  const a = r.derived.archetypes[0];
  assert.equal(a.lists, 24); assert.equal(a.events, 4); assert.equal(a.tier_eligible, true);
  assert.equal(a.win_rate_basis.matches, 120); assert.equal(a.win_rate, 0.6); assert.equal(a.win_rate_reason, null);
  assert.ok(MIN.tierLists <= 24 && MIN.winRateMatches <= 120);
});

test('tier, share or win rate typed by hand are refused: they are derived', () => {
  const r = validate(DS({ decklists: [DECK(1, 'ev1', { win_rate: 0.7 })], archetypes: [{ id: 'amber-steel', tier: 1 }] }), CTX);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /win_rate: .*calculados/.test(e)));
  assert.ok(r.errors.some((e) => /tier: .*calculados/.test(e)));
});

test('only Core; other formats, and events or sources without what makes them evidence, are refused', () => {
  assert.match(validate(DS({ format: 'infinity' }), CTX).errors.join(), /só para Core/);
  assert.match(validate(DS({ events: [EVENT(1, { format: 'infinity' })] }), CTX).errors.join(), /não é Core/);
  assert.match(validate(DS({ sources: [SRC({ terms_checked_at: null })] }), CTX).errors.join(), /termos de uso conferidos/);
  assert.match(validate(DS({ sources: [SRC({ kind: 'community' })] }), CTX).errors.join(), /não "community"/);
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1', { placement: null, record: null })] }), CTX).errors.join(), /não é evidência de torneio/);
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1', { placement: 40 })] }), CTX).errors.join(), /maior que o número de jogadores/);
  assert.match(validate(DS({ events: [EVENT(1, { date: '2026-12-25' })] }), CTX).errors.join(), /depois de generated_at/);
});

test('cards: catalogue, 60, copy limit per canonical card, two inks', () => {
  const short = LIST().slice(0, 14);
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1', { cards: short })] }), CTX).errors.join(), /56 cartas; o mínimo é 60/);
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1', { cards: [...LIST(), { card_id: 'NOPE-1', count: 1 }] })] }), CTX).errors.join(), /fora do catálogo/);
  const five = LIST(); five[0] = { ...five[0], count: 5 };
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1', { cards: five })] }), CTX).errors.join(), /5 cópias de/);
  const three = LIST(); three[14] = { card_id: 'LOR13-109', count: 4 };   // Ruby
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1', { cards: three })] }), CTX).errors.join(), /3 tintas/);
});

test('legality on the event date: a rotated card is refused; a date no legality version covers cannot be checked', () => {
  const rotated = LIST(); rotated[0] = { card_id: 'LOR7-1', count: 4 };   // Rhino - Motivational Speaker: only Set 7
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1', { cards: rotated })] }), CTX).errors.join(), /não é legal em Core em 2026-11-11/);
  const early = validate(DS({ events: [EVENT(1, { date: '2026-09-01' })] }), CTX);
  assert.equal(early.ok, false); assert.match(early.errors.join(), /legalidade não verificável em 2026-09-01/);
  // with the earlier version supplied in the dataset, the same date can be checked (and Set 13 was legal then too)
  const v = { effective_from: '2026-08-01', effective_until: '2026-10-22', legal_sets: ['LOR9', 'LOR10', 'LOR11', 'LOR12', 'LOR13', 'Q2', 'DLPC2'], minimum_deck_size: 60, default_copy_limit: 4, maximum_ink_colors: 2 };
  assert.equal(validate(DS({ events: [EVENT(1, { date: '2026-09-01' })], legality_versions: [v] }), CTX).ok, true);
  assert.equal(legalityOn('2026-11-11', legality).source, 'site/data/legality.json');
});

test('duplicates: ids, the same list twice in an event, a repeated placement', () => {
  assert.match(validate(DS({ decklists: [DECK(1, 'ev1'), DECK(1, 'ev1')] }), CTX).errors.join(), /list_id ausente ou repetido/);
  const r = validate(DS({ decklists: [DECK(1, 'ev1'), DECK(2, 'ev1', { placement: 2 })] }), CTX);
  assert.equal(r.ok, true); assert.ok(r.warnings.some((w) => /lista idêntica/.test(w)));
  const p = validate(DS({ decklists: [DECK(1, 'ev1'), DECK(9, 'ev1')] }), CTX);   // both placement 2
  assert.ok(p.warnings.some((w) => /colocação 2 repetida/.test(w)));
});

test('a source whose redistribution is unknown: valid, but not publishable', () => {
  const r = validate(DS({ sources: [SRC({ redistribution: 'unknown' })] }), CTX);
  assert.equal(r.ok, true); assert.equal(r.derived.archetypes[0].publishable, false);
  assert.ok(r.warnings.some((w) => /não podem ir para o site/.test(w)));
});

test('canonical identity: printings of the same card count together', () => {
  assert.equal(canonical('Mickey Mouse - Friendly Face (Alternate Art)'), canonical('Mickey Mouse - Friendly Face'));
  assert.equal(canonical('Let It Go (Disney Lorcana Challenge)'), 'let it go');
});

test('the current community seed (site/data/meta-decks.json, schema 1) is not tournament evidence', () => {
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/meta-decks.json'), 'utf8'));
  const r = validate(seed, CTX);
  assert.equal(r.ok, false); assert.match(r.errors.join(), /schema_version deve ser 2/);
});

test('CLI: report with the manifest entry; exit 1 when invalid', () => {
  const dir = fs.mkdtempSync(path.join(fs.mkdtempSync('/tmp/ms-'), 'x')), f = path.join(dir, 'ds.json');
  fs.writeFileSync(f, JSON.stringify(DS()));
  const out = JSON.parse(execFileSync('node', [path.join(ROOT, 'tools/meta-scout/contract-cli.mjs'), f], { encoding: 'utf8' }));
  assert.equal(out.ok, true); assert.deepEqual(out.manifest, manifestEntry(fs.readFileSync(f)));
  fs.writeFileSync(f, JSON.stringify(DS({ format: 'infinity' })));
  assert.throws(() => execFileSync('node', [path.join(ROOT, 'tools/meta-scout/contract-cli.mjs'), f], { stdio: 'pipe' }));
});

test('a dual-ink card written "Amber-Ruby" counts as its two inks, not as a third', () => {
  const ids = ['LOR7-22', ...["LOR7-121", "LOR7-122", "LOR7-123", "LOR7-125", "LOR7-127", "LOR7-128", "LOR7-129", "LOR7-130", "LOR7-131", "LOR7-134", "LOR7-135", "LOR7-138", "LOR7-139", "LOR7-14"]];
  const v2025 = { effective_from: '2025-03-07', effective_until: '2025-08-28', minimum_deck_size: 60, maximum_ink_colors: 2, default_copy_limit: 4, legal_sets: ['LOR1', 'LOR2', 'LOR3', 'LOR4', 'LOR5', 'LOR6', 'LOR7'] };
  const r = validate(DS({ events: [EVENT(1, { date: '2025-05-10' })], decklists: [DECK(1, 'ev1', { archetype: { id: 'amber-ruby', method: 'manual' }, cards: ids.map((card_id) => ({ card_id, count: 4 })) })], legality_versions: [v2025] }), CTX);
  assert.equal(r.errors.some((e) => /tintas/.test(e)), false, r.errors.join('\n'));
});

test('reading the terms is not permission: without an effective authorization the source is refused', () => {
  for (const [a, re] of [[undefined, /autorização da fonte ausente/], [AUTH({ status: 'pending_approval' }), /sem autorização efetiva \(status: pending_approval\)/],
    [AUTH({ status: 'not_authorized' }), /sem autorização efetiva/], [AUTH({ granted_at: null }), /granted_at/], [AUTH({ evidence: '' }), /evidence/],
    [AUTH({ permits: { store: false } }), /não permite armazenar/]]) {
    const r = validate(DS({ sources: [SRC({ authorization: a })] }), CTX);
    assert.equal(r.ok, false); assert.match(r.errors.join(), re);
  }
  assert.match(validate(DS({ sources: [SRC({ authorization: AUTH({ permits: { store: true, derived_stats: null } }) })] }), CTX).errors.join(), /explicitamente.*derived_stats/);
  const noStats = validate(DS({ sources: [SRC({ authorization: AUTH({ permits: { store: true, derived_stats: false } }) })] }), CTX);
  assert.equal(noStats.ok, true); assert.match(noStats.warnings.join(), /não publicar/);
  assert.equal(noStats.derived.archetypes[0].publishable, false);
});

test('enough lists but concentrated in one event: no tier', () => {
  const events = [1, 2, 3].map((i) => EVENT(i)), decks = [];
  for (let i = 0; i < 14; i++) decks.push(DECK(i, i < 10 ? 'ev1' : `ev${(i % 2) + 2}`));
  const a = validate(DS({ events, decklists: decks }), CTX).derived.archetypes[0];
  assert.equal(a.lists, 14); assert.equal(a.events, 3); assert.equal(a.tier_eligible, false);
  assert.match(a.tier_reason, /concentrada em um evento: 71%/);
});

test('a written permission or organizer licence without a public terms page: accepted with a verifiable kept document', () => {
  const doc = { type: 'signed_document', ref: 'permissão assinada do organizador X (arquivo do titular)', date: '2026-11-29', sha256: 'b'.repeat(64) };
  const priv = (ev, over = {}) => SRC({ terms_url: null, terms_checked_at: null, authorization: AUTH({ basis: 'written_permission', evidence: ev, ...over }) });
  const ok = validate(DS({ sources: [priv(doc)] }), CTX);
  assert.equal(ok.ok, true, ok.errors.join('\n'));
  assert.match(validate(DS({ sources: [priv({ ...doc, sha256: undefined })] }), CTX).errors.join(), /evidence.sha256/);
  assert.match(validate(DS({ sources: [priv({ ...doc, date: 'ontem' })] }), CTX).errors.join(), /evidence verificável/);
  assert.match(validate(DS({ sources: [priv(doc, { permits: { store: false, derived_stats: true } })] }), CTX).errors.join(), /não permite armazenar/);
  // a public basis still needs its terms and an address as evidence
  assert.match(validate(DS({ sources: [SRC({ terms_url: null })] }), CTX).errors.join(), /termos de uso conferidos/);
  assert.match(validate(DS({ sources: [SRC({ authorization: AUTH({ evidence: { type: 'email', ref: 'um e-mail', date: '2026-11-28' } }) })] }), CTX).errors.join(), /evidence.ref deve ser o endereço/);
  // without terms and not granted: still refused (pending is not permission)
  assert.equal(validate(DS({ sources: [priv(doc, { status: 'pending_approval' })] }), CTX).ok, false);
});
