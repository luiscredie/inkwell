// Follow a merge to the published site, with a deadline on every step (replaces an ad-hoc shell loop that hung on
// run 46924698270: the deploy run is created by workflow_run minutes after the release checks finish, and a status
// loop without a deadline turned any API error into an endless wait).
//
//   node tools/follow-deploy.mjs --sha <full sha> [--repo owner/repo] [--deadline-min 45] [--poll-s 20]
//
// 1. the "Inkwell release checks" run of that SHA, event push on main → wait until completed, must be success
// 2. the "Deploy Inkwell to GitHub Pages" run (deploy-pages.yml) of that SHA, created after the checks started →
//    wait until completed, must be success
// 3. tools/verify-published-deploy.sh on that run (from this checkout; no git fetch) → must say "publicado: <sha7>"
// Exit codes: 0 published and verified · 2 usage · 3 checks failed · 4 no run found before the deadline · 5 deploy
// failed · 6 verification failed or another commit was published · 7 deadline reached while a run was still going ·
// 8 the GitHub API kept failing.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RELEASE = { workflow: 'validate.yml', name: 'Inkwell release checks' };
export const DEPLOY = { workflow: 'deploy-pages.yml', name: 'Deploy Inkwell to GitHub Pages' };
export const EXIT = { ok: 0, usage: 2, checks_failed: 3, missing: 4, deploy_failed: 5, verify_failed: 6, timeout: 7, api: 8 };

export class FollowError extends Error { constructor(code, message) { super(message); this.code = code; } }

// api(path) → parsed JSON or throws; verify(runId) → { code, out }
export async function followDeploy({ sha, api, verify, sleep, now = () => Date.now(), deadlineMs = 45 * 60_000, pollMs = 20_000, apiRetries = 5, log = () => {} }) {
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new FollowError(EXIT.usage, `SHA inválido: "${sha}" (use o SHA completo de 40 caracteres)`);
  const end = now() + deadlineMs, short = sha.slice(0, 7);
  let fails = 0;
  const call = async (p) => {
    for (;;) {
      try { const r = await api(p); fails = 0; return r; }
      catch (e) {
        if (++fails > apiRetries) throw new FollowError(EXIT.api, `API do GitHub falhou ${fails} vezes seguidas (${p}): ${e.message}`);
        log(`API falhou (${fails}/${apiRetries}): ${e.message}; nova tentativa`);
        await wait();
      }
    }
  };
  const left = () => end - now();
  async function wait() { if (left() <= 0) return; await sleep(Math.min(pollMs, Math.max(0, left()))); }
  // find a run of a workflow for this SHA; null until it exists
  const find = async (wf, extra = (r) => true) => {
    const j = await call(`actions/workflows/${wf.workflow}/runs?head_sha=${sha}&per_page=20`);
    return (j?.workflow_runs || []).filter((r) => r.head_sha === sha && extra(r)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] || null;
  };
  async function waitRun(wf, label, extra, missingHint) {
    let run = null;
    while (!(run = await find(wf, extra))) {
      if (left() <= 0) {
        let other = '';
        try { const j = await call(`actions/workflows/${wf.workflow}/runs?per_page=5`); const o = (j?.workflow_runs || [])[0]; if (o) other = ` A execução mais recente desse workflow é ${o.id}, do commit ${String(o.head_sha).slice(0, 7)} (${o.status}${o.conclusion ? `, ${o.conclusion}` : ''}).`; } catch { /* */ }
        throw new FollowError(EXIT.missing, `nenhuma execução de "${wf.name}" para ${short} até o prazo.${other} ${missingHint}`);
      }
      log(`${label}: aguardando a execução aparecer`);
      await wait();
    }
    log(`${label}: execução ${run.id}`);
    while (run.status !== 'completed') {
      if (left() <= 0) throw new FollowError(EXIT.timeout, `prazo esgotado com "${wf.name}" (execução ${run.id}) ainda em ${run.status}. Nada foi cancelado; acompanhe a execução.`);
      await wait();
      run = await call(`actions/runs/${run.id}`);
    }
    return run;
  }
  const rel = await waitRun(RELEASE, 'checks', (r) => r.event === 'push' && r.head_branch === 'main', 'O commit chegou à main?');
  log(`checks ${rel.id}: ${rel.conclusion}`);
  if (rel.conclusion !== 'success') throw new FollowError(EXIT.checks_failed, `checks da main falharam para ${short} (execução ${rel.id}: ${rel.conclusion}); não há deploy a verificar`);
  const dep = await waitRun(DEPLOY, 'deploy', (r) => Date.parse(r.created_at) >= Date.parse(rel.created_at), 'O deploy começa por workflow_run alguns minutos depois dos checks; um commit mais novo na main pode ter levado o deploy.');
  if (dep.conclusion !== 'success') throw new FollowError(EXIT.deploy_failed, `deploy de ${short} não terminou com sucesso (execução ${dep.id}: ${dep.conclusion})`);
  const v = await verify(dep.id);
  const published = (v.out.match(/publicado: ([0-9a-f]{7})/) || [])[1] || null;
  if (v.code !== 0 || published !== short) throw new FollowError(EXIT.verify_failed, `verificação do deploy ${dep.id} falhou: ${published ? `publicado ${published}, esperado ${short}` : 'sem linha "publicado"'} (código ${v.code})\n${v.out.split('\n').filter((l) => /FALHA|publicado/.test(l)).join('\n')}`);
  return { release: rel.id, deploy: dep.id, published };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const sha = opt('--sha'), repo = opt('--repo', process.env.REPO || 'luiscredie/inkwell');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const api = async (p) => {
    const r = spawnSync('gh', ['api', `repos/${repo}/${p}`], { encoding: 'utf8', timeout: 30_000 });
    if (r.error || r.status !== 0) throw new Error((r.error?.message || r.stderr || `status ${r.status}`).trim().slice(0, 200));
    return JSON.parse(r.stdout);
  };
  const verify = async (runId) => {
    const r = spawnSync('bash', [path.join(root, 'tools/verify-published-deploy.sh')], { encoding: 'utf8', timeout: 300_000, env: { ...process.env, RUN_ID: String(runId), REPO: repo } });
    return { code: r.error ? 124 : r.status, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}` };
  };
  followDeploy({ sha, api, verify, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), deadlineMs: +opt('--deadline-min', 45) * 60_000, pollMs: +opt('--poll-s', 20) * 1000, log: (m) => console.error(`· ${m}`) })
    .then((r) => { console.log(`publicado: ${r.published} (checks ${r.release}, deploy ${r.deploy})`); process.exit(0); })
    .catch((e) => { console.error(`ERRO ${e.code ?? 1}: ${e.message}`); process.exit(e.code ?? 1); });
}
