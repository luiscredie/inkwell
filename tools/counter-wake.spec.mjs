// Lore counter: keep the screen on (Screen Wake Lock, issue #363), against a simulated navigator.wakeLock.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/counter-wake.spec.mjs
// The simulated API reports every request, grant and release to the test (they survive leaving the page), and can
// grant, refuse (NotAllowedError), be absent, answer late, or be released by "the system". Visibility is simulated
// the same way. What a real phone does (the screen actually staying on, battery rules) is not tested here.
import { test, expect } from '@playwright/test';

const BASE = new URL('counter/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;

async function setup(page, { mode = 'grant', state = {}, awake = null, ios = false } = {}) {
  const log = [];
  // the device: a desktop browser unless the test is about the iPhone (the iphone project's own user agent aside)
  await page.addInitScript((ios) => { if (!ios) { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' }); Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0 }); } }, ios);
  await page.exposeBinding('__wl', (_src, ev) => { log.push(ev); });
  await page.addInitScript(([mode, state, awake]) => {
    if (!sessionStorage.getItem('t')) {
      sessionStorage.setItem('t', '1');
      localStorage.setItem('inkwell-lorecounter-v3', JSON.stringify({ lang: 'pt', players: 2, decks: false, bestOf: 1, ...state }));
      if (awake !== null) localStorage.setItem('inkwell-counter-awake', awake);
    }
    // visibility, controlled by the test
    let vis = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => vis !== 'visible' });
    window.__setVisible = (v) => { vis = v ? 'visible' : 'hidden'; document.dispatchEvent(new Event('visibilitychange')); };
    // the simulated Screen Wake Lock API
    // counted synchronously in sessionStorage too: a release while the page is being left still counts
    const report = (ev) => { try { const k = `wl:${ev.ev}`; sessionStorage.setItem(k, String(+(sessionStorage.getItem(k) || 0) + 1)); } catch { /* */ } try { window.__wl(ev); } catch { /* binding not ready */ } };
    window.__wlHeld = 0; window.__wlMax = 0; window.__wlPending = [];
    window.__wlMode = sessionStorage.getItem('wlMode') || mode;
    if (window.__wlMode === 'absent') { try { delete Navigator.prototype.wakeLock; } catch { /* */ } Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true }); return; }
    class Sentinel extends EventTarget {
      constructor() { super(); this.type = 'screen'; this.released = false; window.__wlHeld++; window.__wlMax = Math.max(window.__wlMax, window.__wlHeld); report({ ev: 'grant' }); }
      release() { if (!this.released) { this.released = true; window.__wlHeld--; report({ ev: 'release' }); this.dispatchEvent(new Event('release')); } return Promise.resolve(); }
    }
    window.__wlSentinels = [];
    const wakeLock = {
      request(type) {
        report({ ev: 'request', type, vis });
        if (window.__wlMode === 'deny') return Promise.reject(new DOMException('denied', 'NotAllowedError'));
        if (window.__wlMode === 'slow') return new Promise((ok) => window.__wlPending.push(() => { const s = new Sentinel(); window.__wlSentinels.push(s); ok(s); }));
        const s = new Sentinel(); window.__wlSentinels.push(s); return Promise.resolve(s);
      },
    };
    Object.defineProperty(navigator, 'wakeLock', { value: wakeLock, configurable: true });
    window.__wlResolveAll = () => { const l = window.__wlPending.splice(0); l.forEach((f) => f()); return l.length; };
    window.__wlSystemRelease = () => window.__wlSentinels.filter((x) => !x.released).forEach((x) => x.release());
  }, [mode, state, awake]);
  // the counter offline: no cloud; any request to the database is recorded (none is expected from the wake lock)
  const net = [];
  await page.route('**/{rest,auth}/v1/**', (r) => { net.push({ method: r.request().method(), url: r.request().url(), from: page.url() }); return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }); });
  const count = (ev) => log.filter((x) => x.ev === ev).length;
  const held = () => count('grant') - count('release');
  // the same counts as the page itself kept them (includes what happened while a page was being left)
  const stored = () => page.evaluate(() => { const g = (k) => +(sessionStorage.getItem(`wl:${k}`) || 0); return { request: g('request'), grant: g('grant'), release: g('release'), held: g('grant') - g('release') }; });
  return { log, net, count, held, stored };
}
const info = (page) => page.evaluate(() => window.__inkwellAwake());
const lore = (page, i) => page.locator(`#o${i}`);
async function openSettings(page) { await page.click('#menuBtn'); await page.getByRole('button', { name: 'Ajustes' }).click(); }
const awakeSwitch = (page) => page.getByRole('switch', { name: /Manter tela acesa/ });

test('API available: entering the counter holds one lock; the menu button says so, discreetly', async ({ page }) => {
  const w = await setup(page);
  await page.goto(BASE);
  await expect.poll(() => w.held()).toBe(1);
  expect(w.count('request')).toBe(1);
  await expect(page.locator('#menuBtn')).toHaveAttribute('data-awake', 'on');
  await expect(page.locator('#menuBtn')).toHaveAttribute('aria-label', 'Menu · tela sempre acesa');
  expect((await info(page)).state).toBe('on');
  await openSettings(page);
  await expect(awakeSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect(awakeSwitch(page)).toContainText('Ativo: a tela não apaga sozinha enquanto o contador estiver aberto.');
});

test('API missing: the counter works as always and says, discreetly, that the device may lock', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const w = await setup(page, { mode: 'absent' });
  await page.goto(BASE);
  await page.locator('#h1 .zone.plus').click(); await page.locator('#h1 .zone.plus').click();
  await expect(lore(page, 1)).toHaveText('2');
  expect(w.count('request')).toBe(0);
  expect((await info(page)).state).toBe('unsupported');
  await expect(page.locator('#menuBtn')).toHaveAttribute('data-awake', 'no');
  await expect(page.locator('#menuBtn')).toHaveAttribute('aria-label', 'Menu · a tela pode bloquear');
  await openSettings(page);
  await expect(awakeSwitch(page)).toContainText('O dispositivo pode bloquear a tela. Confira o bloqueio automático nas configurações.');
  expect(errors).toEqual([]);
});

test('request refused (NotAllowedError): no error, no loop of requests, the score keeps working', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const w = await setup(page, { mode: 'deny' });
  await page.goto(BASE);
  await expect.poll(async () => (await info(page)).state).toBe('refused');
  for (let i = 0; i < 5; i++) await page.locator('#h2 .zone.plus').click();
  await expect(lore(page, 2)).toHaveText('5');
  expect(w.count('request')).toBe(1);                                      // taps within 30 s do not ask again
  await expect(page.locator('#menuBtn')).toHaveAttribute('data-awake', 'no');
  // back on screen: one new attempt (the system's reasons may have changed), not a loop
  await page.evaluate(() => { window.__setVisible(false); window.__setVisible(true); });
  await expect.poll(() => w.count('request')).toBe(2);
  await page.waitForTimeout(300); expect(w.count('request')).toBe(2);
  expect(errors).toEqual([]);
});

test('leaving the counter releases the lock; coming back takes one again', async ({ page }) => {
  const w = await setup(page);
  await page.goto(BASE);
  await expect.poll(() => w.held()).toBe(1);
  await page.goto(new URL('../feed/', BASE).href);
  expect((await w.stored()).held).toBe(0);                                 // released while the counter was being left
  const req = (await w.stored()).request;
  await page.waitForTimeout(500);
  expect((await w.stored()).request).toBe(req);                            // nothing asked in another area of Inkwell
  await page.goto(BASE);
  await expect.poll(async () => (await w.stored()).held).toBe(1);
});

test('hidden page: released at once; visible again: one new lock, only while the counter is open', async ({ page }) => {
  const w = await setup(page);
  await page.goto(BASE);
  await expect.poll(() => w.held()).toBe(1);
  await page.evaluate(() => window.__setVisible(false));
  await expect.poll(() => w.held()).toBe(0);
  expect((await info(page)).state).toBe('idle');
  await page.evaluate(() => window.__setVisible(true));
  await expect.poll(() => w.held()).toBe(1);
  expect(w.count('request')).toBe(2);
});

test('turned off by hand: released, not asked again (hiding, coming back, reloading), until turned on', async ({ page }) => {
  const w = await setup(page);
  await page.goto(BASE);
  await expect.poll(() => w.held()).toBe(1);
  await openSettings(page);
  await awakeSwitch(page).click();
  await expect(awakeSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(awakeSwitch(page)).toContainText('Desligado: a tela segue o bloqueio automático do aparelho.');
  await expect.poll(() => w.held()).toBe(0);
  await expect(page.locator('#menuBtn')).not.toHaveAttribute('data-awake', /.*/);
  const req = w.count('request');
  await page.evaluate(() => { window.__setVisible(false); window.__setVisible(true); });
  await page.reload();
  await page.waitForTimeout(500);
  expect(w.count('request')).toBe(req);
  expect(await page.evaluate(() => localStorage.getItem('inkwell-counter-awake'))).toBe('0');
  // keyboard: the switch is a button, Space turns it back on
  await openSettings(page);
  await awakeSwitch(page).focus();
  await page.keyboard.press('Space');
  await expect(awakeSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => w.held()).toBe(1);
});

test('a burst of hide/show/resize while the answer is slow: one lock at most, never two', async ({ page }) => {
  const w = await setup(page, { mode: 'slow' });
  await page.goto(BASE);
  await expect.poll(() => w.count('request')).toBe(1);
  await page.evaluate(async () => {
    for (let i = 0; i < 6; i++) { window.__setVisible(false); window.__setVisible(true); dispatchEvent(new Event('resize')); window.__wlResolveAll(); await new Promise((r) => setTimeout(r, 5)); }
  });
  await page.evaluate(() => window.__wlResolveAll());
  await expect.poll(() => w.held()).toBe(1);
  expect(await page.evaluate(() => window.__wlMax)).toBeLessThanOrEqual(1);
  const i = await info(page); expect(i.held).toBe(true); expect(i.pending).toBe(false); expect(i.state).toBe('on');
});

test('the match ends while the request is still pending: the late lock is released at once', async ({ page }) => {
  const w = await setup(page, { mode: 'slow' });
  await page.goto(BASE);
  await expect.poll(() => w.count('request')).toBe(1);
  for (let i = 0; i < 20; i++) await page.locator('#h1 .zone.plus').click();   // Bo1: 20 lore wins the match
  await expect(page.getByRole('heading', { name: /Fim da partida/ })).toBeVisible();
  await page.evaluate(() => window.__wlResolveAll());                      // the system answers only now
  await expect.poll(() => w.count('release')).toBe(w.count('grant'));
  expect(w.held()).toBe(0);
  expect((await info(page)).held).toBe(false);
});

test('finishing a match releases; a new match takes the lock again', async ({ page }) => {
  const w = await setup(page);
  await page.goto(BASE);
  await expect.poll(() => w.held()).toBe(1);
  for (let i = 0; i < 20; i++) await page.locator('#h1 .zone.plus').click();
  await expect(page.getByRole('heading', { name: /Fim da partida/ })).toBeVisible();
  await expect.poll(() => w.held()).toBe(0);
  await page.keyboard.press('Escape').catch(() => {});
  await page.evaluate(() => { document.getElementById('sheet').hidden = true; });
  await page.click('#menuBtn');
  await page.getByRole('button', { name: 'Nova partida' }).click();
  await page.getByRole('button', { name: 'Sim' }).click();
  await expect.poll(() => w.held()).toBe(1);
});

test('released by the system (battery saver…): no loop; asked again when the counter is back on screen', async ({ page }) => {
  const w = await setup(page);
  await page.goto(BASE);
  await expect.poll(() => w.held()).toBe(1);
  await page.evaluate(() => window.__wlSystemRelease());
  await expect.poll(async () => (await info(page)).state).toBe('lost');
  await page.waitForTimeout(300);
  expect(w.count('request')).toBe(1);
  await expect(page.locator('#menuBtn')).toHaveAttribute('data-awake', 'no');
  await page.evaluate(() => { window.__setVisible(false); window.__setVisible(true); });
  await expect.poll(() => w.held()).toBe(1);
  expect(w.count('request')).toBe(2);
});

test('no leak and an intact score over many entries, hides and matches', async ({ page }) => {
  const w = await setup(page);
  await page.goto(BASE);
  for (let k = 0; k < 4; k++) {
    await page.locator('#h1 .zone.plus').click();
    await page.evaluate(() => { window.__setVisible(false); window.__setVisible(true); });
    await page.locator('#h2 .zone.plus').click();
    await page.reload();
  }
  await expect(lore(page, 1)).toHaveText('4');
  await expect(lore(page, 2)).toHaveText('4');
  await expect.poll(async () => (await w.stored()).held).toBe(1);         // one lock now, every earlier one released
  expect(w.net.filter((x) => x.from.includes('/counter/'))).toEqual([]);    // the counter (offline here) sent nothing
  const st = await w.stored(); expect(st.grant).toBe(9); expect(st.release).toBe(8);   // 1 + 4 × (hide/show, reload)
  expect(await page.evaluate(() => window.__wlMax)).toBeLessThanOrEqual(1);   // never two at once on a page
  await page.goto(new URL('../feed/', BASE).href);
  expect((await w.stored()).held).toBe(0);
  expect(w.net.filter((x) => x.from.includes('/counter/'))).toEqual([]);    // still nothing from the counter
});

test('English, and the setting does not touch the counter\'s saved match', async ({ page }) => {
  const w = await setup(page, { state: { lang: 'en' } });
  await page.goto(BASE);
  await expect.poll(() => w.held()).toBe(1);
  await expect(page.locator('#menuBtn')).toHaveAttribute('aria-label', 'Menu · screen kept on');
  await page.locator('#h1 .zone.plus').click();
  const before = await page.evaluate(() => localStorage.getItem('inkwell-lorecounter-v3'));
  await page.click('#menuBtn'); await page.getByRole('button', { name: 'Settings' }).click();
  const sw = page.getByRole('switch', { name: /Keep the screen on/ });
  await expect(sw).toContainText("On: the screen won't turn off by itself while the counter is open.");
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => localStorage.getItem('inkwell-lorecounter-v3'))).toBe(before);
});

// iPhone/iPad (09/12/2026: on a real iPhone the screen went dark after 30 s): a silent looping video plays along
test('iPhone: a silent looping video keeps the screen on with the lock, and stops when turned off, hidden or the match ends', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' }));
  await setup(page, { mode: 'absent', ios: true });
  await page.goto(BASE);
  const v = page.locator('video[aria-hidden="true"]');
  await expect(v).toHaveCount(1);
  // not muted (a muted video did not keep a real iPhone awake): its track is silence, started by a touch if need be
  expect(await v.evaluate((e) => ({ muted: e.muted, loop: e.loop, inline: e.playsInline, w: e.getBoundingClientRect().width }))).toEqual({ muted: false, loop: true, inline: true, w: 1 });
  if (!(await page.evaluate(() => window.__inkwellAwake().video))) { await expect(page.locator('#menuBtn')).toHaveAttribute('data-awake', 'no');
    await expect(page.getByTestId('awake-hint')).toBeVisible(); await expect(page.getByTestId('awake-hint')).toHaveText(/Toque aqui para manter a tela acesa|Tap here to keep the screen on/);   // said on screen, not only in the menu
    await page.getByTestId('awake-hint').click(); }
  await expect.poll(() => page.evaluate(() => window.__inkwellAwake())).toMatchObject({ ios: true, video: true, state: 'unsupported' });
  await expect(page.locator('#menuBtn')).toHaveAttribute('data-awake', 'on');
  await expect(page.getByTestId('awake-hint')).toBeHidden();
  await page.evaluate(() => window.__setVisible(false));
  await expect.poll(() => page.evaluate(() => window.__inkwellAwake().video)).toBe(false);
  await page.evaluate(() => window.__setVisible(true));
  await expect.poll(() => page.evaluate(() => window.__inkwellAwake().video)).toBe(true);
  await openSettings(page);
  await expect(page.getByTestId('awake-diag')).toContainText('iOS 18.1');   // what the phone does, for a screenshot
  await expect(page.getByTestId('awake-diag')).toContainText(/(vídeo|video): (tocando|playing)/);
  await awakeSwitch(page).click();
  await expect.poll(() => page.evaluate(() => window.__inkwellAwake().video)).toBe(false);
  await expect(v).toHaveCount(1);   // one video, reused
});

test('not an iPhone: no video', async ({ page }) => {
  await setup(page);
  await page.goto(BASE);
  await expect.poll(() => page.evaluate(() => window.__inkwellAwake().state)).toBe('on');
  expect(await page.evaluate(() => window.__inkwellAwake())).toMatchObject({ ios: false, video: false });
  await expect(page.locator('video[aria-hidden="true"]')).toHaveCount(0);
  await expect(page.getByTestId('awake-hint')).toHaveCount(0);
});
