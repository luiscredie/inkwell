/** Builds engine definitions with the engine's own parser (the same code that builds its card
 * catalog). Input: a LorcanaJSON-style catalog and the names wanted. Output: {added, failed}. */
import {readFileSync} from 'node:fs';
import {convertCard, readCatalog} from './embed-cards.mts';
import {addCardNames} from '../parser/index.ts';

const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const key = (n: string) => n.normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const wantedNames: string[] = JSON.parse(readFileSync(process.argv[3], 'utf8'));
const wanted = new Set(wantedNames.map(key));  // Te Kā == Te Ka
const {cards} = readCatalog({cards: raw.cards.filter((c: any) => wanted.has(key(c.fullName)))});
addCardNames(cards);
const added: unknown[] = [], failed: Record<string, string> = {};
for (const c of cards) {
  try { added.push(convertCard(c)); } catch (e) { failed[c.fullName] = String(e instanceof Error ? e.message : e).slice(0, 400); }
}
for (const n of wantedNames) if (!cards.some(c => key(c.fullName) === key(n))) failed[n] ??= 'not in source catalog';
console.log(JSON.stringify({added, failed}));
