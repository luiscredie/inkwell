/** Regression: closing a binder during its 280ms opening animation must stay closed. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';

const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../index.html'), 'utf8');
const start = source.indexOf('let binderOpeningTimer=null,binderOpeningGeneration=0;');
const end = source.indexOf('let binderTouchY=null', start);
assert.ok(start >= 0 && end > start, 'binder open/close functions must exist');
const snippet = source.slice(start, end);
let nextId = 0;
const pending = new Map();
const ctx = {
  binderOpen: false, binderPage: 3, screen: 'Coleção', collectionView: 'fichario',
  document: { querySelector: () => ({ classList: { add() {} } }) },
  window: {
    matchMedia: () => ({ matches: false }),
    setTimeout: fn => { const id = ++nextId; pending.set(id, fn); return id; },
    clearTimeout: id => pending.delete(id),
  },
  updateTiles() { this.updates = (this.updates || 0) + 1; },
};
vm.createContext(ctx);
vm.runInContext(snippet + '\nthis.openBinder=openBinder;this.closeBinder=closeBinder;', ctx);
ctx.openBinder();
assert.equal(pending.size, 1, 'opening schedules one animation completion');
ctx.openBinder();
assert.equal(pending.size, 1, 'repeated opening must not schedule another completion');
ctx.closeBinder();
assert.equal(pending.size, 0, 'closing cancels the pending opening');
assert.equal(ctx.binderOpen, false, 'binder stays closed');
assert.equal(ctx.binderPage, 0, 'closing resets the page');
ctx.openBinder();
assert.equal(pending.size, 1, 'binder can open again');
for (const fn of [...pending.values()]) fn();
assert.equal(ctx.binderOpen, true, 'new opening completes normally');
// Simulate a callback already queued by the event loop before clearTimeout.
// A cancelled stale callback must not reopen the binder after a close.
ctx.closeBinder();
ctx.openBinder();
const staleCallback = [...pending.values()][0];
ctx.closeBinder();
staleCallback();
assert.equal(ctx.binderOpen, false, 'stale callback must not reopen a closed binder');
assert.equal(pending.size, 0, 'no timer remains after close');

// Reduced-motion opening should be immediate and schedule no timer.
ctx.window.matchMedia = () => ({ matches: true });
ctx.openBinder();
assert.equal(ctx.binderOpen, true, 'reduced motion opens immediately');
assert.equal(pending.size, 0, 'reduced motion schedules no timer');
ctx.closeBinder();
assert.equal(ctx.binderOpen, false, 'reduced motion closes normally');
console.log('PASS binder close/open race, stale callback, reduced motion');
