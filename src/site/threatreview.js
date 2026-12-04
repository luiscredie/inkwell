// Ameaças de vitória do adversário (Jogos › revisão do jogo). Reads only: no page, no network, no storage.
//
// For each of your turns, from the game log alone:
//   1. the board is rebuilt from the recorded actions (play, shift, quest, challenge, sing, damage, banish);
//   2. at the end of your turn, the lore the opponent can reach on the next turn with the cards in play is measured
//      with the simulator's rules engine (site/coach/rules-engine.js, built from legacy/site/sim/game.js):
//        demonstrable  the cards in play reach 20, every card in play has its text modelled by the engine, every
//                      counted character was seen in the last two turns, and nothing in the log is missing;
//        concrete      the cards in play reach 20 by their printed lore, but something above is not certain;
//        hypothetical  the cards in play fall short by HYP_GAP or less: the rest would have to come from cards
//                      not seen (hand, draws: Shift onto a dry character, songs, effects);
//   3. when the threat was still there at the end of your turn, the engine searches what your characters in play
//      could legally do from the start of that turn (quests and challenges only: your hand is not recorded) for a
//      line that wins first or brings the opponent below 20. Nothing is invented: a line is shown only if the
//      engine played it, and a line that depends on an unmodelled card or on a choice the engine made is marked so;
//   4. the verdict never calls it a mistake when no line was found.
//
// Sources of doubt the log cannot remove, always said on the page: cards returned to hand or put into the inkwell
// from play are not recorded; neither is your hand. These are chances on the cards in play, not predictions.
(function (root) {
  "use strict";
  const WIN = 20, HYP_GAP = 4, NODE_LIMIT = 20000, SHOW = 3;
  const other = (s) => (s === "p1" ? "p2" : "p1");
  const norm = (s) => String(s || "").toLowerCase().replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();

  // ---------- catalogue: the engine's definitions, with the printings the engine skips mapped to their card ----------
  function catalogue(R, rawCards) {
    const { defs } = R.loadInkwellCatalog(rawCards);
    R.applyImplementations(defs, undefined, { vanilla: "all" });
    const byName = new Map();
    for (const d of defs.values()) if (!byName.has(norm(d.fullName))) byName.set(norm(d.fullName), d);
    const raw = new Map(rawCards.map((c) => [c.card_id, c]));
    const resolve = (id) => (id && (defs.get(id) || byName.get(norm(raw.get(id)?.name_en)))) || null;
    return { R, defs, resolve, byName };
  }

  // ---------- the board, rebuilt from the log ----------
  const DEALT = /\((\d+) dealt, (\d+) taken\)/;
  function rebuild(log, cat) {
    const me = (log?.players || []).find((p) => p?.is_me)?.seat;
    if (!me) return null;
    const board = { p1: [], p2: [] }, incomplete = { p1: [], p2: [] };
    let uid = 0;
    const lore = { p1: 0, p2: 0 }, turns = [];
    const typeOf = (id) => cat.resolve(id)?.type || null;
    const add = (seat, id, t, extra = {}) => {
      const d = cat.resolve(id);
      const inst = { uid: ++uid, card_id: id, defId: d?.defId || null, exerted: false, drying: d?.type === "character", damage: 0, known: !!d, seen: t, ...extra };
      board[seat].push(inst);
      return inst;
    };
    const find = (seat, id, prefer = () => true) => {
      const all = board[seat].filter((x) => x.card_id === id || (x.defId && x.defId === cat.resolve(id)?.defId));
      if (!all.length) return null;
      const live = all.filter((x) => !x.gone), fit = live.filter(prefer);
      const pool = fit.length ? fit : live.length ? live : all.filter(prefer).length ? all.filter(prefer) : all, pick = pool[0];
      // copies that fit equally well but are in different states: which one the log meant is not certain
      if (pool.some((x) => x.exerted !== pick.exerted || x.damage !== pick.damage || x.drying !== pick.drying)) pool.forEach((x) => (x.known = false));
      return pick;
    };
    // a card counted as banished that acts later is alive: the log missed a damage removal; its state stays uncertain
    const revive = (x) => { if (x.gone) { x.gone = false; x.alive = true; x.known = false; } };
    const remove = (seat, inst) => { board[seat] = board[seat].filter((x) => x !== inst); };
    const snap = () => JSON.parse(JSON.stringify(board));
    const note = (seat, t, what) => incomplete[seat].push({ turn: t, what });
    // a modelled card whose ability, when it fires, leaves an effect with a duration (a buff, a keyword, a restriction):
    // the rebuilt board does not replay triggered abilities, so that effect is not on it. Said, for the next two turns.
    const LASTING = /"kind":"(modify|grantKeywords|grantTriggered|restrict|bindTarget)"[^]*?"duration"|"duration"[^]*?"kind":"(modify|grantKeywords|grantTriggered|restrict|bindTarget)"/;
    const lasting = (id, on) => (cat.resolve(id)?.abilities || []).some((ab) => ab.kind !== "static" && (ab.kind === "activated" ? on === "activate" : ab.when?.on === on) && LASTING.test(JSON.stringify(ab.effect || {})));
    const lastingNote = (seat, t, id, on) => { if (lasting(id, on)) note(seat, t, "lasting_effect_not_replayed"); };

    for (const turn of log.turns || []) {
      const A = turn.player, t = turn.number;
      if (A !== "p1" && A !== "p2") continue;
      for (const x of board[A]) { x.exerted = false; x.drying = false; }
      const start = { board: snap(), lore: { ...lore }, incomplete: JSON.parse(JSON.stringify(incomplete)) };
      const acts = [];
      for (const a of turn.actions || []) {
        const by = a.by === "p1" || a.by === "p2" ? a.by : A;
        switch (a.type) {
          case "play": {
            if (!a.card_id) { note(by, t, "unresolved_play"); break; }
            const ty = typeOf(a.card_id);
            if (ty === "character" || ty === "location" || ty === "item") add(by, a.card_id, t);
            else if (!ty) note(by, t, "unknown_card");
            lastingNote(by, t, a.card_id, "played");
            acts.push({ kind: "play", card_id: a.card_id, by });
            break;
          }
          case "shift": {
            const onto = a.targets?.[0] && find(by, a.targets[0], (x) => !x.exerted);
            if (!a.card_id) { note(by, t, "unresolved_play"); break; }
            if (onto) {
              const d = cat.resolve(a.card_id);
              Object.assign(onto, { card_id: a.card_id, defId: d?.defId || null, known: onto.known && !!d, seen: t });
            } else { add(by, a.card_id, t); note(by, t, "shift_target_missing"); }
            acts.push({ kind: "shift", card_id: a.card_id, by });
            break;
          }
          case "quest": {
            let x = a.card_id && find(by, a.card_id, (y) => !y.exerted && !y.drying);
            if (!x) { if (a.card_id) x = add(by, a.card_id, t); note(by, t, "quest_without_entry"); }
            if (x) { x.exerted = true; x.seen = t; revive(x); if (+a.value > 0) x.obs = Math.max(x.obs || 0, +a.value); }
            lastingNote(by, t, a.card_id, "quests");
            acts.push({ kind: "quest", card_id: a.card_id, by, value: a.value });
            break;
          }
          case "challenge": {
            const at = a.card_id && find(by, a.card_id, (y) => !y.exerted);
            const tgId = a.targets?.[0];
            const tg = tgId && find(other(by), tgId, (y) => y.exerted || typeOf(tgId) === "location");
            if (!at || !tg) note(by, t, "challenge_card_missing");
            if (at) { at.exerted = true; at.seen = t; revive(at); }
            const m = DEALT.exec(a.text || "");
            if (m) { if (tg) tg.damage += +m[1]; if (at) at.damage += +m[2]; }
            else { if (tg) tg.known = false; if (at) at.known = false; }
            if (tg) tg.seen = t;
            lastingNote(by, t, a.card_id, "challenges");
            acts.push({ kind: "challenge", card_id: a.card_id, target: tgId || null, by });
            break;
          }
          case "sing": {
            const names = String(a.text || "").replace(/^sung by /, "").split(",").map((s) => norm(s)).filter(Boolean);
            for (const n of names) {
              const x = board[by].find((y) => !y.exerted && norm(cat.resolve(y.card_id)?.fullName) === n);
              if (x) { x.exerted = true; x.seen = t; revive(x); } else note(by, t, "singer_missing");
            }
            if (!names.length) note(by, t, "singer_missing");
            lastingNote(by, t, a.card_id, "played");
            acts.push({ kind: "sing", card_id: a.card_id, by });
            break;
          }
          case "damage": {
            const id = a.targets?.[0];
            const x = id && (find(other(A), id) || find(A, id));
            if (x) { x.damage += Math.max(0, +a.value || 0); x.seen = t; } else if (id) note(A, t, "damage_target_missing");
            break;
          }
          case "banish": {
            const hurt = (y) => y.damage > 0 || !y.known;   // the copy that took damage is the one banished
            const x = a.card_id && (find(by, a.card_id, hurt) || find(other(by), a.card_id, hurt));
            const seat = x && (board[by].includes(x) ? by : other(by));
            if (x) remove(seat, x); else note(by, t, "banish_without_entry");
            break;
          }
          case "activate": {
            const x = a.card_id && find(by, a.card_id);
            if (x) { x.known = false; x.seen = t; revive(x); }   // an ability can exert, ready, move or change the card
            lastingNote(by, t, a.card_id, "activate");
            acts.push({ kind: "activate", card_id: a.card_id, by });
            break;
          }
          case "ink":
            if (!a.card_id && /from play/.test(a.text || "")) note(by, t, "left_play_unrecorded");
            break;
          default: break;
        }
      }
      // damage at or above the printed willpower with no banish in the log: most likely banished (CR: a character with
      // damage equal to or above its willpower is banished). Kept out of the low estimate, kept in the high one.
      for (const seat of ["p1", "p2"]) for (const x of board[seat]) {
        const d = cat.resolve(x.card_id);
        if (!x.gone && !x.alive && d?.type === "character" && d.willpower != null && x.damage >= d.willpower) { x.gone = true; x.known = false; note(seat, t, "implied_banish"); }
      }
      if (turn.lore_end) { lore.p1 = +turn.lore_end.p1 || 0; lore.p2 = +turn.lore_end.p2 || 0; }
      turns.push({ number: t, player: A, start, end: { board: snap(), lore: { ...lore }, incomplete: JSON.parse(JSON.stringify(incomplete)) }, acts });
    }
    return { me, turns };
  }

  // ---------- an engine game for one moment of the rebuilt board (you = player 0) ----------
  function engineGame(cat, snap, me, active) {
    const R = cat.R, opp = other(me), idx = { [me]: 0, [opp]: 1 };
    const state = { cards: new Map(), bag: [], continuousEffects: [], players: [R.newPlayerState(0), R.newPlayerState(1)],
      startingPlayer: idx[active], activePlayer: idx[active], turnNumber: 1, phase: "main", startStep: null, winner: null, endReason: null };
    const g = new R.Game(cat.defs, state, "threat");
    g.choices = 0;
    const ask = (name) => (...args) => { if (name !== "confirmOptional") g.choices++; return R_FIRST[name](...args); };
    // "you may" effects are declined: the search looks only at lore and challenges, and declining is always legal.
    // Any other choice the engine has to make marks the line as depending on it.
    const R_FIRST = { orderTriggers: () => 0, chooseTargets: (_g, _p, r) => r.pool.slice(0, r.max), confirmOptional: () => false,
      chooseOption: () => 0, chooseCardInHand: (_g, _p, h) => h[0], chooseFromCards: (_g, _p, r) => r.pool.slice(0, r.max) };
    g.decisions = Object.fromEntries(Object.keys(R_FIRST).map((k) => [k, ask(k)]));
    const map = new Map();   // engine id -> rebuilt instance
    let id = 0, unknown = [], gone = [];
    for (const seat of [me, opp]) {
      state.players[idx[seat]].lore = snap.lore[seat];
      for (const x of snap.board[seat]) {
        if (x.gone) { gone.push({ seat, x }); continue; }
        if (!x.defId || !cat.defs.has(x.defId)) { unknown.push(x); continue; }
        const c = R.newCardInstance(++id, x.defId, idx[seat]);
        Object.assign(c, { zone: "play", faceDown: false, exerted: !!x.exerted, drying: !!x.drying, damage: x.damage || 0 });
        state.cards.set(c.id, c); state.players[idx[seat]].play.push(c.id); map.set(c.id, x);
      }
    }
    return { g, map, unknown, gone, idx };
  }

  // the lore the opponent (player 1) can reach on their next turn with what is in play.
  //   low:  the engine's lore (printed + modelled effects), without the characters most likely banished;
  //   high: each character at the most it was seen questing for, and the likely-banished ones counted too.
  // Threats are measured on low (nothing claimed above what is printed); answers must hold on high.
  function reach(cat, g, { confirmedFrom = null, map = null, high = false, gone = [] } = {}) {
    const R = cat.R, p = g.state.players[1];
    let total = p.lore;
    const parts = [];
    for (const id of p.play) {
      const d = g.def(id);
      if (d.type === "location") { const v = R.loreOf(g, id); if (v) { total += v; parts.push({ id, lore: v, kind: "location" }); } continue; }
      if (d.type !== "character") continue;
      if (!R.canQuest(g, id) || R.isRestricted(g, id, "quest")) continue;
      if (confirmedFrom !== null && (map.get(id)?.seen ?? -1) < confirmedFrom) continue;
      let v = R.loreOf(g, id);
      if (high && map) v = Math.max(v, map.get(id)?.obs || 0);
      if (v > 0) { total += v; parts.push({ id, lore: v, kind: "character" }); }
    }
    if (high) for (const { seat, x } of gone) if (seat !== "me") { const d = cat.resolve(x.card_id); total += Math.max(d?.lore || 0, x.obs || 0); }
    return { total, parts };
  }

  function modelled(cat, g, map, unknown, inc, turnNumber = 0) {
    const bad = [];
    for (const [id, x] of map) {
      const d = g.def(id);
      if (!d.implemented) bad.push({ card_id: x.card_id, why: "text_not_modelled" });
      else if (!x.known) bad.push({ card_id: x.card_id, why: "state_uncertain" });
    }
    for (const x of unknown) bad.push({ card_id: x.card_id, why: "not_in_engine" });
    const gaps = [...new Set([...inc.p1, ...inc.p2].filter((n) => n.what !== "lasting_effect_not_replayed" || n.turn >= turnNumber - 1).map((n) => n.what))];
    // two different reasons for doubt, reported apart: what the engine does not model, and what the log does not say
    const coverage = bad.filter((b) => b.why !== "state_uncertain").length;
    const information = bad.filter((b) => b.why === "state_uncertain").length + gaps.length;
    return { ok: !bad.length && !gaps.length, bad, gaps, coverage, information };
  }

  // ---------- the engine's search from the start of your turn: quests and challenges by your characters in play ----------
  function search(cat, start, me) {
    const R = cat.R;
    const { g, map, unknown, gone } = engineGame(cat, start, me, me);
    const oppGone = gone.filter((y) => y.seat !== me).map((y) => ({ seat: "opp", x: y.x }));
    let nodes = 0, partial = false;
    const lines = [], seen = new Set();
    const sig = () => [...g.state.cards.values()].filter((c) => c.zone === "play").map((c) => `${c.id}:${+c.exerted}:${c.damage}`).sort().join("|") + `#${g.state.players[0].lore}`;
    const path = [];
    const goal = () => {
      if (g.state.winner === 0 || g.state.players[0].lore >= WIN) return "win";
      if (reach(cat, g, { map, high: true, gone: oppGone }).total < WIN) return "defend";
      return null;
    };
    const describe = (a) => (a.kind === "quest" ? { kind: "quest", card_id: map.get(a.card)?.card_id } : { kind: "challenge", card_id: map.get(a.attacker)?.card_id, target: map.get(a.target)?.card_id });
    const used = (a) => (a.kind === "quest" ? [a.card] : [a.attacker, a.target]);
    function dfs() {
      if (++nodes > NODE_LIMIT) { partial = true; return; }
      const k = sig(); if (seen.has(k)) return; seen.add(k);
      const why = goal();
      if (why) {
        const cards = new Set(path.flatMap((p) => p.used));
        const notModelled = [...cards].filter((id) => !g.def(id).implemented || !map.get(id)?.known).map((id) => map.get(id)?.card_id);
        // an opponent character left in play whose text is not modelled and that was never seen questing: its lore is not known
        const unseenLore = why === "defend" ? g.state.players[1].play.filter((id) => g.def(id).type === "character" && !g.def(id).implemented && !map.get(id)?.obs).map((id) => map.get(id)?.card_id) : [];
        lines.push({ goal: why, steps: path.map((p) => p.step), choices: g.choices > 0, notModelled: [...new Set(notModelled)], unseenLore: [...new Set(unseenLore)], my_lore: g.state.players[0].lore, opp_reach: reach(cat, g, { map, high: true, gone: oppGone }).total });
        return;
      }
      for (const a of R.legalActions(g)) {
        if (a.kind !== "quest" && a.kind !== "challenge") continue;
        const cp = g.checkpoint("threat"), ch = g.choices;
        try {
          R.applyAction(g, a);
          path.push({ step: describe(a), used: used(a) });
          dfs();
          path.pop();
        } catch (e) { if (!(e instanceof R.IllegalActionError)) throw e; }
        finally { g.restore(cp); g.choices = ch; }
        if (partial) return;
      }
    }
    dfs();
    const key = (l) => l.goal + ":" + l.steps.map((s) => JSON.stringify(s)).sort().join(",");
    const uniq = [...new Map(lines.map((l) => [key(l), l])).values()].sort((a, b) => a.steps.length - b.steps.length || (a.goal === "win" ? -1 : 1));
    // your characters whose text the engine does not model: they may have had options the search could not try
    const mineUnmodelled = [...map].filter(([id, x]) => g.def(id).type === "character" && g.state.cards.get(id).owner === 0 && (!g.def(id).implemented || !x.known)).map(([, x]) => x.card_id);
    return { lines: uniq.slice(0, SHOW), total: uniq.length, partial, nodes, unknown: unknown.map((x) => x.card_id), mineUnmodelled: [...new Set(mineUnmodelled)] };
  }

  // ---------- one finding per turn of yours where a threat was there at its start or at its end ----------
  function level(cat, snap, me, turnNumber) {
    const { g, map, unknown, gone } = engineGame(cat, snap, me, me);
    const oppGone = gone.filter((y) => y.seat !== me).map((y) => ({ seat: "opp", x: y.x }));
    const all = reach(cat, g, { map }), confirmed = reach(cat, g, { confirmedFrom: turnNumber - 1, map }), high = reach(cat, g, { map, high: true, gone: oppGone });
    const m = modelled(cat, g, map, unknown, snap.incomplete, turnNumber);
    for (const y of gone) m.bad.push({ card_id: y.x.card_id, why: "likely_banished" });
    if (gone.length) { m.ok = false; m.information += gone.length; }
    const counted = all.parts.map((p) => ({ card_id: map.get(p.id).card_id, lore: p.lore, observed: map.get(p.id).obs || null, kind: p.kind, confirmed: (map.get(p.id).seen ?? -1) >= turnNumber - 1, modelled: g.def(p.id).implemented && map.get(p.id).known }));
    let lvl = null;
    if (all.total >= WIN) lvl = m.ok && confirmed.total >= WIN ? "demonstrable" : "concrete";
    else if (WIN - all.total <= HYP_GAP) lvl = "hypothetical";
    return { level: lvl, opp_lore: snap.lore[other(me)], my_lore: snap.lore[me], reach: all.total, reach_confirmed: confirmed.total, reach_high: high.total, gap: Math.max(0, WIN - all.total), counted, doubts: m };
  }

  function review(log, cat) {
    const rb = rebuild(log, cat);
    if (!rb) return { status: "no_player", findings: [] };
    const { me, turns } = rb, opp = other(me), out = [];
    const winner = log?.result?.winner ?? null;
    for (let i = 0; i < turns.length; i++) {
      const T = turns[i];
      if (T.player !== me) continue;
      const next = turns.slice(i + 1).find((x) => x.player === opp) || null;
      const iWon = T.end.lore[me] >= WIN || (winner === me && !turns.slice(i + 1).length);
      const startSnap = { ...T.start, lore: T.start.lore }, endSnap = T.end;
      const before = level(cat, startSnap, me, T.number), after = iWon ? null : level(cat, endSnap, me, T.number);
      const outcome = next ? { opp_lore_after: next.end.lore[opp], opp_won: next.end.lore[opp] >= WIN || (winner === opp && !turns.slice(turns.indexOf(next) + 1).length) }
        : { opp_lore_after: null, opp_won: null };
      const decision = T.acts.filter((a) => a.by === me);
      const strong = (l) => l === "demonstrable" || l === "concrete";
      if (after && strong(after.level)) {
        const s = search(cat, T.start, me);
        const usable = s.lines.filter((l) => !l.choices && !l.notModelled.length && !(l.unseenLore || []).length);
        const verdict = usable.length ? "unanswered_with_answer" : s.lines.length ? "inconclusive" : s.partial ? "inconclusive" : "no_answer_found";
        out.push({ turn: T.number, kind: "threat", ...after, decision, alternatives: s, verdict, outcome });
      } else if (strong(before.level) && (iWon || (after && !strong(after.level)))) {
        out.push({ turn: T.number, kind: "answered", ...before, decision, verdict: iWon ? "won_first" : "answered", after: after && { reach: after.reach, level: after.level }, outcome });
      } else if (after && after.level === "hypothetical") {
        out.push({ turn: T.number, kind: "hypothetical", ...after, decision, verdict: "depends_on_hidden", outcome });
      } else if (outcome.opp_won && after && !after.level) {
        // the opponent won with what the board did not show: said, never hidden
        out.push({ turn: T.number, kind: "unseen", ...after, decision, verdict: "not_on_board", outcome });
      }
    }
    return { status: "ok", me, findings: out };
  }

  const api = { catalogue, rebuild, review, search, level, WIN, HYP_GAP, NODE_LIMIT };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.INKWELL_THREAT = api;
})(typeof window !== "undefined" ? window : globalThis);
