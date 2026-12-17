/** Checks cards added by cardsmith inside a staged engine: rule validation, then smoke games
 * with 4 copies of each card in a reference deck. Prints {card: "ok" | problem}. */
import {readFileSync} from 'node:fs';
import {getCard, validateCardRules, parseDeckList, playGame, createBot} from '../index.js';

const [names, deckFile, games] = [JSON.parse(process.argv[2]), process.argv[3], Number(process.argv[4] ?? 6)];
const base = parseDeckList(readFileSync(deckFile, 'utf8')).cards;
const result: Record<string, string> = {};
for (const name of names as string[]) {
  const card: any = getCard(name);
  if (!card) { result[name] = 'not loaded'; continue; }
  const issues = validateCardRules(card);
  if (issues.length) { result[name] = 'rules: ' + JSON.stringify(issues).slice(0, 300); continue; }
  // 4 copies replace the first 4 cards of the reference deck; both seats play it.
  let cut = 4; const deck = [{fullName: name, count: 4}];
  for (const e of base) { const keep = Math.max(0, e.count - cut); cut -= e.count - keep; if (keep) deck.push({fullName: e.fullName, count: keep}); }
  try {
    for (let g = 1; g <= games; g++) {
      const seats = [1, 2].map(p => ({player: p as 1 | 2, deck, controller: createBot({player: p as 1 | 2, deck, settings: {seed: g * 7 + p, search: {nodes: 0, samples: 1}}})}));
      playGame(seats as any, {seed: g, maxTurns: 120});
    }
    result[name] = 'ok';
  } catch (e) { result[name] = 'game: ' + String(e instanceof Error ? e.message : e).slice(0, 300); }
}
console.log(JSON.stringify(result));
