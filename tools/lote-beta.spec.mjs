// Escanear lote (beta) in a browser: a synthetic photo goes in, the stack and its count come out, nothing leaves the
// device and "Guardar neste aparelho" only writes this browser's localStorage.
//   (cd site && python3 -m http.server 8080) &     # the page as published: site/lote/ (python tools/build_site_pages.py)
//   npx playwright test tools/lote-beta.spec.mjs    (LOTE_URL=… for a standalone bundle from tools/build_lote_beta.py)
// Optional, never in CI (photos stay off GitHub): LOTE_PHOTO=/path/photo.jpg also runs a real photo and prints the result.
import { test, expect } from '@playwright/test';
import zlib from 'node:zlib';
import fs from 'node:fs';

const URL_ = process.env.LOTE_URL || 'http://localhost:8080/lote/index.html';

// ---- a synthetic photo (the same drawing as tools/batchscan.test.mjs): playmat, cards, gold ink symbols ----
function photo(w, h, stacks) {
  const d = new Uint8ClampedArray(w * h * 4); let s = 7; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let i = 0; i < w * h; i++) { const n = rnd() * 30; d[i * 4] = 40 + n; d[i * 4 + 1] = 70 + n; d[i * 4 + 2] = 60 + n; d[i * 4 + 3] = 255; }
  const img = { width: w, height: h, data: d };
  const fill = (f, c) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (f(x, y)) d.set(c, (y * w + x) * 4); };
  for (const { x, y, n, R = 18, step = 52 } of stacks) for (let i = n - 1; i >= 0; i--) {
    const cx = x + step * i, cy = y, inside = (px, py, m) => { const u = cx - px, v = py - cy; return u >= -1.4 * R + m && u <= 11 * R - m && v >= -1.4 * R + m && v <= 8 * R - m; };
    fill((px, py) => inside(px, py, 0), [28, 24, 30]); fill((px, py) => inside(px, py, 4), [180, 60, 70]);
    fill((px, py) => Math.hypot(px - cx, py - cy) <= R, [218, 182, 104]);
    fill((px, py) => { const dx = Math.abs(px - cx), dy = Math.abs(py - cy), r = R * 0.46; return dy <= r * 0.866 && dx * 0.866 + dy * 0.5 <= r * 0.866; }, [70, 52, 34]);
    fill((px, py) => Math.abs(py - cy) <= R * 0.07 && Math.abs(px - cx) <= R * 0.2, [240, 240, 240]);
  }
  return img;
}
const crcT = new Int32Array(256).map((_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png({ width: w, height: h, data }) {
  const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) Buffer.from(data.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function open(page) {
  const out = [], errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('request', (r) => { const u = new URL(r.url()); if (!/^(localhost|127\.0\.0\.1)$/.test(u.hostname) && u.protocol !== 'data:' && u.protocol !== 'blob:') out.push({ method: r.method(), url: r.url(), body: r.postData() }); });
  await page.route((u) => !/^(localhost|127\.0\.0\.1)$/.test(u.hostname), (r) => r.abort());   // nothing reaches the internet in this test
  await page.goto(URL_);
  return { out, errs };
}
const done = (page, timeout = 120000) => page.waitForFunction(() => /^Pronto em|Nenhuma pilha|Não consegui/.test(document.getElementById('status').textContent), null, { timeout });

test('two synthetic stacks: two regions, counted by their symbols; the preview is kept only in this browser', async ({ page }) => {
  const { out, errs } = await open(page);
  await page.setInputFiles('#file', { name: 'lote.png', mimeType: 'image/png', buffer: png(photo(900, 700, [{ x: 300, y: 120, n: 5 }, { x: 300, y: 420, n: 3, step: 60 }])) });
  await done(page);
  const st = await page.evaluate(() => window.__lote.stacks().map((s) => ({ qty: s.normal + s.foil, n: s.s ? s.s.count : null, conf: s.dec && s.dec.confidence })));
  expect(st.map((s) => s.qty).sort()).toEqual([3, 5]);
  expect(st.every((s) => s.conf !== 'alta')).toBe(true);   // red rectangles are no card: never a confident match
  await expect(page.locator('#photo').first()).toBeVisible();
  await expect(page.getByTestId('lote-complete')).toContainText('Achei 2 pilha(s)');   // never presented as complete

  await page.click('#keep');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('inkwell-lote-previa') || 'null'));
  expect(kept && Array.isArray(kept.plan)).toBe(true);
  await expect(page.locator('#kept')).toContainText('Nada foi enviado');
  // the only outside request the page may try is fetching the OCR library (a GET, no body); the photo never leaves
  expect(out.filter((r) => r.method !== 'GET' || r.body)).toEqual([]);
  expect(errs).toEqual([]);
});

test('two stacks set to the same card by hand: the preview warns before confirming', async ({ page }) => {
  const { errs } = await open(page);
  await page.setInputFiles('#file', { name: 'lote.png', mimeType: 'image/png', buffer: png(photo(900, 700, [{ x: 300, y: 120, n: 5 }, { x: 300, y: 420, n: 3, step: 60 }])) });
  await done(page);
  for (const i of [0, 1]) { const q = page.locator('#stacks article').nth(i).locator('input[type=search]'); await q.fill('khan stadium'); await page.locator('#stacks article').nth(i).locator('.hits button').first().click(); }
  await expect(page.locator('#plan .dup')).toContainText('mesma carta');
  expect(errs).toEqual([]);
});

test('"Tem foil" splits a stack into normal and foil copies, in the stack and in the list; the total stays', async ({ page }) => {
  const { errs } = await open(page);
  await page.setInputFiles('#file', { name: 'lote.png', mimeType: 'image/png', buffer: png(photo(900, 700, [{ x: 300, y: 120, n: 5 }, { x: 300, y: 420, n: 3, step: 60 }])) });
  await done(page);
  const a = page.locator('#stacks article').first();
  await a.locator('input[type=search]').fill('khan stadium'); await a.locator('.hits button').first().click();
  await expect(a.locator('[data-q=foil]')).toHaveCount(0);
  await expect(page.locator('#planHead')).not.toContainText('Foil');
  await a.getByLabel('Tem foil').check();
  await expect(a.getByTestId('lote-sum')).toHaveText('Total 5: 4 normal · 1 foil');
  await a.getByLabel('Mais uma foil').click();
  await expect(a.getByTestId('lote-sum')).toHaveText('Total 5: 3 normal · 2 foil');
  await expect(page.locator('#planHead')).toContainText('Foil');
  await expect(page.locator('#plan tr').first().locator('td.n')).toHaveText(['3', '2']);
  await expect(page.locator('#total')).toHaveText('5');
  await expect(page.locator('#totalSplit')).toHaveText('3 normal · 2 foil');
  // prices (13/12/2026): each card's price and what the list is worth
  const pr = await page.evaluate(async () => (await (await fetch('../data/prices.json')).json()).prices);
  const id = (await page.evaluate(() => window.__lote.plan()))[0].id, p = pr[id];
  if (p && (p.nl ?? p.n) != null) {
    await expect(a.getByTestId('lote-price')).toContainText('cada');
    const v = 3 * (p.nl ?? p.n) + 2 * (p.fl ?? p.f ?? p.nl ?? p.n);
    await expect(page.getByTestId('lote-worth').locator('b')).toHaveText('≈ ' + v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  }
  expect((await page.evaluate(() => window.__lote.plan())).map((x) => [x.finish, x.n])).toEqual([['normal', 3], ['foil', 2]]);
  await a.getByLabel('Tem foil').uncheck();
  expect((await page.evaluate(() => window.__lote.plan())).map((x) => [x.finish, x.n])).toEqual([['normal', 5]]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errs).toEqual([]);
});

test('a single card the art cannot confirm: the quantity is asked, never claimed, and stays out of the list until given', async ({ page }) => {
  const { errs } = await open(page);
  await page.setInputFiles('#file', { name: 'uma.png', mimeType: 'image/png', buffer: png(photo(900, 700, [{ x: 300, y: 120, n: 5 }, { x: 300, y: 420, n: 1 }])) });
  await done(page);
  const i = await page.evaluate(() => window.__lote.stacks().findIndex((s) => s.ask)); expect(i).toBeGreaterThanOrEqual(0);
  const a = page.locator('#stacks article').nth(i);
  await a.locator('input[type=search]').fill('khan stadium'); await a.locator('.hits button').first().click();
  expect(await page.evaluate(() => window.__lote.plan())).toEqual([]);
  await expect(page.locator('#plan')).toContainText('sem quantidade confirmada');
  await a.getByTestId('lote-ask').getByRole('button', { name: '3' }).click();
  expect((await page.evaluate(() => window.__lote.plan())).map((x) => x.n)).toEqual([3]);
  expect(errs).toEqual([]);
});

test('more than 6 stacks: a warning suggests photos of up to 6 (3×2); up to 6, none', async ({ page }) => {
  const { errs } = await open(page);
  const many = [0, 1, 2, 3].flatMap((r) => [0, 1].map((c) => ({ x: 120 + c * 470, y: 70 + r * 160, n: 2 })));   // 8 stacks
  await page.setInputFiles('#file', { name: 'muitas.png', mimeType: 'image/png', buffer: png(photo(1000, 720, many)) });
  await done(page);
  expect(await page.evaluate(() => window.__lote.stacks().length)).toBe(8);
  await expect(page.getByTestId('lote-too-many')).toBeVisible();
  await expect(page.getByTestId('lote-too-many')).toContainText('até 6 (3 colunas × 2 linhas)');
  await expect(page.getByTestId('lote-too-many')).toContainText('podem não ter sido reconhecidas');
  await page.setInputFiles('#file', { name: 'poucas.png', mimeType: 'image/png', buffer: png(photo(900, 700, [{ x: 300, y: 120, n: 5 }, { x: 300, y: 420, n: 3, step: 60 }])) });
  await done(page);
  await expect(page.getByTestId('lote-too-many')).toBeHidden();
  await expect(page.locator('#guide li').first()).toContainText('Até 6 pilhas por foto');
  expect(errs).toEqual([]);
});

test('an empty photo: no stack is invented', async ({ page }) => {
  const { errs } = await open(page);
  await page.setInputFiles('#file', { name: 'vazia.png', mimeType: 'image/png', buffer: png(photo(600, 450, [])) });
  await done(page);
  expect(await page.evaluate(() => window.__lote.stacks().length)).toBe(0);
  expect(errs).toEqual([]);
});

test('a real photo (only with LOTE_PHOTO)', async ({ page }) => {
  test.skip(!process.env.LOTE_PHOTO, 'set LOTE_PHOTO to a local photo');
  test.setTimeout(300000);
  const { out } = await open(page);
  await page.setInputFiles('#file', process.env.LOTE_PHOTO);
  await done(page, 280000);
  console.log(await page.textContent('#status'));
  for (const s of await page.evaluate(() => window.__lote.stacks().map((s) => ({ qty: s.ask ? '?' : s.normal + s.foil, id: s.id, by: s.dec && s.dec.by, conf: s.dec && s.dec.confidence, options: s.dec && s.dec.options })))) console.log(JSON.stringify(s));
  expect(out.filter((r) => r.method !== 'GET' || r.body)).toEqual([]);
  if (process.env.LOTE_SHOT) fs.writeFileSync(process.env.LOTE_SHOT, await page.screenshot({ fullPage: true }));
});
