// tools/meta-scout/pilot.mjs with the REAL registry (refused) and, for the procedure itself, a registry as it would be
// after approval plus a SIMULATED API (no network, no credentials).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { preflight, runPilot, acceptPilot, discardPilot, rollbackAccept, PILOT_LIMITS } from './pilot.mjs';
import { createClient, oauthTokenProvider, TOKEN_URL } from './lorcanahunter.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const REAL = read('tools/meta-scout/sources.json');
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json');
const LIST = Array.isArray(cards) ? cards : cards.cards, NAME = new Map(LIST.map((c) => [c.card_id, c.name_en]));
const ENV = { LORCANAHUNTER_CLIENT_ID: 'cid', LORCANAHUNTER_CLIENT_SECRET: 'segredo-de-teste', LORCANAHUNTER_TOKEN_DIR: path.join(os.tmpdir(), 'lh-tok') };
const PILOT = { approved_by: 'titular (teste)', approved_at: '2026-12-10', date_from: '2026-11-01', date_to: '2026-11-30', max_tournaments: 3, max_lists: 100, max_requests: 50 };
const granted = (auth = {}) => ({ sources: REAL.sources.map((s) => (s.id !== 'lorcanahunter' ? s : { ...s, terms_url: 'https://lorcanahunter.com/terms', terms_checked_at: '2026-12-10', redistribution: 'link_only',
  authorization: { ...s.authorization, status: 'granted', basis: 'api_agreement', granted_at: '2026-12-10', evidence: { type: 'api_approval', ref: 'https://lorcanahunter.com/developers', date: '2026-12-10' }, scopes: ['tournaments:read', 'decks:read'],
    permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' }, pilot: PILOT, ...auth } })) });
const IDS = ['LOR13-1', 'LOR13-10', 'LOR13-11', 'LOR13-12', 'LOR13-13', 'LOR13-14', 'LOR13-15', 'LOR13-16', 'LOR13-176', 'LOR13-177', 'LOR13-178', 'LOR13-179', 'LOR13-180', 'LOR13-181', 'LOR13-182'];
const T = (id) => ({ id, name: `Torneio sintético ${id}`, format: 'Core', startDate: '2026-11-20', eventType: 'CCQ', country: 'BR', playerCount: 32 });
const D = (id, rank, over = {}) => ({ id, rank, wins: 4, losses: 1, player: { name: 'Pessoa Real' }, cards: IDS.map((c) => ({ name: NAME.get(c), quantity: 4 })), ...over });
function api({ lists = {}, tours = [T('t1'), T('t2')] } = {}) {
  const calls = [];
  const fetch = async (u, init = {}) => {
    const url = new URL(u); calls.push(url.pathname);
    const json = (b, status = 200) => ({ status, ok: status < 300, headers: new Map(), json: async () => b });
    if (u === TOKEN_URL) return json({ access_token: 'a', expires_in: 86400, scope: 'tournaments:read decks:read' });
    if (/\/tournaments$/.test(url.pathname)) return json({ data: url.searchParams.get('page') === '1' ? tours : [] });
    const m = url.pathname.match(/\/tournaments\/([^/]+)\/decklists$/); if (m) return json({ data: lists[m[1]] || [D(`${m[1]}-a`, 1), D(`${m[1]}-b`, 2)] });
    throw new Error('rota ' + url.pathname);
  };
  const tokens = oauthTokenProvider({ fetch, clientId: 'cid', clientSecret: 'segredo-de-teste', sleep: async () => {} });
  return { client: createClient({ fetch, tokens, minIntervalMs: 0, sleep: async () => {}, budget: { date: null, used: 0, limit: 9000 } }), calls };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'piloto-'));
const run = (o = {}) => runPilot({ registry: granted(), cards, legality, outDir: tmp(), today: '2026-12-11', mappingConfirmed: true, env: ENV, ...o });

test('today: the pilot is blocked, with every missing condition, and makes no request', async () => {
  const pf = preflight({ registry: REAL, env: {} });
  assert.equal(pf.ok, false);
  for (const re of [/pending_approval/, /ARMAZENAR/, /ESTATÍSTICAS DERIVADAS/, /escopo tournaments:read/, /MAPPING_CONFIRMED = false/, /piloto não aprovado/, /LORCANAHUNTER_CLIENT_SECRET ausente/]) assert.match(pf.problems.join('\n'), re);
  const { client, calls } = api();
  const r = await runPilot({ client, registry: REAL, cards, legality, outDir: tmp(), today: '2026-12-11', env: {} });
  assert.equal(r.status, 'recusado'); assert.equal(calls.length, 0); assert.equal(r.dir, null);
  let code = 0; try { execFileSync('node', [path.join(ROOT, 'tools/meta-scout/pilot.mjs'), 'preflight'], { stdio: 'pipe', env: { PATH: process.env.PATH } }); } catch (e) { code = e.status; } assert.equal(code, 3);
});

test('storage and derived statistics must both be explicitly allowed; the mapping confirmed; limits within the pilot maximum', () => {
  const ok = preflight({ registry: granted(), env: ENV, mappingConfirmed: true });
  assert.equal(ok.ok, true, ok.problems.join('\n'));
  for (const [auth, re] of [[{ permits: { store: true, derived_stats: false } }, /ESTATÍSTICAS DERIVADAS/], [{ permits: { store: false, derived_stats: true } }, /ARMAZENAR/],
    [{ pilot: { ...PILOT, max_tournaments: 50 } }, /max_tournaments: entre 1 e 5/], [{ pilot: { ...PILOT, date_from: '2026-09-01' } }, /acima de 31 dias/], [{ pilot: undefined }, /piloto não aprovado/], [{ scopes: ['tournaments:read'] }, /decks:read/]])
    assert.match(preflight({ registry: granted(auth), env: ENV, mappingConfirmed: true }).problems.join('\n'), re, JSON.stringify(auth));
  assert.match(preflight({ registry: granted(), env: ENV, mappingConfirmed: false }).problems.join(), /MAPPING_CONFIRMED/);
  assert.match(preflight({ registry: granted(), env: { ...ENV, LORCANAHUNTER_TOKEN_DIR: path.join(ROOT, 'build') }, mappingConfirmed: true }).problems.join(), /dentro do repositório/);
});

test('a pilot run: within limits, files only in its directory, report with sample and origin links, state staged but not committed', async () => {
  const { client } = api();
  const r = await run({ client });
  assert.equal(r.status, 'aguardando_revisao', r.problems.join('\n'));
  assert.deepEqual(fs.readdirSync(r.dir).sort(), ['MANIFEST.json', 'REVIEW.md', 'batch.json', 'dataset.json', 'report.json', 'state.staged.json']);
  assert.equal(r.report.counts.lists, 4); assert.equal(r.report.sample.length, 4);
  assert.ok(r.report.sample.every((s) => /^https:\/\/lorcanahunter\.com\//.test(s.source_url) && s.cards === 60));
  assert.ok(r.report.requests <= PILOT.max_requests);
  for (const f of ['batch.json', 'dataset.json']) assert.equal(fs.readFileSync(path.join(r.dir, f), 'utf8').includes('Pessoa Real'), false);
  const st = JSON.parse(fs.readFileSync(path.join(r.dir, 'state.staged.json'), 'utf8'));
  assert.deepEqual(st.done, {}); assert.deepEqual(Object.keys(st.staged).sort(), ['t1', 't2']);
  assert.match(fs.readFileSync(path.join(r.dir, 'REVIEW.md'), 'utf8'), /Conferir antes de aceitar/);
});

test('incomplete lists: reported, the tournament stays pending and outside the dataset', async () => {
  const { client } = api({ lists: { t2: [D('t2-a', 1), D('t2-b', 2, { cards: [] })] } });
  const r = await run({ client });
  assert.equal(r.report.counts.tournaments, 1); assert.equal(r.report.counts.pending, 1);
  assert.match(fs.readFileSync(path.join(r.dir, 'REVIEW.md'), 'utf8'), /pendente: t2: 1 lista\(s\) incompleta/);
});

test('more lists than approved: the run stops and keeps only the report', async () => {
  const many = Array.from({ length: 60 }, (_, i) => D(`x${i}`, i + 1));
  const { client } = api({ lists: { t1: many, t2: many } });
  const r = await run({ client });
  assert.equal(r.status, 'interrompido'); assert.match(r.problems.join(), /120 listas acima do limite aprovado \(100\)/);
  assert.deepEqual(fs.readdirSync(r.dir).sort(), ['MANIFEST.json', 'REVIEW.md', 'report.json']);
});

test('accept needs a review and an untouched run; discard and rollback undo everything', async () => {
  const { client } = api();
  const r = await run({ client });
  const state = path.join(tmp(), 'state.json'); fs.writeFileSync(state, JSON.stringify({ done: { antigo: 'x' } }));
  assert.throws(() => acceptPilot(r.dir, state), /falta APPROVED/);
  fs.writeFileSync(path.join(r.dir, 'APPROVED'), 'Luis 2026-12-11\n');
  fs.appendFileSync(path.join(r.dir, 'dataset.json'), ' ');
  assert.throws(() => acceptPilot(r.dir, state), /dataset.json mudou/);
  fs.writeFileSync(path.join(r.dir, 'dataset.json'), fs.readFileSync(path.join(r.dir, 'dataset.json'), 'utf8').trimEnd() + '\n');
  acceptPilot(r.dir, state);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(state, 'utf8')).done).sort(), ['t1', 't2']);
  rollbackAccept(state);
  assert.deepEqual(JSON.parse(fs.readFileSync(state, 'utf8')), { done: { antigo: 'x' } });
  discardPilot(r.dir); assert.equal(fs.existsSync(r.dir), false);
  await assert.rejects(run({ client: api().client, outDir: path.join(ROOT, 'site', 'data') }), /não grava em site/);
});
