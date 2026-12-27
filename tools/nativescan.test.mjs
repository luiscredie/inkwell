import test from 'node:test';
import assert from 'node:assert/strict';
await import('../src/site/nativescan.js');
const make = (o = {}) => {
  const L = {}, calls = [], cards = [], states = [];
  const S = { available: async () => ({ available: o.available ?? true }), start: async (p) => { calls.push(['start', p]); if (o.wait) await o.wait; if (o.fail) throw Object.assign(new Error('x'), { code: o.fail }); }, stop: async () => calls.push(['stop']), pause: async (p) => calls.push(['pause', p]), torch: async () => {},
    addListener: (n, f) => { L[n] = f; return Promise.resolve({ remove: () => { delete L[n]; } }); } };
  if (o.hang) S.available = () => new Promise(() => {});
  const N = globalThis.INKWELL_NATIVESCAN({ timeout: 30, onCard: (c) => cards.push(c), onState: (s) => states.push(s.state), known: (i) => i !== 'NEW', storage: { getItem: () => ('flag' in o ? o.flag : '1') },
    capacitor: o.web ? { isNativePlatform: () => false } : { isNativePlatform: () => true, getPlatform: () => o.platform ?? 'ios', Plugins: { InkwellScanner: o.old ? undefined : S } } });
  return { N, L, calls, cards, states };
};
test('falls back to the page scanner: flag off, web, Android, app without the plugin, resources missing, no answer', async () => {
  for (const o of [{ flag: null }, { web: 1 }, { platform: 'android' }, { old: 1 }, { available: false }, { hang: 1 }, { fail: 'unavailable' }]) {
    const x = make(o); assert.equal(await x.N.open(), false, JSON.stringify(o)); assert.equal(x.N.active, false); assert.deepEqual(Object.keys(x.L), []);
  }
});
test('a refused camera is told to the page, not hidden', async () => { await assert.rejects(make({ fail: 'denied' }).N.open(), { code: 'denied' }); });
test('cards and states reach the page; unknown ids do not; nothing after closing', async () => {
  const x = make(); assert.equal(await x.N.open({ top: 60 }), true); const say = x.L.card;
  say({ id: 'LOR1-7', choose: [], lang: 'fr', ms: 239.7 }); say({ id: 'LOR1-7', choose: ['LOR1-7', 'LOR9-7'] }); say({ id: 'LOR1-7', choose: ['LOR1-7', 'NEW'] }); say({ id: 'NEW' }); x.L.state({ state: 'waiting' });
  assert.deepEqual(x.cards, [{ id: 'LOR1-7', choose: null, lang: 'fr', ms: 240 }, { id: 'LOR1-7', choose: ['LOR1-7', 'LOR9-7'], lang: null, ms: null }, { id: 'LOR1-7', choose: null, lang: null, ms: null }]); assert.deepEqual(x.states, ['waiting']);
  await x.N.close(); say({ id: 'LOR1-7' }); assert.equal(x.cards.length, 3); assert.deepEqual(x.calls.map((c) => c[0]), ['start', 'stop']);
});
test('closed while iOS still asks for the camera: the camera does not stay on behind the page', async () => {
  let go; const x = make({ wait: new Promise((ok) => { go = ok; }) }); const p = x.N.open(); await new Promise((ok) => setTimeout(ok, 5)); await x.N.close(); go(); assert.equal(await p, false); assert.equal(x.N.active, false); assert.deepEqual(x.calls.map((c) => c[0]), ['start', 'stop']);
});
