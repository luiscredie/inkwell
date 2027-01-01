// Coleção › Escanear with the iPhone app's native scanner (src/site/nativescan.js), the plugin replaced by a stand-in.
// What this proves: the page's side only (switch, hand-over of the camera, review, fallback). Not the camera or the reading.
import { test, expect } from '@playwright/test';
const BASE = new URL('colecao/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href, ME = '11111111-1111-4111-8111-111111111111';
test.use({ viewport: { width: 393, height: 852 }, launchOptions: { ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });
async function start(page, { look = null, flag = true, plugin = true, available = true, fail = null, collection = {} } = {}) {
  const writes = [], errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(({ me, look, flag, plugin, available, fail }) => {
    if (look) localStorage.setItem('inkwell-scan-look', look);
    localStorage.setItem('inkwell-lang', 'pt'); if (!flag) localStorage.setItem('inkwell-scan-native', '0');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'a@example.com' } }));
    const L = {}, calls = []; window.__nat = { L, calls, web: 0 };
    const S = { available: async () => ({ available }), start: async (b) => { calls.push(['start', b]); if (window.__noPage && b.page) throw new Error('x'); if (fail) throw Object.assign(new Error('x'), { code: fail }); }, stop: async () => { calls.push(['stop']); }, pause: async (p) => { calls.push(['pause', p.paused]); }, place: async (b) => { calls.push(['place', b]); }, torch: async (o) => { calls.push(['torch', o.on]); },
      shoot: async () => { calls.push(['shoot']); if (!window.__photo) throw new Error('no'); return window.__photo; },
      readPage: async (p) => { calls.push(['readPage', { ...p, image: p.image?.slice(0, 23) }]); if (!window.__page) throw new Error('no'); return window.__page; },
      addListener: async (n, f) => { L[n] = f; return { remove: async () => { delete L[n]; } }; } };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: plugin ? { InkwellScanner: S } : {}, registerPlugin: () => ({ available: async () => { throw new Error('not implemented'); } }) };
    const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (c) => { window.__nat.web++; return g(c); };
  }, { me: ME, look, flag, plugin, available, fail });
  await page.route('**/rest/v1/**', async (r) => {
    const q = r.request(), p = new URL(q.url()).pathname.replace(/.*\/rest\/v1\//, ''); if (q.method() !== 'GET' && !p.startsWith('rpc/')) writes.push(p);
    if (p === 'inkwell_profiles') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ profile: 'luiscredie', updated_at: '2026-10-20T10:00:00Z', collection }]) });
    if (p === 'rpc/collection_lang_state') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ revision: 1, prefs: { card_lang: 'en', card_lang_prompt: 'later' } }) });
    return p.startsWith('rpc/') ? r.fulfill({ status: 204, body: '' }) : r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.goto(BASE); await page.locator('#openScan, [data-empty-scan]').first().click();
  return { writes, errors, names: () => page.evaluate(() => window.__nat.calls.map((c) => c[0])), last: (n) => page.evaluate((n) => window.__nat.calls.filter((c) => c[0] === n).pop()?.[1], n) };
}
const web = (page) => page.evaluate(() => window.__nat.web), live = (page) => page.evaluate(() => !!document.getElementById('scanVideo')?.srcObject);

const nat = (page, k) => page.locator(`#natHud [data-nat="${k}"]`), started = (x, n = 1) => expect.poll(async () => (await x.names()).filter((c) => c === 'start').length).toBe(n);
const card = (page, c) => page.evaluate((c) => window.__nat.L.card({ choose: [], ms: 200, ...c }), c), list = (page) => page.evaluate(() => window.__inkwellScanSession());

test('in the app it is the scanner, with no switch to find; the hidden way back opens the page scanner', async ({ page, browser }) => {
  const x = await start(page); await started(x); expect(await live(page)).toBe(false); await expect(page.locator('html')).toHaveClass(/nat-cam/);
  await nat(page, 'menu').click(); await expect(page.getByTestId('nat-menu')).not.toContainText(/teste|test/i); await expect(page.locator('[data-nat="reader"], [data-testid="scan-native"]')).toHaveCount(0); expect(x.errors).toEqual([]);
  const p = await browser.newPage(), y = await start(p, { flag: false }); await expect.poll(() => live(p)).toBe(true); expect(await y.names()).toEqual([]); await expect(p.locator('#scan .top')).toBeVisible(); await expect(p.locator('#natHud')).toHaveCount(0); await p.close();
});
test('on: cards join the list, the picture hides under the review, nothing is saved by itself', async ({ page }) => {
  const x = await start(page); await started(x); expect(await web(page)).toBe(0);
  await card(page, { id: 'LOR9-201', choose: ['LOR9-201', 'LOR2-201'] }); await card(page, { id: 'LOR11-86' }); await card(page, { id: 'NOT-A-CARD' });
  expect((await list(page)).map((c) => [c.id, c.choose])).toEqual([['LOR9-201', ['LOR9-201', 'LOR2-201']], ['LOR11-86', null]]); await expect(nat(page, 'done')).toHaveText('Conferir 2');
  await expect.poll(async () => { const c = await page.getByTestId('nat-card').boundingBox(), g = (await x.last('place')).glass.at(-2); return Math.abs(g.y - c.y) + Math.abs(g.h - c.height); }).toBeLessThan(1.5);      // the glass sits where the card is
  await nat(page, 'done').click(); await expect.poll(() => x.last('pause')).toBe(true); expect((await x.last('place')).glass).toEqual([]); await expect(page.locator('html')).not.toHaveClass(/nat-cam/);
  await card(page, { id: 'LOR11-87' }); expect((await list(page)).length).toBe(2);
  await expect(page.locator('#revAdd')).toBeDisabled(); await page.locator('#revMore').click(); await expect.poll(() => x.last('pause')).toBe(false); await expect(page.locator('html')).toHaveClass(/nat-cam/); expect(x.writes).toEqual([]); expect(x.errors).toEqual([]);
});
test('the last card: foil in one tap, one more, undo', async ({ page }) => {
  const x = await start(page); await started(x); await card(page, { id: 'LOR11-86' });
  await nat(page, 'foil').click(); await expect(nat(page, 'foil')).toHaveAttribute('aria-pressed', 'true'); expect((await list(page))[0].foil).toBe(true);
  await card(page, { id: 'LOR11-87' }); await expect(nat(page, 'foil')).toHaveAttribute('aria-pressed', 'false'); await nat(page, 'again').click(); expect((await list(page)).map((c) => c.id)).toEqual(['LOR11-86', 'LOR11-87', 'LOR11-87']);
  for (let i = 0; i < 3; i++) await nat(page, 'undo').click(); expect(await list(page)).toEqual([]); await expect(page.getByTestId('nat-card')).toHaveCount(0); expect(x.errors).toEqual([]);
});
test('language: the one read on the card wins; one for all applies, shows, and does not reopen its list on a phone', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } }), x = await start(page); await started(x);
  await card(page, { id: 'LOR11-86', lang: 'fr' }); await card(page, { id: 'LOR11-87' }); await card(page, { id: 'LOR11-88', lang: 'xx' }); const l = (await list(page)).map((c) => c.lang); expect(l[0]).toBe('fr'); expect(l[1]).toBe(l[2]); expect(l[1]).not.toBe('fr');
  await nat(page, 'done').click(); const all = page.locator('#revLangAll'); await expect(all).toHaveValue(''); await all.selectOption('de'); await expect(all).toHaveValue('de'); expect((await list(page)).map((c) => c.lang)).toEqual(['de', 'de', 'de']);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('SELECT'); expect(x.errors).toEqual([]); await page.close();
});
test('the screen stays on while the native scanner is open, and only then', async ({ page }) => {
  await page.addInitScript(() => { window.__wake = 0; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__wake++; return { release: async () => { window.__wake--; } }; } } }); });
  const x = await start(page); await started(x); const wake = () => page.evaluate(() => window.__wake); await expect.poll(wake).toBe(1);
  await nat(page, 'close').click(); await expect.poll(wake).toBe(0); expect((await x.names()).at(-1)).toBe('stop'); await expect(page.locator('html')).not.toHaveClass(/nat-cam/);
});
test('binder page: the same screen over the page camera, a shutter, the same check; back to one card, the native one returns', async ({ page }) => {
  const x = await start(page); await page.evaluate(() => { window.__noPage = true; }); await started(x); await card(page, { id: 'LOR11-86' });
  await nat(page, 'menu').click(); await nat(page, 'mode:page').click(); await expect.poll(() => live(page)).toBe(true); expect((await x.last('start')).page).toBe(true);
  await expect(page.locator('#scan')).toHaveClass(/glassy/); await expect(page.locator('html')).not.toHaveClass(/nat-cam/); for (const s of ['.top', '.panel']) await expect(page.locator(`#scan ${s}`)).toBeHidden(); await expect(nat(page, 'menu')).toHaveText('Página 3×3'); await expect(nat(page, 'done')).toHaveText('Conferir 1');
  for (const [width, height] of [[393, 852], [320, 568], [852, 393]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(200); const g = await page.locator('#scanGuide').boundingBox(), s = await nat(page, 'shoot').boundingBox(); expect(g.x >= 0 && g.y >= 0 && g.x + g.width <= width && g.y + g.height <= height).toBe(true);
    expect(s.x >= g.x + g.width || s.y >= g.y + g.height - 1).toBe(true); expect(s.y + s.height).toBeLessThanOrEqual(height);      // the shutter is clear of the page
  }
  await page.setViewportSize({ width: 393, height: 852 });
  await nat(page, 'shoot').click(); await expect(page.getByTestId('page-review')).toBeVisible(); expect(x.writes).toEqual([]);
  await page.evaluate(() => document.getElementById('scan').oncancel(new Event('cancel', { cancelable: true }))); await expect(page.getByTestId('page-review')).toHaveCount(0); await expect(nat(page, 'shoot')).toBeVisible();
  await nat(page, 'menu').click(); await nat(page, 'mode:card').click(); await started(x, 3); expect(await live(page)).toBe(false); await expect(page.locator('#scan')).not.toHaveClass(/glassy/); expect((await list(page)).length).toBe(1); expect(x.errors).toEqual([]);
});
test('stand: the native reader with a frame of its own, placed once, turned, kept; nothing is read while it moves', async ({ page }) => {
  const x = await start(page); await started(x); await nat(page, 'menu').click(); await nat(page, 'mode:stand').click(); await started(x, 2); expect(await live(page)).toBe(false);
  const st = page.getByTestId('nat-stand'); await expect(st).toBeVisible(); await expect.poll(async () => (await x.last('place')).idle).toBe(true); await card(page, { id: 'LOR11-86' }); expect(await list(page)).toEqual([]);
  let b = await st.boundingBox(); await page.mouse.move(b.x + b.width - 2, b.y + b.height - 2); await page.mouse.down(); await page.mouse.move(b.x + b.width - 102, b.y + b.height - 60, { steps: 4 }); await page.mouse.up();
  const c = await st.boundingBox(); expect(c.width).toBeCloseTo(b.width - 100, -1); await page.mouse.move(c.x + 40, c.y + 40); await page.mouse.down(); await page.mouse.move(c.x + 80, c.y + 90, { steps: 4 }); await page.mouse.up(); const d = await st.boundingBox(); expect(d.x - c.x).toBeCloseTo(40, -1); expect(d.y - c.y).toBeCloseTo(50, -1);
  await nat(page, 'turn').click(); const t = await st.boundingBox(); expect(t.width / t.height).toBeCloseTo(1.397, 1); await nat(page, 'fitok').click(); await expect(st).toHaveCount(0);
  await expect.poll(async () => { const p = await x.last('place'); return [p.guide.turns, !!p.idle]; }).toEqual([1, false]); await card(page, { id: 'LOR11-86' }); expect((await list(page)).length).toBe(1); await expect(nat(page, 'menu')).toHaveText('Suporte');
  await nat(page, 'menu').click(); await nat(page, 'mode:card').click(); await started(x, 3); await expect.poll(async () => (await x.last('place')).guide.turns ?? 0).toBe(0); await nat(page, 'menu').click(); await nat(page, 'mode:stand').click(); await started(x, 4);
  await expect.poll(async () => (await x.last('place')).guide.turns).toBe(1); await expect(st).toHaveCount(0); await nat(page, 'menu').click(); await nat(page, 'fit').click(); await expect(st).toBeVisible(); await nat(page, 'fitno').click(); await expect(st).toHaveCount(0); expect(x.errors).toEqual([]);
});
test('no plugin, not available or no start: the page scanner', async ({ browser }) => {
  for (const o of [{ plugin: false }, { available: false }, { fail: 'unavailable' }]) {
    const page = await browser.newPage(); const x = await start(page, o); await expect.poll(() => live(page), { timeout: 15000 }).toBe(true); await expect(page.locator('#scan .top')).toBeVisible(); await expect(page.locator('#scan')).not.toHaveClass(/native/); await expect(page.locator('#natHud')).toHaveCount(0); await expect(page.locator('html')).not.toHaveClass(/nat-cam/); expect(x.errors).toEqual([]); await page.close();
  }
});
test('most of the screen is camera, standing and lying down; every control can be touched', async ({ page }) => {
  const x = await start(page); await started(x); await card(page, { id: 'LOR11-86' });
  for (const [width, height, part] of [[393, 852, 0.75], [320, 568, 0.6], [852, 393, 0.6]]) {
    await page.setViewportSize({ width, height }); await expect.poll(async () => { const g = (await x.last('place')).glass; return g.length === 5 && g.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= width && r.y + r.h <= height); }).toBe(true);
    const g = (await x.last('place')).glass; expect(1 - g.reduce((a, r) => a + r.w * r.h, 0) / (width * height)).toBeGreaterThan(part);
    for (const b of await page.locator('#natHud button').all()) { const r = await b.boundingBox(); expect(r.width).toBeGreaterThanOrEqual(44); expect(r.height).toBeGreaterThanOrEqual(34); }
    const c = (await x.last('place')).guide; expect(c.h / c.w).toBeCloseTo(1.397, 1); expect(c.w).toBeGreaterThan(width > height ? 190 : 160);      // the card's frame is clear of every control
    for (const r of g) expect(r.x + r.w <= c.x || c.x + c.w <= r.x || r.y + r.h <= c.y || c.y + c.h <= r.y).toBe(true);
    expect(await page.evaluate(() => document.querySelector('.nat-bar').scrollWidth <= document.querySelector('.nat-bar').clientWidth)).toBe(true);
  }
});
test('a card the collection does not have: big notice and a longer vibration, once; an owned one stays quiet', async ({ page }) => {
  await page.addInitScript(() => { window.__vib = []; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => { window.__vib.push(p); return true; } }); });
  const x = await start(page, { collection: { 'LOR11-87': { n: 1, f: 0 } } }); await started(x); const vib = () => page.evaluate(() => window.__vib.splice(0));
  await vib(); await card(page, { id: 'LOR11-87' }); await expect(page.getByTestId('nat-new-price')).toBeVisible(); await expect(page.getByTestId('nat-new-price')).not.toContainText('Carta nova!'); expect(await vib()).toEqual([40]);
  await card(page, { id: 'LOR11-86' }); await expect(page.getByTestId('nat-new-price')).toContainText('Carta nova!'); expect(await vib()).toEqual([40, [250, 120, 250]]); await expect(page.getByTestId('nat-card').locator('em')).toHaveText('Nova');
  await expect(page.getByTestId('nat-new-price')).toHaveCount(0, { timeout: 4000 }); await card(page, { id: 'LOR11-86' }); await expect(page.getByTestId('nat-new-price')).not.toContainText('Carta nova!'); expect(await vib()).toEqual([40]); expect(x.errors).toEqual([]);
});
test('binder page: the app reads the nine pockets; what it leaves open the page looks at; its failure changes nothing', async ({ page }) => {
  const x = await start(page); await page.evaluate(() => { window.__noPage = true; }); await started(x); await nat(page, 'menu').click(); await nat(page, 'mode:page').click(); await expect.poll(() => live(page)).toBe(true);
  const sure = (id, lang) => ({ status: 'sure', id, choose: [], lang, score: 0.8, gap: 0.4, top: [id] });
  await page.evaluate((k) => { window.__page = { ms: 900, pockets: k }; }, [sure('LOR11-86', 'fr'), { status: 'choose', id: 'LOR9-201', choose: ['LOR9-201', 'LOR2-201'], score: 0.8, gap: 0.4, top: ['LOR9-201'] }, ...Array.from({ length: 6 }, (_, i) => sure(`LOR11-${87 + i}`)), { status: 'unsure', choose: [], score: 0.2, gap: 0.01, top: ['LOR11-100', 'NOT-A-CARD'] }]);
  const state = () => page.evaluate(() => window.__inkwellScanPageState()); await expect(nat(page, 'shoot')).toBeVisible(); await nat(page, 'shoot').click(); await expect.poll(async () => { const s = await state(); return !!s && !s.busy && s.pockets.length === 9; }, { timeout: 25000 }).toBe(true);
  const s = await state(), sent = await x.last('readPage'); expect(sent.image).toBe('data:image/jpeg;base64,'); expect([sent.cols, sent.rows, sent.quad.length]).toEqual([3, 3, 4]);
  expect(s.pockets.slice(0, 3).map((p) => [p.status, p.id])).toEqual([['ok', 'LOR11-86'], ['choose', 'LOR9-201'], ['ok', 'LOR11-87']]); expect(s.pockets[1].group).toEqual(['LOR9-201', 'LOR2-201']); expect(['empty', 'unknown', 'check']).toContain(s.pockets[8].status); expect(x.writes).toEqual([]);
  await page.evaluate(() => { document.getElementById('scan').oncancel(new Event('cancel', { cancelable: true })); window.__page = null; }); await nat(page, 'shoot').click(); await expect.poll(async () => { const s = await state(); return !!s && !s.busy && s.pockets.length === 9; }, { timeout: 25000 }).toBe(true);
  expect((await state()).pockets.every((p) => p.id !== 'LOR11-86' || p.status !== 'ok')).toBe(true); expect(x.errors).toEqual([]);
});
test('binder page in the app camera: a real photo, read whole by the app, checked on the page; a failed photo can be taken again', async ({ page }) => {
  const x = await start(page); await started(x); await nat(page, 'menu').click(); await nat(page, 'mode:page').click(); await started(x, 2); expect((await x.last('start')).page).toBe(true); expect(await live(page)).toBe(false); expect(await web(page)).toBe(0);
  await expect(page.locator('html')).toHaveClass(/nat-cam/); await expect.poll(async () => (await x.last('place')).guide.cols).toBe(3);
  for (const [width, height] of [[393, 852], [320, 568], [852, 393]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(400); const { glass, guide: g } = await x.last('place'), s = await nat(page, 'shoot').boundingBox(); expect(g.x >= 0 && g.y >= 0 && g.x + g.w <= width && g.y + g.h <= height).toBe(true); expect(g.h / g.w).toBeCloseTo(1.397, 1);
    for (const r of [...glass, { x: s.x, y: s.y, w: s.width, h: s.height }]) expect(r.x + r.w <= g.x || g.x + g.w <= r.x || r.y + r.h <= g.y || g.y + g.h <= r.y).toBe(true);
  }
  await page.setViewportSize({ width: 393, height: 852 });
  await nat(page, 'shoot').click(); await expect(page.locator('.nat-say')).toContainText('A foto falhou'); await expect(nat(page, 'shoot')).toBeEnabled();
  await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 1200; const g = c.getContext('2d'); for (let i = 0; i < 99; i++) { g.fillStyle = `hsl(${i * 47} 70% 50%)`; g.fillRect((i % 9) * 100, Math.floor(i / 9) * 110, 100, 110); }
    window.__photo = { image: c.toDataURL('image/jpeg'), width: 900, height: 1200, quad: [[90, 90], [810, 90], [810, 1096], [90, 1096]], k: 2 };
    window.__page = { ms: 900, page: [[200, 220], [1600, 220], [1600, 2170], [200, 2170]], pockets: Array.from({ length: 9 }, (_, i) => ({ status: 'sure', id: `LOR11-${80 + i}`, choose: [], score: 0.8, gap: 0.4, top: [] })) }; });
  await nat(page, 'shoot').click(); await expect.poll(() => page.evaluate(() => { const s = window.__inkwellScanPageState(); return !!s && !s.busy && s.pockets.filter((p) => p.status === 'ok').length; }), { timeout: 25000 }).toBe(9);
  const sent = await x.last('readPage'); expect(sent.last).toBe(true); expect(sent.image).toBeUndefined(); expect(sent.quad[0]).toEqual([180, 180]); expect((await page.evaluate(() => window.__inkwellScanPageState())).quad[0]).toEqual([100, 110]); await expect.poll(() => x.last('pause')).toBe(true); await expect(page.locator('html')).not.toHaveClass(/nat-cam/);
  await page.evaluate(() => document.getElementById('scan').oncancel(new Event('cancel', { cancelable: true }))); await expect.poll(() => x.last('pause')).toBe(false); await expect(page.locator('html')).toHaveClass(/nat-cam/); expect(x.writes).toEqual([]); expect(x.errors).toEqual([]);
});
// ---------- the 1.4 screen ----------
const reais = (t) => +String(t).replace(/[^\d,]/g, '').replace(',', '.'), money = async (l) => reais(await l.textContent());
const prices = (page, ids) => page.evaluate(async (ids) => { const p = (await (await fetch('../data/prices.json')).json()).prices; return ids.map((i) => ({ n: p[i].nl ?? p[i].n, f: p[i].fl ?? p[i].f ?? p[i].nl ?? p[i].n })); }, ids);
test('1.4: the total on top runs to the sum; the price over the card; repeated cards are one picture with a number', async ({ page }) => {
  const x = await start(page); await started(x); const [a, b] = await prices(page, ['LOR1-23', 'LOR1-115']), tot = page.locator('#natTot'), strip = page.getByTestId('nat-strip');
  expect(await money(tot)).toBe(0); await expect(strip).toHaveCount(0); await card(page, { id: 'LOR1-23' }); await expect.poll(async () => await money(page.locator('#natPop b > span'))).toBeCloseTo(a.n, 2); await expect.poll(() => money(tot)).toBeCloseTo(a.n, 2);
  await card(page, { id: 'LOR1-115' }); await card(page, { id: 'LOR1-115' }); await expect(strip.locator('button')).toHaveCount(2); await expect(strip.locator('button').first()).toHaveAttribute('data-n', '2'); await expect.poll(() => money(tot)).toBeCloseTo(a.n + 2 * b.n, 2);
  expect(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#natPop b > span')).fontSize))).toBeGreaterThan(30);      // big
  await expect(page.locator('#natPop')).toHaveCount(0, { timeout: 3000 }); await expect(nat(page, 'done')).toHaveText('Conferir 3'); expect(x.errors).toEqual([]);
});
test('1.4: any card of the row can be marked foil, repeated or taken off; the others stay as they are', async ({ page }) => {
  const x = await start(page); await started(x); const ids = ['LOR1-114', 'LOR1-115', 'LOR1-113'], strip = page.getByTestId('nat-strip').locator('button'), [m] = await prices(page, ids); for (const id of ids) await card(page, { id });
  await strip.nth(2).click(); await expect(strip.nth(2)).toHaveAttribute('aria-pressed', 'true'); await expect(page.getByTestId('nat-card')).toContainText('Maui'); await nat(page, 'foil').click(); expect((await list(page)).map((c) => c.foil)).toEqual([true, false, false]); await expect.poll(() => money(page.locator('.nat-price'))).toBeCloseTo(m.f, 2);
  await nat(page, 'again').click(); expect((await list(page)).map((c) => [c.id, c.foil])).toEqual([['LOR1-114', true], ['LOR1-114', true], ['LOR1-115', false], ['LOR1-113', false]]); await expect(strip).toHaveCount(3); await expect(strip.nth(2)).toHaveAttribute('data-n', '2');
  await nat(page, 'undo').click(); await expect(page.getByTestId('nat-card')).toContainText('Maui'); await nat(page, 'undo').click(); expect((await list(page)).map((c) => c.id)).toEqual(['LOR1-115', 'LOR1-113']); await expect(page.getByTestId('nat-card')).toContainText('Maleficent');
  await strip.nth(1).click(); await card(page, { id: 'LOR1-23' }); await expect(page.getByTestId('nat-card')).toContainText('Stitch'); expect(x.errors).toEqual([]);
});
test('1.4: after saving, the collection value runs up by the list, then more cards; a failed save says so', async ({ page }) => {
  const x = await start(page, { collection: { 'LOR1-115': { n: 1, f: 0 } } }); await started(x); const [s, k] = await prices(page, ['LOR1-23', 'LOR1-115']); await card(page, { id: 'LOR1-23' }); await card(page, { id: 'LOR1-115' });
  await nat(page, 'done').click(); expect(x.writes).toEqual([]); let sent = 0; await page.route('**/rpc/apply_collection_delta*', (r) => { sent++; return r.fulfill({ status: sent === 1 ? 204 : 500, body: '' }); });
  await page.locator('#revAdd').click(); const v = page.getByTestId('saved-value'); await expect.poll(() => money(v)).toBeCloseTo(s.n + 2 * k.n, 2); await expect(page.getByTestId('saved-note')).toContainText('em 2 cartas'); expect(sent).toBe(1);
  await page.locator('#savedMore').click(); await expect.poll(() => x.last('pause')).toBe(false); expect(await list(page)).toEqual([]); await expect.poll(() => money(page.locator('#natTot'))).toBe(0);
  await card(page, { id: 'LOR1-23' }); await nat(page, 'done').click(); await page.locator('#revAdd').click(); await expect(page.getByTestId('saved-note')).toContainText('Não', { timeout: 8000 }); await expect.poll(() => money(v)).toBeCloseTo(s.n + 2 * k.n, 2);
  await page.locator('#savedDone').click(); await expect(page.locator('#scan')).not.toHaveAttribute('open', ''); expect(x.errors).toEqual([]);
});
test('1.4: the hint and the menu never cover the frame of the card', async ({ page }) => {
  const x = await start(page); await started(x);
  for (const [width, height] of [[393, 852], [375, 667], [320, 568], [852, 393]]) {
    await page.setViewportSize({ width, height }); await page.evaluate(() => window.__nat.L.state({ state: 'glare' })); await card(page, { id: 'LOR1-23' }); await page.evaluate(() => window.__nat.L.state({ state: 'glare' })); await expect(page.locator('.nat-say')).toBeVisible(); await page.waitForTimeout(700);
    const { glass, guide: g } = await x.last('place'); for (const r of glass) expect(r.x + r.w <= g.x || g.x + g.w <= r.x || r.y + r.h <= g.y + 1 || g.y + g.h <= r.y + 1, `${width}x${height} ${JSON.stringify([r, g])}`).toBe(true);
    await nat(page, 'menu').click(); const m = await page.getByTestId('nat-menu').boundingBox(); expect(m.x >= 0 && m.y >= 0 && m.x + m.width <= width && m.y + m.height <= height).toBe(true); await nat(page, 'menu').click(); await expect(page.getByTestId('nat-menu')).toHaveCount(0);
  }
  expect(x.errors).toEqual([]);
});
test('1.4: the way back shows the 1.3 screen', async ({ page }) => {
  const x = await start(page, { look: '1' }); await started(x); await card(page, { id: 'LOR11-86' }); await expect(page.locator('.nat-sum')).toBeVisible(); await expect(page.getByTestId('nat-new')).toContainText('Carta nova!'); for (const q of ['.nat-tot', '.nat-strip', '#natPop']) await expect(page.locator(q)).toHaveCount(0); expect(x.errors).toEqual([]);
});
