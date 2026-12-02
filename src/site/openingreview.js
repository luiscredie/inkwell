// Mão inicial e mulligan de uma partida registrada (Jogos › revisão do jogo). Reads only: no page, no network, no storage.
// Builds, from the game log, the same state that handlab.js (INKWELL_HANDLAB) analyses for Decks › Testar mão, so the
// numbers of a real game and of a practice hand are the same calculation.
//
// Input (converter 2, supabase/functions/duels-sync/convert.ts, openingOf):
//   players[me].opening = { status: "recorded", hand: [7], mulligan: {count, returned, drawn} | null, kept, final }
//   players[me].deck.list = [{card_id, qty}]   (the deck list of this game: from the log or saved by the owner)
//   players[me].went_first = true | false | null
// Nothing is guessed. Every case where the numbers would rest on something unknown returns a status that is not "ok",
// with the reason, and the page says so instead of showing numbers:
//   "absent"            no opening in the log (an older import, a concession before the game, another source)
//   "invalid"           the converter found the events inconsistent (opening.issues)
//   "mulligan_unknown"  the hand is known, the mulligan is not (null is never "kept all 7")
//   "no_deck"           no deck list for this game
//   "deck_mismatch"     the recorded cards do not fit in the deck list (another list saved, a card not resolved)
//   "order_unknown"     who went first is not recorded (the chances depend on it: rule 3.2.3.1)
//   "ok"                state + order, ready for INKWELL_HANDLAB.analyze(state, info, order)
(function (root) {
  "use strict";
  const HAND = 7;

  // [{card_id, qty}] -> {card_id: qty}; a list with a missing id or a bad quantity is not a list we can count on
  function counts(list) {
    const out = {};
    for (const e of list || []) {
      const q = Math.floor(+e?.qty || 0);
      if (!e?.card_id || q < 1) return null;
      out[e.card_id] = (out[e.card_id] || 0) + q;
    }
    return Object.keys(out).length ? out : null;
  }

  function fromLog(log) {
    const me = (log?.players || []).find((p) => p?.is_me);
    const op = me?.opening;
    if (!op || op.status === "absent" || !op.status) return { status: "absent", reason: op?.reason || null };
    if (op.status !== "recorded") return { status: "invalid", issues: Array.isArray(op.issues) ? op.issues : [] };
    const hand = op.hand || [];
    if (hand.length !== HAND || hand.some((c) => !c?.card_id)) return { status: "deck_mismatch", why: "hand" , hand };
    if (!op.mulligan || !Array.isArray(op.mulligan.returned) || !Array.isArray(op.mulligan.drawn))
      return { status: "mulligan_unknown", reason: op.mulligan_unknown || null, hand };
    const ret = op.mulligan.returned, drew = op.mulligan.drawn;
    if (ret.length !== drew.length || [...ret, ...drew].some((c) => !c?.card_id)) return { status: "deck_mismatch", why: "mulligan", hand };
    const deck = counts(me?.deck?.list);
    if (!deck) return { status: "no_deck", hand, mulligan: op.mulligan };

    // copies as instances, the way handlab counts them: LOR1-1#1, LOR1-1#2, ...
    const pool = {};
    for (const id of Object.keys(deck).sort()) pool[id] = Array.from({ length: deck[id] }, (_, i) => `${id}#${i + 1}`);
    const take = (id) => (pool[id]?.length ? { uid: pool[id].shift(), id } : null);
    const original = hand.map((c) => take(c.card_id));
    if (original.some((x) => !x)) return { status: "deck_mismatch", why: "hand", hand, mulligan: op.mulligan };
    // returned: matched to the hand as a multiset, by card id
    const left = original.slice(), returned = [];
    for (const c of ret) {
      const i = left.findIndex((x) => x.id === c.card_id);
      if (i < 0) return { status: "deck_mismatch", why: "returned", hand, mulligan: op.mulligan };
      returned.push(left.splice(i, 1)[0]);
    }
    const kept = left;
    // the deck below the hand when the decision was made: its order is unknown, so only its make-up is used
    const before = [];
    for (const id of Object.keys(pool).sort()) for (const uid of pool[id]) before.push({ uid, id });
    // drawn: from the rest of the deck; a returned card can come back only when the rest ran out (2.2.2.1)
    const lib = before.slice(), drawn = [];
    for (const c of drew) {
      let i = lib.findIndex((x) => x.id === c.card_id);
      if (i >= 0) { drawn.push(lib.splice(i, 1)[0]); continue; }
      i = lib.length ? -1 : returned.findIndex((x) => x.id === c.card_id && !drawn.includes(x));
      if (i < 0) return { status: "deck_mismatch", why: "drawn", hand, mulligan: op.mulligan };
      drawn.push(returned[i]);
    }
    const library = lib.concat(returned.filter((x) => !drawn.includes(x)));
    const size = Object.values(deck).reduce((s, n) => s + n, 0);
    const state = { size, mulled: true, hand: original, original, before, returned, kept, drawn, final: kept.concat(drawn), library };
    const wf = me.went_first;
    if (typeof wf !== "boolean") return { status: "order_unknown", state };
    return { status: "ok", state, order: wf ? "first" : "second" };
  }

  const api = { fromLog, counts, HAND };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.INKWELL_OPENING = api;
})(typeof window !== "undefined" ? window : globalThis);
