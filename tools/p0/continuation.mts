/**
 * P0 continuation runner: from a real decision position, resolve each legal Strength target,
 * finish the turn and play on for a fixed horizon with the opponent responding, under paired
 * seeds (same hidden-world sample and engine seed in every arm).
 *
 * Hidden information is an explicit hypothesis: own deck/ink = own decklist minus visible cards,
 * shuffled; opponent hand/ink/deck = archetype list minus visible opponent cards, shuffled.
 * The observed choice ("label") is never read before every arm has been played.
 */
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {parseDeckList, playGame, createBot, getCard, startEffect, cards} from '../index.js';

const args = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const input = JSON.parse(readFileSync(resolve(arg('--input', 'continuation-input.json')), 'utf8'));
// JSON, or @file: one list per game outgrows the 128 KiB limit of a single argument.
const archetypesArg = arg('--archetypes', '{}');
const archetypes: Record<string, string> = JSON.parse(archetypesArg.startsWith('@') ? readFileSync(resolve(archetypesArg.slice(1)), 'utf8') : archetypesArg);
const matchups: Record<string, string> = JSON.parse(readFileSync(resolve(arg('--matchups', 'matchups.json')), 'utf8'));
const horizon = Number(arg('--turns', '0')), worlds = Number(arg('--worlds', '8'));
let searchNodes = Number(arg('--search', '0')), oppNodes = Number(arg('--opp-search', arg('--search', '0')));
const mode = arg('--mode', 'compare');
const plansDoc: any = arg('--plans', '') ? JSON.parse(readFileSync(resolve(arg('--plans', '')), 'utf8')) : {};
const plansFile: any[] = plansDoc.plans ?? [], guideRules: any[] = plansDoc.guide_rules ?? [];
const policies = ['baseline', 'tempo', 'control'] as const;
const sha = (x: any) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const FILLER = 'Mickey Mouse - True Friend';
const strength = getCard('Strength of a Raging Fire') as any;
if (!strength?.effect || !getCard(FILLER)) throw Error('incompatible engine');

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function shuffle<T>(xs: T[], r: () => number) { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const multiset = (entries: {fullName: string; count: number}[]) => entries.flatMap(e => Array(e.count).fill(e.fullName));
function minus(pool: string[], seen: string[]) { const a = pool.slice(); let missing = 0;
  for (const n of seen) { const i = a.indexOf(n); if (i < 0) missing++; else a.splice(i, 1); } return {rest: a, missing}; }
const entries = (names: string[]) => Object.entries(names.reduce((m: any, n) => (m[n] = (m[n] ?? 0) + 1, m), {})).map(([fullName, count]) => ({fullName, count: count as number}));
const owner = (t: number, first: number) => t % 2 === 1 ? first : 3 - first;
const taken = (p: number, turn: number, first: number) => Array.from({length: turn - 1}, (_, k) => k + 1).filter(t => owner(t, first) === p).length;

const KEYWORDS = new Set(['Challenger', 'Resist', 'Support', 'Alert', 'Evasive', 'Rush', 'Ward', 'Bodyguard']);
function temporaryModifiers(applied: string | undefined, turn: number): any[] | null {
  let rows: any[]; try { rows = JSON.parse(applied ?? '[]'); } catch { return null; }
  const temp = rows.filter(e => !String(e.id ?? '').startsWith('conditional-ability-'));
  if (temp.some(e => !KEYWORDS.has(e.type))) return null;
  return temp.map(e => ({gainKeyword: e.type, ...(typeof e.value === 'number' ? {amount: e.value} : {}),
    ...(e.expiresForPlayer ? {expires: {startOfNextTurn: e.expiresForPlayer, afterTurn: turn}} : {})}));
}

// Cards the engine lacks are replaced by a declared proxy with the same printed type, cost,
// inkability and stats, preferring the fewest abilities. Every substitution is reported.
const proxies = new Map<string, string>();
function proxy(name: string, catalog: any): string {
  if (getCard(name)) return name;
  if (proxies.has(name)) return proxies.get(name)!;
  const s = catalog?.[name]; if (!s) throw Error('card not in engine or catalog: ' + name);
  const same = (c: any) => c.type === s.type && c.cost === s.cost && !!c.inkwell === s.inkable;
  const stat = (c: any) => s.type !== 'Character' ? 0 : Math.abs((c.strength ?? 0) - (s.strength ?? 0)) + Math.abs((c.willpower ?? 0) - (s.willpower ?? 0)) + Math.abs((c.lore ?? 0) - (s.lore ?? 0));
  const pick = (cards as any[]).filter(same).sort((a, b) => stat(a) - stat(b) || (a.abilities?.length ?? 0) - (b.abilities?.length ?? 0) || a.fullName.localeCompare(b.fullName))[0];
  if (!pick) throw Error('no engine proxy for: ' + name);
  proxies.set(name, pick.fullName); return pick.fullName;
}
function substitute(d: any) {
  const p = (n: string) => proxy(n, d.catalog);
  const side = (s: any, own: boolean) => ({...s, discard: s.discard.map(p), play: s.play.map((c: any) => ({...c, fullName: p(c.fullName)})), ...(own ? {hand: s.hand.map(p)} : {})});
  return {...d, decklist: d.decklist.map(p), me: side(d.me, true), opponent: side(d.opponent, false)};
}

function position(d: any, oppList: string[], world: number) {
  const r = rng(0x9e3779b1 ^ (world * 2654435761));
  let n = 0; const ids: string[] = []; const mk = (fullName: string, instance?: string) => { if (!getCard(fullName)) throw Error('card not in engine: ' + fullName); ids.push(instance ?? ''); return {fullName, i: ++n}; };
  const seat = d.seat, opp = 3 - seat, notes: string[] = [];
  const build = (s: any, list: string[], own: boolean) => {
    const visible = [...(own ? s.hand : []), ...s.play.map((c: any) => c.fullName), ...s.discard, ...(own ? [d.source] : [])];
    const {rest, missing} = minus(list, visible);
    if (missing) notes.push(`${own ? 'own' : 'opponent'} visible cards outside list: ${missing}`);
    const pool = shuffle(rest, r);
    const take = (k: number) => { const out = pool.splice(0, k); while (out.length < k) { out.push(FILLER); notes.push('pool shortfall filled'); } return out; };
    const hand = own ? s.hand : take(s.handCount);
    const ink = take(s.inkwell.length), under = s.play.reduce((a: number, c: any) => a + c.underCount, 0);
    if (under) notes.push('shifted stacks modelled without under cards');
    const deck = take(s.deckCount);
    return {lore: s.lore, inkDrops: s.inkDrops || undefined, turnsTaken: 0,
      hand: hand.map((x: string) => mk(x)), deck: deck.map((x: string) => mk(x)),
      play: s.play.map((c: any) => { const modifiers = temporaryModifiers(c.applied, d.turn);
        if (modifiers === null) throw Error('unmodelled temporary effect: ' + c.fullName);
        return {card: mk(c.fullName, c.instanceId), damage: c.damage, exerted: c.exerted, drying: c.drying, ...(modifiers.length ? {modifiers} : {})}; }),
      discard: s.discard.map((x: string) => mk(x)), inkwell: ink.map((x: string, k: number) => ({card: mk(x), exerted: s.inkwell[k]}))};
  };
  const me = build(d.me, d.decklist, true), them = build(d.opponent, oppList, false);
  me.turnsTaken = taken(seat, d.turn, d.firstPlayer); them.turnsTaken = taken(opp, d.turn, d.firstPlayer);
  if (d.hasInkedThisTurn) notes.push('turn-local history (ink used this turn) resets in continueTurn');
  const source = mk(d.source);
  return {state: {turn: {number: d.turn, player: seat}, players: {[seat]: me, [opp]: them}} as any, ids, source, notes};
}

function arm(d: any, oppList: string[], target: string, world: number, policy: string) {
  const {state, ids, source, notes} = position(d, oppList, world);
  const res: any = startEffect(state, strength.effect, {card: source, player: d.seat, kind: 'Action'});
  const req = res.request;
  if (req?.type !== 'Choose Cards') throw Error('unexpected engine prompt');
  const options = req.cards.map((c: any) => ids[c.i - 1]).sort();
  if (JSON.stringify(options) !== JSON.stringify(d.legal)) throw Error('legal targets differ');
  res.submit({type: 'Decision', answer: {type: 'Choose Cards', cards: [req.cards.find((c: any) => ids[c.i - 1] === target)]}});
  if (!res.result || res.request) throw Error('effect requires an unmodelled continuation');
  const after = structuredClone(res.result); after.players[d.seat].discard.push(source);
  const seed = world * 7919 + policies.indexOf(policy as any);
  const decks: any = {[d.seat]: entries(d.decklist), [3 - d.seat]: entries(oppList)};
  const seats = [1, 2].map(player => { const bot = createBot({player, deck: decks[player], settings: {seed: seed * 31 + player, search: {nodes: player === d.seat ? searchNodes : oppNodes, samples: (player === d.seat ? searchNodes : oppNodes) ? 3 : 1}}} as any);
    return {player, deck: decks[player], controller: {observe: (u: any) => bot.observe(u), decide: (view: any, request: any) => {
      let answer: any = bot.decide(view, request);
      if (player !== d.seat && request.type === 'Action' && policy !== 'baseline') {
        const p = (a: any) => ({Quest: policy === 'tempo' ? 100 : 10, Challenge: policy === 'control' ? 100 : 20, Play: 50, Ink: 60, Sing: 45, Shift: 48, Activate: 40, 'End Turn': -100} as any)[a.action.type] ?? 5;
        const best = request.actions.slice().sort((a: any, b: any) => p(b) - p(a) || a.option - b.option)[0]; if (best) answer = {type: 'Action', option: best.option};
      }
      return answer; }}}; });
  const record: any = playGame(seats as any, {seed, from: after, ...(horizon > 0 ? {turns: horizon} : {}), maxTurns: horizon > 0 ? horizon + 1 : 80, continueFirst: true} as any);
  const fin = record.final.players;
  return {world, policy, seed, notes, winner: record.outcome?.winners?.length === 1 ? record.outcome.winners[0] : null,
    lore: [fin[d.seat]?.lore ?? null, fin[3 - d.seat]?.lore ?? null], turns_played: record.turns.length, final_sha256: sha(record.final)};
}

function decide(d: any, oppList: string[]) {
  const arms: Record<string, any[]> = {};
  for (const target of d.legal) {
    arms[target] = [];
    for (let w = 1; w <= worlds; w++) for (const policy of policies) {
      try { arms[target].push({status: 'complete', ...arm(d, oppList, target, w, policy)}); }
      catch (e: any) { arms[target].push({status: 'inconclusive', world: w, policy, reason: String(e?.message ?? e).slice(0, 200)}); }
    }
  }
  return arms;
}

if (mode === 'mulligan') {
  // Mulligan arms: observed put-back, keep all 7, and putting back each distinct card alone.
  // Per world the deck order is one shuffle of (decklist - opening hand); replacements are drawn
  // from its top and the put-back cards shuffled into the rest, identically in every arm.
  const out: any[] = [];
  const key = (xs: string[]) => JSON.stringify(xs.slice().sort());
  for (const row of input) {
    const d = row.input, matchup = matchups[row.game], file = archetypes[matchup];
    const base = {game: row.game, matchup, state_sha256: d?.state_sha256, worlds, policies, decision: 'mulligan'};
    if (!file) { out.push({...base, status: 'inconclusive', reason: 'no archetype list for matchup'}); continue; }
    const parsed = parseDeckList(readFileSync(resolve(file), 'utf8'));
    if (parsed.problems.length) { out.push({...base, status: 'inconclusive', reason: parsed.problems.join('; ')}); continue; }
    let p: (n: string) => string;
    try { proxies.clear(); p = (n: string) => proxy(n, d.catalog); d.decklist.forEach(p); }
    catch (e: any) { out.push({...base, status: 'inconclusive', reason: String(e.message)}); continue; }
    const hand = d.hand.map(p), list = d.decklist.map(p), oppList = multiset(parsed.cards);
    const all: Record<string, string[]> = {};
    for (let mask = 0; mask < 1 << hand.length; mask++) { const sent = hand.filter((_: any, i: number) => mask & (1 << i)); all[key(sent)] = sent; }
    // The label is read only to add the observed option to the menu; its result is read after play.
    const observedKey = key(row.label.sent.map(p)); all[observedKey] = row.label.sent.map(p);
    const play = (sent: string[], world: number, policy: string) => {
      const r = rng(0x85ebca6b ^ (world * 2654435761));
      const {rest: pool} = minus(list, hand), deck0 = shuffle(pool, r), {rest: kept} = minus(hand, sent);
      const draws = deck0.slice(0, sent.length), deck = shuffle([...deck0.slice(sent.length), ...sent], r);
      // Opponent mulligan (declared heuristic): put back every card costing 5 or more, draw as
      // many from the top, then shuffle; one mulligan only, as in the rules.
      // With the real count from the log, put back that many of the most expensive cards.
      const opp0 = shuffle(oppList, r), byCost = opp0.slice(0, 7).slice().sort((a, b) => ((getCard(b) as any)?.cost ?? 0) - ((getCard(a) as any)?.cost ?? 0));
      const oppSent = Number.isInteger(d.opp_mulligan) ? byCost.slice(0, d.opp_mulligan) : opp0.slice(0, 7).filter(n => ((getCard(n) as any)?.cost ?? 0) >= 5);
      const oppKept = minus(opp0.slice(0, 7), oppSent).rest, oppDraws = opp0.slice(7, 7 + oppSent.length);
      const opp = [...oppKept, ...oppDraws, ...shuffle([...opp0.slice(7 + oppSent.length), ...oppSent], r)];
      let n = 0; const mk = (fullName: string) => ({fullName, i: ++n});
      const side = (h: string[], dk: string[]) => ({lore: 0, turnsTaken: 0, hand: h.map(mk), deck: dk.map(mk), play: [], discard: [], inkwell: []});
      const state: any = {turn: {number: 1, player: d.first}, players: {[d.seat]: side([...kept, ...draws], deck), [3 - d.seat]: side(opp.slice(0, 7), opp.slice(7))}};
      const seed = world * 7919 + policies.indexOf(policy as any);
      const decks: any = {[d.seat]: entries(list), [3 - d.seat]: entries(oppList)};
      const seats = [1, 2].map(player => { const bot = createBot({player, deck: decks[player], settings: {seed: seed * 31 + player, search: {nodes: player === d.seat ? searchNodes : oppNodes, samples: (player === d.seat ? searchNodes : oppNodes) ? 3 : 1}}} as any);
        return {player, deck: decks[player], controller: {observe: (u: any) => bot.observe(u), decide: (view: any, request: any) => {
          let answer: any = bot.decide(view, request);
          if (player !== d.seat && request.type === 'Action' && policy !== 'baseline') {
            const pr = (a: any) => ({Quest: policy === 'tempo' ? 100 : 10, Challenge: policy === 'control' ? 100 : 20, Play: 50, Ink: 60, Sing: 45, Shift: 48, Activate: 40, 'End Turn': -100} as any)[a.action.type] ?? 5;
            const best = request.actions.slice().sort((a: any, b: any) => pr(b) - pr(a) || a.option - b.option)[0]; if (best) answer = {type: 'Action', option: best.option};
          }
          return answer; }}}; });
      const record: any = playGame(seats as any, {seed, from: state, maxTurns: 80} as any);
      const fin = record.final.players;
      return {world, policy, seed, winner: record.outcome?.winners?.length === 1 ? record.outcome.winners[0] : null,
        lore: [fin[d.seat]?.lore ?? null, fin[3 - d.seat]?.lore ?? null], turns_played: record.turns.length};
    };
    // Curve odds: chance of holding a card of cost <= t on turn t (t = 1..4), counting
    // the draws you get by then, from 4000 shuffles. Same shuffles for every option.
    const first = d.first === d.seat, cost = (n: string) => (getCard(n) as any)?.cost ?? 99;
    const inkable = (n: string) => !!(getCard(n) as any)?.inkwell;
    // Plans name real cards: an engine proxy also answers to the card it stands for.
    const original = new Map<string, string>(); d.decklist.forEach((o: string) => { if (!original.has(p(o))) original.set(p(o), o); });
    const matches = (n: string, token: string) => [n, original.get(n) ?? n].some(x => x === token || x.startsWith(token + ' '));
    // Player-defined plans (mulligan_plans.json): by each step's turn, one card for every group
    // of alternatives, distinct cards, plus at least `turn` other inkable cards seen for ink.
    // Matchup-specific plans and guide rules (field "archetypes") replace the generic ones when
    // the opponent's archetype is known; archetype names follow decks/meta-s14 (aliases allowed).
    const arch = d.opp_archetype ?? (plansDoc.matchup_aliases ?? {})[matchup] ?? null;
    const scoped = (xs: any[]) => { const side = xs.filter((x: any) => x.on_the_play === undefined || x.on_the_play === first);
      const own = side.filter((x: any) => arch && (x.archetypes ?? []).includes(arch));
      return own.length ? own : side.filter((x: any) => !x.archetypes); };
    const plans = scoped(plansFile), rules = scoped(guideRules);
    const planHit = (pl: any, seenBy: (t: number) => string[]) => { const used = new Set<number>(); const steps: boolean[] = [];
      for (const st of pl.steps) { const seen = seenBy(st.turn);
        const ok = st.need.every((group: string[]) => { const i = seen.findIndex((n, j) => !used.has(j) && group.some(g => matches(n, g)));
          if (i < 0) return false; used.add(i); return true; });
        const ink = seen.filter((n, j) => !used.has(j) && inkable(n)).length >= st.turn;
        steps.push(ok && ink && (steps.length ? steps[steps.length - 1] : true)); }
      return steps; };
    const odds = (sent: string[]) => { const r = rng(0x27d4eb2f); const hits = [0, 0, 0, 0];
      const planHits = plans.map((pl: any) => pl.steps.map(() => 0));
      const {rest: pool} = minus(list, hand), {rest: kept} = minus(hand, sent);
      for (let k = 0; k < 4000; k++) { const deck0 = shuffle(pool, r), draws = deck0.slice(0, sent.length);
        const deck = shuffle([...deck0.slice(sent.length), ...sent], r);
        for (let t = 1; t <= 4; t++) { const seen = [...kept, ...draws, ...deck.slice(0, first ? t - 1 : t)];
          if (seen.some(n => cost(n) <= t)) hits[t - 1]++; }
        const seenBy = (t: number) => [...kept, ...draws, ...deck.slice(0, first ? t - 1 : t)];
        plans.forEach((pl: any, i: number) => planHit(pl, seenBy).forEach((h, j) => { if (h) planHits[i][j]++; })); }
      return {curve: hits.map(h => h / 4000), plans: Object.fromEntries(plans.map((pl: any, i: number) =>
        [pl.name, planHits[i].map((h: number) => h / 4000)]))}; };
    // Screening: every distinct option, full games with a fast baseline bot on a few worlds;
    // the best few, the observed choice and keep-all go to the full paired evaluation.
    const screenWorlds = Number(arg('--screen-worlds', '8')), finalists = Number(arg('--finalists', '6'));
    const saved = [searchNodes, oppNodes]; searchNodes = 0; oppNodes = 0;
    const screening = Object.entries(all).map(([k, sent]) => { let sum = 0, n = 0;
      for (let w = 1; w <= screenWorlds; w++) { try { sum += score(play(sent, 100 + w, 'baseline'), d.seat); n++; } catch { /* skipped */ } }
      // Guide check: cards the guide says to keep that were put back, or to send that were kept.
      const keptCards = minus(hand, sent).rest, guide: string[] = [];
      for (const g of rules) {
        for (const t of g.send_extra ?? []) if (keptCards.filter((n: string) => matches(n, t)).length > 1) guide.push('kept 2+ ' + t + ' (guide: send the extra)');
        for (const t of g.keep ?? []) if (sent.some(n => matches(n, t))) guide.push('put back ' + t + ' (guide: keep)');
        for (const t of g.send ?? []) if (keptCards.some((n: string) => matches(n, t))) guide.push('kept ' + t + ' (guide: send)'); }
      return {key: k, sent, screen_win_rate: n ? sum / n : null, games: n, guide_conflicts: guide, ...(() => { const o = odds(sent); return {curve_odds_t1_t4: o.curve, plan_odds_by_step: o.plans}; })()}; })
      .sort((a, b) => (b.screen_win_rate ?? -1) - (a.screen_win_rate ?? -1) ||
        (Object.values(b.plan_odds_by_step).reduce((x: number, v: any) => x + v[v.length - 1], 0) -
         Object.values(a.plan_odds_by_step).reduce((x: number, v: any) => x + v[v.length - 1], 0)) ||
        b.curve_odds_t1_t4.reduce((x, y) => x + y, 0) - a.curve_odds_t1_t4.reduce((x, y) => x + y, 0) || a.key.localeCompare(b.key));
    [searchNodes, oppNodes] = saved;
    const options: Record<string, string[]> = {[observedKey]: all[observedKey], [key([])]: []};
    for (const x of screening.slice(0, finalists)) options[x.key] = x.sent;
    const run = () => Object.fromEntries(Object.entries(options).map(([k, sent]) => [k, (() => { const rows: any[] = [];
      for (let w = 1; w <= worlds; w++) for (const policy of policies) {
        try { rows.push({status: 'complete', ...play(sent, w, policy)}); }
        catch (e: any) { rows.push({status: 'inconclusive', world: w, policy, reason: String(e?.message ?? e).slice(0, 200)}); } }
      return rows; })()]));
    const arms = run(), repeat = sha(arms) === sha(run());
    const comparisons = Object.keys(options).filter(k => k !== observedKey).map(k => {
      const pairs = arms[k].map((a: any, i: number) => [arms[observedKey][i], a]).filter(([o, a]: any) => o.status === 'complete' && a.status === 'complete');
      const diffs = pairs.map(([o, a]: any) => score(a, d.seat) - score(o, d.seat));
      const better = diffs.filter((x: number) => x > 0).length, worse = diffs.filter((x: number) => x < 0).length, disc = better + worse;
      return {alternative: options[k], pairs: pairs.length, alt_better: better, alt_worse: worse,
        alt_win_rate: pairs.length ? pairs.reduce((a: number, [, x]: any) => a + score(x, d.seat), 0) / pairs.length : null,
        verdict: disc >= 5 && better >= 2 * worse && better > worse ? 'positive' : disc >= 5 && worse >= 2 * better && worse > better ? 'negative' : 'inconclusive'};
    });
    const obs = arms[observedKey].filter((a: any) => a.status === 'complete');
    out.push({...base, status: 'evaluated', observed: options[observedKey], on_the_play: first, opp_archetype: arch,
      guide_sources: [...new Set([...plans, ...rules].map((x: any) => x.source ?? x.name))],
      observed_guide_conflicts: screening.find(x => x.key === observedKey)?.guide_conflicts ?? [], substitutions: Object.fromEntries(proxies),
      observed_win_rate: obs.length ? obs.reduce((a: number, x: any) => a + score(x, d.seat), 0) / obs.length : null,
      replay_winner: row.label.winner, repeat_identical: repeat, arms_sha256: sha(arms),
      arms_complete: Object.values(arms).flat().filter((a: any) => a.status === 'complete').length,
      arms_total: Object.values(arms).flat().length, menu_size: screening.length,
      screening: screening.map(({key: _k, ...x}) => x), comparisons, arms});
  }
  writeFileSync(resolve(arg('--output', 'mulligan.json')), JSON.stringify({schema: 1, method: 'paired-seed full games from the opening hand', decisions: out}));
  process.exit(0);
}

if (mode === 'calibrate') {
  // Observed action only, at each search level: does the simulator's win rate from real
  // positions match what actually happened? Lower Brier is better; 0.25 is a coin flip.
  const levels = arg('--search-levels', '0:0,0:64').split(',');
  const rows: any[] = [];
  for (const level of levels) {
    [searchNodes, oppNodes] = level.split(':').map(Number);
    // Deterministic cap so calibration time stays bounded: the lowest hashes are kept.
    const cap = Number(arg('--max-decisions', '120'));
    const usable = input.filter((row: any) => archetypes[matchups[row.game]] && row.input)
      .sort((a: any, b: any) => sha([a.game, a.frame]).localeCompare(sha([b.game, b.frame]))).slice(0, cap);
    for (const row of usable) {
      const d = row.input, file = archetypes[matchups[row.game]];
      if (!d || d.other_pending || !file) continue;
      const parsed = parseDeckList(readFileSync(resolve(file), 'utf8')); if (parsed.problems.length) continue;
      let sd: any; try { proxies.clear(); sd = substitute(d); } catch { continue; }
      const arms: any[] = [];
      for (let w = 1; w <= worlds; w++) for (const policy of policies) {
        try { arms.push(arm(sd, multiset(parsed.cards), row.label.selected, w, policy)); } catch { /* counted below */ }
      }
      if (!arms.length) continue;
      const p = arms.reduce((a, r) => a + (r.winner === d.seat ? 1 : r.winner === null ? 0.5 : 0), 0) / arms.length;
      rows.push({level, game: row.game, frame: row.frame, matchup: matchups[row.game], predicted_win: p,
        actual_win: row.label.winner === row.label.perspective ? 1 : 0, arms: arms.length, substitutions: Object.fromEntries(proxies)});
    }
  }
  const summary = levels.map(level => { const r = rows.filter(x => x.level === level); const n = r.length || 1;
    return {search: level, decisions: r.length, games: new Set(r.map(x => x.game)).size,
      mean_predicted: r.reduce((a, x) => a + x.predicted_win, 0) / n, actual_rate: r.reduce((a, x) => a + x.actual_win, 0) / n,
      brier: r.reduce((a, x) => a + (x.predicted_win - x.actual_win) ** 2, 0) / n}; });
  writeFileSync(resolve(arg('--output', 'calibration.json')), JSON.stringify({schema: 1, worlds, summary, rows}));
  process.exit(0);
}

function score(row: any, seat: number) { return row.winner === seat ? 1 : row.winner === null ? 0.5 : 0; }
const scoreOld = (row: any, seat: number) => row.winner === seat ? 1 : row.winner === null ? 0.5 : 0;
const out: any[] = [];
for (const row of input) {
  const d = row.input, matchup = matchups[row.game];
  const file = archetypes[matchup];
  const base = {game: row.game, frame: row.frame, seat: d?.seat, matchup, state_sha256: d?.state_sha256, menu_sha256: d?.menu_sha256,
    horizon_turns: horizon, worlds, policies, hidden_information: 'own deck/ink and opponent hand/ink/deck sampled per world from decklists minus visible cards'};
  if (!d || d.other_pending || !file) { out.push({...base, status: 'inconclusive', reason: !file ? 'no archetype list for matchup' : 'overlapping prompt'}); continue; }
  const parsed = parseDeckList(readFileSync(resolve(file), 'utf8')); if (parsed.problems.length) { out.push({...base, status: 'inconclusive', reason: parsed.problems.join('; ')}); continue; }
  const oppList = multiset(parsed.cards);
  let sd: any;
  try { proxies.clear(); sd = substitute(d); } catch (e: any) { out.push({...base, status: 'inconclusive', reason: String(e.message)}); continue; }
  const substitutions = Object.fromEntries(proxies);
  const arms = decide(sd, oppList), again = decide(sd, oppList);
  const repeat = sha(arms) === sha(again);
  // Label is read only now, after every arm is played.
  const observed = row.label.selected;
  const comparisons = d.legal.filter((t: string) => t !== observed).map((alt: string) => {
    const pairs = arms[alt].map((a: any, k: number) => [arms[observed][k], a]).filter(([o, a]: any) => o.status === 'complete' && a.status === 'complete');
    const diffs = pairs.map(([o, a]: any) => score(a, d.seat) - score(o, d.seat));
    const better = diffs.filter((x: number) => x > 0).length, worse = diffs.filter((x: number) => x < 0).length;
    const lore = pairs.map(([o, a]: any) => ((a.lore[0] ?? 0) - (a.lore[1] ?? 0)) - ((o.lore[0] ?? 0) - (o.lore[1] ?? 0)));
    const discordant = better + worse;
    const verdict = discordant >= 5 && better >= 2 * worse && better > worse ? 'positive' : discordant >= 5 && worse >= 2 * better && worse > better ? 'negative' : 'inconclusive';
    return {alternative: alt, pairs: pairs.length, alt_better: better, alt_worse: worse,
      mean_outcome_delta: diffs.length ? diffs.reduce((a: number, b: number) => a + b, 0) / diffs.length : null,
      mean_lore_margin_delta: lore.length ? lore.reduce((a: number, b: number) => a + b, 0) / lore.length : null, verdict};
  });
  const complete = Object.values(arms).flat().filter((a: any) => a.status === 'complete').length;
  out.push({...base, status: 'evaluated', observed, alternatives: d.legal.filter((t: string) => t !== observed),
    replay_winner: row.label.winner, repeat_identical: repeat, substitutions, arms_sha256: sha(arms), arms_complete: complete,
    arms_total: Object.values(arms).flat().length, arms, comparisons});
}
writeFileSync(resolve(arg('--output', 'continuation.json')), JSON.stringify({schema: 1, method: 'paired-seed continuation from native decision positions', decisions: out}));
