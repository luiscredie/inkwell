// Lore Counter song pads: a ♪ button on each pane opens DJ-style pads; with an Inkwell deck only that deck's songs.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/counter-songs.spec.mjs
import { test, expect } from '@playwright/test';

const BASE = new URL('counter/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;

async function setup(page, state) {
  await page.addInitScript((st) => {
    if (!sessionStorage.getItem('t')) { sessionStorage.setItem('t', '1'); localStorage.setItem('inkwell-lorecounter-v3', JSON.stringify(st)); }
    window.__yt = [];
    window.YT = { Player: class { constructor(id) { const f = document.createElement('div'); document.getElementById(id).replaceWith(f); }
      loadVideoById(o) { window.__yt.push(o); } pauseVideo() {} getPlayerState() { return 1; } destroy() {} } };
  }, state);
  await page.route('**/www.youtube.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  await page.goto(BASE);
  await page.evaluate(() => { document.getElementById('sheet').hidden = true; });
}

test('each pane has a ♪ button; without a deck it lists every Song, playable ones first', async ({ page }) => {
  await setup(page, { lang: 'pt', players: 2, decks: false });
  await expect(page.locator('[data-songs]')).toHaveCount(2);
  await page.locator('[data-songs="p1"]').click();
  await expect(page.locator('#pads')).toBeVisible();
  await expect(page.locator('#pads .pad').first()).toBeEnabled();
  // the pads come in banks (A, B, C…) that fit the screen: nothing scrolls
  expect(await page.locator('#padsBanks button').count()).toBeGreaterThan(1);
  const fit = await page.evaluate(() => { const d = document.getElementById('padsDeck'); return d.scrollHeight <= d.clientHeight + 1 && d.scrollWidth <= d.clientWidth + 1; });
  expect(fit).toBe(true);
  await expect(page.locator('#pads .pad').first()).toHaveAttribute('style', /--art:url\('\.\.\/lorcana-card-images\//);
  await page.locator('#padsBanks button').nth(1).click();
  await expect(page.locator('#padsBanks button').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#padsBanks button').first().click();
  await page.locator('#pads .pad').first().click();
  await expect(page.locator('#pads .pad.on')).toHaveCount(1);
  const yt = await page.evaluate(() => window.__yt[0]);
  expect(yt.videoId).toMatch(/^[\w-]{11}$/);
  expect(yt.endSeconds).toBeGreaterThan(yt.startSeconds);
  await page.locator('#padsX').click();
  await expect(page.locator('#pads')).toBeHidden();
});

test('with my Inkwell deck, only the songs in its list, with the copies', async ({ page }) => {
  await setup(page, { lang: 'pt', players: 2, decks: true, tour: false,
    match: { me: { name: 'Aggro Songs', inks: ['Amber'], deck_id: 'd1', list: [{ card_id: 'LOR11-29', qty: 4 }, { card_id: 'LOR9-99', qty: 3 }, { card_id: 'LOR9-6', qty: 3 }] }, games: [] } });
  await page.locator('[data-songs="p1"]').click();
  await expect(page.locator('#padsT')).toContainText('Aggro Songs');
  const names = await page.locator('#pads .pad .nm').allTextContents();
  const songs = (await (await page.request.get(new URL('../sampler/song-cards.json', BASE).href)).json()).cards;
  const expected = songs.filter((c) => ['LOR11-29', 'LOR9-99', 'LOR9-6'].includes(c.id)).map((c) => c.name);
  expect(expected.length).toBeGreaterThan(0);
  expect(names.length).toBe(expected.length);
  if (names.length) await expect(page.locator('#pads .pad .q').first()).toHaveText(/\d×/);
});

test('in tournament mode the opponent pane does not reveal the opponent deck before the match ends', async ({ page }) => {
  await setup(page, { lang: 'pt', players: 2, decks: true, tour: true, color: { p1: [], p2: ['Ruby'] },
    match: { opp: { name: 'Segredo', inks: ['Ruby'], list: [{ card_id: 'LOR11-25', qty: 4 }] }, games: [] } });
  await page.locator('[data-songs="p2"]').click();
  await expect(page.locator('#padsT')).not.toContainText('Segredo');
});
