// tools/follow-deploy.mjs against a simulated GitHub API and clock (no network, no real waiting). Includes the
// case that hung on run 46924698270: the deploy appears 3 minutes after the checks finish.
import test from 'node:test';
import assert from 'node:assert/strict';
import { followDeploy, EXIT } from './follow-deploy.mjs';

const SHA = '88243fbc10a7ef1ac067a03d42b96b4f4ed8d5e5', OTHER = 'aaaaaaa'.padEnd(40, '0');
const T0 = Date.parse('2026-12-02T16:08:00Z'), at = (m) => new Date(T0 + m * 60_000).toISOString();
// a timeline: runs appear at `from` (minutes) and complete at `done` with a conclusion
function world({ release = { from: 0, done: 10, conclusion: 'success' }, deploy = { from: 13, done: 16, conclusion: 'success' }, extraDeploy = null, failApi = () => false } = {}) {
  const clock = { t: T0 }, calls = [];
  const run = (id, wf, r, sha = SHA, event = wf === 'validate.yml' ? 'push' : 'workflow_run') => {
    const m = (clock.t - T0) / 60_000;
    if (r == null || m < r.from) return null;
    const done = r.done != null && m >= r.done;
    return { id, head_sha: sha, event, head_branch: 'main', created_at: at(r.from), status: done ? 'completed' : 'in_progress', conclusion: done ? r.conclusion : null };
  };
  const runs = () => ({ 'validate.yml': [run(1, 'validate.yml', release)].filter(Boolean), 'deploy-pages.yml': [run(2, 'deploy-pages.yml', deploy), extraDeploy && run(3, 'deploy-pages.yml', extraDeploy, OTHER)].filter(Boolean) });
  const api = async (p) => {
    calls.push(p);
    if (failApi(p, calls.length)) throw new Error('HTTP 502');
    let m;
    if ((m = p.match(/^actions\/workflows\/([^/]+)\/runs\?head_sha=([0-9a-f]+)/))) return { workflow_runs: runs()[m[1]].filter((r) => r.head_sha === m[2]) };
    if ((m = p.match(/^actions\/workflows\/([^/]+)\/runs\?per_page/))) return { workflow_runs: runs()[m[1]] };
    if ((m = p.match(/^actions\/runs\/(\d+)$/))) return [...runs()['validate.yml'], ...runs()['deploy-pages.yml']].find((r) => r.id === +m[1]);
    throw new Error('rota inesperada ' + p);
  };
  const sleep = async (ms) => { clock.t += ms; };
  return { api, sleep, now: () => clock.t, calls, clock };
}
const ok = { code: 0, out: 'ok    commit publicado = commit aprovado (88243fb)\npublicado: 88243fb (execução 2)' };
const go = (w, over = {}) => followDeploy({ sha: SHA, api: w.api, verify: async () => ok, sleep: w.sleep, now: w.now, pollMs: 20_000, deadlineMs: 45 * 60_000, ...over });
const code = async (p) => { try { await p; return 0; } catch (e) { return e.code; } };

test('the 46924698270 case: deploy created 3 min after the checks; found, waited, verified', async () => {
  const w = world({ release: { from: 0, done: 10, conclusion: 'success' }, deploy: { from: 13, done: 16, conclusion: 'success' } });
  const r = await go(w);
  assert.deepEqual(r, { release: 1, deploy: 2, published: '88243fb' });
  assert.ok((w.clock.t - T0) / 60_000 >= 16 && (w.clock.t - T0) / 60_000 < 17);
});

test('every wait has a deadline: no deploy run → exit 4 with a clear message; a run stuck in progress → exit 7', async () => {
  const none = world({ deploy: null });
  const e = await go(none, { deadlineMs: 30 * 60_000 }).catch((x) => x);
  assert.equal(e.code, EXIT.missing); assert.match(e.message, /nenhuma execução de "Deploy Inkwell to GitHub Pages" para 88243fb até o prazo/);
  assert.ok(none.clock.t - T0 <= 30 * 60_000 + 20_000);
  const stuck = world({ deploy: { from: 13, done: null } });
  const s = await go(stuck, { deadlineMs: 30 * 60_000 }).catch((x) => x);
  assert.equal(s.code, EXIT.timeout); assert.match(s.message, /execução 2\) ainda em in_progress.*Nada foi cancelado/);
  const noRelease = world({ release: null });
  assert.equal(await code(go(noRelease, { deadlineMs: 5 * 60_000 })), EXIT.missing);
});

test('failures are reported, not waited on: checks failed (3), deploy failed (5)', async () => {
  const r = await go(world({ release: { from: 0, done: 10, conclusion: 'failure' } })).catch((x) => x);
  assert.equal(r.code, EXIT.checks_failed); assert.match(r.message, /checks da main falharam.*failure/);
  assert.equal(await code(go(world({ deploy: { from: 13, done: 16, conclusion: 'failure' } }))), EXIT.deploy_failed);
});

test('a deploy of another commit is not taken for this one; the message names it', async () => {
  const w = world({ deploy: null, extraDeploy: { from: 13, done: 16, conclusion: 'success' } });
  const e = await go(w, { deadlineMs: 25 * 60_000 }).catch((x) => x);
  assert.equal(e.code, EXIT.missing); assert.match(e.message, /mais recente desse workflow é 3, do commit aaaaaaa/);
});

test('verification: a non-zero script, or another published commit, is exit 6', async () => {
  assert.equal(await code(go(world(), { verify: async () => ({ code: 1, out: 'FALHA guarda' }) })), EXIT.verify_failed);
  const e = await go(world(), { verify: async () => ({ code: 0, out: 'publicado: 1234567 (execução 2)' }) }).catch((x) => x);
  assert.equal(e.code, EXIT.verify_failed); assert.match(e.message, /publicado 1234567, esperado 88243fb/);
});

test('API errors: a few are retried; a persistent failure stops with exit 8 instead of looping', async () => {
  const flaky = world({ failApi: (p, n) => n % 3 === 0 });
  assert.deepEqual((await go(flaky)).published, '88243fb');
  const dead = world({ failApi: () => true });
  const e = await go(dead).catch((x) => x);
  assert.equal(e.code, EXIT.api); assert.match(e.message, /falhou 6 vezes seguidas/);
  assert.ok(dead.calls.length <= 6);
});

test('usage: the full SHA is required', async () => {
  assert.equal(await code(go(world(), { sha: '88243fb' })), EXIT.usage);
});
