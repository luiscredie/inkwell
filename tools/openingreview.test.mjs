// Mão inicial e mulligan de uma partida registrada (src/site/openingreview.js) against handlab.js.
// Run: node tools/openingreview.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {} }; vm.createContext(ctx);
for (const f of ['handlab.js', 'openingreview.js']) vm.runInContext(fs.readFileSync(new URL(`../src/site/${f}`, import.meta.url), 'utf8'), ctx);
const H = ctx.window.INKWELL_HANDLAB, O = ctx.window.INKWELL_OPENING;

let ok = 0, bad = 0;
const t = (name, cond, detail = '') => { if (cond) ok++; else { bad++; console.log(`✗ ${name}${detail ? ': ' + detail : ''}`); } };
const near = (a, b, eps = 1e-12) => Math.abs(a - b) <= eps;

// 60 cards: 15 × 4, cost 1–8, every third card not inkable
const CARDS = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`C${String(i + 1).padStart(2, '0')}`, 4]));
const INFO = (id) => { const n = +id.slice(1); return { known: true, cost: ((n - 1) % 8) + 1, inkable: n % 3 !== 0 }; };
const LIST = Object.entries(CARDS).map(([card_id, qty]) => ({ card_id, qty }));
const one = (x) => ({ card_id: x.id, duels_id: 1 });
const logOf = (s, { first = true, list = LIST, mulligan } = {}) => ({
  players: [
    { seat: 'p1', is_me: true, went_first: first, deck: { list }, opening: { status: 'recorded', hand: s.original.map(one),
      mulligan: mulligan !== undefined ? mulligan : { count: s.returned.length, returned: s.returned.map(one), drawn: s.drawn.map(one) },
      kept: s.kept.map(one), final: s.final.map(one) } },
    { seat: 'p2', is_me: false, went_first: !first, opening: { status: 'recorded', hand: [] } },
  ],
});

// ---------- the recorded game gives the same numbers as the same hand in Testar mão ----------
for (let seed = 1; seed <= 300; seed++) {
  const d = H.deal(CARDS, seed), rand = H.rng(seed * 7);
  const back = d.hand.filter(() => rand() < 0.35).map((c) => c.uid);
  const s = H.mulligan(d, back), first = seed % 2 === 0;
  const r = O.fromLog(logOf(s, { first }));
  if (r.status !== 'ok') { t(`seed ${seed} ok`, false, r.status + ' ' + (r.why || '')); continue; }
  const order = first ? 'first' : 'second';
  t(`seed ${seed} order`, r.order === order);
  const a = H.analyze(s, INFO, order), b = H.analyze(r.state, INFO, r.order);
  const same = ['keep', 'expect', 'final'].every((k) => ['ink', 'early', 'three'].every((q) => near(a.probs[k][q], b.probs[k][q])));
  t(`seed ${seed} same chances`, same, JSON.stringify([a.probs, b.probs]));
  t(`seed ${seed} same decision`, a.decision === b.decision && a.result === b.result && JSON.stringify(a.notes.map((n) => n.code)) === JSON.stringify(b.notes.map((n) => n.code)));
  t(`seed ${seed} sizes`, r.state.before.length === 53 && r.state.library.length === 53 && r.state.final.length === 7 && r.state.size === 60);
}

// ---------- kept all 7 (mulligan {count: 0}) ----------
{
  const d = H.deal(CARDS, 42), s = H.mulligan(d, []);
  const r = O.fromLog(logOf(s, { first: false }));
  t('kept 7: ok', r.status === 'ok' && r.order === 'second');
  t('kept 7: decision kept', H.analyze(r.state, INFO, r.order).decision === 'kept');
}

// ---------- nothing is guessed ----------
{
  const d = H.deal(CARDS, 7), s = H.mulligan(d, [d.hand[0].uid, d.hand[1].uid]);
  t('mulligan null is unknown, never kept 7', O.fromLog(logOf(s, { mulligan: null })).status === 'mulligan_unknown');
  const u = logOf(s, { mulligan: null }); u.players[0].opening.mulligan_unknown = 'event_without_cards';
  t('unknown keeps the reason', O.fromLog(u).reason === 'event_without_cards');
  t('who went first not recorded', O.fromLog(logOf(s, { first: null })).status === 'order_unknown');
  t('no deck list', O.fromLog(logOf(s, { list: [] })).status === 'no_deck');
  t('deck list missing', O.fromLog(logOf(s, { list: null })).status === 'no_deck');
  t('bad quantity', O.fromLog(logOf(s, { list: [{ card_id: 'C01', qty: 0 }] })).status === 'no_deck');
  // another deck: the hand's cards are not in it
  t('hand not in the list', O.fromLog(logOf(s, { list: [{ card_id: 'X01', qty: 60 }] })).status === 'deck_mismatch');
  // more copies in hand than in the list
  const id = s.original[0].id, fewer = LIST.map((e) => (e.card_id === id ? { ...e, qty: 0 } : e)).filter((e) => e.qty);
  t('more copies than the list', O.fromLog(logOf(s, { list: fewer })).status === 'deck_mismatch');
  // a returned card that is not in the hand
  const m = { count: 1, returned: [{ card_id: 'C99' }], drawn: [{ card_id: 'C01' }] };
  t('returned not in hand', O.fromLog(logOf(s, { mulligan: m })).status === 'deck_mismatch');
  t('returned ≠ drawn', O.fromLog(logOf(s, { mulligan: { count: 1, returned: [one(s.original[0])], drawn: [] } })).status === 'deck_mismatch');
  // an unresolved card (no card_id): no numbers
  const nr = logOf(s); nr.players[0].opening.hand[3] = { card_id: null, duels_id: 9, card_name: 'Unknown' };
  t('unresolved card', O.fromLog(nr).status === 'deck_mismatch');
}
t('absent', O.fromLog({ players: [{ is_me: true, opening: { status: 'absent', reason: 'not_in_log' } }] }).status === 'absent');
t('older log without opening', O.fromLog({ players: [{ is_me: true }] }).status === 'absent');
t('no players', O.fromLog({}).status === 'absent');
{
  const r = O.fromLog({ players: [{ is_me: true, opening: { status: 'invalid', issues: ['hand has 6 cards'] } }] });
  t('invalid keeps the issues', r.status === 'invalid' && r.issues[0] === 'hand has 6 cards');
}
// the opponent's opening is never read
{
  const d = H.deal(CARDS, 3), s = H.mulligan(d, []), l = logOf(s);
  l.players.reverse();
  t('reads only is_me', O.fromLog(l).status === 'ok');
}

// ---------- a small deck: a returned card comes back only when the rest ran out ----------
{
  const small = { C01: 4, C02: 4 };                      // 8 cards: 1 left below the hand
  const d = H.deal(small, 5), s = H.mulligan(d, d.hand.slice(0, 3).map((c) => c.uid));
  const list = Object.entries(small).map(([card_id, qty]) => ({ card_id, qty }));
  const r = O.fromLog(logOf(s, { list }));
  t('small deck ok', r.status === 'ok', r.status + ' ' + r.why);
  const a = H.analyze(s, INFO, 'first'), b = H.analyze(r.state, INFO, 'first');
  t('small deck forced', a.forced && b.forced && near(a.probs.final.ink, b.probs.final.ink));
}

// ---------- input is only read ----------
{
  const d = H.deal(CARDS, 11), s = H.mulligan(d, [d.hand[2].uid]), l = logOf(s), snap = JSON.stringify(l);
  O.fromLog(l);
  t('log unchanged', JSON.stringify(l) === snap);
}

console.log(`${ok} ok, ${bad} failed`);
if (bad) process.exit(1);
