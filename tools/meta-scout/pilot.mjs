// Meta Scout — the first authorized Lorcanahunter import, as a PILOT: small, reviewed by a person, reversible.
// Nothing here runs today: preflight() refuses until every condition below holds (docs/meta-scout-ativacao.md).
//
//   node tools/meta-scout/pilot.mjs preflight                      → what is missing (exit 3 while anything is)
//   node tools/meta-scout/pilot.mjs run --out build/meta-scout/pilot   (only after preflight passes; protected job)
//   node tools/meta-scout/pilot.mjs accept <run dir> --state <state.json>   (after a person reviewed the run)
//   node tools/meta-scout/pilot.mjs discard <run dir>                 (rollback: the state was never touched)
//
// Conditions (all of them): the source authorized with explicit permission to STORE and to PUBLISH DERIVED
// STATISTICS (permits.store = true and permits.derived_stats = true, with evidence); both scopes granted; the mapping
// confirmed against the official OpenAPI (MAPPING_CONFIRMED); the owner's approval of this pilot with its limits
// (authorization.pilot); credentials in the protected environment. The pilot never writes under site/ and never
// publishes: publication is publish.mjs --publish, with its own authorization.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { authorizationProblem } from './contract.mjs';
import { MAPPING_CONFIRMED, SOURCE_ID, SCOPES, sync, commitSync } from './lorcanahunter.mjs';
import { ingest } from './ingest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const PILOT_LIMITS = { maxTournaments: 5, maxLists: 400, maxRequests: 300, maxWindowDays: 31, sample: 10 };
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

// ---------- preflight: every condition, each with its reason ----------
export function preflight({ registry, env = process.env, mappingConfirmed = MAPPING_CONFIRMED }) {
  const P = [], s = (registry?.sources || []).find((x) => x.id === SOURCE_ID);
  if (!s) return { ok: false, problems: ['Lorcanahunter não está em sources.json'], pilot: null };
  const a = s.authorization || {};
  const why = authorizationProblem(s); if (why) P.push(`autorização da fonte: ${why}`);
  if (a.permits?.store !== true) P.push('sem permissão explícita para ARMAZENAR os dados (authorization.permits.store = true)');
  if (a.permits?.derived_stats !== true) P.push('sem permissão explícita para PUBLICAR ESTATÍSTICAS DERIVADAS (authorization.permits.derived_stats = true)');
  for (const sc of SCOPES) if (!(a.scopes || []).includes(sc)) P.push(`escopo ${sc} não registrado como concedido (authorization.scopes)`);
  if (mappingConfirmed !== true) P.push('mapeamento não confirmado contra a OpenAPI oficial (MAPPING_CONFIRMED = false)');
  const pl = a.pilot;
  if (!pl) P.push('piloto não aprovado pelo titular (authorization.pilot com approved_by, approved_at, limites e período)');
  else {
    if (!pl.approved_by || !isDate(pl.approved_at)) P.push('authorization.pilot: approved_by e approved_at obrigatórios');
    if (!isDate(pl.date_from) || !isDate(pl.date_to) || pl.date_from > pl.date_to) P.push('authorization.pilot: período date_from/date_to inválido');
    else if ((Date.parse(pl.date_to) - Date.parse(pl.date_from)) / 864e5 + 1 > PILOT_LIMITS.maxWindowDays) P.push(`authorization.pilot: período acima de ${PILOT_LIMITS.maxWindowDays} dias`);
    for (const [k, lim] of [['max_tournaments', 'maxTournaments'], ['max_lists', 'maxLists'], ['max_requests', 'maxRequests']])
      if (!Number.isInteger(pl[k]) || pl[k] < 1 || pl[k] > PILOT_LIMITS[lim]) P.push(`authorization.pilot.${k}: entre 1 e ${PILOT_LIMITS[lim]}`);
  }
  for (const k of ['LORCANAHUNTER_CLIENT_ID', 'LORCANAHUNTER_CLIENT_SECRET', 'LORCANAHUNTER_TOKEN_DIR']) if (!env[k]) P.push(`${k} ausente no ambiente protegido`);
  if (env.LORCANAHUNTER_TOKEN_DIR && path.resolve(env.LORCANAHUNTER_TOKEN_DIR).startsWith(ROOT + path.sep)) P.push('LORCANAHUNTER_TOKEN_DIR não pode ficar dentro do repositório');
  return { ok: !P.length, problems: P, pilot: pl || null };
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const outside = (dir) => { const abs = path.resolve(dir); if (abs === path.join(ROOT, 'site') || abs.startsWith(path.join(ROOT, 'site') + path.sep)) throw new Error(`o piloto não grava em site/ (${dir})`); return abs; };
// a fixed, reproducible sample of lists for a person to compare with the source page
const sampleOf = (lists, n) => [...lists].sort((a, b) => sha(a.list_id).localeCompare(sha(b.list_id))).slice(0, n);

// ---------- run: sync within limits → validate → report; writes only the run directory ----------
export async function runPilot({ client, registry, cards, legality, outDir, state = {}, today, runId, mappingConfirmed = MAPPING_CONFIRMED, env = process.env }) {
  const pf = preflight({ registry, env, mappingConfirmed });
  if (!pf.ok) return { ok: false, status: 'recusado', problems: pf.problems, dir: null };
  const pl = pf.pilot, dir = path.join(outside(outDir), runId || `piloto-${today}`);
  if (fs.existsSync(dir)) return { ok: false, status: 'recusado', problems: [`já existe ${dir}: revise, aceite ou descarte antes`], dir: null };
  if (client.budget) Object.assign(client.budget, { limit: Math.min(pl.max_requests, client.budget.limit ?? Infinity) });
  const s = await sync({ client, registry, state, dateFrom: pl.date_from, dateTo: pl.date_to, maxTournaments: pl.max_tournaments, today });
  const report = { run: path.basename(dir), source: SOURCE_ID, period: { from: pl.date_from, to: pl.date_to }, limits: { max_tournaments: pl.max_tournaments, max_lists: pl.max_lists, max_requests: pl.max_requests },
    requests: client.budget?.used ?? null, sync: s.report, complete: s.complete, fatal: s.fatal || null, problems: [], contract: null, status: null };
  if (s.batch.decklists.length > pl.max_lists) {
    report.status = 'interrompido'; report.problems.push(`${s.batch.decklists.length} listas acima do limite aprovado (${pl.max_lists}); nada foi gravado além deste relatório`);
  } else {
    const g = ingest(s.batch, { cards, legality, registry, generatedAt: new Date(Date.parse(today + 'T12:00:00Z')).toISOString() });
    report.problems.push(...g.problems);
    report.contract = { ok: g.report.ok, errors: g.report.errors, warnings: g.report.warnings };
    report.counts = { tournaments: g.dataset.events.length, lists: g.dataset.decklists.length, pending: Object.keys(s.state.pending).length, unresolved: Object.keys(s.state.unresolved).length };
    report.sample = sampleOf(g.dataset.decklists, PILOT_LIMITS.sample).map((d) => ({ list_id: d.list_id, source_url: d.source_url, source_ref: d.source_ref, event_id: d.event_id, placement: d.placement, cards: d.cards.reduce((n, c) => n + c.count, 0) }));
    report.status = g.ok && s.complete && !s.fatal ? 'aguardando_revisao' : 'com_inconsistencias';
    fs.mkdirSync(dir, { recursive: true });
    const files = { 'batch.json': s.batch, 'dataset.json': g.dataset, 'state.staged.json': s.state };
    for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), JSON.stringify(v, null, 1) + '\n');
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 1) + '\n');
  fs.writeFileSync(path.join(dir, 'REVIEW.md'), reviewSheet(report));
  const manifest = Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, sha(fs.readFileSync(path.join(dir, f)))]));
  fs.writeFileSync(path.join(dir, 'MANIFEST.json'), JSON.stringify(manifest, null, 1) + '\n');
  return { ok: report.status === 'aguardando_revisao', status: report.status, problems: report.problems, dir, report };
}

function reviewSheet(r) {
  return `# Revisão do piloto ${r.run}

Fonte: ${r.source} · período ${r.period.from} a ${r.period.to} · situação: **${r.status}**
Limites aprovados: ${r.limits.max_tournaments} torneios, ${r.limits.max_lists} listas, ${r.limits.max_requests} requisições · requisições usadas: ${r.requests ?? '?'}

## Conferir antes de aceitar
- [ ] As ${r.sample?.length ?? 0} listas da amostra batem com a página da fonte (cartas, quantidades, colocação).
- [ ] Os torneios pendentes ou não resolvidos estão explicados (abaixo).
- [ ] Nenhum nome de jogador aparece em batch.json ou dataset.json.
- [ ] O contrato não tem erros; os avisos foram lidos.
- [ ] Nada foi publicado: este diretório fica fora de site/.

## Amostra
${(r.sample || []).map((s) => `- ${s.list_id} (${s.cards} cartas, colocação ${s.placement ?? '—'}): ${s.source_url}`).join('\n') || '- (sem listas)'}

## Inconsistências
${[...(r.problems || []), ...(r.sync?.pending || []).map((x) => `pendente: ${x}`), ...(r.sync?.unresolved || []).map((x) => `não resolvido: ${x}`), ...(r.contract?.errors || []).map((x) => `erro do contrato: ${x}`)].map((x) => `- ${x}`).join('\n') || '- nenhuma'}

## Decisão
Para aceitar: crie \`APPROVED\` neste diretório com o nome de quem revisou e a data, e rode \`pilot.mjs accept\`.
Para desfazer: \`pilot.mjs discard\` (o estado da sincronização não foi alterado).
`;
}

// ---------- accept / discard / rollback ----------
export function acceptPilot(dir, statePath) {
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
  if (report.status !== 'aguardando_revisao') throw new Error(`não aceito: situação ${report.status}`);
  const ap = path.join(dir, 'APPROVED');
  if (!fs.existsSync(ap) || !/\S+.*\d{4}-\d{2}-\d{2}/.test(fs.readFileSync(ap, 'utf8'))) throw new Error('não aceito: falta APPROVED com o nome de quem revisou e a data');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'MANIFEST.json'), 'utf8'));
  for (const [f, h] of Object.entries(manifest)) if (sha(fs.readFileSync(path.join(dir, f))) !== h) throw new Error(`não aceito: ${f} mudou depois da execução`);
  const staged = JSON.parse(fs.readFileSync(path.join(dir, 'state.staged.json'), 'utf8'));
  if (fs.existsSync(statePath)) fs.copyFileSync(statePath, statePath + '.antes-do-piloto');   // for rollbackAccept
  const tmp = statePath + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(commitSync(staged), null, 1) + '\n'); fs.renameSync(tmp, statePath);
  return { accepted: true };
}
export function discardPilot(dir) {
  if (!fs.existsSync(path.join(dir, 'report.json'))) throw new Error(`${dir} não é um diretório de piloto`);
  fs.rmSync(dir, { recursive: true, force: true });
  return { discarded: true };
}
export function rollbackAccept(statePath) {
  const prev = statePath + '.antes-do-piloto';
  if (fs.existsSync(prev)) fs.renameSync(prev, statePath); else fs.rmSync(statePath, { force: true });
  return { restored: true };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [cmd, a1] = process.argv.slice(2), opt = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/meta-scout/sources.json'), 'utf8'));
  if (cmd === 'preflight' || cmd === 'run') {
    const pf = preflight({ registry });
    if (!pf.ok) { console.error(`piloto bloqueado (${pf.problems.length} pendências):\n- ${pf.problems.join('\n- ')}`); process.exit(3); }
    if (cmd === 'preflight') { console.log('pré-condições atendidas'); process.exit(0); }
    console.error('pré-condições atendidas; a execução real é feita pelo job protegido descrito em docs/meta-scout-ativacao.md'); process.exit(4);
  }
  if (cmd === 'accept') { console.log(JSON.stringify(acceptPilot(a1, opt('--state')))); process.exit(0); }
  if (cmd === 'discard') { console.log(JSON.stringify(discardPilot(a1))); process.exit(0); }
  console.error('uso: pilot.mjs preflight | run | accept <dir> --state <arquivo> | discard <dir>'); process.exit(2);
}
