// No double-tap zoom on the site's pages (iPhone: two quick taps zoomed the page), pinch zoom kept.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/no-double-tap-zoom.spec.mjs
import { test, expect } from '@playwright/test';

const ROOT = process.env.INKWELL_URL || 'http://localhost:8080/index.html';
const url = (p) => new URL(p, ROOT).href;
const PAGES = ['feed/', 'colecao/', 'decks/', 'coach/', 'meta/', 'precos/', 'trades/', 'comunidades/', 'eventos/', 'perfil/', 'entrar/', 'counter/'];

for (const p of PAGES) {
  test(`${p}: no double-tap zoom, pinch zoom allowed`, async ({ page }) => {
    await page.goto(url(p));
    const r = await page.evaluate(() => {
      const ta = (el) => (el ? getComputedStyle(el).touchAction : null);
      const vp = document.querySelector('meta[name=viewport]')?.content || '';
      return {
        html: ta(document.documentElement), body: ta(document.body),
        button: ta(document.querySelector('button')), link: ta(document.querySelector('a')),
        pinchBlocked: /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(vp),
      };
    });
    expect(r.html).toBe('manipulation');
    expect(r.body).toBe('manipulation');
    if (r.button !== null) expect(r.button).toBe('manipulation');
    if (r.link !== null) expect(r.link).toBe('manipulation');
    expect(r.pinchBlocked).toBe(false);
  });
}

test('an element with its own touch-action keeps it (Decks: the swipeable card art)', async ({ page }) => {
  await page.goto(url('decks/'));
  const v = await page.evaluate(() => {
    const el = document.createElement('div'); el.className = 'gala-art'; document.body.append(el);
    return getComputedStyle(el).touchAction;
  });
  expect(v).toBe('pan-y');
});
