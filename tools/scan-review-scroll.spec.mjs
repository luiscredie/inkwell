// Issue #376 — Coleção › Escanear › "Conferir antes de adicionar": correcting a card (−/+, foil, language, printing,
// removing a pending card) must not move the list. Measures the list's scrollTop and the row's position on screen
// before and after each tap, checks the quantity, the focus and that nothing is saved before the confirmation.
// A session of 26 cards (24 rows, 2 pending printings) is put on the list in memory through __inkwellScanSeed (WebKit
// has no fake camera). Fake Supabase. Chromium, and WebKit with an iPhone viewport (PW_WEBKIT=1, project iphone).
import { test, expect } from '@playwright/test';

const BASE = new URL('colecao/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;
const ME = '11111111-1111-4111-8111-111111111111';
const IDS = ['LOR13-1', 'LOR13-10', 'LOR13-100', 'LOR13-101', 'LOR13-102', 'LOR13-103', 'LOR13-104', 'LOR13-105', 'LOR13-106', 'LOR13-107', 'LOR13-108', 'LOR13-109',
  'LOR13-11', 'LOR13-110', 'LOR13-111', 'LOR13-112', 'LOR13-113', 'LOR13-114', 'LOR13-115', 'LOR13-116', 'LOR13-117', 'LOR13-118', 'LOR13-119', 'LOR13-12'];
// 2 pending printings first (same art in two printings), then 24 rows: every third card with 2 copies, one with 1 copy at the end
const SESSION = [{ id: 'LOR13-176', choose: ['LOR13-176', 'LOR13-247'] }, { id: 'LOR13-176', choose: ['LOR13-176', 'LOR13-247'] },
  ...IDS.flatMap((id, i) => (i % 3 === 0 && i < 21 ? [{ id }, { id }] : [{ id }]))];

async function open(page, { langs = true } = {}) {
  const writes = [];
  await page.addInitScript((me) => {
    localStorage.setItem('inkwell-lang', 'pt');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'luis@example.com' } }));
    navigator.mediaDevices && (navigator.mediaDevices.getUserMedia = async () => { const c = document.createElement('canvas'); c.width = 720; c.height = 1280; return c.captureStream(5); });
  }, ME);
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request(), p = new URL(req.url()).pathname.replace(/.*\/rest\/v1\//, '');
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (p === 'inkwell_profiles') return json([{ profile: 'luiscredie', updated_at: '2026-11-20T10:00:00Z', collection: {} }]);
    if (p === 'rpc/collection_lang_state') return langs ? json({ revision: 1, prefs: {} }) : json({ message: 'function not found', code: 'PGRST202' }, 404);
    if (p === 'rpc/last_lang_op') return json(null);
    if (req.method() !== 'GET' && !/^rpc\/(my_|shared_|collection_lang_state|last_lang_op)/.test(p)) writes.push(p);   // reads go through rpc too; anything else would be a save
    if (p.startsWith('rpc/')) return route.fulfill({ status: 204, body: '' });
    return json([]);
  });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).first().click();
  await expect(page.locator('#scan')).toBeVisible();
  await expect.poll(() => page.evaluate((s) => window.__inkwellScanSeed?.(s), SESSION)).toBe(SESSION.length);
  await page.locator('[data-scan-done]').click();
  const rev = page.getByTestId('scan-review');
  await expect(rev.locator('[data-rev]')).toHaveCount(24);
  await expect(rev.locator('[data-pend]')).toHaveCount(2);
  return { rev, items: rev.locator('.items'), writes };
}
const press = (loc) => (test.info().project.name === 'iphone' ? loc.tap() : loc.click());
// the list's scroll, the row's top on screen, its quantity and what has the focus
const measure = (page, key) => page.evaluate((key) => {
  const it = document.querySelector('#scanReview .items'), row = key && it.querySelector(`[data-rev="${CSS.escape(key)}"]`), a = document.activeElement;
  return { scroll: it.scrollTop, max: it.scrollHeight - it.clientHeight, top: row ? row.getBoundingClientRect().top : null, n: row ? +row.querySelector('output').textContent : null,
    focus: { rev: a?.closest('[data-rev]')?.dataset.rev ?? null, pend: a?.closest('[data-pend]')?.dataset.pend ?? null, rq: a?.dataset.rq ?? null, foil: a?.hasAttribute('data-rfoil') || false, lang: a?.hasAttribute('data-rlang') || false, choose: a?.dataset.choose ?? null, id: a?.id || null },
    win: window.scrollY, total: window.__inkwellScanSession().length };
}, key);
// keys of the rows fully inside the list's visible area
const visibleRows = (page) => page.evaluate(() => {
  const it = document.querySelector('#scanReview .items'), box = it.getBoundingClientRect();
  return [...it.querySelectorAll('[data-rev]')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= box.top && b.bottom <= box.bottom; }).map((r) => r.dataset.rev);
});
const scrollTo = (items, where) => items.evaluate((e, w) => { e.scrollTop = w === 'end' ? e.scrollHeight : Math.round((e.scrollHeight - e.clientHeight) / 2); }, where);

test('−/+ in the middle and at the end of the list: no jump, same row under the finger, focus kept (#376)', async ({ page }) => {
  const { rev, items, writes } = await open(page);
  const out = [];
  let taps = 0;
  for (const where of ['middle', 'end']) {
    await scrollTo(items, where);
    const before0 = await measure(page);
    expect(before0.scroll).toBeGreaterThan(where === 'middle' ? 50 : before0.max - 2);   // the list really scrolls
    const keys = await visibleRows(page);
    expect(keys.length).toBeGreaterThanOrEqual(2);
    for (const [k, key] of keys.slice(0, 4).entries()) for (const rq of k % 2 ? ['1', '-1', '1'] : ['1', '1', '-1']) {
      const b = await measure(page, key);
      if (rq === '-1' && b.n === 1) continue;   // removing the last copy is checked below
      await press(rev.locator(`[data-rev="${key}"] [data-rq="${rq}"]`));
      const a = await measure(page, key);
      out.push({ where, key, rq, dScroll: a.scroll - b.scroll, dTop: a.top - b.top });
      expect(a.n, `${where} ${key} ${rq}`).toBe(b.n + Number(rq));
      expect(a.total).toBe(b.total + Number(rq));
      expect(Math.abs(a.scroll - b.scroll), `scrollTop ${where} ${key} ${rq}`).toBeLessThanOrEqual(1);
      expect(Math.abs(a.top - b.top), `row position ${where} ${key} ${rq}`).toBeLessThanOrEqual(1);
      expect(a.focus).toMatchObject({ rev: key, rq });                        // the same button keeps the focus
      expect(a.win).toBe(0);
      taps++;
    }
  }
  expect(taps).toBeGreaterThanOrEqual(10);
  test.info().annotations.push({ type: 'taps', description: JSON.stringify(out) });
  expect(writes).toEqual([]);                                                 // nothing saved before the confirmation
});

test('removing the last copy: the list stays where it is and the focus goes to the row that took its place (#376)', async ({ page }) => {
  const { rev, items, writes } = await open(page);
  await scrollTo(items, 'middle');
  const keys = await visibleRows(page);
  const single = [];
  for (const k of keys) if ((await measure(page, k)).n === 1) single.push(k);
  expect(single.length).toBeGreaterThan(0);
  const key = single[0], all = await rev.locator('[data-rev]').evaluateAll((rs) => rs.map((r) => r.dataset.rev)), next = all[all.indexOf(key) + 1];
  const b = await measure(page, key), bn = await measure(page, next);
  await press(rev.locator(`[data-rev="${key}"] [data-rq="-1"]`));
  await expect(rev.locator(`[data-rev="${key}"]`)).toHaveCount(0);
  const a = await measure(page, next);
  expect(Math.abs(a.scroll - b.scroll)).toBeLessThanOrEqual(1);              // the list did not move
  expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);                    // the next row took the removed row's place
  expect(bn.top).toBeGreaterThan(b.top);
  expect(a.focus).toMatchObject({ rev: next, rq: '-1' });
  expect(a.total).toBe(b.total - 1); expect(a.win).toBe(0);
  // at the very end: removing the last row moves the focus to the row before it, never to the confirm button
  await scrollTo(items, 'end');
  const rows = await rev.locator('[data-rev]').evaluateAll((rs) => rs.map((r) => r.dataset.rev)), last = rows.at(-1), prev = rows.at(-2);
  while ((await measure(page, last)).n > 1) await press(rev.locator(`[data-rev="${last}"] [data-rq="-1"]`));
  await press(rev.locator(`[data-rev="${last}"] [data-rq="-1"]`));
  await expect(rev.locator(`[data-rev="${last}"]`)).toHaveCount(0);
  const e = await measure(page, prev);
  expect(e.focus).toMatchObject({ rev: prev, rq: '-1' }); expect(e.focus.id).not.toBe('revAdd');
  expect(e.scroll).toBeGreaterThan(e.max - 2);                                // still at the end, not back at the top
  expect(writes).toEqual([]);
});

test('foil, language, picking a printing and removing a pending card: no jump either (#376)', async ({ page }) => {
  const { rev, items, writes } = await open(page);
  await scrollTo(items, 'middle');
  const [k1, k2] = (await visibleRows(page)).slice(0, 2);
  expect(k2).toBeTruthy();
  // foil: the row changes identity (id:0 → id:1) but stays in place, and its foil button keeps the focus
  let b = await measure(page, k1);
  await press(rev.locator(`[data-rev="${k1}"] [data-rfoil]`));
  const k1f = k1.replace(/:0(?=$|:)/, ':1');
  let a = await measure(page, k1f);
  expect(Math.abs(a.scroll - b.scroll)).toBeLessThanOrEqual(1); expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);
  expect(a.focus).toMatchObject({ rev: k1f, foil: true }); expect(a.n).toBe(b.n);
  // language
  b = await measure(page, k2);
  await rev.locator(`[data-rev="${k2}"] [data-rlang]`).selectOption('fr');
  const k2l = `${k2.split(':').slice(0, 2).join(':')}:fr`;
  a = await measure(page, k2l);
  expect(Math.abs(a.scroll - b.scroll)).toBeLessThanOrEqual(1); expect(Math.abs(a.top - b.top)).toBeLessThanOrEqual(1);
  // with a finger the focus stays on the card but not on the list box: on an iPhone that opens it again (27/12/2026)
  expect(a.focus).toMatchObject({ rev: k2l, lang: !(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) });
  // the pending printings sit at the top: picking one keeps the list where it is and focuses the next pending card
  await items.evaluate((e) => { e.scrollTop = 0; });
  b = await measure(page);
  await press(rev.locator('[data-pend="0"] [data-choose="LOR13-247"]'));
  await expect(rev.locator('[data-pend]')).toHaveCount(1);
  a = await measure(page);
  expect(a.scroll).toBe(0); expect(a.focus.pend).not.toBeNull(); expect(a.focus.choose).not.toBeNull();   // the other pending card expect(a.total).toBe(b.total);
  // removing the last pending card: the focus goes to the first row of the list, not to the confirm button
  await press(rev.locator('[data-pend] [data-unpend]'));
  await expect(rev.locator('[data-pend]')).toHaveCount(0);
  a = await measure(page);
  expect(a.scroll).toBe(0); expect(a.focus.rev).not.toBeNull(); expect(a.focus.id).not.toBe('revAdd'); expect(a.total).toBe(b.total - 1);
  await expect(rev.locator('#revAdd')).toBeEnabled();
  expect(writes).toEqual([]);
  // the confirmation still saves the corrected list
  await press(rev.locator('#revAdd'));
  await expect.poll(() => writes.length).toBeGreaterThan(0);
});
