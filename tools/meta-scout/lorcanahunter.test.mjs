// tools/meta-scout/lorcanahunter.mjs with a SIMULATED API (no network, no credentials): the gate, OAuth with rotation,
// 401/429/5xx, rate limit, pagination and resume, Core filter, duplicates, no personal data, and the batch → ingest.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertAuthorized, oauthTokenProvider, memoryStore, createClient, sync, mapTournament, mapDecklist, redact, MAPPING_CONFIRMED, ApiError } from './lorcanahunter.mjs';
import { ingest } from './ingest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const REAL = read('tools/meta-scout/sources.json');
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json');
const LIST = Array.isArray(cards) ? cards : cards.cards, NAME = new Map(LIST.map((c) => [c.card_id, c.name_en]));
// the registry as it would be AFTER approval — only here, in a test
const GRANTED = { sources: REAL.sources.map((s) => (s.id !== 'lorcanahunter' ? s : { ...s, terms_url: 'https://lorcanahunter.com/terms', terms_checked_at: '2026-12-01', redistribution: 'link_only',
  authorization: { ...s.authorization, status: 'granted', basis: 'api_agreement', granted_at: '2026-12-01', evidence: 'teste sintético', scopes: ['tournaments:read', 'decks:read'], permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' } } })) };
const SECRET = 'segredo-sintetico-123', TOKEN = 'tok-sintetico-abc';

// a fake fetch: routes → handler(url, init) returning { status, body, headers }
function fakeFetch(routes) {
  const calls = [];
  const fn = async (u, init = {}) => {
    const url = new URL(u); calls.push({ url: url.pathname + url.search, init });
    const h = routes.find(([re]) => re.test(url.pathname));
    if (!h) throw new Error('rota inesperada ' + url.pathname);
    const r = await h[1](url, init);
    return { status: r.status ?? 200, ok: (r.status ?? 200) < 300, headers: new Map(Object.entries(r.headers || {})), json: async () => r.body };
  };
  fn.calls = calls; return fn;
}
const noSleep = { sleep: async () => {}, minIntervalMs: 0 };
const tokenRoute = (seq = [{ access_token: TOKEN, expires_in: 3600 }]) => { let i = 0; return [/\/oauth\/token$/, () => ({ body: seq[Math.min(i++, seq.length - 1)] })]; };
const tokens = (fetch, extra = {}) => oauthTokenProvider({ fetch, tokenUrl: 'https://lorcanahunter.com/oauth/token', clientId: 'cid', clientSecret: SECRET, ...extra });

const IDS = ['LOR13-1', 'LOR13-10', 'LOR13-11', 'LOR13-12', 'LOR13-13', 'LOR13-14', 'LOR13-15', 'LOR13-16', 'LOR13-176', 'LOR13-177', 'LOR13-178', 'LOR13-179', 'LOR13-180', 'LOR13-181', 'LOR13-182'];
const T = (id, over = {}) => ({ id, name: `Torneio sintético ${id}`, format: 'Core', start_date: '2026-11-20', type: 'CCQ', country_code: 'FR', player_count: 64, updated_at: '2026-11-21T10:00:00Z', ...over });
const D = (id, rank) => ({ id, rank, wins: 5, losses: 1, draws: 0, player: { name: 'Pessoa Real', id: 'p1' }, archetype: { slug: 'amber-steel' }, cards: IDS.map((cid) => ({ name: NAME.get(cid), quantity: 4 })) });

test('the gate: with the real registry (pending approval) nothing is requested, not even a token', async () => {
  assert.throws(() => assertAuthorized(REAL), /sem autorização efetiva \(status: pending_approval\).*Nenhuma requisição/);
  const f = fakeFetch([tokenRoute()]);
  await assert.rejects(sync({ client: createClient({ fetch: f, tokens: tokens(f), ...noSleep }), registry: REAL }), /pending_approval/);
  assert.equal(f.calls.length, 0);
  const noScope = structuredClone(GRANTED); noScope.sources.find((s) => s.id === 'lorcanahunter').authorization.scopes = ['tournaments:read'];
  assert.throws(() => assertAuthorized(noScope), /escopo decks:read não concedido/);
  assert.equal(MAPPING_CONFIRMED, false);
});

test('OAuth: client credentials, then a rotating refresh token replaces the old one; secrets never in logs or errors', async () => {
  const store = memoryStore(), logs = [];
  const f = fakeFetch([tokenRoute([{ access_token: TOKEN, expires_in: 1, refresh_token: 'r1' }, { access_token: TOKEN + '2', expires_in: 3600, refresh_token: 'r2' }])]);
  let t = 0; const tp = tokens(f, { store, now: () => t, log: (m) => logs.push(m) });
  assert.equal(await tp.get(), TOKEN); assert.equal(store.load(), 'r1');
  assert.match(f.calls[0].init.body, /grant_type=client_credentials/); assert.match(f.calls[0].init.body, /scope=tournaments%3Aread\+decks%3Aread/);
  t = 10_000; assert.equal(await tp.get(), TOKEN + '2');                       // expired → refresh grant
  assert.match(f.calls[1].init.body, /grant_type=refresh_token&refresh_token=r1/); assert.equal(store.load(), 'r2');
  const all = logs.join('\n'); for (const s of [SECRET, TOKEN, 'r1', 'r2']) assert.equal(all.includes(s), false, `vazou ${s}`);
  assert.throws(() => oauthTokenProvider({ fetch: f, tokenUrl: null, clientId: 'x', clientSecret: 'y' }), /credenciais OAuth ausentes/);
  assert.equal(redact({ access_token: TOKEN, x: `Bearer ${TOKEN}` }).includes(TOKEN), false);
});

test('401 renews the token once; 429 waits Retry-After; 5xx backs off; a 4xx stops with a clean error', async () => {
  let n = 0; const waits = [];
  const f = fakeFetch([tokenRoute(), [/\/archetypes$/, () => (++n === 1 ? { status: 401 } : n === 2 ? { status: 429, headers: { 'retry-after': '7' } } : n === 3 ? { status: 503 } : { body: { data: [{ slug: 'amber-steel' }] } })],
    [/\/decks\/x$/, () => ({ status: 403, body: { error: 'forbidden', access_token: TOKEN } })]]);
  const c = createClient({ fetch: f, tokens: tokens(f), sleep: async (ms) => waits.push(ms), minIntervalMs: 0 });
  assert.deepEqual(await c.get('/archetypes'), { data: [{ slug: 'amber-steel' }] });
  assert.equal(f.calls.filter((x) => /oauth/.test(x.url)).length, 2);       // renewed after the 401
  assert.ok(waits.includes(7000)); assert.ok(waits.length >= 2);
  const e = await c.get('/decks/x').catch((x) => x);
  assert.ok(e instanceof ApiError); assert.equal(e.status, 403); assert.equal(e.message.includes(TOKEN), false);
  const always = fakeFetch([tokenRoute(), [/\/archetypes$/, () => ({ status: 429 })]]);
  await assert.rejects(createClient({ fetch: always, tokens: tokens(always), maxRetries: 2, ...noSleep }).get('/archetypes'), /429.*3 tentativas/);
});

test('rate limit: minimum interval between requests, and a pause when the quota is exhausted', async () => {
  let clock = 0; const waits = [];
  const f = fakeFetch([tokenRoute(), [/\/archetypes$/, () => ({ body: [], headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor((clock + 30_000) / 1000)) } })]]);
  const c = createClient({ fetch: f, tokens: tokens(f), minIntervalMs: 1000, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
  await c.get('/archetypes'); await c.get('/archetypes');
  assert.ok(waits.some((w) => w >= 29_000));                                 // quota pause
  assert.ok(f.calls.filter((x) => /archetypes/.test(x.url)).length === 2);
});

test('sync: Core only, pages by cursor, decklists paged, no player data, incomplete lists reported, a batch ingest accepts', async () => {
  const f = fakeFetch([tokenRoute(),
    [/\/tournaments$/, (u) => (u.searchParams.get('cursor') === 'c2' ? { body: { data: [T('t3', { format: 'Infinity' })], meta: { next_cursor: null } } } : { body: { data: [T('t1'), T('t2', { start_date: '2026-11-22' })], meta: { next_cursor: 'c2' } } })],
    [/\/tournaments\/t1\/decklists$/, (u) => (u.searchParams.get('page') === '2' ? { body: { data: [D('d2', 2)], meta: { current_page: 2, last_page: 2 } } } : { body: { data: [D('d1', 1)], meta: { current_page: 1, last_page: 2 } } })],
    [/\/tournaments\/t2\/decklists$/, () => ({ body: { data: [D('d3', 1), { id: 'd4', rank: 2, cards: [] }] } })]]);
  const r = await sync({ client: createClient({ fetch: f, tokens: tokens(f), ...noSleep }), registry: GRANTED });
  assert.equal(r.complete, true); assert.equal(r.report.tournaments, 2); assert.equal(r.report.skipped_not_core, 1); assert.equal(r.report.lists, 3);
  assert.match(r.report.incomplete.join(), /t2: 1 lista\(s\) sem cartas/);
  assert.deepEqual(Object.keys(r.state.done).sort(), ['t1', 't2']); assert.equal(r.state.cursor, null);
  const s = JSON.stringify(r.batch); assert.equal(s.includes('Pessoa Real'), false); assert.equal(s.includes('"p1"'), false);
  assert.equal(r.batch.decklists[0].provider_archetype, 'amber-steel'); assert.equal(r.batch.events[0].kind, 'store_championship');
  const g = ingest(r.batch, { cards, legality, registry: GRANTED, generatedAt: '2026-11-30T12:00:00Z' });
  assert.equal(g.ok, true, [...g.problems, ...g.report.errors].join('\n'));
  assert.equal(g.dataset.decklists.length, 3); assert.ok(g.dataset.decklists.every((d) => d.player === null && d.source_id === 'lorcanahunter'));
});

test('resume: an interrupted sync continues from the saved cursor and never imports a tournament twice', async () => {
  const route = [/\/tournaments$/, (u) => (u.searchParams.get('cursor') === 'c2' ? { body: { data: [T('t2')], meta: {} } } : { body: { data: [T('t1')], meta: { next_cursor: 'c2' } } })];
  const lists = [/\/decklists$/, () => ({ body: { data: [D('dx', 1)] } })];
  const f = fakeFetch([tokenRoute(), route, lists]);
  const client = createClient({ fetch: f, tokens: tokens(f), ...noSleep });
  const a = await sync({ client, registry: GRANTED, maxTournaments: 1 });
  assert.equal(a.complete, false); assert.deepEqual(Object.keys(a.state.done), ['t1']);
  const b = await sync({ client, registry: GRANTED, state: JSON.parse(JSON.stringify(a.state)) });
  assert.equal(b.complete, true); assert.deepEqual(b.batch.events.map((e) => e.source_ref), ['t2']);
  const c = await sync({ client, registry: GRANTED, state: b.state });        // nothing new
  assert.equal(c.batch.events.length, 0); assert.equal(c.report.skipped_seen, 2);
  const d = await sync({ client, registry: GRANTED, state: { ...b.state, done: { ...b.state.done, t1: '2026-11-01' } } });   // t1 updated since
  assert.deepEqual(d.batch.events.map((e) => e.source_ref), ['t1']);
});

test('mapping: placement, record and cards; the provider archetype is kept apart from ours', () => {
  const ev = mapTournament(T('t9', { url: 'https://lorcanahunter.com/t/t9' }));
  assert.deepEqual([ev.event_id, ev.format, ev.date, ev.players, ev.region, ev.source_url], ['lh-t9', 'core', '2026-11-20', 64, 'FR', 'https://lorcanahunter.com/t/t9']);
  const d = mapDecklist(D('d9', 3), ev);
  assert.deepEqual([d.list_id, d.placement, d.record, d.archetype, d.provider_archetype], ['lh-d9', 3, '5-1-0', null, 'amber-steel']);
  assert.equal('player' in d, false); assert.equal(d.cards.length, 15);
});
