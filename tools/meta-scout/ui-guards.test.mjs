// Static guards for the Meta Scout screens: the Meta tab of a deck and the Meta page have no way to change a deck or
// to save anything, and they decide on synthetic data only through artifact.mjs (localhost + test flag).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const decks = fs.readFileSync(path.join(ROOT, 'src/site/decks/decks.template.html'), 'utf8');
const meta = fs.readFileSync(path.join(ROOT, 'src/site/meta/meta.template.html'), 'utf8');
const a = decks.indexOf('// ---------- Meta tab (Deck Fit'), b = decks.indexOf('// ---------- Visão geral do deck');
const FIT = decks.slice(a, b);
const WRITES = [/\bflush\s*\(/, /save_deck|saveDeck|scheduleSave|queueSave/, /rpc\//, /\bd\.cards\s*(=|\[[^\]]*\]\s*=)/, /Object\.assign\(\s*d\b/, /localStorage\.setItem/, /method:\s*["'](POST|PATCH|PUT|DELETE)/i, /\bcloud\.\w+\s*\(/];

test('the Meta tab of a deck reads only: no save, no request that writes, no change to the deck', () => {
  assert.ok(a > 0 && b > a && FIT.length > 1000, 'Meta tab section found');
  for (const re of WRITES) assert.doesNotMatch(FIT, re, String(re));
  assert.match(FIT, /F\.deckFit\(\{ deck, collection: coll/);              // the contract computes on a copy of the deck
  assert.match(FIT, /const deck = \{ cards: Object\.entries\(d\.cards/);
});

test('the Meta page reads only, and both screens decide on synthetic data only through artifact.mjs', () => {
  for (const re of WRITES) assert.doesNotMatch(meta, re, String(re));
  for (const src of [meta, FIT]) {
    assert.match(src, /syntheticAllowed\(window\)/);
    assert.doesNotMatch(src, /__inkwellAllowSynthetic === true/);           // never a flag check of their own
    assert.doesNotMatch(src, /searchParams\.get\(["'](synthetic|allow|test|fixture)/);
  }
});
