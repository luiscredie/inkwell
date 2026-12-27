// Coleção › Escanear with the iPhone app's native scanner (src/site/nativescan.js), the plugin replaced by a stand-in.
// What this proves: the page's side only (switch, hand-over of the camera, review, fallback). Not the camera or the reading.
import { test, expect } from '@playwright/test';
const BASE = new URL('colecao/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href, ME = '11111111-1111-4111-8111-111111111111';
test.use({ viewport: { width: 393, height: 852 }, launchOptions: { ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });
async function start(page, { flag = false, plugin = true, available = true, fail = null } = {}) {
  const writes = [], errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(({ me, flag, plugin, available, fail }) => {
    localStorage.setItem('inkwell-lang', 'pt'); if (flag) localStorage.setItem('inkwell-scan-native', '1');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'a@example.com' } }));
    const L = {}, calls = []; window.__nat = { L, calls, web: 0 };
    const S = { available: async () => ({ available }), start: async (b) => { calls.push(['start', b]); if (fail) throw Object.assign(new Error('x'), { code: fail }); }, stop: async () => { calls.push(['stop']); }, pause: async (p) => { calls.push(['pause', p.paused]); }, place: async (b) => { calls.push(['place', b]); }, torch: async (o) => { calls.push(['torch', o.on]); },
      addListener: async (n, f) => { L[n] = f; return { remove: async () => { delete L[n]; } }; } };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: plugin ? { InkwellScanner: S } : {}, registerPlugin: () => ({ available: async () => { throw new Error('not implemented'); } }) };
    const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (c) => { window.__nat.web++; return g(c); };
  }, { me: ME, flag, plugin, available, fail });
  await page.route('**/rest/v1/**', async (r) => {
    const q = r.request(), p = new URL(q.url()).pathname.replace(/.*\/rest\/v1\//, ''); if (q.method() !== 'GET' && !p.startsWith('rpc/')) writes.push(p);
    if (p === 'inkwell_profiles') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ profile: 'luiscredie', updated_at: '2026-10-20T10:00:00Z', collection: {} }]) });
    return p.startsWith('rpc/') ? r.fulfill({ status: 204, body: '' }) : r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.goto(BASE); await page.locator('#openScan, [data-empty-scan]').first().click();
  return { writes, errors, names: () => page.evaluate(() => window.__nat.calls.map((c) => c[0])), last: (n) => page.evaluate((n) => window.__nat.calls.filter((c) => c[0] === n).pop()?.[1], n) };
}
const web = (page) => page.evaluate(() => window.__nat.web), live = (page) => page.evaluate(() => !!document.getElementById('scanVideo')?.srcObject);

test('off by default: the page scanner opens; the button turns the native one on and off', async ({ page }) => {
  const x = await start(page); const b = page.getByTestId('scan-native');
  await expect(b).toHaveText('Leitor novo (teste): desligado'); await expect.poll(() => live(page)).toBe(true); expect(await x.names()).toEqual([]);
  await b.click(); await expect(b).toHaveText('Leitor novo (teste): ligado'); await expect.poll(async () => (await x.names()).includes('start')).toBe(true); expect(await live(page)).toBe(false);
  await b.click(); await expect.poll(async () => (await x.names()).at(-1)).toBe('stop'); await expect.poll(() => live(page)).toBe(true); expect(await page.evaluate(() => localStorage.getItem('inkwell-scan-native'))).toBe(null); expect(x.errors).toEqual([]);
});
test('on: cards join the list, the picture hides under the review, nothing is saved by itself', async ({ page }) => {
  const x = await start(page, { flag: true }); await expect.poll(async () => (await x.names()).includes('start')).toBe(true); expect(await web(page)).toBe(0);
  const top = await page.locator('#scan .top').boundingBox(), first = await x.last('start'); expect(first.top).toBeGreaterThanOrEqual(Math.floor(top.height)); expect(first.height).toBeGreaterThan(300); expect(first.width).toBe(393);
  await page.evaluate(() => { window.__nat.L.card({ id: 'LOR9-201', choose: ['LOR9-201', 'LOR2-201'], ms: 412 }); window.__nat.L.card({ id: 'LOR11-86', choose: [], ms: 240.4 }); window.__nat.L.card({ id: 'NOT-A-CARD', choose: [] }); });
  expect((await page.evaluate(() => window.__inkwellScanSession())).map((c) => [c.id, c.choose])).toEqual([['LOR9-201', ['LOR9-201', 'LOR2-201']], ['LOR11-86', null]]); await expect(page.locator('#scanSay')).toContainText('240 ms');
  await expect.poll(async () => { const p = await page.locator('#scan .panel').boundingBox(), h = await x.last('place'); return Math.abs(h.top + h.height - p.y); }).toBeLessThan(1.5);      // the panel grew: the picture gave it room
  expect((await x.last('place')).height).toBeLessThan(first.height); expect((await x.last('place')).height).toBeGreaterThan(250);
  await page.locator('[data-scan-done]').click(); await expect.poll(() => x.last('pause')).toBe(true); await page.evaluate(() => window.__nat.L.card({ id: 'LOR11-87', choose: [] })); expect((await page.evaluate(() => window.__inkwellScanSession())).length).toBe(2);
  await expect(page.locator('#revAdd')).toBeDisabled(); await page.locator('#revMore').click(); await expect.poll(() => x.last('pause')).toBe(false); expect(x.writes).toEqual([]); expect(x.errors).toEqual([]);
});
test('page and stand modes keep the page camera; back to one card, the native one returns; closing stops it', async ({ page }) => {
  const x = await start(page, { flag: true }); await expect.poll(async () => (await x.names()).includes('start')).toBe(true);
  await page.locator('[data-smode="page"]').click(); await expect.poll(() => live(page)).toBe(true); expect((await x.names()).includes('stop')).toBe(true);
  await page.locator('[data-smode="card"]').click(); await expect.poll(async () => (await x.names()).filter((n) => n === 'start').length).toBe(2); expect(await live(page)).toBe(false);
  await page.locator('[data-scan-close]').click(); await expect.poll(async () => (await x.names()).at(-1)).toBe('stop'); expect(x.errors).toEqual([]);
});
test('no plugin, not available or no start: the page scanner, and no button without the plugin', async ({ browser }) => {
  for (const o of [{ plugin: false }, { available: false }, { fail: 'unavailable' }]) {
    const page = await browser.newPage(); const x = await start(page, { flag: true, ...o }); await expect.poll(() => live(page), { timeout: 15000 }).toBe(true); await expect(page.getByTestId('scan-native')).toHaveCount(o.fail ? 1 : 0); await expect(page.locator('#scan')).not.toHaveClass(/native/); expect(x.errors).toEqual([]); await page.close();
  }
});
test('phone lying down: the picture stays beside the panel', async ({ page }) => {
  await page.setViewportSize({ width: 852, height: 393 }); const x = await start(page, { flag: true }); await expect.poll(async () => (await x.names()).includes('place')).toBe(true);
  const p = await page.locator('#scan .panel').boundingBox(), h = await x.last('place'); expect(h.width).toBeLessThanOrEqual(Math.ceil(p.x) + 1); expect(h.height).toBeGreaterThan(250);
  await page.screenshot({ path: '/tmp/land.png' }); await page.setViewportSize({ width: 393, height: 852 }); await expect.poll(async () => (await x.last('place')).width).toBe(393); await page.screenshot({ path: '/tmp/port.png' });
});
