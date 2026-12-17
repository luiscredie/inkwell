/**
 * Swap lab: which one-card swaps in your list win more or less against each opponent deck.
 *
 * Every variant (your list with one copy out and one copy in) plays full games against every
 * opponent list, paired with your unchanged list: same opponent, same seed, same seat order.
 * Paired differences give, per matchup, the change in win rate with its standard error and a
 * verdict (positive / negative / inconclusive: at least 5 discordant pairs and a 2:1 ratio).
 * The overall change weights matchups by how often you meet them.
 *
 * Results accumulate in a state file, so each daily run adds games where they matter most:
 * first every variant gets --screen games per opponent; variants that are not clearly worse
 * then go up to --confirm games. The state resets itself when your list or an opponent list
 * changes. Games are bot-vs-bot: treat a result as a reason to test a swap, not as proof.
 */
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isMainThread} from 'node:worker_threads';
import {getCard, parseDeckList} from '../index.js';
import {runJobs, serveJobs, type Deck, type Job, type GameResult} from './simulation/games.mjs';

type Entry = {fullName: string; count: number};
const args = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

function readList(file: string): Entry[] {
  const {cards, problems} = parseDeckList(readFileSync(resolve(file), 'utf8'));
  if (problems.length) throw new Error(`${file}: ${problems.join('; ')}`);
  return [...cards].map(c => ({fullName: c.fullName, count: c.count})).sort((a, b) => a.fullName.localeCompare(b.fullName));
}

// Cards the guide and the tournament lists use as flex options; anything already in your list
// can also go up by one copy. Cards the engine does not know are reported and skipped.
const DEFAULT_POOL = [
  'Jasmine - Fearless Princess', 'Toulouse - Rough and Tumble', 'Bobby Zimuruski - Spray Cheese Kid',
  'Francine - Eyeing the Evidence', 'Darkwing Duck - Crime Fighter', 'Don Karnage - Khan\'s Courier',
  'Kit Cloudkicker - Unpredictable Courier', 'Aladdin - Doing His Part', 'Wildcat - Unconventional Mechanic',
  'The Queen - Devious Disguise', 'Flynn Rider - Spectral Scoundrel', 'Snow Fort', 'Lenny - Toy Binoculars',
  'Hudson - Determined Reader', 'You Broke My Smolder', 'The Huntsman - On the Queen\'s Orders',
  'Omnidroid - V.8', 'Pegasus - Gift for Hercules', 'Angel - Experiment 624', 'Gaetan Moliere - Clever Burrower',
  'Broadway - Sturdy and Strong', 'Max Goof - Rebellious Teen', 'Flash - Efficient Clerk', 'Angela - Night Warrior',
  'Woolter & Jesse - Bellwether\'s Henchmen', 'Mushu - Stealthy Dragon', 'Ursula - Deceiver', 'White Rabbit - Late Again',
];

function main() {
  const base = readList(arg('--base', 'base.deck'));
  const opponentFiles: Record<string, string> = JSON.parse(arg('--opponents', '{}'));
  const opponents = Object.fromEntries(Object.entries(opponentFiles).map(([k, f]) => [k, readList(f)]));
  if (!Object.keys(opponents).length) throw new Error('no opponent lists');
  const rawWeights: Record<string, number> = JSON.parse(arg('--weights', '{}'));
  const weights = Object.fromEntries(Object.keys(opponents).map(k => [k, rawWeights[k] ?? (Object.keys(rawWeights).length ? 0 : 1)]));
  const wsum = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  for (const k in weights) weights[k] /= wsum;
  const pool: string[] = arg('--pool', '') ? JSON.parse(readFileSync(resolve(arg('--pool', '')), 'utf8')) : DEFAULT_POOL;
  const screen = Number(arg('--screen', '10')), confirm = Number(arg('--confirm', '60'));
  const minutes = Number(arg('--minutes', '30')), workers = Number(arg('--workers', '2'));
  const nodes = Number(arg('--nodes', '0')), maxTurns = Number(arg('--max-turns', '100'));
  const statePath = resolve(arg('--state', 'swap-state.json')), outPath = resolve(arg('--output', 'swaps.json'));

  // Variants: explicit "-Out +In" pairs (--swaps "Lenny - Toy Binoculars>Jasmine - Fearless Princess;...") or every 1-for-1.
  const known = (n: string) => !!getCard(n);
  const skippedPool = pool.filter(n => !known(n));
  const explicit = arg('--swaps', '');
  const pairs: [string, string][] = explicit || arg('--decks', '') ? (explicit || '').split(';').filter(Boolean).map(s => s.split('>').map(x => x.trim()) as [string, string])
    : base.flatMap(o => pool.filter(known).filter(i => i !== o.fullName).map(i => [o.fullName, i] as [string, string]));
  const variants: Record<string, Entry[]> = {base};
  // Whole candidate decks (built by the mind or by hand) are compared with your list the same way.
  for (const [name, file] of Object.entries(JSON.parse(arg('--decks', '{}')) as Record<string, string>)) variants['deck:' + name] = readList(file);
  const rejected: Record<string, string> = {};
  for (const [out, inn] of pairs) {
    const key = `-1 ${out} +1 ${inn}`;
    const list = base.map(e => ({...e}));
    const o = list.find(e => e.fullName === out);
    if (!o) { rejected[key] = 'card to remove is not in the list'; continue; }
    if (!known(inn)) { rejected[key] = 'card to add is not in the engine'; continue; }
    o.count--;
    const i = list.find(e => e.fullName === inn);
    if (i) { if (i.count >= 4) { rejected[key] = 'already 4 copies'; continue; } i.count++; } else list.push({fullName: inn, count: 1});
    variants[key] = list.filter(e => e.count > 0).sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  // State: per variant, per opponent, per seed index: 1 win, 0 loss, null without a result.
  const fingerprint = {base: sha(base), nodes, maxTurns, opponents: Object.fromEntries(Object.entries(opponents).map(([k, v]) => [k, sha(v)]))};
  let state: any = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
  if (!state || state.fingerprint?.base !== fingerprint.base || state.fingerprint?.nodes !== nodes || state.fingerprint?.maxTurns !== maxTurns)
    state = {fingerprint, results: {}};
  for (const [k, h] of Object.entries(fingerprint.opponents))
    if (state.fingerprint.opponents?.[k] !== h) for (const v of Object.values(state.results) as any[]) delete v[k];
  state.fingerprint = fingerprint;
  const res = (v: string, o: string) => ((state.results[v] ??= {})[o] ??= {});

  const variantNames = Object.keys(variants), oppNames = Object.keys(opponents);
  const decks: Deck[] = [...variantNames.map(v => ({name: v, cards: variants[v], reference: false})),
    ...oppNames.map(o => ({name: 'opp:' + o, cards: opponents[o], reference: true}))];
  const vIndex = new Map(variantNames.map((v, i) => [v, i])), oIndex = new Map(oppNames.map((o, i) => [o, variantNames.length + i]));
  const policy = {nodes, samples: 1, randomness: 0};
  const seedOf = (o: string, s: number) => parseInt(sha([o, s]).slice(0, 8), 16) % 1_000_000_007;
  const jobFor = (v: string, o: string, s: number, id: number): Job => ({id, policies: [policy, policy], lists: 'none', maxTurns,
    seed: seedOf(o, s), decks: s % 2 ? [oIndex.get(o)!, vIndex.get(v)!] : [vIndex.get(v)!, oIndex.get(o)!]});

  const stats = (v: string) => {
    const per: Record<string, any> = {};
    for (const o of oppNames) {
      const a = res(v, o), b = res('base', o);
      const d = Object.keys(a).filter(s => a[s] != null && b[s] != null).map(s => a[s] - b[s]);
      const n = d.length, mean = n ? d.reduce((x, y) => x + y, 0) / n : 0;
      const sd = n > 1 ? Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1)) : 1;
      const better = d.filter(x => x > 0).length, worse = d.filter(x => x < 0).length, disc = better + worse;
      per[o] = {pairs: n, delta: mean, se: n ? sd / Math.sqrt(n) : 1, alt_better: better, alt_worse: worse,
        variant_win_rate: n ? Object.keys(a).filter(s => a[s] != null && b[s] != null).reduce((x, s) => x + a[s], 0) / n : null,
        verdict: disc >= 5 && better >= 2 * worse && better > worse ? 'positive' : disc >= 5 && worse >= 2 * better && worse > better ? 'negative' : 'inconclusive'};
    }
    const delta = oppNames.reduce((x, o) => x + weights[o] * per[o].delta, 0);
    const se = Math.sqrt(oppNames.reduce((x, o) => x + (weights[o] * per[o].se) ** 2, 0));
    const minPairs = Math.min(...oppNames.map(o => per[o].pairs));
    return {delta, se, min_pairs: minPairs, per};
  };
  // Next games: screening first, then confirmation for variants not clearly worse.
  const wanted = () => {
    const todo: [string, string, number][] = [];
    const need = (v: string, upTo: number) => { for (const o of oppNames) for (let s = 0; s < upTo; s++) {
      if (!(s in res('base', o))) todo.push(['base', o, s]);
      if (v !== 'base' && !(s in res(v, o))) todo.push([v, o, s]); } };
    for (const v of variantNames) need(v, screen);
    if (todo.length) return dedupe(todo);
    for (const v of variantNames.filter(v => v !== 'base')) { const st = stats(v); if (st.delta + st.se > 0) need(v, confirm); }
    return dedupe(todo);
  };
  const dedupe = (t: [string, string, number][]) => [...new Map(t.map(x => [x.join('|'), x])).values()];

  return {base, variants, rejected, skippedPool, weights, state, statePath, outPath, decks, jobFor, res, stats, wanted, minutes, workers,
    variantNames, oppNames, screen, confirm, nodes};
}

async function run() {
  const ctx = main();
  const deadline = Date.now() + ctx.minutes * 60_000;
  const save = () => { writeFileSync(ctx.statePath + '.tmp', JSON.stringify(ctx.state)); renameSync(ctx.statePath + '.tmp', ctx.statePath); };
  let played = 0, failed = 0;
  for (;;) {
    const todo = ctx.wanted().slice(0, 200);
    if (!todo.length || Date.now() > deadline) break;
    const jobs = todo.map(([v, o, s], id) => ctx.jobFor(v, o, s, id));
    const results: GameResult[] = await runJobs(fileURLToPath(import.meta.url), ctx.decks, jobs, ctx.workers, () => {});
    for (const r of results) {
      const [v, o, s] = todo[r.id], mine = jobs[r.id].decks[0] === ctx.decks.findIndex(d => d.name === v) ? 0 : 1;
      ctx.res(v, o)[s] = r.winner === undefined ? null : r.winner === mine ? 1 : 0;
      played++; if (r.winner === undefined) failed++;
    }
    save();
  }
  const rows = ctx.variantNames.filter(v => v !== 'base').map(v => ({swap: v, ...ctx.stats(v)}));
  const baseRates = Object.fromEntries(ctx.oppNames.map(o => { const r = Object.values(ctx.res('base', o)).filter(x => x != null) as number[];
    return [o, {games: r.length, win_rate: r.length ? r.reduce((a, b) => a + b, 0) / r.length : null}]; }));
  const pct = (x: number) => (x >= 0 ? '+' : '') + (100 * x).toFixed(1);
  // A suggestion: confirmed games, overall change clearly above zero; trade-offs name every
  // matchup whose verdict is positive or negative.
  const suggestions = rows.filter(r => r.min_pairs >= ctx.confirm && r.delta - 2 * r.se > 0).sort((a, b) => b.delta - a.delta)
    .map(r => ({swap: r.swap, overall: r.delta, se: r.se,
      text: `${r.swap}: geral ${pct(r.delta)} pts (±${(200 * r.se).toFixed(1)}); ` +
        Object.entries(r.per).filter(([, p]: any) => p.verdict !== 'inconclusive')
          .map(([o, p]: any) => `${o} ${pct(p.delta)} (${p.verdict === 'positive' ? 'ganha' : 'perde'})`).join(', ')}));
  const tradeoffs = rows.filter(r => Object.values(r.per).some((p: any) => p.verdict === 'positive'))
    .map(r => ({swap: r.swap, overall: r.delta, se: r.se,
      gains: Object.fromEntries(Object.entries(r.per).filter(([, p]: any) => p.verdict === 'positive').map(([o, p]: any) => [o, p.delta])),
      losses: Object.fromEntries(Object.entries(r.per).filter(([, p]: any) => p.verdict === 'negative').map(([o, p]: any) => [o, p.delta]))}))
    .sort((a, b) => b.overall - a.overall);
  const remaining = ctx.wanted().length;
  writeFileSync(ctx.outPath, JSON.stringify({
    version: 'swap-lab-v1', bot_nodes: ctx.nodes, weights: ctx.weights, screen: ctx.screen, confirm: ctx.confirm,
    games_this_run: played, games_without_result_this_run: failed, games_still_planned: remaining, complete: remaining === 0,
    base_win_rates: baseRates, rejected_swaps: ctx.rejected, pool_cards_not_in_engine: ctx.skippedPool,
    suggestions, tradeoffs, variants: rows.sort((a, b) => b.delta - a.delta),
  }, null, 1));
}

if (isMainThread) run().catch(e => { console.error(e instanceof Error ? e.stack : e); process.exit(1); });
else void serveJobs();
