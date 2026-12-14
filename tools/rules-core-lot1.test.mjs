// Lote Core 1 (src/site/rules/core-lot1.js) on the engine the Coach loads (site/coach/rules-engine.js):
// every ability played through the engine's own actions, and every card checked against its printed text.
// Run: node tools/rules-core-lot1.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../site/coach/rules-engine.js', import.meta.url), 'utf8'), ctx);
const R = ctx.window.INKWELL_RULES;
const raw = JSON.parse(fs.readFileSync(new URL('../site/data/cards.json', import.meta.url), 'utf8').replace(/^﻿/, '')).cards;
const { defs } = R.loadInkwellCatalog(raw);
const applied = R.applyImplementations(defs, undefined, { vanilla: 'all' });

let ok = 0, bad = 0;
const t = (name, cond, detail = '') => { if (cond) ok++; else { bad++; console.log(`✗ ${name}${detail !== '' ? ': ' + JSON.stringify(detail) : ''}`); } };
const LOT = ['LOR11-89', 'LOR11-25', 'LOR11-86', 'LOR11-2', 'LOR13-81', 'LOR12-80', 'LOR13-97', 'LOR13-187', 'LOR14-9', 'LOR4-87', 'LOR12-11'];
const FILLER = 'LOR1-125';   // Stitch - Abomination: 4/6, lore 3, no text

// a game in the main phase: you are player 0. cards: { hand, play, oppPlay, oppHand, deck, oppDeck, ink }
function setup({ hand = [], play = [], oppPlay = [], oppHand = 0, myHandExtra = 0, deck = 10, oppDeck = 10, ink = 10, turn = 3, starting = 0, active = 0 } = {}) {
  const st = { cards: new Map(), bag: [], continuousEffects: [], players: [R.newPlayerState(0), R.newPlayerState(1)],
    startingPlayer: starting, activePlayer: active, turnNumber: turn, phase: 'main', startStep: null, winner: null, endReason: null };
  const g = new R.Game(defs, st, 'lot1');
  let id = 0;
  const put = (p, defId, zone, extra = {}) => {
    const c = R.newCardInstance(++id, defId, p);
    Object.assign(c, { zone, faceDown: zone === 'deck' || zone === 'inkwell' ? zone === 'deck' : false, ...extra });
    st.cards.set(c.id, c); st.players[p][zone].push(c.id);
    return c.id;
  };
  const ids = {
    hand: hand.map((d) => put(0, d, 'hand')),
    play: play.map((d) => put(0, typeof d === 'string' ? d : d.id, 'play', typeof d === 'string' ? {} : d.state)),
    oppPlay: oppPlay.map((d) => put(1, typeof d === 'string' ? d : d.id, 'play', typeof d === 'string' ? {} : d.state)),
  };
  for (let i = 0; i < myHandExtra; i++) put(0, FILLER, 'hand');
  for (let i = 0; i < oppHand; i++) put(1, FILLER, 'hand');
  for (let i = 0; i < deck; i++) put(0, FILLER, 'deck');
  for (let i = 0; i < oppDeck; i++) put(1, FILLER, 'deck');
  for (let i = 0; i < ink; i++) put(0, FILLER, 'inkwell');
  return { g, ids, P: st.players };
}
const ready = (g) => g.state.players[0].inkwell.filter((i) => !g.card(i).exerted).length;
const act = (g, a) => R.applyAction(g, a);

// ---------- coverage of the lot: every card is implemented as a whole, never by keywords alone ----------
for (const id of LOT) {
  const d = defs.get(id);
  t(`${id} implemented`, d?.implemented === true);
  const text = raw.find((c) => c.card_id === id).ability_text;
  // every named ability in the printed text (ALL CAPS name) has a matching ability in the implementation
  const named = [...text.matchAll(/(?:^|\n)([A-Z][A-Z' .!?-]{2,}?)(?::| [A-Z][a-z]|\s+\{)/g)].map((m) => m[1].trim()).filter((n) => !/^(UNDERDOG)$/.test(n) || true);
  for (const n of named) t(`${id} has ${n}`, d.abilities.some((a) => a.text === n), d.abilities.map((a) => a.text));
}

// ---------- UNDERDOG (White Rabbit, Angel - Siren Singer) ----------
for (const id of ['LOR11-89', 'LOR11-25']) {
  { const { g, ids } = setup({ hand: [id], ink: 1, turn: 2, starting: 1, active: 0 });   // your first turn, on the draw
    act(g, { kind: 'play', card: ids.hand[0] }); t(`${id}: costs 1 on your first turn on the draw`, g.card(ids.hand[0]).zone === 'play' && ready(g) === 0); }
  { const { g, ids } = setup({ hand: [id], ink: 1, turn: 3, starting: 1, active: 0 });   // a later turn
    let threw = false; try { act(g, { kind: 'play', card: ids.hand[0] }); } catch (e) { threw = e instanceof R.IllegalActionError; }
    t(`${id}: full cost later`, threw); }
  { const { g, ids } = setup({ hand: [id], ink: 1, turn: 1, starting: 0, active: 0 });   // first player's first turn
    let threw = false; try { act(g, { kind: 'play', card: ids.hand[0] }); } catch (e) { threw = e instanceof R.IllegalActionError; }
    t(`${id}: full cost for the first player`, threw); }
}
t('White Rabbit: Evasive', defs.get('LOR11-89').keywords.some((k) => k.k === 'evasive'));
t('Angel - Siren Singer: Singer 3', defs.get('LOR11-25').keywords.some((k) => k.k === 'singer' && k.n === 3));
{ // Evasive works: a non-Evasive character cannot challenge an exerted White Rabbit
  const { g, ids } = setup({ play: [FILLER], oppPlay: [{ id: 'LOR11-89', state: { exerted: true } }] });
  const legal = R.legalActions(g).some((a) => a.kind === 'challenge' && a.target === ids.oppPlay[0]);
  t('White Rabbit: cannot be challenged by a non-Evasive character', !legal);
}

// ---------- Vixey - Forest Friend: 1 less with Tod in play ----------
{ const { g, ids } = setup({ hand: ['LOR11-86'], play: ['LOR13-81'], ink: 2 });
  act(g, { kind: 'play', card: ids.hand[0] }); t('Vixey: costs 2 with Tod in play', g.card(ids.hand[0]).zone === 'play' && ready(g) === 0); }
{ const { g, ids } = setup({ hand: ['LOR11-86'], play: [FILLER], ink: 2 });
  let threw = false; try { act(g, { kind: 'play', card: ids.hand[0] }); } catch (e) { threw = e instanceof R.IllegalActionError; }
  t('Vixey: full cost without Tod', threw); }

// ---------- Lilo - Snow Artist: +1 lore with a character named Stitch (Lilo & Stitch counts: CR 5.2.6) ----------
{ const { g, ids } = setup({ play: ['LOR11-2'] }); t('Lilo alone: lore 1', R.loreOf(g, ids.play[0]) === 1); }
{ const { g, ids } = setup({ play: ['LOR11-2', FILLER] }); t('Lilo + Stitch - Abomination: lore 2', R.loreOf(g, ids.play[0]) === 2); }
{ const { g, ids } = setup({ play: ['LOR11-2', 'LOR13-31'] }); t('Lilo + Lilo & Stitch: lore 2', R.loreOf(g, ids.play[0]) === 2, defs.get('LOR13-31').names); }
{ const { g, ids } = setup({ play: ['LOR11-2'], oppPlay: [FILLER] }); t('Lilo: an opposing Stitch does not count', R.loreOf(g, ids.play[0]) === 1); }
{ const { g, ids } = setup({ play: ['LOR11-2', FILLER] }); act(g, { kind: 'quest', card: ids.play[0] }); t('Lilo quests for 2', g.state.players[0].lore === 2); }

// ---------- Tod: draw 2, then discard 1 ----------
{ const { g, ids, P } = setup({ hand: ['LOR13-81'], ink: 3 });
  act(g, { kind: 'play', card: ids.hand[0] });
  t('Tod: hand +2 -1 (and Tod left the hand)', P[0].hand.length === 1 && P[0].discard.length === 1 && P[0].deck.length === 8, [P[0].hand.length, P[0].discard.length, P[0].deck.length]); }

// ---------- Gaetan Moliere: optional draw 2, discard 2 on quest; Evasive ----------
{ const { g, ids, P } = setup({ play: ['LOR12-80'], myHandExtra: 1 });
  act(g, { kind: 'quest', card: ids.play[0] });
  t('Gaetan: quests for 1', P[0].lore === 1);
  t('Gaetan: draw 2 then discard 2 (accepted)', P[0].hand.length === 1 && P[0].discard.length === 2 && P[0].deck.length === 8, [P[0].hand.length, P[0].discard.length]); }
{ const { g, ids, P } = setup({ play: ['LOR12-80'], myHandExtra: 1 });
  g.decisions = { ...g.decisions, confirmOptional: () => false };
  act(g, { kind: 'quest', card: ids.play[0] });
  t('Gaetan: may decline', P[0].hand.length === 1 && P[0].discard.length === 0 && P[0].deck.length === 10); }

// ---------- Mushu: draw only if an opponent has more cards in hand ----------
{ const { g, ids, P } = setup({ play: ['LOR13-97'], oppHand: 3, myHandExtra: 1 });
  act(g, { kind: 'quest', card: ids.play[0] }); t('Mushu: opponent has more: draws', P[0].hand.length === 2 && P[0].lore === 1); }
{ const { g, ids, P } = setup({ play: ['LOR13-97'], oppHand: 1, myHandExtra: 1 });
  act(g, { kind: 'quest', card: ids.play[0] }); t('Mushu: equal hands: no draw', P[0].hand.length === 1); }
{ const { g, ids, P } = setup({ play: ['LOR13-97'], oppHand: 0, myHandExtra: 2 });
  act(g, { kind: 'quest', card: ids.play[0] }); t('Mushu: you have more: no draw', P[0].hand.length === 2); }

// ---------- Darkwing Duck: may deal 1 damage ----------
const pickOpp = (g) => { g.decisions = { ...g.decisions, chooseTargets: (gg, _p, req) => req.pool.filter((i) => gg.card(i).owner === 1).slice(0, req.max) }; };
{ const { g, ids } = setup({ hand: ['LOR13-187'], oppPlay: [FILLER], ink: 3 }); pickOpp(g);
  act(g, { kind: 'play', card: ids.hand[0] }); t('Darkwing: 1 damage to the chosen character', g.card(ids.oppPlay[0]).damage === 1); }
{ const { g, ids } = setup({ hand: ['LOR13-187'], oppPlay: [{ id: 'LOR1-125', state: { damage: 5 } }], ink: 3 }); pickOpp(g);
  act(g, { kind: 'play', card: ids.hand[0] }); t('Darkwing: the damage can banish (6th on a 6-willpower)', g.card(ids.oppPlay[0]).zone === 'discard'); }

// ---------- Judy Hopps - Helpful Officer: remove up to 2 damage (recovery) ----------
{ const { g, ids } = setup({ hand: ['LOR14-9'], play: [{ id: FILLER, state: { damage: 3 } }], ink: 1 });
  act(g, { kind: 'play', card: ids.hand[0] }); t('Judy: 3 → 1 damage', g.card(ids.play[0]).damage === 1); }
{ const { g, ids } = setup({ hand: ['LOR14-9'], play: [{ id: FILLER, state: { damage: 1 } }], ink: 1 });
  act(g, { kind: 'play', card: ids.hand[0] }); t('Judy: up to 2 (1 → 0)', g.card(ids.play[0]).damage === 0); }

// ---------- Prince Phillip - Vanquisher of Foes: banish all opposing damaged ----------
{ const { g, ids } = setup({ hand: ['LOR4-87'], play: [{ id: FILLER, state: { damage: 1 } }], oppPlay: [{ id: FILLER, state: { damage: 1 } }, FILLER, { id: 'LOR11-89', state: { damage: 1 } }], ink: 9 });
  act(g, { kind: 'play', card: ids.hand[0] });
  t('Phillip: damaged opposing banished', g.card(ids.oppPlay[0]).zone === 'discard' && g.card(ids.oppPlay[2]).zone === 'discard');
  t('Phillip: undamaged opposing stays', g.card(ids.oppPlay[1]).zone === 'play');
  t('Phillip: your damaged character stays', g.card(ids.play[0]).zone === 'play'); }
{ const { g, ids } = setup({ hand: ['LOR4-87'], play: ['LOR1-16'], ink: 6 });   // Shift 6 onto a Prince Phillip
  const onto = R.legalActions(g).find((a) => a.kind === 'shift' && a.card === ids.hand[0]);
  t('Phillip: Shift 6 onto a Prince Phillip', !!onto && defs.get('LOR1-16').names.includes('Prince Phillip')); }

// ---------- Hamm - Piggy Bank: {e} → next character costs 1 less this turn ----------
{ const { g, ids } = setup({ hand: ['LOR11-89', 'LOR11-89'], play: ['LOR12-11'], ink: 3 });
  const ab = R.legalActions(g).find((a) => a.kind === 'ability' && a.card === ids.play[0]);
  t('Hamm: ability available', !!ab);
  act(g, ab);
  t('Hamm: exerted', g.card(ids.play[0]).exerted === true);
  act(g, { kind: 'play', card: ids.hand[0] }); t('Hamm: next character costs 1 (2 − 1)', ready(g) === 2, ready(g));
  act(g, { kind: 'play', card: ids.hand[1] }); t('Hamm: only the next one', ready(g) === 0, ready(g)); }

// ---------- nothing else changed: a vanilla card and an implemented card from the simulator ----------
t('registry kept the simulator cards', defs.get('LOR12-86').implemented && defs.get('LOR9-78').implemented);
t('implementations counted', applied.implemented >= 91 + LOT.length, applied.implemented);

console.log(`${ok} ok, ${bad} failed`);
if (bad) process.exit(1);
