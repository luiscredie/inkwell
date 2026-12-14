// tools/meta-scout/lorcanahunter.mjs against a SIMULATED API and token server (no network, no real credentials).
// Fixtures follow what the owner confirmed from the official reference: POST /api/oauth/token with rotating refresh
// tokens (a reused one revokes everything), page + limit (max 100), filters eventType/country/format/dateFrom/dateTo.
// Response field names are not confirmed yet (MAPPING_CONFIRMED = false).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commitSync, assertAuthorized, oauthTokenProvider, memoryStore, fileTokenStore, createClient, sync, mapTournament, mapDecklist, listProblem, redact, MAPPING_CONFIRMED, MAX_ATTEMPTS, TOKEN_URL, ApiError } from './lorcanahunter.mjs';
import { ingest } from './ingest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const REAL = read('tools/meta-scout/sources.json');
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json');
const LIST = Array.isArray(cards) ? cards : cards.cards, NAME = new Map(LIST.map((c) => [c.card_id, c.name_en]));
// the registry as it would be AFTER approval — only here, in a test
const GRANTED = { sources: REAL.sources.map((s) => (s.id !== 'lorcanahunter' ? s : { ...s, terms_url: 'https://lorcanahunter.com/terms', terms_checked_at: '2026-12-01', redistribution: 'link_only',
  authorization: { ...s.authorization, status: 'granted', basis: 'api_agreement', granted_at: '2026-12-01', evidence: { type: 'api_approval', ref: 'https://example.org/aprovacao', date: '2026-12-01' }, scopes: ['tournaments:read', 'decks:read'], permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' } } })) };
const SECRET = 'segredo-sintetico-123';

// ---- a simulated token server with strict rotation: a refresh token works once; a reused one revokes everything
function tokenServer({ fail = [] } = {}) {
  const srv = { issued: 0, valid: new Set(), used: new Set(), revokedAll: false, requests: [], auth: [], fail: [...fail] };
  srv.handle = async (init) => {
    const body = new URLSearchParams(init.body); srv.requests.push(Object.fromEntries(body)); srv.auth.push(init.headers?.authorization);
    const f = srv.fail.shift(); if (f === 'network') throw new Error('socket hang up'); if (typeof f === 'number') return { status: f, body: { error: 'x' } };
    if (body.get('grant_type') === 'refresh_token') {
      const r = body.get('refresh_token');
      if (srv.used.has(r)) { srv.revokedAll = true; srv.valid.clear(); return { status: 400, body: { error: 'invalid_grant' } }; }
      if (!srv.valid.has(r) || srv.revokedAll) return { status: 400, body: { error: 'invalid_grant' } };
      srv.valid.delete(r); srv.used.add(r);
    }
    const n = ++srv.issued, rt = `r${n}`; srv.valid.add(rt);
    return { body: { access_token: `a${n}`, token_type: 'Bearer', expires_in: 86_400, refresh_token: rt, refresh_expires_in: 7_776_000 } };
  };
  return srv;
}
// a fake fetch: the token server plus API routes → handler(url) returning { status, body, headers }
function fakeFetch(routes = [], srv = tokenServer(), events = []) {
  const calls = [];
  const fn = async (u, init = {}) => {
    const url = new URL(u); calls.push(url.pathname + url.search);
    let r;
    if (u === TOKEN_URL) { events.push('token'); r = await srv.handle(init); }
    else {
      events.push('api');
      const h = routes.find(([re]) => re.test(url.pathname)); if (!h) throw new Error('rota inesperada ' + url.pathname);
      r = await h[1](url, init);
    }
    return { status: r.status ?? 200, ok: (r.status ?? 200) < 300, headers: new Map(Object.entries(r.headers || {})), json: async () => r.body };
  };
  fn.calls = calls; fn.srv = srv; return fn;
}
const tokens = (fetch, extra = {}) => oauthTokenProvider({ fetch, clientId: 'cid', clientSecret: SECRET, sleep: async () => {}, ...extra });
const noSleep = { sleep: async () => {}, minIntervalMs: 0 };
const IDS = ['LOR13-1', 'LOR13-10', 'LOR13-11', 'LOR13-12', 'LOR13-13', 'LOR13-14', 'LOR13-15', 'LOR13-16', 'LOR13-176', 'LOR13-177', 'LOR13-178', 'LOR13-179', 'LOR13-180', 'LOR13-181', 'LOR13-182'];
const T = (id, over = {}) => ({ id, name: `Torneio sintético ${id}`, format: 'Core', startDate: '2026-11-20', eventType: 'CCQ', country: 'FR', playerCount: 64, ...over });
const D = (id, rank, over = {}) => ({ id, rank, wins: 5, losses: 1, draws: 0, player: { name: 'Pessoa Real', id: 'p1' }, archetype: { slug: 'amber-steel' }, cards: IDS.map((cid) => ({ name: NAME.get(cid), quantity: 4 })), ...over });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lh-token-'));

// ---------------- gate ----------------
test('the gate: with the real registry (pending approval) nothing is requested, not even a token', async () => {
  assert.throws(() => assertAuthorized(REAL), /sem autorização efetiva \(status: pending_approval\).*Nenhuma requisição/);
  const f = fakeFetch();
  await assert.rejects(sync({ client: createClient({ fetch: f, tokens: tokens(f), ...noSleep }), registry: REAL }), /pending_approval/);
  assert.equal(f.calls.length, 0);
  const noScope = structuredClone(GRANTED); noScope.sources.find((s) => s.id === 'lorcanahunter').authorization.scopes = ['tournaments:read'];
  assert.throws(() => assertAuthorized(noScope), /escopo decks:read não concedido/);
  assert.equal(MAPPING_CONFIRMED, false); assert.equal(TOKEN_URL, 'https://lorcanahunter.com/api/oauth/token');
});

// ---------------- OAuth ----------------
const clock = (t0 = 0) => { const c = { t: t0 }; c.now = () => c.t; c.sleep = async (ms) => { c.t += ms; }; return c; };

test('client_credentials with HTTP Basic; single-flight; the refresh token is stored with its 90-day expiry', async () => {
  const c = clock(), f = fakeFetch(), store = memoryStore(), tp = tokens(f, { store, now: c.now, sleep: c.sleep });
  const got = await Promise.all(Array.from({ length: 8 }, () => tp.get()));
  assert.deepEqual(new Set(got), new Set(['a1'])); assert.equal(f.srv.requests.length, 1);
  assert.equal(f.srv.requests[0].grant_type, 'client_credentials'); assert.equal(f.srv.requests[0].scope, 'tournaments:read decks:read');
  assert.equal(f.srv.auth[0], 'Basic ' + Buffer.from(`cid:${SECRET}`).toString('base64'));
  assert.equal(store.load().refresh_token, 'r1'); assert.equal(store.load().refresh_expires_at, 7_776_000_000);
});

test('early renewal: with 24 h tokens, renewal starts when 10% (2 h 24 min) is left, by refresh token, saved before use', async () => {
  const events = [], c = clock(), base = memoryStore(), store = { ...base, save: (n, v) => { events.push(n.in_flight_since ? 'mark' : 'save'); return base.save(n, v); } };
  const f = fakeFetch([[/\/archetypes$/, () => ({ body: [] })]], tokenServer(), events);
  const tp = tokens(f, { store, now: c.now, sleep: c.sleep }), cl = createClient({ fetch: f, tokens: tp, sleep: c.sleep, now: c.now, minIntervalMs: 0 });
  await cl.get('/archetypes');
  assert.deepEqual(events, ['token', 'save', 'api']);
  c.t = (86_400 - 8_700) * 1000; await cl.get('/archetypes');               // 2 h 25 min left: no renewal yet
  assert.equal(f.srv.requests.length, 1);
  c.t = (86_400 - 8_600) * 1000; await cl.get('/archetypes');               // 2 h 23 min left: renew
  assert.deepEqual(f.srv.requests.map((r) => r.grant_type), ['client_credentials', 'refresh_token']);
  assert.equal(f.srv.requests[1].refresh_token, 'r1');
  assert.deepEqual(events.slice(4), ['mark', 'token', 'save', 'api']);       // marked, then the rotated token saved before use
  assert.equal(store.load().refresh_token, 'r2'); assert.equal(store.load().in_flight_since, null);
  assert.equal(f.srv.revokedAll, false);
});

test('an expired refresh token (after 90 days) or one marked in flight is never sent: client_credentials instead', async () => {
  for (const seed of [{ refresh_token: 'r0', refresh_expires_at: 1000 }, { refresh_token: 'r0', refresh_expires_at: Infinity, in_flight_since: '2026-11-30T10:00:00Z' }]) {
    const c = clock(5000), srv = tokenServer(); srv.valid.add('r0');
    const f = fakeFetch([], srv), store = memoryStore(seed), logs = [];
    await tokens(f, { store, now: c.now, sleep: c.sleep, log: (m) => logs.push(m) }).get();
    assert.deepEqual(srv.requests.map((r) => r.grant_type), ['client_credentials']);
    assert.equal(srv.requests.some((r) => r.refresh_token === 'r0'), false);
    assert.match(logs.join(), /expirado|incerto/); assert.equal(store.load().refresh_token, 'r1');
  }
});

test('uncertain or refused refresh: the old token is discarded, never resent, and client_credentials takes over', async () => {
  for (const fail of ['network', 400, 429, 503]) {
    const c = clock(), srv = tokenServer({ fail: [fail] }); srv.valid.add('r0');
    const f = fakeFetch([], srv), store = memoryStore({ refresh_token: 'r0' });
    const tp = tokens(f, { store, now: c.now, sleep: c.sleep });
    assert.equal(await tp.get(), 'a1', String(fail));
    assert.deepEqual(srv.requests.map((r) => r.grant_type), ['refresh_token', 'client_credentials']);
    assert.equal(srv.requests.filter((r) => r.refresh_token === 'r0').length, 1);
    assert.equal(store.load().refresh_token, 'r1'); assert.equal(srv.revokedAll, false);
  }
});

test('refresh refused and client_credentials also failing: the old token is still never available again', async () => {
  const c = clock(), srv = tokenServer({ fail: [503, 500] }); srv.valid.add('r0');
  const f = fakeFetch([], srv), store = memoryStore({ refresh_token: 'r0' });
  await assert.rejects(tokens(f, { store, now: c.now, sleep: c.sleep }).get(), /HTTP 500/);
  const s = store.load(); assert.ok(s.refresh_token == null || s.in_flight_since, JSON.stringify(s));
  await tokens(f, { store, now: c.now, sleep: c.sleep }).get();              // next run
  assert.equal(srv.requests.filter((r) => r.refresh_token === 'r0').length, 1); assert.equal(srv.revokedAll, false);
});

test('a rotated token that cannot be saved: this process stops before using it; the next run does not resend the old one', async () => {
  const events = [], c = clock(), base = memoryStore({ refresh_token: 'r0' });
  const store = { ...base, save: (n, v) => { if (n.refresh_token === 'r1') throw new Error('disco cheio'); return base.save(n, v); } };
  const srv = tokenServer(); srv.valid.add('r0');
  const f = fakeFetch([[/\/archetypes$/, () => ({ body: [] })]], srv, events);
  const cl = createClient({ fetch: f, tokens: tokens(f, { store, now: c.now, sleep: c.sleep }), sleep: c.sleep, now: c.now, minIntervalMs: 0 });
  await assert.rejects(cl.get('/archetypes'), /não pôde ser salvo/);
  assert.deepEqual(events, ['token']);                                       // no API request
  await assert.rejects(cl.get('/archetypes'), /bloqueada neste processo/);
  assert.ok(base.load().in_flight_since);                                    // the write-ahead mark survived
  await tokens(f, { store: base, now: c.now, sleep: c.sleep }).get();        // next run
  assert.equal(srv.requests.filter((r) => r.refresh_token === 'r0').length, 1); assert.equal(srv.revokedAll, false);
  assert.equal(srv.requests.at(-1).grant_type, 'client_credentials');
});

test('if the write-ahead mark cannot be saved, the refresh token is not sent', async () => {
  const srv = tokenServer(); srv.valid.add('r0');
  const base = memoryStore({ refresh_token: 'r0' }), store = { ...base, save: () => { throw new Error('somente leitura'); } };
  const f = fakeFetch([], srv), tp = tokens(f, { store });
  await assert.rejects(tp.get(), /não foi possível marcar/);
  assert.equal(srv.requests.length, 0);
  await assert.rejects(tp.get(), /bloqueada neste processo/);
});

test('two processes sharing the file store: the second re-reads under the lock and never sends a used token', async () => {
  const dir = tmp(), srv = tokenServer(), f = fakeFetch([], srv);
  const seed = fileTokenStore(dir); seed.save({ refresh_token: 'r0', refresh_expires_at: Date.now() + 1e9 }, 0); srv.valid.add('r0');
  const A = tokens(f, { store: fileTokenStore(dir), sleep: async () => {} }), B = tokens(f, { store: fileTokenStore(dir), sleep: async () => {} });
  const [a, b] = await Promise.all([A.get(), B.get()]);
  assert.notEqual(a, b); assert.equal(srv.revokedAll, false);
  assert.deepEqual(srv.requests.map((r) => r.refresh_token), ['r0', 'r1']);  // B used A's rotated token, not r0 again
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'lorcanahunter-token.json'), 'utf8')).refresh_token, 'r2');
});

test('the OAuth endpoint is paced at 20/minute and its 429 waits', async () => {
  const c = clock(), srv = tokenServer({ fail: [429] }), f = fakeFetch([], srv);
  await tokens(f, { now: c.now, sleep: c.sleep }).get();
  assert.deepEqual(srv.requests.map((r) => r.grant_type), ['client_credentials', 'client_credentials']);
  const times = []; const f2 = fakeFetch([], tokenServer()), c2 = clock();
  const p2 = tokens(f2, { now: c2.now, sleep: async (ms) => { times.push(ms); c2.t += ms; } });
  for (let i = 0; i < 3; i++) { await p2.get(); p2.invalidate(); }
  assert.equal(times.length, 2); assert.ok(times.every((ms) => ms >= 2999), JSON.stringify(times));
});

test('the file store: outside the repository, 0600, atomic (no temp files), compare-and-swap', () => {
  assert.throws(() => fileTokenStore(path.join(ROOT, 'build', 'tokens')), /dentro do repositório/);
  const dir = tmp(), s = fileTokenStore(dir);
  s.save({ refresh_token: 'x1' }, 0); s.save({ refresh_token: 'x2' }, 1);
  const file = path.join(dir, 'lorcanahunter-token.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['lorcanahunter-token.json']);
  assert.equal(s.load().version, 2);
  assert.throws(() => s.save({ refresh_token: 'x3' }, 1), /alterado por outro processo/);
  assert.equal(s.load().refresh_token, 'x2');
});

test('secrets never appear in logs or errors', async () => {
  const logs = [], f = fakeFetch([[/\/decks\/x$/, () => ({ status: 404, body: { access_token: 'a1' } })]]);
  const tp = tokens(f, { log: (m) => logs.push(m) });
  const e = await createClient({ fetch: f, tokens: tp, ...noSleep }).get('/decks/x').catch((x) => x);
  assert.equal(e.status, 404);
  const all = logs.join('\n') + e.message; for (const s of [SECRET, 'a1', 'r1']) assert.equal(all.includes(s), false, `vazou ${s}`);
  assert.equal(redact('grant_type=refresh_token&refresh_token=r9').includes('r9'), false);
  assert.equal(redact({ access_token: 'zzzz', x: 'Bearer zzzz' }).includes('zzzz'), false);
  assert.throws(() => oauthTokenProvider({ fetch: f, clientId: 'x' }), /credenciais OAuth ausentes/);
});

// ---------------- client ----------------
test('401 renews once; 429 waits Retry-After; 5xx backs off; quota pause; limit never above 100', async () => {
  let n = 0; const waits = [];
  const f = fakeFetch([[/\/archetypes$/, () => (++n === 1 ? { status: 401 } : n === 2 ? { status: 429, headers: { 'retry-after': '7' } } : n === 3 ? { status: 503 } : { body: { data: [] } })]]);
  const c = createClient({ fetch: f, tokens: tokens(f), sleep: async (ms) => waits.push(ms), minIntervalMs: 0 });
  await c.get('/archetypes');
  assert.equal(f.srv.requests.length, 2); assert.ok(waits.includes(7000)); assert.ok(waits.length >= 2);
  const always = fakeFetch([[/\/archetypes$/, () => ({ status: 429 })]]);
  await assert.rejects(createClient({ fetch: always, tokens: tokens(always), maxRetries: 2, ...noSleep }).get('/archetypes'), /429.*3 tentativas/);
  let clock = 0; const w2 = [];
  const q = fakeFetch([[/\/archetypes$/, () => ({ body: [], headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor((clock + 30_000) / 1000)) } })]]);
  await createClient({ fetch: q, tokens: tokens(q), minIntervalMs: 1000, now: () => clock, sleep: async (ms) => { w2.push(ms); clock += ms; } }).get('/archetypes');
  assert.ok(w2.some((w) => w >= 29_000));
  const p = fakeFetch([[/\/tournaments$/, () => ({ body: { data: [] } })]]);
  for await (const _ of createClient({ fetch: p, tokens: tokens(p), ...noSleep }).paginate('/tournaments', {}, { limit: 500 })) { /* one page */ }
  assert.match(p.calls.find((c) => c.startsWith('/api/v1/tournaments')), /page=1&limit=100/);
});

test('pagination: page + limit until a short page or the last page in the metadata', async () => {
  const full = (k) => Array.from({ length: 100 }, (_, i) => ({ id: `${k}-${i}` }));
  const f = fakeFetch([[/\/a$/, (u) => ({ body: { data: u.searchParams.get('page') === '3' ? [{ id: 'z' }] : full(u.searchParams.get('page')) } })],
    [/\/b$/, (u) => ({ body: { data: full(u.searchParams.get('page')), meta: { totalPages: 2 } } })]]);
  const c = createClient({ fetch: f, tokens: tokens(f), ...noSleep });
  const pages = async (p) => { const out = []; for await (const pg of c.paginate(p)) out.push([pg.page, pg.items.length, pg.next]); return out; };
  assert.deepEqual(await pages('/a'), [[1, 100, 2], [2, 100, 3], [3, 1, null]]);
  assert.deepEqual(await pages('/b'), [[1, 100, 2], [2, 100, null]]);
});

// ---------------- sync ----------------
const api = (over = {}) => {
  const lists = { t1: [D('d1', 1), D('d2', 2)], t2: [D('d3', 1), D('d4', 2, { cards: IDS.slice(0, 5).map((cid) => ({ name: NAME.get(cid), quantity: 4 })) })], ...over.lists };
  const tours = over.tours || [T('t1'), T('t2', { startDate: '2026-11-22' }), T('t3', { format: 'Infinity' })];
  return [
    [/\/tournaments$/, (u) => ({ body: { data: tours.filter(() => u.searchParams.get('page') === '1') } })],
    [/\/tournaments\/[^/]+\/decklists$/, (u) => { const id = u.pathname.split('/')[4]; const l = lists[id]; return typeof l === 'function' ? l(u) : { body: { data: l || [] } }; }],
    [/\/tournaments\/[^/]+$/, (u) => ({ body: { data: tours.find((t) => t.id === u.pathname.split('/')[4]) } })],
  ];
};
const run = (routes, opts = {}) => {
  const f = fakeFetch(routes);
  const go = (o = {}) => sync({ client: createClient({ fetch: f, tokens: tokens(f), ...noSleep, ...(o.budget ? { budget: o.budget } : {}) }), registry: GRANTED, today: '2026-11-30', ...opts, ...o });
  // the caller saves the batch, then commits: only then are the tournaments done
  const goC = async (o = {}) => { const r = await go(o); return { ...r, state: commitSync(r.state) }; };
  return { f, go, goC };
};

test('sync: official filters only, Core, complete tournaments emitted, incomplete ones queued and not marked done', async () => {
  const { f, go } = run(api());
  const r = await go({ dateFrom: '2026-11-01', dateTo: '2026-11-30', eventType: 'ccq', country: 'BR' });
  const q = new URL('http://x' + f.calls.find((c) => c.startsWith('/api/v1/tournaments?'))).searchParams;
  assert.deepEqual(Object.fromEntries(q), { format: 'core', dateFrom: '2026-11-01', dateTo: '2026-11-30', eventType: 'ccq', country: 'BR', page: '1', limit: '100' });
  assert.equal(f.calls.some((c) => /updated_since|cursor/.test(c)), false);
  assert.equal(r.complete, true); assert.equal(r.report.tournaments, 1); assert.equal(r.report.skipped_not_core, 1);
  assert.deepEqual(r.state.done, {}); assert.deepEqual(Object.keys(r.state.staged), ['t1']);   // done only after commit
  assert.deepEqual(Object.keys(commitSync(r.state).done), ['t1']);           // t2 has an incomplete list: never done
  assert.deepEqual(Object.keys(r.state.pending), ['t2']); assert.match(r.state.pending.t2.reason, /menos de 60 cartas/);
  assert.deepEqual(r.batch.events.map((e) => e.source_ref), ['t1']);          // nothing of t2 emitted
  const s = JSON.stringify(r.batch); assert.equal(s.includes('Pessoa Real'), false); assert.equal(s.includes('"p1"'), false);
  const g = ingest(r.batch, { cards, legality, registry: GRANTED, generatedAt: '2026-11-30T12:00:00Z' });
  assert.equal(g.ok, true, [...g.problems, ...g.report.errors].join('\n'));
  assert.ok(g.dataset.decklists.every((d) => d.player === null && d.source_id === 'lorcanahunter'));
});

test('the pending queue: retried first, once per run, emitted when complete, unresolved after the maximum attempts', async () => {
  let fixed = false;
  const routes = api({ lists: { t2: () => ({ body: { data: fixed ? [D('d3', 1), D('d4', 2)] : [D('d3', 1), D('d4', 2, { cards: [] })] } }) } });
  const { f, goC: go } = run(routes);
  const a = await go();
  assert.deepEqual(Object.keys(a.state.pending), ['t2']); assert.equal(a.state.pending.t2.attempts, 1);
  const b = await go({ state: a.state });                                      // still incomplete
  assert.equal(b.state.pending.t2.attempts, 2); assert.equal(b.report.retried, 1);
  assert.equal(f.calls.filter((c) => c.startsWith('/api/v1/tournaments/t2/decklists')).length, 2);   // once per run, not twice
  fixed = true;
  const c = await go({ state: b.state });
  assert.deepEqual(c.batch.events.map((e) => e.source_ref), ['t2']); assert.deepEqual(c.state.pending, {});
  assert.ok(c.state.done.t2); assert.equal(c.report.skipped_seen, 2);         // t1 and t2 (just completed) not imported again
  fixed = false;
  let st = { ...a.state };
  for (let i = 1; i < MAX_ATTEMPTS; i++) st = (await go({ state: st })).state;
  assert.deepEqual(st.pending, {}); assert.match(st.unresolved.t2.reason, /incompleta/); assert.equal(st.done.t2, undefined);
  const after = await go({ state: st });
  assert.equal(after.batch.events.length, 0); assert.equal(after.report.retried, 0);   // unresolved: left for a person
});

test('decklists that fail to load, or fewer than announced: queued, not emitted', async () => {
  const { go } = run(api({ tours: [T('t1', { decklistCount: 3 }), T('t2')], lists: { t2: () => ({ status: 503 }) } }));
  const r = await go();
  assert.match(r.state.pending.t1.reason, /2 de 3 listas anunciadas/); assert.match(r.state.pending.t2.reason, /listas não carregadas.*503/);
  assert.equal(r.batch.events.length, 0); assert.deepEqual(r.state.done, {});
});

test('resume and fatal stop: an interrupted run keeps its page and queue; a revoked token stops without losing state', async () => {
  const { goC: go } = run(api({ lists: { t2: [D('d3', 1)] } }));
  const a = await go({ maxTournaments: 1 });
  assert.equal(a.complete, false); assert.deepEqual(Object.keys(a.state.done), ['t1']);
  const b = await go({ state: JSON.parse(JSON.stringify(a.state)) });
  assert.equal(b.complete, true); assert.deepEqual(b.batch.events.map((e) => e.source_ref), ['t2']);
  assert.equal(b.state.last_run.slice(0, 10), '2026-11-30');
  const { f, goC: go2 } = run(api());
  const c = await go2({ state: b.state });
  assert.match(f.calls.find((x) => x.startsWith('/api/v1/tournaments?')), /dateFrom=2026-11-16/);   // last run − 14 days
  const dead = fakeFetch([[/\/tournaments$/, () => ({ status: 401 })]]);
  const d = await sync({ client: createClient({ fetch: dead, tokens: tokens(dead), ...noSleep }), registry: GRANTED, state: c.state });
  assert.equal(d.complete, false); assert.match(d.fatal, /401/); assert.deepEqual(d.state.done, c.state.done);
});

test('an interrupted run that was never committed: its tournaments are imported again, never lost', async () => {
  const { go, goC } = run(api({ lists: { t2: [D('d3', 1)] } }));
  const a = await go();                                                      // crash: batch not saved, no commit
  assert.deepEqual(Object.keys(a.state.staged).sort(), ['t1', 't2']);
  const b = await goC({ state: JSON.parse(JSON.stringify(a.state)) });
  assert.deepEqual(b.batch.events.map((e) => e.source_ref).sort(), ['t1', 't2']);   // re-imported
  assert.deepEqual(Object.keys(b.state.done).sort(), ['t1', 't2']);
  const c = await goC({ state: b.state });
  assert.equal(c.batch.events.length, 0); assert.equal(c.report.skipped_seen, 2);
});

test('tournaments not over yet wait without using attempts and are never emitted', async () => {
  const { goC } = run(api({ tours: [T('t1', { status: 'ongoing' }), T('t2', { startDate: '2026-11-30' }), T('t3', { startDate: '2026-11-28', endDate: '2026-12-01' })], lists: { t3: [D('d5', 1)] } }));
  let r = await goC();
  assert.equal(r.batch.events.length, 0); assert.deepEqual(r.state.done, {});
  assert.match(r.state.pending.t1.reason, /em andamento \(ongoing\)/); assert.match(r.state.pending.t2.reason, /ainda não terminou/);
  for (let i = 0; i < MAX_ATTEMPTS + 1; i++) r = await goC({ state: r.state });
  assert.deepEqual(Object.keys(r.state.pending).sort(), ['t1', 't2', 't3']); assert.deepEqual(r.state.unresolved, {});
  assert.ok(Object.values(r.state.pending).every((p) => p.waiting && p.attempts === 0));
});

test('the daily quota stops the run with its state; the next day starts again', async () => {
  const { goC } = run(api());
  const budget = { date: '2000-01-01', used: 0, limit: 2 };
  const r = await goC({ budget });
  assert.equal(r.complete, false); assert.match(r.fatal, /cota diária/); assert.equal(budget.used, 2);
  assert.equal(r.state.budget, budget);
  budget.date = '1999-12-31';                                                // another day
  const s = await goC({ budget: { ...budget, limit: 100 }, state: r.state });
  assert.equal(s.complete, true);
});

test('mapping and verification: placement, record and cards; the provider archetype kept apart; no player', () => {
  const ev = mapTournament(T('t9', { url: 'https://lorcanahunter.com/t/t9' }));
  assert.deepEqual([ev.event_id, ev.format, ev.date, ev.players, ev.region, ev.kind], ['lh-t9', 'core', '2026-11-20', 64, 'FR', 'store_championship']);
  const d = mapDecklist(D('d9', 3), ev);
  assert.deepEqual([d.list_id, d.placement, d.record, d.archetype, d.provider_archetype], ['lh-d9', 3, '5-1-0', null, 'amber-steel']);
  assert.equal('player' in d, false); assert.equal(listProblem(d), null);
  assert.equal(listProblem({ ...d, placement: null, record: null }), 'sem colocação e sem campanha');
  assert.equal(listProblem({ ...d, cards: [{ name: 'x', count: 0 }, ...d.cards] }), 'carta sem nome ou com contagem inválida');
});

test('the scopes really granted: a token answer without decks:read stops before any request', async () => {
  const srv = tokenServer(); const orig = srv.handle;
  srv.handle = async (init) => { const r = await orig(init); r.body.scope = 'tournaments:read'; return r; };
  const f = fakeFetch([[/\/archetypes$/, () => ({ body: [] })]], srv);
  const cl = createClient({ fetch: f, tokens: tokens(f), ...noSleep });
  await assert.rejects(cl.get('/archetypes'), /sem os escopos decks:read/);
  assert.equal(f.calls.filter((c) => c.startsWith('/api/v1/')).length, 0);
  const both = tokenServer(); const o2 = both.handle; both.handle = async (init) => { const r = await o2(init); r.body.scope = 'tournaments:read decks:read'; return r; };
  const f2 = fakeFetch([[/\/archetypes$/, () => ({ body: [] })]], both);
  await createClient({ fetch: f2, tokens: tokens(f2), ...noSleep }).get('/archetypes');
});
