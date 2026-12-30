// Inkwell Mobile (src/site/native.js): inside the Capacitor app the pages hand some features to the phone. Here the
// app is simulated: window.Capacitor with fake plugins that record every call. On the web (no Capacitor) nothing
// changes: the last test checks that the browser's own features are left alone.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/native-app.spec.mjs
import { test, expect } from '@playwright/test';

const at = (p) => new URL(p, process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;

// the app: every plugin call goes to window.__calls (and to sessionStorage, so it survives a reload)
async function app(page, { prefs = {}, ios = false } = {}) {
  await page.addInitScript(([prefs, ios]) => {
    const log = (name, arg) => { const l = JSON.parse(sessionStorage.getItem('calls') || '[]'); l.push([name, arg]); sessionStorage.setItem('calls', JSON.stringify(l)); };
    if (!sessionStorage.getItem('prefsSeeded')) { sessionStorage.setItem('prefsSeeded', '1'); sessionStorage.setItem('prefs', JSON.stringify(prefs)); }
    const P = () => JSON.parse(sessionStorage.getItem('prefs') || '{}');
    const keep = (o) => sessionStorage.setItem('prefs', JSON.stringify(o));
    if (ios) Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' });
    const ok = (name, ret) => async (arg) => { log(name, arg ?? null); return ret?.(arg); };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => (ios ? 'ios' : 'android'), Plugins: {
      KeepAwake: { keepAwake: ok('keepAwake'), allowSleep: ok('allowSleep') },
      Haptics: { impact: ok('impact'), vibrate: ok('vibrate') },
      App: {   // Universal Links: a link that opened the app (launch) and later ones (appUrlOpen); addListener answers a handle, not a Promise
        getLaunchUrl: async () => ({ url: sessionStorage.getItem('launchUrl') || undefined }),
        addListener: (ev, f) => { (window.__appListeners ||= {})[ev] = f; return { remove: () => {} }; },
      },
      Filesystem: { writeFile: ok('writeFile', (a) => ({ uri: `file:///cache/${a.path}` })) },
      Share: { share: async (a) => { log('share', a); if (sessionStorage.getItem('cancelShare')) throw new Error('Share canceled'); } },
      Preferences: {
        set: async ({ key, value }) => { log('pref.set', key); const o = P(); o[key] = value; keep(o); },
        remove: async ({ key }) => { log('pref.remove', key); const o = P(); delete o[key]; keep(o); },
        get: async ({ key }) => ({ value: P()[key] ?? null }),
        keys: async () => ({ keys: Object.keys(P()) }),
      } } };
  }, [prefs, ios]);
  await page.route('**/{rest,auth,functions}/v1/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  return { calls: () => page.evaluate(() => JSON.parse(sessionStorage.getItem('calls') || '[]')), prefs: () => page.evaluate(() => JSON.parse(sessionStorage.getItem('prefs') || '{}')) };
}
const names = (l) => l.map(([n]) => n);

test('counter in the app: the phone keeps the screen on (no silent video, even on an iPhone), and lets go on leaving', async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('t')) { sessionStorage.setItem('t', '1'); localStorage.setItem('inkwell-lorecounter-v3', JSON.stringify({ lang: 'pt', players: 2, decks: false, bestOf: 1 })); } });
  const a = await app(page, { ios: true });
  await page.goto(at('counter/'));
  await expect.poll(async () => names(await a.calls())).toContain('keepAwake');
  await expect(page.locator('#menuBtn')).toHaveAttribute('data-awake', 'on');
  expect(await page.locator('video').count()).toBe(0);                    // the iPhone's video trick is the browser's, not the app's
  await expect(page.locator('#awakeHint')).toHaveCount(0);
  await page.goto(at('colecao/'));
  await expect.poll(async () => names(await a.calls())).toContain('allowSleep');
});

test('a download in the app goes to the share sheet as a file; canceling it is not an error', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const a = await app(page);
  await page.goto(at('colecao/'));
  await page.waitForFunction(() => window.INKWELL_NATIVE === true);
  const download = page.waitForEvent('download', { timeout: 1500 }).then(() => true, () => false);
  await page.evaluate(() => { const x = document.createElement('a'); x.href = URL.createObjectURL(new Blob(['Ursula - Deceiver;4\n'], { type: 'text/plain' })); x.download = 'deck-faltando.txt'; document.body.append(x); x.click(); x.remove(); });
  await expect.poll(async () => names(await a.calls())).toContain('share');
  const l = await a.calls();
  const w = l.find(([n]) => n === 'writeFile')[1];
  expect(w.directory).toBe('CACHE'); expect(w.path).toMatch(/\/deck-faltando\.txt$/);
  expect(Buffer.from(w.data, 'base64').toString()).toBe('Ursula - Deceiver;4\n');
  expect(l.find(([n]) => n === 'share')[1].files).toEqual([`file:///cache/${w.path}`]);
  expect(await download).toBe(false);                                     // the WebView's own download never starts
  await page.evaluate(() => sessionStorage.setItem('cancelShare', '1'));
  await page.evaluate(() => { const x = document.createElement('a'); x.href = URL.createObjectURL(new Blob(['x'])); x.download = 'b.txt'; document.body.append(x); x.click(); x.remove(); });
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test('share and vibrate in the app use the phone: links, files, and a cancel reads as the browser\'s AbortError', async ({ page }) => {
  const a = await app(page);
  await page.goto(at('colecao/'));
  await page.waitForFunction(() => window.INKWELL_NATIVE === true);
  const r = await page.evaluate(async () => {
    await navigator.share({ title: 'Inkwell', text: 'Meu deck', url: 'https://inkwell.com.br/decks/' });
    await navigator.share({ title: 'Inkwell', files: [new File(['png'], 'deck.png', { type: 'image/png' })] });
    sessionStorage.setItem('cancelShare', '1');
    let name = ''; try { await navigator.share({ url: 'https://inkwell.com.br/' }); } catch (e) { name = e.name; }
    const v = navigator.vibrate([300, 150, 600]); navigator.vibrate(30);
    return { name, v, can: navigator.canShare({ files: [new File(['x'], 'x.txt')] }) };
  });
  expect(r).toEqual({ name: 'AbortError', v: true, can: true });
  await page.waitForTimeout(1000);                                         // the pattern plays over time: 300, pause 150, 600
  const l = await a.calls();
  const shares = l.filter(([n]) => n === 'share').map(([, x]) => x);
  expect(shares[0]).toEqual({ title: 'Inkwell', text: 'Meu deck', url: 'https://inkwell.com.br/decks/' });
  expect(shares[1].files[0]).toMatch(/^file:\/\/\/cache\/inkwell-share\/\d+\/deck\.png$/);
  expect(l.filter(([n]) => n === 'vibrate').map(([, x]) => x.duration)).toEqual([300, 600]);
  expect(l.filter(([n]) => n === 'impact').length).toBe(1);               // a short tap: a light tick
});

test('session and unsaved work are copied to the phone; when the system cleared them they come back once', async ({ page }) => {
  const auth = JSON.stringify({ access_token: 't', user: { id: 'u1', email: 'a@b.c' } });
  const a = await app(page, { prefs: { 'inkwell-counter-auth': auth, 'inkwell-theme': 'x' } });   // the app was cleared; the phone kept a copy
  await page.goto(at('colecao/'));
  // back in localStorage (the page may then renew the session itself: whatever it keeps is copied to the phone again)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('inkwell-counter-auth'))).not.toBeNull();
  await expect.poll(async () => (await a.prefs())['inkwell-counter-auth']).toBe(await page.evaluate(() => localStorage.getItem('inkwell-counter-auth')));
  expect(await page.evaluate(() => localStorage.getItem('inkwell-theme'))).toBeNull();   // only the listed keys come back
  expect(await page.evaluate(() => sessionStorage.getItem('inkwell-native-restored'))).toBe('1');   // reloaded once, with the session
  await page.evaluate(() => { localStorage.setItem('inkwell-deck-unsaved:u1', '{"d1":{}}'); localStorage.setItem('inkwell-coll-view-v2', 'grid'); });
  await expect.poll(async () => Object.keys(await a.prefs()).sort()).toEqual(['inkwell-counter-auth', 'inkwell-deck-unsaved:u1', 'inkwell-theme']);
  await page.evaluate(() => localStorage.removeItem('inkwell-counter-auth'));   // signing out removes the copy too
  await expect.poll(async () => Object.keys(await a.prefs()).sort()).toEqual(['inkwell-deck-unsaved:u1', 'inkwell-theme']);
});

test('on the web nothing changes: no Capacitor, the browser keeps its own share, vibrate and downloads', async ({ page }) => {
  await page.goto(at('colecao/'));
  const r = await page.evaluate(() => ({ native: window.INKWELL_NATIVE, save: typeof window.INKWELL_SAVE_FILE, setItem: Storage.prototype.setItem.toString().includes('[native code]') }));
  expect(r).toEqual({ native: false, save: 'undefined', setItem: true });
  const download = page.waitForEvent('download');
  await page.evaluate(() => { const x = document.createElement('a'); x.href = URL.createObjectURL(new Blob(['a'])); x.download = 'web.txt'; document.body.append(x); x.click(); x.remove(); });
  expect((await download).suggestedFilename()).toBe('web.txt');
});

// Inkwell links open in the app (26/12/2026): the app's pages are its own copy of the site, so an inkwell.com.br link
// becomes the same page there (page links end in index.html). The test hook makes these http pages count as that copy.
test('an Inkwell link opens its page in the app: at launch once, and while the app is open; other sites are left alone', async ({ page }) => {
  await page.addInitScript(() => { window.INKWELL_TEST_APP_COPY = true; if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); sessionStorage.setItem('launchUrl', 'https://inkwell.com.br/perfil/?convite=ABC123&u=luis'); } });
  await app(page, { ios: true });
  await page.goto(at('feed/'));
  await page.waitForURL(/\/perfil\/index\.html\?convite=ABC123&u=luis$/);
  await page.goto(at('feed/'));                                            // the same launch: no second jump to the invite
  await page.waitForTimeout(600);
  expect(page.url()).toMatch(/\/feed\/$/);
  await page.evaluate(() => window.__appListeners.appUrlOpen({ url: 'https://example.com/decks/' }));
  await page.waitForTimeout(300);
  expect(page.url()).toMatch(/\/feed\/$/);
  await page.evaluate(() => window.__appListeners.appUrlOpen({ url: 'https://inkwell.com.br/decks/?d=abc#lista' }));
  await page.waitForURL(/\/decks\/index\.html\?d=abc#lista$/);
  expect(await page.evaluate(() => window.INKWELL_LOCAL_URL('https://inkwell.com.br/eventos/'))).toMatch(/\/eventos\/index\.html$/);
});

// Pull to refresh (T14): only in the app, from the top of a page, far enough; not on the counter nor with a sheet open
async function pull(page, dy) {
  return page.evaluate((dy) => {
    let n = 0; window.INKWELL_PULL_RELOAD = () => { n++; };
    const t = document.querySelector('main, .page, body'), mk = (y) => new Touch({ identifier: 1, target: t, clientX: 200, clientY: y });
    t.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(120)], bubbles: true }));
    for (let y = 120; y <= 120 + dy; y += 10) t.dispatchEvent(new TouchEvent('touchmove', { touches: [mk(y)], bubbles: true }));
    t.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
    return n;
  }, dy);
}
test('pull to refresh in the app: a long pull from the top reloads, a short one or a pull with a sheet open does not; never on the counter or on the web', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 760 } });
  const page = await ctx.newPage();
  const a = await app(page, { ios: true });
  await page.goto(at('colecao/'));
  await page.waitForFunction(() => window.INKWELL_NATIVE === true);
  expect(await pull(page, 40)).toBe(0);
  expect(await pull(page, 130)).toBe(1);
  expect(names(await a.calls())).toContain('impact');                       // a light tick when it is far enough
  await page.evaluate(() => { const d = document.createElement('dialog'); document.body.append(d); d.show(); });
  expect(await pull(page, 130)).toBe(0);
  await page.goto(at('counter/'));
  await page.waitForFunction(() => window.INKWELL_NATIVE === true);
  expect(await pull(page, 130)).toBe(0);
  const web = await ctx.newPage();                                          // no Capacitor: the browser's own behaviour
  await web.goto(at('colecao/'));
  expect(await pull(web, 130)).toBe(0);
  await ctx.close();
});

// Android's back button (30/12/2026): the window on top closes first, then the page before; at the end the app steps back.
test('Android: back closes the open window, then goes back, then leaves the app; the iPhone has no such listener', async ({ page }) => {
  await app(page);
  await page.goto(at('feed/'));
  await page.evaluate(() => { window.Capacitor.Plugins.App.minimizeApp = async () => { window.__left = true; }; const d = document.createElement('dialog'); d.id = 'probe'; document.body.append(d); d.showModal(); });
  await page.evaluate(() => window.__appListeners.backButton({ canGoBack: false }));
  expect(await page.evaluate(() => [document.getElementById('probe').open, !!window.__left])).toEqual([false, false]);
  await page.evaluate(() => window.__appListeners.backButton({ canGoBack: false }));
  await expect.poll(() => page.evaluate(() => !!window.__left)).toBe(true);
  await page.goto(at('decks/'));
  await page.evaluate(() => window.__appListeners.backButton({ canGoBack: true }));
  await page.waitForURL(/\/feed\/$/);
  const other = await page.context().newPage(); await app(other, { ios: true }); await other.goto(at('feed/'));
  expect(await other.evaluate(() => typeof window.__appListeners?.backButton)).toBe('undefined');
});
