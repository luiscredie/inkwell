// The manual-deploy guards (tools/verify-deploy-sha.sh, tools/verify-rollback-approval.sh), run with a fake `gh`
// that answers the GitHub API from a table: no network, nothing published.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const HEAD = 'a'.repeat(40), OLD = 'b'.repeat(40), BRANCH = 'c'.repeat(40);

// a fake gh: `gh api <path> [--jq expr]` → the table's JSON for that path (query string included), filtered by jq
function run(script, env, api) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-'));
  fs.writeFileSync(path.join(dir, 'api.json'), JSON.stringify(api));
  fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env bash
[ "$1" = api ] || exit 2; p="$2"; shift 2; jqx=.
while [ $# -gt 0 ]; do case "$1" in --jq) jqx="$2"; shift 2;; *) shift;; esac; done
v=$(jq -c --arg p "$p" '.[$p] // "__404__"' "${dir}/api.json")
[ "$v" = '"__404__"' ] && { echo "HTTP 404 $p" >&2; exit 1; }
jq -r "$jqx" <<<"$v"
`, { mode: 0o755 });
  const out = path.join(dir, 'out');
  const r = spawnSync('bash', [path.join(HERE, script)], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPO: 'o/r', GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '', ...env }, encoding: 'utf8' });
  return { code: r.status, text: r.stdout + r.stderr, output: fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '' };
}

const okRun = (sha) => ({
  [`repos/o/r/actions/workflows/validate.yml/runs?head_sha=${sha}&event=push&branch=main&per_page=20`]: { workflow_runs: [{ id: 7, name: 'Inkwell release checks', head_sha: sha, status: 'completed', conclusion: 'success', run_attempt: 1, html_url: 'u' }] },
  'repos/o/r/actions/runs/7/jobs?filter=latest&per_page=50': { jobs: ['js', 'python', 'smoke', 'journeys-webkit'].map((name) => ({ name, conclusion: 'success' })) },
});
const base = { 'repos/o/r/commits/main': { sha: HEAD }, [`repos/o/r/compare/${OLD}...main`]: { status: 'ahead' }, [`repos/o/r/compare/${BRANCH}...main`]: { status: 'diverged' }, ...okRun(HEAD), ...okRun(OLD) };
const sha = (SHA, more = {}) => run('verify-deploy-sha.sh', { REF: 'refs/heads/main', SHA, ROLLBACK_AUTH: '', ROLLBACK_CONFIRM: '', ...more }, base);

test('deploy SHA: main HEAD approved by the official run → accepted, not a rollback', () => {
  const r = sha(HEAD); assert.equal(r.code, 0, r.text); assert.match(r.output, /rollback=false/);
});
test('deploy SHA: from another branch, a short SHA, a branch commit → refused', () => {
  assert.match(run('verify-deploy-sha.sh', { REF: 'refs/heads/x', SHA: HEAD }, base).text, /só pode ser disparado a partir da main/);
  assert.match(sha('abc123').text, /SHA completo/);
  assert.match(sha(BRANCH, { ROLLBACK_AUTH: 'x', ROLLBACK_CONFIRM: BRANCH }).text, /não está na main/);
});
test('deploy SHA: an older main commit needs the written authorisation and the SHA typed again; then it is a rollback', () => {
  assert.notEqual(sha(OLD).code, 0);
  assert.match(sha(OLD, { ROLLBACK_AUTH: 'Conselho 26/11' }).text, /redigite o SHA/);
  const r = sha(OLD, { ROLLBACK_AUTH: 'Conselho 26/11', ROLLBACK_CONFIRM: OLD });
  assert.equal(r.code, 0, r.text); assert.match(r.output, /rollback=true/); assert.match(r.text, /aprovação independente/);
});
test('deploy SHA: a job that did not succeed in the official run → refused', () => {
  const api = { ...base, 'repos/o/r/actions/runs/7/jobs?filter=latest&per_page=50': { jobs: [{ name: 'js', conclusion: 'success' }, { name: 'python', conclusion: 'success' }, { name: 'smoke', conclusion: 'failure' }, { name: 'journeys-webkit', conclusion: 'success' }] } };
  const r = run('verify-deploy-sha.sh', { REF: 'refs/heads/main', SHA: HEAD }, api);
  assert.notEqual(r.code, 0); assert.match(r.text, /smoke não concluiu com sucesso/);
});

// independent approval of a rollback
const ENV = (rule) => ({ 'repos/o/r/environments/rollback': { name: 'rollback', protection_rules: rule ? [rule] : [] } });
const APPROVALS = (list) => ({ 'repos/o/r/actions/runs/9/approvals': list });
const reviewers = { type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { login: 'outra-pessoa' } }] };
const approve = (api) => run('verify-rollback-approval.sh', { RUN_ID: '9', ACTOR: 'luiscredie' }, api);
const by = (login, envName = 'rollback', state = 'approved') => ({ state, user: { login }, environments: [{ name: envName }] });

test('rollback approval: no protected environment, no reviewers, or self-review allowed → refused (fails closed)', () => {
  assert.match(approve({ ...APPROVALS([by('outra-pessoa')]) }).text, /não existe/);
  assert.match(approve({ ...ENV(null), ...APPROVALS([by('outra-pessoa')]) }).text, /não exige revisores/);
  assert.match(approve({ ...ENV({ ...reviewers, reviewers: [] }), ...APPROVALS([by('outra-pessoa')]) }).text, /não tem revisores/);
  assert.match(approve({ ...ENV({ ...reviewers, prevent_self_review: false }), ...APPROVALS([by('outra-pessoa')]) }).text, /Prevent self-review/);
});
test('rollback approval: only the person who started it, a rejection, or another environment → refused', () => {
  assert.match(approve({ ...ENV(reviewers), ...APPROVALS([by('luiscredie')]) }).text, /não é independente/);
  assert.match(approve({ ...ENV(reviewers), ...APPROVALS([by('outra-pessoa', 'rollback', 'rejected')]) }).text, /nenhuma aprovação/);
  assert.match(approve({ ...ENV(reviewers), ...APPROVALS([by('outra-pessoa', 'github-pages')]) }).text, /nenhuma aprovação/);
});
test('rollback approval: approved by someone else → accepted', () => {
  const r = approve({ ...ENV(reviewers), ...APPROVALS([by('luiscredie'), by('outra-pessoa')]) });
  assert.equal(r.code, 0, r.text); assert.match(r.text, /independente por: outra-pessoa/);
});

// automatic deploy: the run that triggered it (tools/verify-workflow-run.sh)
const RUN = (over = {}) => ({ name: 'Inkwell release checks', path: '.github/workflows/validate.yml', event: 'push', head_branch: 'main',
  head_repository: { full_name: 'o/r' }, head_sha: HEAD, status: 'completed', conclusion: 'success', ...over });
const JOBS = (bad = {}) => ({ jobs: ['js', 'python', 'smoke', 'journeys-webkit'].map((name) => ({ name, conclusion: bad[name] || 'success' })) });
const auto = (runOver = {}, more = {}, env = {}) => run('verify-workflow-run.sh', { RUN_ID: '5', SHA: HEAD, ...env }, {
  'repos/o/r/actions/runs/5': RUN(runOver), 'repos/o/r/actions/runs/5/jobs?filter=latest&per_page=50': JOBS(), [`repos/o/r/compare/${HEAD}...main`]: { status: 'identical' }, ...more });

test('automatic deploy: the official run of a push to main of this repository → accepted', () => {
  const r = auto(); assert.equal(r.code, 0, r.text); assert.match(r.text, /OK: .* execução oficial 5/);
  const older = auto({}, { [`repos/o/r/compare/${HEAD}...main`]: { status: 'ahead' } }); assert.equal(older.code, 0, older.text);   // main moved on since
});
test('automatic deploy: a pull request from a fork whose branch is called "main" → refused', () => {
  const r = auto({ event: 'pull_request', head_repository: { full_name: 'someone/inkwell' } });
  assert.notEqual(r.code, 0); assert.match(r.text, /pull_request/);
  assert.match(auto({ head_repository: { full_name: 'someone/inkwell' } }).text, /outro repositório/);
  assert.match(auto({ head_repository: null }).text, /outro repositório/);
});
test('automatic deploy: another workflow, branch, commit, or a run that did not succeed → refused', () => {
  assert.match(auto({ name: 'Other' }).text, /não é "Inkwell release checks"/);
  assert.match(auto({ path: '.github/workflows/other.yml' }).text, /não é "Inkwell release checks"/);
  assert.match(auto({ head_branch: 'feature' }).text, /não da main/);
  assert.match(auto({ head_sha: OLD }).text, /testou/);
  assert.match(auto({ conclusion: 'failure' }).text, /não concluiu com sucesso/);
  assert.match(auto({ status: 'in_progress', conclusion: null }).text, /não concluiu com sucesso/);
});
test('automatic deploy: one of the four checks skipped or failed in that run → refused', () => {
  for (const j of ['js', 'python', 'smoke', 'journeys-webkit']) for (const c of ['failure', 'skipped', 'cancelled']) {
    const r = auto({}, { 'repos/o/r/actions/runs/5/jobs?filter=latest&per_page=50': JOBS({ [j]: c }) });
    assert.notEqual(r.code, 0, `${j}=${c}`); assert.match(r.text, new RegExp(`job ${j} não concluiu`));
  }
});
test('automatic deploy: a commit not on main, an unreadable run, or bad inputs → refused (fails closed)', () => {
  assert.match(auto({}, { [`repos/o/r/compare/${HEAD}...main`]: { status: 'diverged' } }).text, /não está na main/);
  assert.match(run('verify-workflow-run.sh', { RUN_ID: '5', SHA: HEAD }, {}).text, /não foi possível ler/);
  assert.match(auto({}, {}, { RUN_ID: '5; rm -rf /' }).text, /execução de origem inválida/);
  assert.match(auto({}, {}, { SHA: 'abc' }).text, /SHA de origem inválido/);
});

test('rollback approval: today\'s configuration (the only reviewer is the person who starts the run) → always refused', () => {
  const only = { ...reviewers, reviewers: [{ type: 'User', reviewer: { login: 'luiscredie' } }] };
  assert.match(approve({ ...ENV(only), ...APPROVALS([by('luiscredie')]) }).text, /não é independente/);
  assert.match(approve({ ...ENV(only), ...APPROVALS([]) }).text, /nenhuma aprovação/);
});
test('rollback approval: the same person under another letter case is not independent (logins ignore case)', () => {
  assert.match(approve({ ...ENV(reviewers), ...APPROVALS([by('LuisCredie')]) }).text, /não é independente/);
  assert.match(run('verify-rollback-approval.sh', { RUN_ID: '9', ACTOR: 'LUISCREDIE' }, { ...ENV(reviewers), ...APPROVALS([by('luiscredie')]) }).text, /não é independente/);
});
test('rollback approval: no actor or run id → refused (fails closed)', () => {
  assert.match(run('verify-rollback-approval.sh', { RUN_ID: '9', ACTOR: '' }, { ...ENV(reviewers), ...APPROVALS([by('outra-pessoa')]) }).text, /quem disparou/);
  assert.match(run('verify-rollback-approval.sh', { RUN_ID: 'x', ACTOR: 'luiscredie' }, { ...ENV(reviewers), ...APPROVALS([by('outra-pessoa')]) }).text, /execução inválida/);
});

// after a deploy: tools/verify-published-deploy.sh reads the run's own logs (read-only)
const LOG = (perms, body) => `2026-11-27T01:34:06.0770970Z ##[group]GITHUB_TOKEN Permissions\n${perms.map((x) => `2026-11-27T01:34:06.0774082Z ${x}`).join('\n')}\n2026-11-27T01:34:06.0778211Z ##[endgroup]\n${body}\n`;
const goodBuild = LOG(['Actions: read', 'Contents: read', 'Metadata: read'], `x OK: ${HEAD} aprovado na execução oficial 5 (push na main deste repositório): js, python, smoke e journeys-webkit com sucesso.\nx HEAD is now at aaaaaaa Some commit`);
const goodDeploy = LOG(['Metadata: read', 'Pages: write'], 'x Created deployment for zzz\nx Reported success!');
const pub = (over = {}, runOver = {}) => run('verify-published-deploy.sh', { RUN_ID: '8', SKIP_SITE: '1' }, {
  'repos/o/r/actions/runs/8': { name: 'Deploy Inkwell to GitHub Pages', event: 'workflow_run', status: 'completed', conclusion: 'success', ...runOver },
  'repos/o/r/actions/runs/8/jobs?filter=latest&per_page=20': { jobs: [{ name: 'guard', conclusion: 'skipped', id: 1 }, { name: 'rollback-approval', conclusion: 'skipped', id: 2 }, { name: 'build', conclusion: 'success', id: 3 }, { name: 'deploy', conclusion: 'success', id: 4 }] },
  'repos/o/r/actions/jobs/3/logs': goodBuild, 'repos/o/r/actions/jobs/4/logs': goodDeploy, ...over });

test('after a deploy: build without Pages, deploy with Pages, approved commit = published commit → ok', () => {
  const r = pub(); assert.equal(r.code, 0, r.text); assert.match(r.text, /publicado: aaaaaaa/); assert.match(r.text, /commit publicado = commit aprovado/);
});
test('after a deploy: the build job could publish (today\'s configuration) → flagged', () => {
  const r = pub({ 'repos/o/r/actions/jobs/3/logs': LOG(['Contents: read', 'Pages: write'], `x OK: ${HEAD} aprovado na execução oficial 5\nx HEAD is now at aaaaaaa c`) });
  assert.equal(r.code, 1); assert.match(r.text, /FALHA build tinha permissão de Pages/);
});
test('after a deploy: no guard line, another commit checked out, no deploy success, failed run → flagged', () => {
  assert.match(pub({ 'repos/o/r/actions/jobs/3/logs': LOG(['Contents: read'], 'x HEAD is now at aaaaaaa c') }).text, /FALHA build: a guarda/);
  assert.match(pub({ 'repos/o/r/actions/jobs/3/logs': LOG(['Contents: read'], `x OK: ${HEAD} aprovado na execução oficial 5\nx HEAD is now at bbbbbbb c`) }).text, /FALHA commit publicado \(bbbbbbb\) ≠ aprovado/);
  assert.match(pub({ 'repos/o/r/actions/jobs/4/logs': LOG(['Pages: write'], 'x nothing') }).text, /FALHA deploy-pages não reportou/);
  assert.match(pub({ 'repos/o/r/actions/jobs/4/logs': LOG(['Metadata: read'], 'x Reported success!') }).text, /FALHA deploy sem Pages: write/);
  assert.match(pub({}, { conclusion: 'failure' }).text, /FALHA não concluiu/);
});

// every GitHub API error refuses the deploy, with the reason (no step may pass because a read failed)
test('fails closed on API errors: manual guard, automatic guard, rollback approval', () => {
  const drop = (api, key) => { const a = { ...api }; delete a[key]; return a; };
  const m = (api) => run('verify-deploy-sha.sh', { REF: 'refs/heads/main', SHA: HEAD, ROLLBACK_AUTH: '', ROLLBACK_CONFIRM: '' }, api);
  for (const [key, why] of [['repos/o/r/commits/main', /topo da main/], [`repos/o/r/actions/workflows/validate.yml/runs?head_sha=${HEAD}&event=push&branch=main&per_page=20`, /execuções de "Inkwell release checks"/],
    ['repos/o/r/actions/runs/7/jobs?filter=latest&per_page=50', /jobs da execução 7/]]) {
    const r = m(drop(base, key)); assert.notEqual(r.code, 0, key); assert.match(r.text, why); assert.doesNotMatch(r.output, /rollback=/);
  }
  const old = run('verify-deploy-sha.sh', { REF: 'refs/heads/main', SHA: OLD, ROLLBACK_AUTH: 'x', ROLLBACK_CONFIRM: OLD }, drop(base, `repos/o/r/compare/${OLD}...main`));
  assert.notEqual(old.code, 0); assert.match(old.text, /comparar/);
  const a = auto({}, { 'repos/o/r/actions/runs/5/jobs?filter=latest&per_page=50': undefined });
  assert.notEqual(a.code, 0); assert.match(a.text, /jobs da execução 5/);
  const ap = approve({ ...ENV(reviewers) });
  assert.notEqual(ap.code, 0); assert.match(ap.text, /aprovações da execução 9/);
});
