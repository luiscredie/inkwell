// Ameaças de vitória (src/site/threatreview.js) on the simulator's engine (site/coach/rules-engine.js) and the real catalogue.
// Run: node tools/threatreview.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../site/coach/rules-engine.js', import.meta.url), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(new URL('../src/site/threatreview.js', import.meta.url), 'utf8'), ctx);
const R = ctx.window.INKWELL_RULES, TH = ctx.window.INKWELL_THREAT;
const cards = JSON.parse(fs.readFileSync(new URL('../site/data/cards.json', import.meta.url), 'utf8').replace(/^﻿/, '')).cards;
const cat = TH.catalogue(R, cards);

let ok = 0, bad = 0;
const t = (name, cond, detail = '') => { if (cond) ok++; else { bad++; console.log(`✗ ${name}${detail ? ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`); } };

// cards (printed stats; the engine models every one of these unless said)
const STITCH = 'LOR1-125';   // 4/6, lore 3
const HANS = 'LOR1-78';      // 3/3, lore 3
const CHIEF = 'LOR1-143';    // 3/6, lore 3, Support
const MAUI = 'LOR1-185';     // 8/8, lore 3
const MINNIE = 'LOR1-116';   // 1/3, lore 1
const TAILOR = 'LOR1-115';   // Mickey Brave Little Tailor: 5/5, lore 4, Evasive
const HERC = 'LOR1-181';     // 3/3, lore 1, Bodyguard
const ARIEL = 'LOR1-1';      // text not modelled by the engine, lore 2
const ABU = 'LOR1-103';      // 3/2, lore 2

const play = (by, card_id) => ({ by, type: 'play', card_id });
const quest = (by, card_id, value) => ({ by, type: 'quest', card_id, value });
const chal = (by, card_id, target, dealt, taken) => ({ by, type: 'challenge', card_id, targets: [target], ...(dealt !== undefined ? { text: `(${dealt} dealt, ${taken} taken)` } : {}) });
const banish = (by, card_id) => ({ by, type: 'banish', card_id });
const T = (number, player, actions, p1, p2) => ({ number, player, actions, lore_end: { p1, p2 } });
const game = (turns, winner = null) => ({ players: [{ seat: 'p1', is_me: true, went_first: true }, { seat: 'p2', is_me: false, went_first: false }], turns, result: { winner, final_lore: turns.at(-1).lore_end } });

// the opponent builds 15 lore with Stitch and Hans in play (both quest on turn 4); you have Maui (and Minnie) in play
const base = (mine = [MAUI]) => [
  T(1, 'p1', mine.map((c) => play('p1', c)), 0, 0),
  T(2, 'p2', [play('p2', STITCH)], 0, 9),
  T(3, 'p1', [], 0, 9),
  T(4, 'p2', [play('p2', HANS), quest('p2', STITCH, 3)], 0, 12),
  T(5, 'p1', [], 0, 12),
  T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 0, 18 - 3),   // 15 after the two quests (from 9)
];
const find = (r, turn) => r.findings.find((f) => f.turn === turn);

// ---------- demonstrable threat; Maui could have banished Stitch: "had an answer" ----------
{
  const log = game([...base(), T(7, 'p1', [quest('p1', MAUI, 3)], 3, 15), T(8, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 3, 21)], 'p2');
  const snapshot = JSON.stringify(log);
  const r = TH.review(log, cat), f = find(r, 7);
  t('A: finding on turn 7', !!f, r.findings);
  t('A: demonstrable', f?.level === 'demonstrable', f?.level);
  t('A: reach 21 from 15', f?.reach === 21 && f?.opp_lore === 15);
  t('A: evidence counts Stitch and Hans', f?.counted.map((c) => c.card_id).sort().join() === [HANS, STITCH].sort().join());
  t('A: an answer was found', f?.verdict === 'unanswered_with_answer', f?.verdict);
  const line = f?.alternatives.lines.find((l) => l.goal === 'defend');
  t('A: the answer is Maui challenging Stitch', line && line.steps.some((s) => s.kind === 'challenge' && s.card_id === MAUI && s.target === STITCH), f?.alternatives.lines);
  t('A: shown lines are modelled and need no choice', f?.alternatives.lines.every((l) => !l.choices && !l.notModelled.length));
  t('A: decision recorded', f?.decision.some((a) => a.kind === 'quest' && a.card_id === MAUI));
  t('A: outcome: the opponent won', f?.outcome.opp_won === true && f?.outcome.opp_lore_after === 21);
  t('A: the log is only read', JSON.stringify(log) === snapshot);
}

// ---------- recovery: Maui banishes Stitch → answered ----------
{
  const log = game([...base(), T(7, 'p1', [chal('p1', MAUI, STITCH, 8, 4), banish('p2', STITCH)], 0, 15), T(8, 'p2', [quest('p2', HANS, 3)], 0, 18)]);
  const f = find(TH.review(log, cat), 7);
  t('B: answered', f?.kind === 'answered' && f?.verdict === 'answered', f);
  t('B: threat at the start was demonstrable', f?.level === 'demonstrable');
  t('B: after the turn the reach is 18', f?.after?.reach === 18, f?.after);
  t('B: outcome: no win', f?.outcome.opp_won === false);
}

// ---------- recovery: you win first ----------
{
  const turns = base(); turns[4] = T(5, 'p1', [quest('p1', MAUI, 3)], 17, 12);
  const log = game([...turns, T(7, 'p1', [quest('p1', MAUI, 3)], 20, 15)], 'p1');
  const f = find(TH.review(log, cat), 7);
  t('C: won first', f?.kind === 'answered' && f?.verdict === 'won_first', f);
}
{   // the engine finds "quest to win" when you did something else
  const turns = base(); turns[4] = T(5, 'p1', [quest('p1', MAUI, 3)], 17, 12); turns[5].lore_end.p1 = 17;
  const log = game([...turns, T(7, 'p1', [], 17, 15), T(8, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 17, 21)], 'p2');
  const f = find(TH.review(log, cat), 7);
  t('C2: a winning line was available', f?.verdict === 'unanswered_with_answer' && f?.alternatives.lines.some((l) => l.goal === 'win'), f?.alternatives);
}

// ---------- no possible defence: never called a mistake ----------
{   // Minnie (1 strength) cannot banish anything: nothing found
  const log = game([...base([MINNIE]), T(7, 'p1', [quest('p1', MINNIE, 1)], 1, 15), T(8, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 1, 21)], 'p2');
  const f = find(TH.review(log, cat), 7);
  t('D: threat', f?.kind === 'threat' && f?.level === 'demonstrable');
  t('D: no answer found, not a mistake', f?.verdict === 'no_answer_found' && f?.alternatives.lines.length === 0, f?.alternatives);
  t('D: search complete', f?.alternatives.partial === false);
}
{   // Evasive: Maui cannot challenge Mickey (Evasive) and Mickey + Stitch reach 20 without Hans
  const turns = [
    T(1, 'p1', [play('p1', MAUI)], 0, 0), T(2, 'p2', [play('p2', STITCH)], 0, 6), T(3, 'p1', [], 0, 6),
    T(4, 'p2', [play('p2', TAILOR), quest('p2', STITCH, 3)], 0, 9), T(5, 'p1', [], 0, 9),
    T(6, 'p2', [quest('p2', TAILOR, 4), quest('p2', STITCH, 3)], 0, 16),
    T(7, 'p1', [chal('p1', MAUI, STITCH, 8, 4), banish('p2', STITCH)], 0, 16),
  ];
  const f = find(TH.review(game([...turns, T(8, 'p2', [quest('p2', TAILOR, 4)], 0, 20)], 'p2'), cat), 7);
  t('E: Evasive stays: threat after banishing Stitch', f?.kind === 'threat' && f?.reach === 20, f);
  t('E: no answer: Evasive cannot be challenged by Maui', f?.verdict === 'no_answer_found', f?.alternatives);
}
{   // Bodyguard: an exerted Hercules must be challenged first; one challenger cannot reach Stitch
  const turns = [
    T(1, 'p1', [play('p1', MAUI)], 0, 0), T(2, 'p2', [play('p2', STITCH), play('p2', HERC)], 0, 9), T(3, 'p1', [], 0, 9),
    T(4, 'p2', [play('p2', HANS), quest('p2', STITCH, 3), quest('p2', HERC, 1)], 0, 13), T(5, 'p1', [], 0, 13),
    T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HERC, 1)], 0, 17 - 4),
  ];
  // opponent at 13 with Stitch 3 + Hans 3 + Hercules 1 = 20; Maui can only challenge Hercules (Bodyguard) → 19 < 20: an answer
  const f = find(TH.review(game([...turns, T(7, 'p1', [quest('p1', MAUI, 3)], 3, 13), T(8, 'p2', [], 3, 13)]), cat), 7);
  t('F: Bodyguard threat', f?.kind === 'threat' && f?.reach === 20, f);
  const steps = (f?.alternatives.lines || []).flatMap((l) => l.steps);
  t('F: the answer goes through the Bodyguard', steps.length > 0 && steps.every((s) => s.kind !== 'challenge' || s.target === HERC), f?.alternatives.lines);
}

// ---------- false positives ----------
{   // a banished character is not counted
  const log = game([...base(), T(7, 'p1', [chal('p1', MAUI, HANS, 8, 3), banish('p2', HANS)], 0, 15), T(8, 'p2', [quest('p2', STITCH, 3)], 0, 18)]);
  const r = TH.review(log, cat), f = find(r, 7);
  t('G: Hans banished: answered, reach 18', f?.kind === 'answered' && f?.after.reach === 18, f);
}
{   // two copies of Stitch, one banished: only the other counts
  const turns = [
    T(1, 'p1', [play('p1', MAUI)], 0, 0), T(2, 'p2', [play('p2', STITCH), play('p2', STITCH)], 0, 8), T(3, 'p1', [], 0, 8),
    T(4, 'p2', [quest('p2', STITCH, 3), quest('p2', STITCH, 3)], 0, 14), T(5, 'p1', [chal('p1', MAUI, STITCH, 8, 4), banish('p2', STITCH)], 0, 14),
    T(6, 'p2', [quest('p2', STITCH, 3)], 0, 17), T(7, 'p1', [], 0, 17),
  ];
  const r = TH.review(game(turns), cat);
  t('H: one Stitch left: 17 + 3 = 20', find(r, 7)?.reach === 20, find(r, 7));
  t('H: turn 5: two Stitch reach 20, one banished: answered (17 after)', find(r, 5)?.kind === 'answered' && find(r, 5)?.after.reach === 17, find(r, 5));
  t('H: copies told apart by the log: demonstrable', find(r, 5)?.level === 'demonstrable' && find(r, 7)?.level === 'demonstrable', [find(r, 5)?.doubts, find(r, 7)?.doubts]);
}
{   // short by 1: hypothetical, never a threat
  const turns = base(); turns[5] = T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 0, 13);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 13)]), cat), 7);
  t('I: 13 + 6 = 19: hypothetical', f?.kind === 'hypothetical' && f?.gap === 1 && f?.verdict === 'depends_on_hidden', f);
}
{   // short by 5: nothing
  const turns = base(); turns[5] = T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 0, 9);
  t('J: 9 + 6 = 15: nothing', !find(TH.review(game([...turns, T(7, 'p1', [], 0, 9)]), cat), 7));
}
{   // a character not seen for several turns may have left play unrecorded: concrete, not demonstrable
  const turns = [
    T(1, 'p1', [play('p1', MINNIE)], 0, 0), T(2, 'p2', [play('p2', STITCH), play('p2', HANS)], 0, 0), T(3, 'p1', [], 0, 0),
    T(4, 'p2', [quest('p2', HANS, 3)], 0, 11), T(5, 'p1', [], 0, 11), T(6, 'p2', [quest('p2', HANS, 3)], 0, 14), T(7, 'p1', [], 0, 14),
  ];
  const f = find(TH.review(game(turns), cat), 7);
  t('K: Stitch unseen since turn 2: concrete', f?.level === 'concrete' && f?.reach === 20 && f?.reach_confirmed === 17, f);
  t('K: Stitch marked unconfirmed', f?.counted.find((c) => c.card_id === STITCH)?.confirmed === false);
}
{   // the opponent won with what the board did not show
  const turns = base(); turns[5] = T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 0, 8);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 8), T(8, 'p2', [{ by: 'p2', type: 'lore_adjust', value: 12 }], 0, 20)], 'p2'), cat), 7);
  t('L: not on the board', f?.kind === 'unseen' && f?.verdict === 'not_on_board', f);
}

// ---------- incomplete information ----------
{   // a card the engine does not model on the board: concrete; lines through it are not "verified"
  const turns = base([MAUI]); turns[1] = T(2, 'p2', [play('p2', STITCH), play('p2', ARIEL)], 0, 9);
  turns[5] = T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3), quest('p2', ARIEL, 2)], 0, 13);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 13)]), cat), 7);
  t('M: unmodelled card: concrete', f?.level === 'concrete' && f?.reach === 21, f);
  t('M: doubts name the card', f?.doubts.bad.some((b) => b.card_id === ARIEL && b.why === 'text_not_modelled'));
  t('M: answers may exist but are not called verified', ['unanswered_with_answer', 'inconclusive'].includes(f?.verdict));
}
{   // a challenge without its damage: the cards' state is uncertain
  const turns = base([MAUI, ABU]);
  turns[4] = T(5, 'p1', [chal('p1', ABU, STITCH)], 0, 12);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('N: damage unknown: concrete, never demonstrable', f?.level === 'concrete', f?.level);
  t('N: Stitch state uncertain', f?.doubts.bad.some((b) => b.card_id === STITCH && b.why === 'state_uncertain'));
}
{   // an unresolved card entered play
  const turns = base(); turns[3] = T(4, 'p2', [play('p2', HANS), { by: 'p2', type: 'play', card_id: null, card_name: '??' }, quest('p2', STITCH, 3)], 0, 12);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('O: unresolved card: concrete', f?.level === 'concrete' && f?.doubts.gaps.includes('unresolved_play'), f?.doubts);
}
{   // a card put into the inkwell from play is not recorded which: concrete
  const turns = base(); turns[5].actions.push({ by: 'p2', type: 'ink', card_id: null, text: 'from play' });
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('P: left play unrecorded: concrete', f?.level === 'concrete' && f?.doubts.gaps.includes('left_play_unrecorded'));
}
{   // an activated ability: that card's state is uncertain
  const turns = base(); turns[5].actions.push({ by: 'p2', type: 'activate', card_id: HANS, text: 'ability' });
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('Q: activated: concrete', f?.level === 'concrete' && f?.doubts.bad.some((b) => b.card_id === HANS));
}
{   // a quest by a card never seen entering play: counted, and the gap said
  const turns = base(); turns[5].actions.push(quest('p2', ABU, 2));
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 17)]), cat), 7);
  t('R: quest without entry noted', f?.doubts.gaps.includes('quest_without_entry'));
}
{   // two copies in different states and a damage event that does not say which one: not certain
  const turns = [
    T(1, 'p1', [play('p1', MINNIE)], 0, 0), T(2, 'p2', [play('p2', STITCH), play('p2', STITCH), play('p2', HANS)], 0, 8), T(3, 'p1', [], 0, 8),
    T(4, 'p2', [quest('p2', STITCH, 3), { by: 'p2', type: 'damage', value: 1, targets: [STITCH] }, quest('p2', HANS, 3)], 0, 14), T(5, 'p1', [], 0, 14),
  ];
  const f = find(TH.review(game(turns), cat), 5);
  t('U: ambiguous copy: concrete', f?.level === 'concrete' && f?.doubts.bad.some((b) => b.why === 'state_uncertain'), f);
}

// ---------- regressions from the validation on real games (docs/coach-ameacas-validacao.md) ----------
{   // R1 (real game, card ids only): one challenge left the opponent at 20 by the lore Lilo was seen questing for (2, printed 1).
    // Before the fix the page said "had an answer" with that one challenge. Now: no line is "verified"; the two-challenge
    // answer goes through Gaetan Moliere, whose text is not modelled: inconclusive.
  const c = (by, card_id, target, d, k) => chal(by, card_id, target, d, k);
  const turns = [
    T(1, 'p2', [play('p2', 'LOR13-180')], 0, 0), T(2, 'p1', [play('p1', 'LOR11-89')], 0, 0),
    T(3, 'p2', [play('p2', 'LOR11-195'), quest('p2', 'LOR13-180', 1)], 0, 1),
    T(4, 'p1', [play('p1', 'LOR3-90'), c('p1', 'LOR11-89', 'LOR13-180', 2, 1)], 0, 1),
    T(5, 'p2', [{ by: 'p2', type: 'shift', card_id: 'LOR13-31', targets: ['LOR13-180'] }, quest('p2', 'LOR13-31', 3), quest('p2', 'LOR11-195', 2)], 0, 6),
    T(6, 'p1', [play('p1', 'LOR14-178'), c('p1', 'LOR3-90', 'LOR11-195', 0, 1), c('p1', 'LOR11-89', 'LOR11-195', 2, 1), banish('p1', 'LOR11-89'), banish('p2', 'LOR11-195')], 0, 6),
    T(7, 'p2', [play('p2', 'LOR11-13'), play('p2', 'LOR11-13'), play('p2', 'LOR11-2')], 0, 6),
    T(8, 'p1', [play('p1', 'LOR12-80')], 0, 6),
    T(9, 'p2', [play('p2', 'LOR12-22'), play('p2', 'LOR11-3'), quest('p2', 'LOR11-2', 2), quest('p2', 'LOR13-31', 3), quest('p2', 'LOR11-13', 1), quest('p2', 'LOR11-13', 1)], 0, 13),
    T(10, 'p1', [c('p1', 'LOR12-80', 'LOR11-2', 2, 2), banish('p2', 'LOR11-2'), c('p1', 'LOR14-178', 'LOR11-13', 6, 2), banish('p2', 'LOR11-13'), quest('p1', 'LOR3-90', 1)], 2, 13),
    T(11, 'p2', [quest('p2', 'LOR13-31', 3), quest('p2', 'LOR11-13', 1), quest('p2', 'LOR12-22', 2), quest('p2', 'LOR11-3', 1)], 2, 20),
  ];
  const f = find(TH.review(game(turns, 'p2'), cat), 10);
  t('R1: threat, concrete', f?.kind === 'threat' && f?.level === 'concrete' && f?.reach === 20, f);
  t('R1: never "had an answer"', f?.verdict === 'inconclusive', f?.verdict);
  const one = (f?.alternatives.lines || []).find((l) => l.steps.length === 1 && l.goal === 'defend');
  t('R1: one challenge is not an answer (20 by observed lore)', !one, f?.alternatives.lines);
  const two = (f?.alternatives.lines || []).find((l) => l.steps.some((s) => s.target === 'LOR13-31') && l.steps.some((s) => s.card_id === 'LOR12-80'));
  // since lote Core 1 Gaetan Moliere is modelled: the line is no longer held back by him, but by Pudge (LOR11-3), whose
  // text is not modelled and who was never seen questing: its lore is not known, so the answer is still not "verified"
  t('R1: the two-challenge answer is shown and flagged', two && two.opp_reach < 20 && (two.notModelled.includes('LOR12-80') || two.unseenLore.includes('LOR11-3')), f?.alternatives.lines);
}
{   // R2: damage at or above willpower with no banish recorded, and the card never acts again: out of the low estimate,
    // in the high one, said
  const turns = base(); turns[4] = T(5, 'p1', [chal('p1', MAUI, STITCH, 8, 4)], 0, 12); turns[5] = T(6, 'p2', [quest('p2', HANS, 3)], 0, 15);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('R2: Stitch most likely banished: low 18, high 21', f?.reach === 18 && f?.reach_high === 21, f && [f.reach, f.reach_high]);
  t('R2: said as missing information', f?.doubts.bad.some((b) => b.card_id === STITCH && b.why === 'likely_banished') && f?.doubts.information > 0);
}
{   // R3: an unmodelled character seen questing for more than its printed lore: the high estimate uses what was seen
  const turns = base(); turns[1] = T(2, 'p2', [play('p2', STITCH), play('p2', ARIEL)], 0, 9);
  turns[5] = T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3), quest('p2', ARIEL, 4)], 0, 13);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 13)]), cat), 7);
  t('R3: observed 4 > printed 2', f?.reach === 21 && f?.reach_high === 23 && f?.counted.find((x) => x.card_id === ARIEL)?.observed === 4, f && [f.reach, f.reach_high]);
  t('R3: coverage counted apart from information', f?.doubts.coverage >= 1);
}
{   // R4: no defence found, but one of your characters is not modelled: said with the verdict
  const turns = base([MINNIE, ARIEL]); turns[5] = T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 0, 17);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 17)]), cat), 7);
  t('R4: no defence found', f?.verdict === 'no_answer_found', f?.alternatives);
  t('R4: your unmodelled character is named', f?.alternatives.mineUnmodelled.includes(ARIEL), f?.alternatives.mineUnmodelled);
}

{   // R5: an answer that leaves an unmodelled opponent character never seen questing: its lore is unknown, so not "verified"
  const turns = base(); turns[5] = T(6, 'p2', [play('p2', ARIEL), quest('p2', STITCH, 3), quest('p2', HANS, 3)], 0, 13);
  const f = find(TH.review(game([...turns, T(7, 'p1', [quest('p1', MAUI, 3)], 3, 13)]), cat), 7);
  const l = (f?.alternatives.lines || []).find((x) => x.goal === 'defend');
  t('R5: the line names the unknown lore', l && l.unseenLore.includes(ARIEL), f?.alternatives.lines);
  t('R5: inconclusive, not "had an answer"', f?.verdict === 'inconclusive', f?.verdict);
}
{   // R6 (real game J7): damage counted up to willpower, but the card quested afterwards: it is alive (the log missed
    // a damage removal), counted again, and its state stays uncertain
  const turns = base(); turns[4] = T(5, 'p1', [chal('p1', MAUI, STITCH, 8, 4)], 0, 12);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);   // turn 6 of base(): Stitch quests
  t('R6: Stitch acted after the damage: counted (21)', f?.reach === 21, f && [f.reach, f.reach_high]);
  t('R6: and uncertain', f?.level === 'concrete' && f?.doubts.bad.some((b) => b.card_id === STITCH && b.why === 'state_uncertain'), f?.doubts);
}
{   // R7 (lote Core 1): a modelled card whose ability leaves an effect with a duration (Pocahontas - Peacekeeper, played
    // by the opponent last turn): the rebuilt board does not replay it, so the threat is never "demonstrable"
  const turns = base(); turns[5].actions.unshift(play('p2', 'LOR11-22'));
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('R7: lasting effect said, concrete', f?.level === 'concrete' && f?.doubts.gaps.includes('lasting_effect_not_replayed'), f?.doubts);
  const b2 = base(), old = [...b2.slice(0, 1), T(2, 'p2', [play('p2', STITCH), play('p2', 'LOR11-22')], 0, 9), ...b2.slice(2)];
  const g = find(TH.review(game([...old, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('R7: an old one (turn 2) no longer matters', !g?.doubts.gaps.includes('lasting_effect_not_replayed'), g?.doubts);
}
{   // R8 (lote Core 1): a "you may" on quest (Gaetan Moliere, now modelled) is declined, not counted as a choice:
    // a quest-to-win line through him is a usable answer
  const turns = [
    T(1, 'p1', [play('p1', 'LOR12-80')], 0, 0), T(2, 'p2', [play('p2', STITCH), play('p2', HANS)], 0, 0), T(3, 'p1', [quest('p1', 'LOR12-80', 1)], 19, 0),
    T(4, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 19, 15), T(5, 'p1', [], 19, 15), T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 19, 21),
  ];
  const f = find(TH.review(game(turns, 'p2'), cat), 5);
  const win = f?.alternatives.lines.find((l) => l.goal === 'win');
  t('R8: win line through Gaetan, no choice', win && !win.choices && !win.notModelled.length && f?.verdict === 'unanswered_with_answer', f?.alternatives);
}
// ---------- a real duels.ink game (tools/fixtures/duels-game.json): no threat claimed against a game you won ----------
{
  const log = JSON.parse(fs.readFileSync(new URL('./fixtures/duels-game.json', import.meta.url), 'utf8'));
  const t0 = Date.now(), r = TH.review(log, cat), ms = Date.now() - t0;
  t('V: real game reviewed', r.status === 'ok' && r.me === 'p1');
  t('V: no threat or answer claimed (the opponent never got close to winning)', r.findings.every((f) => f.kind === 'hypothetical'), r.findings.map((f) => [f.turn, f.kind]));
  t('V: fast', ms < 2000, String(ms));
}
t('S: no player of yours', TH.review({ players: [{ seat: 'p1' }], turns: [] }, cat).status === 'no_player');
t('S2: empty game', TH.review({ players: [{ seat: 'p1', is_me: true }], turns: [] }, cat).findings.length === 0);

// ---------- the search stays small ----------
{
  const mine = [MAUI, MINNIE, ABU, HERC, STITCH];
  const turns = base(mine);
  const f = find(TH.review(game([...turns, T(7, 'p1', [], 0, 15)]), cat), 7);
  t('T: bounded search', f && f.alternatives.nodes <= TH.NODE_LIMIT + 1 && f.alternatives.lines.length <= 3, f?.alternatives);
}

console.log(`${ok} ok, ${bad} failed`);
if (bad) process.exit(1);
