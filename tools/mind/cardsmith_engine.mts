/** Builds engine definitions with the engine's own parser (the same code that builds its card
 * catalog). Input: a LorcanaJSON-style catalog and the names wanted. Output: {added, failed}. */
import {readFileSync} from 'node:fs';
import {convertCard, readCatalog} from './embed-cards.mts';
import {addCardNames} from '../parser/index.ts';

const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const wanted = new Set<string>(JSON.parse(readFileSync(process.argv[3], 'utf8')));
const {cards} = readCatalog({cards: raw.cards.filter((c: any) => wanted.has(c.fullName))});
addCardNames(cards);
const added: unknown[] = [], failed: Record<string, string> = {};
for (const c of cards) {
  try { added.push(convertCard(c)); } catch (e) { failed[c.fullName] = String(e instanceof Error ? e.message : e).slice(0, 400); }
}
for (const n of wanted) if (!cards.some(c => c.fullName === n)) failed[n] ??= 'not in source catalog';
console.log(JSON.stringify({added, failed}));
