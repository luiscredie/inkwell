// Coleção (/colecao/) against a fake Supabase: the binder check mode.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/colecao.spec.mjs
import { test, expect } from '@playwright/test';
// Pacote 2: Importar, Exportar, Compartilhar, Conferir estoque and Idiomas live in "Mais ações"
async function more(page) { const m = page.getByTestId('more-actions'); if (!(await m.evaluate((d) => d.open))) await m.locator('summary').click(); }

const BASE = new URL('colecao/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;
const ME = '11111111-1111-4111-8111-111111111111';

async function setup(page, { collection = { 'LOR10-10': { n: 2, f: 0 } }, added = [], home = [], trade = [], decked = null, failHome = false, fresh = false } = {}) {
  let created = false;
  const calls = [];
  await page.addInitScript((me) => {
    localStorage.setItem('inkwell-lang', 'pt');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'luis@example.com' } }));
  }, ME);
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace(/.*\/rest\/v1\//, '');
    calls.push({ path, body: req.postData() ? JSON.parse(req.postData()) : null });
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'inkwell_profiles' && req.method() === 'POST') { created = true; return route.fulfill({ status: 201, body: '' }); }
    if (path === 'inkwell_profiles') return json(fresh && !created ? [] : [{ profile: fresh ? 'principal' : 'luiscredie', updated_at: '2026-10-20T10:00:00Z', collection: fresh ? {} : collection }]);
    if (path === 'collection_added') return json(added);
    if (path === 'collection_home') return home === null ? route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }) : json(home);
    if (path === 'rpc/collection_change') return failHome ? route.fulfill({ status: 400, contentType: 'application/json', body: '{"message":"x"}' }) : route.fulfill({ status: 204, body: '' });
    if (path === 'rpc/apply_collection_delta') return route.fulfill({ status: 204, body: '' });
    if (path === 'collection_trade') return trade === null ? route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }) : json(trade);
    if (path === 'collection_decked') return decked === null ? route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }) : json(decked);
    if (path === 'rpc/collection_move') return route.fulfill({ status: 204, body: '' });
    if (path === 'rpc/my_duels_sync') return json(null);
    return json([]);
  });
  return calls;
}

test('binder check mode follows the binder order and saves changes', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(BASE);
  await more(page);
  await page.getByRole('button', { name: 'Conferir estoque' }).click();
  await expect(page).toHaveURL(/conferir=1/);
  await expect(page.locator('[data-testid="binder-page"]')).toHaveText(/^Amber · custo \d$/);
  const names = await page.locator('.binder-row .t > span:first-child').allInnerTexts();
  expect(names.length).toBeGreaterThan(1);
  const sorted = [...names].sort((a, b) => a.localeCompare(b));
  expect(names.map((n) => n.split('\n')[0])).toEqual(sorted.map((n) => n.split('\n')[0]));

  const first = page.locator('.binder-row').first();
  const id = await first.getAttribute('data-bcard');
  await first.locator(`[data-bq="${id}:n:1"]`).click();
  await expect(first.locator('output').first()).toHaveText('1');
  await expect.poll(() => calls.filter((c) => c.path === 'rpc/apply_collection_delta').length).toBe(1);
  expect(calls.find((c) => c.path === 'rpc/apply_collection_delta').body.p_delta).toEqual([{ card_id: id, qty: 1, foil: false }]);

  const progress = await page.locator('[data-testid="binder-progress"]').innerText();
  await page.locator('#bCheck').click();
  await expect(page.locator('#bCheck')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('[data-testid="binder-progress"]').innerText()).not.toBe(progress);

  const before = await page.locator('[data-testid="binder-page"]').innerText();
  await page.getByRole('button', { name: 'Próxima página' }).click();
  await expect(page.locator('[data-testid="binder-page"]')).not.toHaveText(before);

  await page.locator('[data-bsec="inf"]').click();
  await expect(page.locator('[data-bsec="inf"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-testid="binder-page"]')).toHaveText(/^Amber · custo/);

  await page.locator('#bOwned').check();
  await page.locator('[data-bsec="core"]').click();
  await page.locator('[data-bink="Amber"]').click();
  await page.locator('[data-bcost="2"]').click();
  await expect(page.locator('.binder-row')).toHaveCount(1);   // only Gurgi (LOR10-10, Amber cost 2) is owned there
  await expect(page.locator('.binder-row')).toContainText('Gurgi');

  await page.locator('#backColl').click();
  await expect(page).not.toHaveURL(/conferir/);
  await more(page);
  await expect(page.getByRole('button', { name: 'Conferir estoque' })).toBeVisible();
});

// ---------- Escanear (card scanner) with a fake camera that shows one card image in the frame ----------
const IMG = (f) => `../lorcana-card-images/images/${f}`;
async function fakeCamera(page, { file, ocr = null, deny = false, scale = 1.03, wobble = 0 }) {
  await page.addInitScript(([src, ocrText, denied, k, wob]) => {
    if (ocrText !== null) window.INKWELL_SCAN_OCR = async () => ocrText;
    navigator.mediaDevices.getUserMedia = async () => {
      if (denied) throw new DOMException('denied', 'NotAllowedError');
      const c = document.createElement('canvas'); c.width = 720; c.height = 1280;
      const ctx = c.getContext('2d'), img = new Image(); img.src = src;
      let t = 0;
      setInterval(() => {
        t++; const jx = wob ? Math.sin(t * 1.7) * wob : 0, jy = wob ? Math.cos(t * 1.3) * wob : 0;   // a phone being moved around
        ctx.fillStyle = '#4a3426'; ctx.fillRect(0, 0, c.width, c.height);
        const g = window.__inkwellScanGuide?.();
        if (g && img.complete && img.naturalWidth) {   // the card a little off-centre and a little bigger than the frame, as a hand would hold it
          const w = g.w * k, h = g.h * k;
          ctx.drawImage(img, g.x + g.w * (0.02 + jx) - (w - g.w) / 2, g.y + g.h * (jy - 0.015) - (h - g.h) / 2, w, h);
        }
      }, 60);
      return c.captureStream(15);
    };
  }, [file ? IMG(file) : '', ocr, deny, scale, wobble]);
}
async function confirmList(page, n) {   // Concluir -> review -> add
  await page.getByRole('button', { name: 'Concluir' }).click();
  const review = page.locator('[data-testid="scan-review"]');
  await expect(review).toBeVisible();
  await review.getByRole('button', { name: n === 1 ? 'Adicionar 1 carta à coleção' : `Adicionar ${n} cartas à coleção` }).click();
}
const deltas = (calls) => calls.filter((c) => c.path === 'rpc/apply_collection_delta').flatMap((c) => c.body.p_delta);

test('scanner lists the cards it recognises and adds them only after review; +1, foil and undo', async ({ page }) => {
  const calls = await setup(page);
  await fakeCamera(page, { file: 'Rapunzel_-_Tower_Defender__LOR13-80.jpg' });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-last"]')).toContainText('Rapunzel', { timeout: 15000 });
  await expect(page.locator('[data-testid="scan-count"]')).toHaveText('1 na lista');
  await page.getByRole('button', { name: '+1 desta' }).click();
  await expect(page.locator('[data-testid="scan-count"]')).toHaveText('2 na lista');
  await page.locator('#scanUndo').click();
  await expect(page.locator('[data-testid="scan-count"]')).toHaveText('1 na lista');
  await page.locator('#scan [data-foil="1"]').click();
  await expect(page.locator('#scan [data-foil="1"]')).toHaveCSS('background-image', /linear-gradient/);   // foil on: the foil shine
  await expect(page.locator('#scan [data-foil="0"]')).toHaveCSS('background-image', 'none');
  await page.screenshot({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/scan-foil.png' : test.info().outputPath('scan-foil.png') });
  await page.getByRole('button', { name: '+1 desta' }).click();
  await page.getByRole('button', { name: 'Concluir' }).click();
  const review = page.locator('[data-testid="scan-review"]');
  await expect(review.locator('[data-rev]')).toHaveCount(2);   // normal and foil
  await page.waitForTimeout(900);
  expect(deltas(calls)).toEqual([]);   // nothing saved before confirming
  await review.locator('[data-rev="LOR13-80:1"] [data-rq="1"]').click();   // 2 foil
  await review.locator('[data-rev="LOR13-80:1"] [data-rq="-1"]').click();  // back to 1
  await review.getByRole('button', { name: 'Adicionar 2 cartas à coleção' }).click();
  await expect.poll(() => deltas(calls).length).toBeGreaterThan(0);
  const net = {}; for (const d of deltas(calls)) { const k = `${d.card_id}:${d.foil}`; net[k] = (net[k] || 0) + d.qty; }
  expect(net).toEqual({ 'LOR13-80:false': 1, 'LOR13-80:true': 1 });
});

test('scanner reads the collector line when two printings share the art', async ({ page }) => {
  const calls = await setup(page);
  await fakeCamera(page, { file: 'The_Queen_-_Regal_Monarch__LOR9-7.jpg', ocr: '7/204 · EN · 9' });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-last"]')).toContainText('nº 7', { timeout: 15000 });
  await confirmList(page, 1);
  await expect.poll(() => deltas(calls).map((d) => d.card_id)).toEqual(['LOR9-7']);
});

test('scanner keeps a card whose printing it cannot tell, to be picked in the review (no question while scanning)', async ({ page }) => {
  const calls = await setup(page);
  await fakeCamera(page, { file: 'Under_the_Sea__LOR4-95.jpg', ocr: '' });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.getByTestId('scan-count')).toHaveText('1 na lista', { timeout: 15000 });   // not lost
  await expect(page.locator('[data-testid="scan-pick"]')).toHaveCount(0);                     // nothing to tap now
  await expect(page.locator('#scanSay')).toContainText('escolha a impressão na revisão');
  await expect(page.getByTestId('scan-value-note')).toContainText('1 com impressão a escolher');
  await page.getByRole('button', { name: 'Concluir' }).click();
  const review = page.getByTestId('scan-review'), pend = review.getByTestId('scan-pending');
  await expect(pend).toContainText('1 carta com impressão a escolher');
  await expect(pend.locator('[data-choose]')).toHaveCount(2);
  const add = review.locator('#revAdd');
  await expect(add).toBeDisabled();
  await expect(add).toHaveText('Escolha a impressão de 1 carta');
  await page.waitForTimeout(600);
  expect(deltas(calls)).toEqual([]);                                 // nothing saved while a printing is open
  await pend.locator('[data-choose="LOR9-97"]').click();
  await expect(review.getByTestId('scan-pending')).toHaveCount(0);
  await expect(add).toHaveText('Adicionar 1 carta à coleção');
  // foil fixed in the review
  await review.locator('[data-rev] [data-rfoil]').click();
  await expect(review.locator('[data-rev] [data-rfoil]')).toHaveAttribute('aria-pressed', 'true');
  await add.click();
  await expect.poll(() => deltas(calls).map((d) => `${d.card_id}:${d.foil}`)).toEqual(['LOR9-97:true']);
});

test('scanner explains a blocked camera', async ({ page }) => {
  await setup(page);
  await fakeCamera(page, { deny: true });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('#scanSay')).toContainText('A câmera não abriu');
});

test('binder: rotated cards only in Infinity, reprints marked, tap shows the card big', async ({ page }) => {
  await setup(page);
  await page.goto(BASE + '?conferir=1');
  // Amber Coil (set 7, no reprint) is Infinity only
  await page.locator('[data-bsec="core"]').click();
  await page.locator('[data-bink="Amber"]').click();
  await page.locator('[data-bcost="1"]').click();
  await expect(page.locator('[data-bcard="LOR7-41"]')).toHaveCount(0);
  await page.locator('[data-bsec="inf"]').click();
  await page.locator('[data-bink="Amber"]').click();
  await page.locator('[data-bcost="1"]').click();
  await expect(page.locator('[data-bcard="LOR7-41"]')).toHaveCount(1);
  const w = await page.locator('[data-bcard="LOR7-41"] .thumb').evaluate((e) => e.getBoundingClientRect().width);
  expect(w).toBeLessThan(60);   // small image in the row, at desktop size too
  await page.locator('[data-bopen="LOR7-41"]').click();
  await expect(page.locator('#cardSheet .thumb.big')).toBeVisible();
  await expect(page.locator('[data-testid="card-format"]')).toHaveText('Só no Infinity: não tem reimpressão em set do Core.');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="binder-page"]')).toBeVisible();
});

test('scanner recognises a set 14 card held smaller than the frame (a picture on a screen)', async ({ page }) => {
  const calls = await setup(page);
  await fakeCamera(page, { file: 'Fru_Fru_-_VIP_Guest__LOR14-1.jpg', scale: 0.68 });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-last"]')).toContainText('Fru Fru', { timeout: 15000 });
  await confirmList(page, 1);
  await expect.poll(() => deltas(calls).map((d) => d.card_id)).toEqual(['LOR14-1']);
});

test('closing the scanner with cards in the list asks first; discarding saves nothing', async ({ page }) => {
  const calls = await setup(page);
  await fakeCamera(page, { file: 'Rapunzel_-_Tower_Defender__LOR13-80.jpg' });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-count"]')).toHaveText('1 na lista', { timeout: 15000 });
  await page.keyboard.press('Escape');
  const review = page.locator('[data-testid="scan-review"]');
  await expect(review).toBeVisible();
  await expect(review).toContainText('Rapunzel');
  await review.getByRole('button', { name: 'Descartar a lista' }).click();
  await review.getByRole('button', { name: 'Toque de novo para descartar' }).click();
  await expect(page.locator('#scan')).not.toBeVisible();
  await page.waitForTimeout(900);
  expect(deltas(calls)).toEqual([]);
});

test('sort by recently added, and the MYP Cards price in the card sheet', async ({ page }) => {
  await page.addInitScript(() => { window.INKWELL_PRICES_BR = true; });   // MYP Cards is off by default (cloud.js)
  // MYP Cards left the price strategy (01/11, Conselho 17/11): prices-br.json is not published. This test keeps the
  // switched-off code path working from its own fixture and depends on no published MYP file.
  await page.route('**/data/prices-br.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ retrieved_at: '2026-10-21T17:00:00Z', product_url: 'https://mypcards.com/lorcana/produto/{path}', cards: { 'LOR13-80': [12.5, '363191/rapunzel-tower-defender'] } }) }));
  await setup(page, {
    collection: { 'LOR10-10': { n: 2, f: 0 }, 'LOR13-80': { n: 1, f: 0 }, 'LOR9-7': { n: 1, f: 0 } },
    added: [{ profile: 'luiscredie', card_id: 'LOR13-80', added_at: '2026-10-21T12:00:00Z' }, { profile: 'luiscredie', card_id: 'LOR9-7', added_at: '2026-10-20T12:00:00Z' }],
  });
  await page.addInitScript(() => localStorage.setItem('inkwell-coll-view-v2', JSON.stringify({ view: 'list', sort: 'recent' })));
  await page.goto(BASE);
  const ids = await page.locator('.list-row[data-card]').evaluateAll((els) => els.map((e) => e.dataset.card));
  expect(ids).toEqual(['LOR13-80', 'LOR9-7', 'LOR10-10']);   // newest first, undated last
  await expect(page.locator('.list-row[data-card="LOR13-80"]')).toContainText('adicionada em');
  await page.locator('.list-row[data-card="LOR13-80"]').click();
  const br = page.locator('[data-testid="card-br"]');
  await expect(br).toContainText('No Brasil a partir de');
  await expect(br).toHaveAttribute('href', 'https://mypcards.com/lorcana/produto/363191/rapunzel-tower-defender');
});

test('scanner adds nothing while the phone is moving', async ({ page }) => {
  await setup(page);
  await fakeCamera(page, { file: 'Rapunzel_-_Tower_Defender__LOR13-80.jpg', wobble: 0.12 });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await page.waitForTimeout(5000);
  await expect(page.locator('[data-testid="scan-count"]')).toHaveText('');
});

test('a hand that shakes a little still gets the card', async ({ page }) => {
  await setup(page);
  await fakeCamera(page, { file: 'Judy_Hopps_-_Helpful_Officer__LOR14-9.jpg', wobble: 0.018, scale: 1.05 });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-last"]')).toContainText('Judy Hopps', { timeout: 15000 });
});

test('binder: a dual-ink card sits on its first ink pages, where the set numbers it', async ({ page }) => {
  await setup(page);
  await page.goto(BASE + '?conferir=1');
  await page.locator('[data-bsec="core"]').click();
  await expect(page.locator('[data-bink="Dual"]')).toHaveCount(0);
  await page.locator('[data-bink="Amber"]').click();
  await page.locator('[data-bcost="4"]').click();
  const card = page.locator('[data-bcard="LOR13-27"]');   // Pocahontas & Meeko, Amber/Amethyst
  await expect(card).toHaveCount(1);
  await expect(card.locator('[data-testid="dual"]')).toHaveText('Amber / Amethyst');
});

// ---------- three stocks: Fichário, Casa, Emprestadas ----------
const rpc = (calls, name) => calls.filter((c) => c.path === `rpc/${name}`).map((c) => c.body);
test('card sheet on a phone: each stock line fits in one row, and "Foil" has the foil shine', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, { collection: { 'LOR10-10': { n: 3, f: 1 } }, home: [], trade: [] });
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').click();
  const st = page.locator('[data-testid="stocks"]');
  await expect(st).toBeVisible();
  const rows = await st.locator('.stock-row').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(rows.length).toBeGreaterThan(1);
  for (const h of rows) expect(h).toBeLessThanOrEqual(64);
  await expect(st.locator('.foil-word').first()).toHaveCSS('background-image', /linear-gradient/);
  if (process.env.SHOT_DIR) { await st.scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOT_DIR + '/card-sheet.png' }); }
});

test('stocks: binder and home counts, move a card home, binder check counts only the binder', async ({ page }) => {
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 3, f: 1 }, 'LOR13-27': { n: 1, f: 0 } }, home: [{ profile: 'luiscredie', card_id: 'LOR10-10', n: 1, f: 0 }] });
  await page.goto(BASE);
  const places = page.locator('[data-testid="places"]');
  await expect(places.locator('[data-place="all"]')).toContainText('5');
  await expect(places.locator('[data-place="binder"]')).toContainText('4');
  await expect(places.locator('[data-place="home"]')).toContainText('1');
  await places.locator('[data-place="home"]').click();
  await expect(page.locator('#count')).toHaveText('1 cartas');
  await expect(page.locator('[data-card="LOR10-10"] .pill')).toHaveText('×1');
  await places.locator('[data-place="binder"]').click();
  await expect(page.locator('#count')).toHaveText('2 cartas');
  // the card sheet: 2 normal + 1 foil in the binder, 1 normal at home; move one normal home
  await page.locator('[data-card="LOR10-10"]').click();
  const st = page.locator('[data-testid="stocks"]');
  await expect(st.locator('[data-n="binder-n"]')).toHaveText('2');
  await expect(st.locator('[data-n="home-n"]')).toHaveText('1');
  await st.locator('[data-mv="n:home"]').click();
  // asks how many first; nothing moves until confirmed
  const box = page.locator('[data-testid="move-confirm"]');
  await expect(box).toContainText('Mover cartas normais para Casa');
  await expect(box).toContainText('2 no fichário');
  await box.locator('[data-mq="all"]').click();
  await expect(box.locator('#mvQ')).toHaveText('2');
  await box.locator('[data-mq="-1"]').click();
  await page.locator('#mvCancel').click();
  await expect(box).toHaveCount(0);
  expect(rpc(calls, 'collection_change')).toEqual([]);
  await st.locator('[data-mv="n:home"]').click();
  await expect(page.locator('#mvOk')).toHaveText('Mover 1 para Casa');
  await page.locator('#mvOk').click();
  await expect(st.locator('[data-n="binder-n"]')).toHaveText('1');
  await expect(st.locator('[data-n="home-n"]')).toHaveText('2');
  await expect.poll(() => rpc(calls, 'collection_change')).toEqual([{ p_profile: 'luiscredie', p_delta: [], p_home: [{ card_id: 'LOR10-10', qty: 1, foil: false }] }]);
  // adding one at home: owned +1 and home +1 in one call
  await st.locator('[data-d="f:1:home"]').click();
  await expect.poll(() => rpc(calls, 'collection_change').at(-1)).toEqual({ p_profile: 'luiscredie', p_delta: [{ card_id: 'LOR10-10', qty: 1, foil: true }], p_home: [{ card_id: 'LOR10-10', qty: 1, foil: true }] });
  await page.keyboard.press('Escape');
  // Conferir fichário shows what is in the binder (3 normal − 2 at home = 1) and how many are at home
  await more(page);
  await page.getByRole('button', { name: 'Conferir estoque' }).click();
  await page.locator('[data-bsec="core"]').click();
  await page.locator('[data-bink="Amber"]').click();
  await page.locator('[data-bcost="2"]').click();   // Gurgi, LOR10-10
  const row = page.locator('[data-bcard="LOR10-10"]');
  await expect(row.locator('[data-bn="binder-n"]')).toHaveText('1');
  await expect(row.locator('[data-bn="home-n"]')).toHaveText('2');
  await expect(row.locator('[data-bn="home-f"]')).toHaveText('1');
  // + in the Casa column adds a card at home
  await row.locator('[data-bq="LOR10-10:n:1:home"]').click();
  await expect(row.locator('[data-bn="home-n"]')).toHaveText('3');
  await expect.poll(() => rpc(calls, 'collection_change').at(-1)).toEqual({ p_profile: 'luiscredie', p_delta: [{ card_id: 'LOR10-10', qty: 1, foil: false }], p_home: [{ card_id: 'LOR10-10', qty: 1, foil: false }] });
  // two separate marks per page; the binder mark keeps its old storage
  await page.locator('#hCheck').click();
  await expect(page.locator('#hCheck')).toHaveText('Casa conferida');
  await expect(page.locator('#bCheck')).toHaveText('Fichário: marcar conferido');
  await expect(page.locator('[data-bcost="2"]')).toHaveText('2⌂');
  await page.locator('#bCheck').click();
  await expect(page.locator('[data-bcost="2"]')).toHaveText('2✓⌂');
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /checked/.test(k)).sort())).toEqual(['inkwell-binder-checked-v1-11111111-1111-4111-8111-111111111111', 'inkwell-home-checked-v1-11111111-1111-4111-8111-111111111111']);
});

test('stocks: the scanner adds to the chosen stock; without the table nothing changes', async ({ page }) => {
  const calls = await setup(page);
  await fakeCamera(page, { file: 'Fru_Fru_-_VIP_Guest__LOR14-1.jpg', scale: 0.68 });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-last"]')).toContainText('Fru Fru', { timeout: 15000 });
  await page.getByRole('button', { name: 'Concluir' }).click();
  await page.locator('[data-testid="scan-place"] [data-splace="home"]').click();
  await page.locator('[data-testid="scan-review"]').getByRole('button', { name: 'Adicionar 1 carta à coleção' }).click();
  await expect.poll(() => rpc(calls, 'collection_change')).toEqual([{ p_profile: 'luiscredie', p_delta: [{ card_id: 'LOR14-1', qty: 1, foil: false }], p_home: [{ card_id: 'LOR14-1', qty: 1, foil: false }] }]);
});

test('stocks: before supabase/collection_home.sql runs, the page works as before', async ({ page }) => {
  const calls = await setup(page, { home: null });
  await page.goto(BASE);
  await expect(page.locator('#count')).toHaveText('1 cartas');
  await expect(page.locator('[data-testid="places"]')).toHaveCount(0);
  await page.locator('[data-card="LOR10-10"]').click();
  await expect(page.locator('[data-testid="stocks"]')).toHaveCount(0);
  await page.locator('#cardSheet [data-d="n:1"]').click();
  await expect.poll(() => rpc(calls, 'apply_collection_delta')).toEqual([{ p_profile: 'luiscredie', p_delta: [{ card_id: 'LOR10-10', qty: 1, foil: false }] }]);
});

test('scanner recognises the Tinker Bell Challenge promo (DLPC1-18-C2)', async ({ page }) => {
  const calls = await setup(page);
  await fakeCamera(page, { file: 'Tinker_Bell_-_Insistent_Fairy_(Disney_Lorcana_Challenge)__DLPC1-18-C2.jpg' });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-last"]')).toContainText('Tinker Bell', { timeout: 15000 });
  await confirmList(page, 1);
  await expect.poll(() => deltas(calls).map((d) => d.card_id)).toEqual(['DLPC1-18-C2']);
});

test('stocks: when a save fails, the card sheet goes back to the saved counts', async ({ page }) => {
  await setup(page, { collection: { 'LOR8-136': { n: 0, f: 1 } }, home: [{ profile: 'luiscredie', card_id: 'LOR8-136', n: 0, f: 1 }], failHome: true });
  await page.goto(BASE);
  await page.locator('[data-card="LOR8-136"]').click();
  const st = page.locator('[data-testid="stocks"]');
  await expect(st.locator('[data-n="home-f"]')).toHaveText('1');
  await st.locator('[data-d="f:-1:home"]').click();
  await expect(st.locator('[data-n="home-f"]')).toHaveText('0');
  await expect(page.locator('#toast')).toContainText('Não foi possível salvar');
  await expect(st.locator('[data-n="home-f"]')).toHaveText('1');
});

// ---------- Emprestar / Vender / Venda combo ----------
const posts = (calls, path) => calls.filter((c) => c.path === path && c.body).map((c) => c.body);
const ymd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
test('lend from the card sheet: a loan in Trocas, the copy shows as lent', async ({ page }) => {
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 2, f: 0 } } });
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').click();
  await page.locator('#aLoan').click();
  await page.locator('#aOk').click();
  await expect(page.locator('#aMsg')).toHaveText('Escreva para quem é o empréstimo.');
  await page.locator('#aPerson').fill('Rafa');
  await page.locator('#aDue').fill('2026-11-30');
  await page.locator('#aOk').click();
  await expect.poll(() => posts(calls, 'loans')).toEqual([{ direction: 'lent', person: 'Rafa', items: [{ card_id: 'LOR10-10', qty: 1, foil: false }], due_on: '2026-11-30', note: '' }]);
  await expect(page.locator('[data-testid="stocks"]')).toContainText('1 emprestada');
});

test('sell one card: date is today, the price comes filled, the card leaves the collection', async ({ page }) => {
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 2, f: 0 } } });
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').click();
  await page.locator('#aSale').click();
  await expect(page.locator('#aDate')).toHaveValue(ymd());
  await page.locator('[data-price="0"]').fill('5');
  await expect(page.locator('#aTotal')).toHaveValue('5.00');
  await page.locator('#aOk').click();
  await expect.poll(() => posts(calls, 'trades')).toEqual([{ person: 'Venda', traded_on: ymd(), gave: [{ card_id: 'LOR10-10', qty: 1, foil: false, price: 5 }], got: [], cash_brl: -5, note: 'Venda', collection: 'applied' }]);
  expect(rpc(calls, 'collection_change').concat(rpc(calls, 'apply_collection_delta')).map((b) => b.p_delta)).toEqual([[{ card_id: 'LOR10-10', qty: -1, foil: false }]]);
});

test('combo sale: add cards, keep each price, a lower total becomes the discount', async ({ page }) => {
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 2, f: 0 }, 'LOR13-12': { n: 3, f: 0 } } });
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').click();
  await page.locator('#aSale').click();
  await page.locator('[data-price="0"]').fill('10');
  await page.locator('#aCombo').click();
  await page.locator('#aQ').fill('pocahontas guiding');
  await page.locator('[data-add="LOR13-12"]').click();
  await page.locator('[data-price="1"]').fill('20');
  await page.locator('[data-q="1:1"]').click();   // 2 Pocahontas
  await expect(page.locator('#aSum')).toContainText('50,00');
  await page.locator('#aTotal').fill('40');
  await expect(page.locator('[data-testid="discount"]')).toContainText('10,00 · 20%');
  await page.locator('#aOk').click();
  await expect.poll(() => posts(calls, 'trades')).toEqual([{ person: 'Venda', traded_on: ymd(), cash_brl: -40, collection: 'applied', got: [],
    gave: [{ card_id: 'LOR10-10', qty: 1, foil: false, price: 10 }, { card_id: 'LOR13-12', qty: 2, foil: false, price: 20 }], note: 'Venda combo · desconto R$\u00a010,00' }]);
});

test('conferir estoque: pick a set; only its cards and pages; checked marks kept per set', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 0 }, 'LOR13-12': { n: 3, f: 0 } } });
  await page.goto(BASE);
  await more(page);
  await expect(page.locator('#openBinder')).toHaveText('Conferir estoque');
  await page.locator('#openBinder').click();
  await expect(page.locator('#title')).toHaveText('Conferir estoque');
  await page.locator('[data-bsec="core"]').click();
  await page.locator('[data-bink="Amber"]').click();
  await page.locator('[data-bcost="2"]').click();
  await expect(page.locator('[data-bcard="LOR10-10"]')).toHaveCount(1);   // Gurgi (set 10) and Pocahontas (set 13) share Amber · 2
  await page.locator('#bSet').selectOption('LOR13');
  await expect(page.locator('[data-bcard="LOR10-10"]')).toHaveCount(0);
  await expect(page.locator('[data-bcard="LOR13-12"]')).toHaveCount(1);
  expect(await page.locator('.binder-row').evaluateAll((r) => r.every((x) => x.dataset.bcard.startsWith('LOR13-')))).toBe(true);
  await page.locator('#bCheck').click();   // checked for set 13 only
  await expect(page.locator('[data-bcost="2"]')).toContainText('✓');
  await page.locator('#bSet').selectOption('all');
  await expect(page.locator('[data-bcost="2"]')).not.toContainText('✓');
});

test('sets are listed by set number', async ({ page }) => {
  await setup(page);
  await page.goto(BASE + '?conferir=1');
  await expect(page.locator('#bSet option').nth(3)).toBeAttached();
  const codes = await page.locator('#bSet option').evaluateAll((o) => o.map((x) => x.value).filter((v) => v !== 'all'));
  const main = codes.filter((c) => /^LOR\d+$/.test(c)).map((c) => +c.slice(3));
  expect(main).toEqual([...main].sort((a, b) => a - b));
  expect(codes.slice(0, 3)).toEqual(['LOR1', 'LOR2', 'LOR3']);
  expect(codes.indexOf('LOR14')).toBeLessThan(codes.indexOf('Q1'));
});

test('a new account gets an empty collection, so its first card saves', async ({ page }) => {
  const calls = await setup(page, { fresh: true });
  await page.goto(BASE);
  await expect.poll(() => calls.filter((c) => c.path === 'inkwell_profiles' && c.body).length).toBe(1);
  const made = calls.find((c) => c.path === 'inkwell_profiles' && c.body).body;
  expect(made).toMatchObject({ user_id: ME, profile: 'principal', data: { collection: {} } });
});

test('import: a Dreamborn file is recognised on its own; review, then "keep the larger number" adds only what is missing', async ({ page }) => {
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 2, f: 0 }, 'LOR1-41': { n: 3, f: 0 } } });
  await page.goto(BASE);
  await more(page);
  await page.locator('[data-testid="import"]').click();
  const csv = 'Set Number,Card Number,Variant,Count,Name\n1,41,Normal,3,Elsa - Snow Queen\n1,41,Foil,1,Elsa - Snow Queen\n10,10,Normal,4,Gurgi - Apple Lover\n99,1,Normal,1,Nobody\n';
  await page.locator('#impFile').setInputFiles({ name: 'dreamborn.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const sum = page.locator('[data-testid="imp-summary"]');
  await expect(sum).toContainText('Reconhecido: Dreamborn');
  await expect(sum).toContainText('2 cartas diferentes · 7 normais · 1 foil');
  await expect(page.locator('[data-testid="imp-rejects"]')).toContainText('1 linha não foi reconhecida');
  await page.locator('[data-testid="imp-rejects"] summary').click();
  await expect(page.locator('[data-testid="imp-rejects"]')).toContainText('linha 5: 99 · 1 · Nobody');
  // max: Elsa 3 already (0 more) + 1 foil; Gurgi 2 -> 4 (2 more) = 3
  await expect(page.locator('#impGo')).toHaveText('Adicionar 3 cartas à coleção');
  if (process.env.SHOT) { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(600); await page.screenshot({ path: process.env.SHOT }); await page.setViewportSize({ width: 1280, height: 720 }); }
  await page.locator('[name=impMode][value=sum]').check();
  await expect(page.locator('#impGo')).toHaveText('Adicionar 8 cartas à coleção');
  await page.locator('[name=impMode][value=max]').check();
  await page.locator('#impGo').click();
  await expect.poll(() => calls.filter((c) => c.path === 'rpc/apply_collection_delta').length).toBe(1);
  const d = calls.find((c) => c.path === 'rpc/apply_collection_delta').body;
  expect(d.p_profile).toBe('luiscredie');
  expect(d.p_delta).toEqual(expect.arrayContaining([{ card_id: 'LOR1-41', qty: 1, foil: true }, { card_id: 'LOR10-10', qty: 2, foil: false }]));
  expect(d.p_delta).toHaveLength(2);
  await expect(page.locator('#toast')).toContainText('3 cartas adicionadas');
});

test('import: a pasted list; nothing matched says so', async ({ page }) => {
  const calls = await setup(page, { collection: {} });
  await page.goto(BASE);
  await more(page);
  await page.locator('[data-testid="import"]').click();
  await page.locator('#impText').fill('carta que não existe\noutra');
  await page.locator('#impRead').click();
  await expect(page.locator('#impMsg')).toContainText('Nenhuma linha bateu');
  await page.locator('#impText').fill('4 Gurgi - Apple Lover\n1 Elsa - Snow Queen (foil)');
  await page.locator('#impRead').click();
  await expect(page.locator('[data-testid="imp-summary"]')).toContainText('Reconhecido: Lista');
  await page.locator('#impGo').click();
  await expect.poll(() => calls.filter((c) => c.path === 'rpc/apply_collection_delta').length).toBe(1);
  expect(calls.find((c) => c.path === 'rpc/apply_collection_delta').body.p_delta).toHaveLength(2);
});

// ---------- Pasta de trocas (supabase/trade_binder.sql) ----------
test('trade binder: set aside every copy above 4 (or another number), move one back, add straight to it', async ({ page }) => {
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 6, f: 1 }, 'LOR13-27': { n: 3, f: 0 }, 'LOR1-41': { n: 5, f: 0 } },
    home: [{ profile: 'luiscredie', card_id: 'LOR1-41', n: 5, f: 0 }], trade: [] });
  await page.goto(BASE);
  const places = page.locator('[data-testid="places"]');
  await expect(places.locator('[data-place="trade"]')).toContainText('0');
  await page.locator('[data-testid="trade-fill"]').click();
  await expect(page.locator('[data-testid="trade-keep"]')).toHaveText('4');
  // Gurgi: 7 copies, keep 4 → 3 go (normals first, the foil stays); the 5 at home are not touched; 3 copies stay
  await expect(page.locator('[data-testid="trade-plan"]')).toContainText('3 cópias de 1 carta');
  await page.locator('#tradeSheet [data-k="-1"]').click();
  await expect(page.locator('[data-testid="trade-plan"]')).toContainText('4 cópias de 1 carta');
  await page.locator('#tf4').click();
  await page.locator('[data-testid="trade-go"]').click();
  await expect.poll(() => rpc(calls, 'collection_move')).toEqual([{ p_owner: null, p_profile: 'luiscredie', p_delta: [], p_home: [], p_trade: [{ card_id: 'LOR10-10', qty: 3, foil: false }] }]);
  await expect(places.locator('[data-place="trade"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(places.locator('[data-place="trade"]')).toContainText('3');
  await expect(page.locator('[data-card="LOR10-10"] .pill')).toHaveText('×3');
  expect(await page.evaluate(() => localStorage.getItem('inkwell-trade-keep'))).toBe('4');
  // the card sheet has the trade binder; one goes back to the binder
  await page.locator('[data-card="LOR10-10"]').click();
  const st = page.locator('[data-testid="stocks"]');
  await expect(st.locator('[data-n="trade-n"]')).toHaveText('3');
  await expect(st.locator('[data-n="binder-n"]')).toHaveText('3');
  await st.locator('[data-mv="n:binder:trade"]').click();
  await page.locator('#mvOk').click();
  await expect(st.locator('[data-n="trade-n"]')).toHaveText('2');
  await expect.poll(() => rpc(calls, 'collection_move').at(-1)).toEqual({ p_owner: null, p_profile: 'luiscredie', p_delta: [], p_home: [], p_trade: [{ card_id: 'LOR10-10', qty: -1, foil: false }] });
  // + in the trade binder: owned +1 and trade +1 in one call
  await st.locator('[data-d="f:1:trade"]').click();
  await expect.poll(() => rpc(calls, 'collection_move').at(-1)).toEqual({ p_owner: null, p_profile: 'luiscredie', p_delta: [{ card_id: 'LOR10-10', qty: 1, foil: true }], p_home: [], p_trade: [{ card_id: 'LOR10-10', qty: 1, foil: true }] });
});

test('trade binder: before supabase/trade_binder.sql runs, nothing about it shows', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 6, f: 0 } }, trade: null });
  await page.goto(BASE);
  await expect(page.locator('[data-testid="places"]')).toBeVisible();
  await expect(page.locator('[data-place="trade"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="trade-fill"]')).toHaveCount(0);
});

test('trade binder counts by card name: a reprint is the same card', async ({ page }) => {
  // Elsa - Snow Queen: 3 of LOR1-41 + 2 of the LOR9-53 reprint = 5 → keep 4, 1 goes (from the printing with more copies)
  const calls = await setup(page, { collection: { 'LOR1-41': { n: 3, f: 0 }, 'LOR9-53': { n: 2, f: 0 } }, trade: [] });
  await page.goto(BASE);
  await page.locator('[data-testid="trade-fill"]').click();
  await expect(page.locator('[data-testid="trade-plan"]')).toContainText('1 cópia de 1 carta vai');
  await page.locator('[data-testid="trade-go"]').click();
  await expect.poll(() => rpc(calls, 'collection_move')).toEqual([{ p_owner: null, p_profile: 'luiscredie', p_delta: [], p_home: [], p_trade: [{ card_id: 'LOR1-41', qty: 1, foil: false }] }]);
});

test('trade binder on the Mural: posts what is in it, updates what changed, removes what left', async ({ page }) => {
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 6, f: 1 }, 'LOR13-27': { n: 2, f: 0 } },
    trade: [{ profile: 'luiscredie', card_id: 'LOR10-10', n: 2, f: 1 }, { profile: 'luiscredie', card_id: 'LOR13-27', n: 1, f: 0 }] });
  const mine = [{ id: 'old1', card_id: 'LOR10-10', foil: false, qty: 1, note: '' }, { id: 'old2', card_id: 'LOR1-41', foil: false, qty: 1, note: '' }];
  await page.route('**/rest/v1/listings**', (r) => {
    const req = r.request(), u = new URL(req.url());
    calls.push({ path: 'listings', method: req.method(), q: decodeURIComponent(u.search), body: req.postData() ? JSON.parse(req.postData()) : null });
    return req.method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mine) }) : r.fulfill({ status: 204, body: '' });
  });
  await page.goto(BASE);
  await page.locator('[data-place="trade"]').click();
  await page.locator('[data-testid="trade-post"]').click();
  await expect(page.locator('[data-testid="trade-post-plan"]')).toContainText('3 anúncios “Troco” (4 cópias)');
  await expect(page.locator('#tradeSheet')).toContainText('1 anúncio antigo sai');
  await page.locator('#tpNote').fill('Troco por set 14');
  await page.locator('[data-testid="trade-post-go"]').click();
  await expect(page.locator('#toast')).toContainText('3 cartas no Mural');
  const w = calls.filter((c) => c.path === 'listings' && c.method !== 'GET');
  expect(w.find((c) => c.method === 'DELETE').q).toBe('?id=in.(old2)');
  expect(w.find((c) => c.method === 'PATCH')).toMatchObject({ q: '?id=eq.old1', body: { qty: 2, note: 'Troco por set 14' } });
  expect(w.find((c) => c.method === 'POST').body.map((x) => `${x.kind} ${x.card_id} ${x.foil} ${x.qty}`).sort()).toEqual(['trade LOR10-10 true 1', 'trade LOR13-27 false 1']);
});

test('value: normal copies at the MYP Cards price when listed, foils and the rest at TCGplayer, said under the total', async ({ page }) => {
  await page.addInitScript(() => { window.INKWELL_PRICES_BR = true; });   // MYP Cards is off by default (cloud.js)
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 1 }, 'LOR13-27': { n: 1, f: 0 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 1, nl: 1, f: 5, fl: 5 }, 'LOR13-27': { n: 4, nl: 4 } } }) }));
  await page.route('**/data/prices-br.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ retrieved_at: '2026-10-21T17:00:00Z', product_url: 'https://mypcards.com/lorcana/produto/{path}', cards: { 'LOR10-10': [3, 'x/gurgi'] } }) }));
  await page.goto(BASE);
  // 2 × 3 (MYP) + 1 foil × 5 (TCGplayer) + 1 × 4 (TCGplayer) = 15; MYP part 6 of 15 = 40%
  await expect(page.locator('[data-testid="to-prices"] b')).toHaveText('R$ 15,00');
  await expect(page.locator('[data-testid="value-src"]')).toHaveText('40% MYP · resto TCG');
  await expect(page.locator('#sub')).toContainText('MYP Cards');
  await page.locator('[data-card="LOR10-10"]').click();
  await expect(page.locator('[data-testid="card-value"]')).toHaveText('R$ 11,00');
  await expect(page.locator('[data-testid="card-prices"]')).toContainText('Normal R$ 3,00 MYP Cards');
});

test('by default (MYP Cards off) every card and total uses TCGplayer: card sheet, value and the line under it', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => { if (r.url().includes('prices-br.json')) asked.push(r.url()); });
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 1 }, 'LOR13-27': { n: 1, f: 0 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 1, nl: 1, f: 5, fl: 5 }, 'LOR13-27': { n: 4, nl: 4 } } }) }));
  await page.goto(BASE);
  // 2 × 1 + 1 foil × 5 + 1 × 4 = 11, all TCGplayer
  await expect(page.locator('[data-testid="to-prices"] b')).toHaveText('R$ 11,00');
  await expect(page.locator('[data-testid="value-src"]')).not.toContainText('MYP');
  await expect(page.locator('#sub')).not.toContainText('MYP');
  await page.locator('[data-card="LOR10-10"]').click();
  await expect(page.locator('[data-testid="card-value"]')).toHaveText('R$ 7,00');
  await expect(page.locator('[data-testid="card-prices"]')).toContainText('Normal R$ 1,00');
  await expect(page.locator('#cardSheet')).not.toContainText('MYP');
  expect(asked).toEqual([]);
});

test('a TCGplayer price is said to be TCGplayer converted to reais, never a lowest listing in Brazil', async ({ page }) => {
  // Conselho 17/11: the price in prices.json today is a TCGplayer market price converted from USD; it must not read as
  // the lowest Brazilian listing (that is what the Liga Lorcana source will bring, separately).
  await setup(page, { collection: { 'LOR10-10': { n: 1, f: 0 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-11-17T09:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 2, nl: 2 } } }) }));
  await page.goto(BASE);
  const src = page.locator('[data-testid="value-src"]');
  await expect(src).toHaveText('TCGplayer');
  await expect(src).toHaveAttribute('title', /TCGplayer convertido para reais/);
  await expect(src).not.toHaveAttribute('title', /menor anúncio/);
  await page.locator('[data-card="LOR10-10"]').click();
  await expect(page.locator('[data-testid="card-prices"]')).toContainText('TCGplayer');
  await expect(page.locator('#cardSheet')).not.toContainText(/menor anúncio|No Brasil a partir de/);
});

// prices.json schema 2 (tools/ligalorcana_publish_incremental.py): Liga Lorcana prices per finish, with the collection time
const LIGA_FILE = { schema_version: 2, generated_at: '2026-11-18T23:23:00Z', usd_brl: 5.7, liga_date: '2026-11-18',
  sources: { ligalorcana: 1, tcgplayer_fallback: 1 },
  liga_prices: { 'LOR10-10': { n: 3, nl: 3, nh: 3 } },                                   // normal only from the Liga
  ligalorcana_last_valid_at: { 'LOR10-10': { normal: '2026-11-18T15:00:00Z' } },
  prices: { 'LOR10-10': { n: 3, nl: 3, nh: 3, f: 9, fl: 9 }, 'LOR13-27': { n: 4, nl: 4 } } };
test('Liga Lorcana prices say so, per finish, with the day they were collected; the others still say TCGplayer', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 1, f: 1 }, 'LOR13-27': { n: 1, f: 0 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LIGA_FILE) }));
  await page.goto(BASE);
  const src = page.locator('[data-testid="value-src"]');
  await expect(src).toHaveText('Liga · TCG');
  await expect(src).toHaveAttribute('title', /Liga Lorcana; as cartas sem preço na Liga aparecem como N\/A/);
  await expect(page.locator('#sub')).toContainText('Liga Lorcana e TCGplayer');
  await page.locator('[data-card="LOR10-10"]').first().click();
  const prices = page.locator('[data-testid="card-prices"]');
  await expect(prices).toContainText(/Normal R\$\s3,00 Liga Lorcana · 18 de nov/);   // normal: from the Liga, with the day
  await expect(prices).toContainText(/Foil R\$\s9,00 TCGplayer/);                     // foil: the Liga did not price it
  await page.keyboard.press('Escape');
  await page.locator('[data-card="LOR13-27"]').first().click();
  await expect(page.locator('[data-testid="card-prices"]')).toContainText(/Normal R\$\s4,00 TCGplayer/);
  await expect(page.locator('[data-testid="card-prices"]')).not.toContainText('Liga');
});

test('a price from the Liga collection of August (set 2, promos) says Liga Lorcana with its day', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 1, f: 1 } } });
  const file = JSON.parse(JSON.stringify(LIGA_FILE));
  file.prices['LOR10-10'].fl = 7; file.prices['LOR10-10'].f = 8;
  file.liga_archive_prices = { 'LOR10-10': { fl: 7, f: 8, fh: 9 } }; file.liga_archive_at = { 'LOR10-10': { foil: '2026-08-15T18:00:00Z' } };
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(file) }));
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').first().click();
  const prices = page.locator('[data-testid="card-prices"]');
  await expect(prices).toContainText(/Normal R\$\s3,00 Liga Lorcana · 18 de nov/);
  await expect(prices).toContainText(/Foil R\$\s7,00 Liga Lorcana · 15 de ago/);
});

test('a Liga price overwritten by a newer TCGplayer one is said to be TCGplayer (the label follows the value in use)', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 1, f: 0 } } });
  const file = JSON.parse(JSON.stringify(LIGA_FILE)); file.prices['LOR10-10'] = { n: 2.5, nl: 2.5 };
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(file) }));
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').first().click();
  await expect(page.locator('[data-testid="card-prices"]')).toContainText(/Normal R\$\s2,50 TCGplayer/);
  await expect(page.locator('[data-testid="card-prices"]')).not.toContainText('Liga');
});

test('a card shows the price of one copy first, and the subtotal of your copies under it (list and card sheet)', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 1 }, 'LOR13-27': { n: 1, f: 0 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 1, nl: 1, f: 5, fl: 5 }, 'LOR13-27': { n: 4, nl: 4 } } }) }));
  await page.goto(BASE);
  await page.locator('[data-view="list"]').click();
  const row = page.locator('button.list-row[data-card="LOR10-10"]');
  await expect(row.getByTestId('unit-price')).toContainText('R$ 5,00');           // one copy, the foil worth more
  await expect(row.getByTestId('row-subtotal')).toHaveText('3 cópias: R$ 7,00');   // 2 × 1 + 1 foil × 5
  await expect(page.locator('button.list-row[data-card="LOR13-27"] [data-testid="row-subtotal"]')).toHaveCount(0);   // one copy: no subtotal
  await row.click();
  await expect(page.getByTestId('card-unit')).toHaveText('R$ 5,00');
  await expect(page.getByTestId('card-value')).toHaveText('R$ 7,00');
});

test('a card with no price is left out of the value and counted apart, never as R$ 0 (total, list, card sheet)', async ({ page }) => {
  // D23-1 has no price at all (a D23 promo); before, its 3 copies went into the total as R$ 0 with nothing said
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 1 }, 'LOR13-27': { n: 1, f: 0 }, 'D23-1': { n: 1, f: 2 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 1, nl: 1, f: 5, fl: 5 }, 'LOR13-27': { n: 4, nl: 4 } } }) }));
  await page.goto(BASE);
  await expect(page.locator('[data-testid="to-prices"] b')).toHaveText('R$ 11,00');                              // 2 × 1 + 1 foil × 5 + 1 × 4
  await expect(page.getByTestId('value-unpriced')).toHaveText('+ 3 cartas sem preço (fora do valor estimado)');
  await page.locator('[data-view="list"]').click();
  const row = page.locator('button.list-row[data-card="D23-1"]');
  await expect(row.getByTestId('unit-price')).toHaveText('–');
  await expect(row.getByTestId('row-subtotal')).toHaveCount(0);                                                  // no "3 cópias: R$ 0,00"
  await row.click();
  await expect(page.getByTestId('card-value')).toHaveText('sem preço');
});

test('a foil with no foil price: valued at the normal price and marked "estimado" (total, list, card sheet, export); the normal price is unchanged', async ({ page }) => {
  // LOR13-27 has only a normal price (R$ 4): its 2 foils count at R$ 4 each and say so; LOR10-10 has a real foil price
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 1 }, 'LOR13-27': { n: 0, f: 2 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 1, nl: 1, f: 5, fl: 5 }, 'LOR13-27': { n: 4, nl: 4 } } }) }));
  await page.route('**/data/prices-br.json', (r) => r.fulfill({ status: 404, body: '' }));
  await page.goto(BASE);
  await expect(page.locator('[data-testid="to-prices"] b')).toHaveText('R$ 15,00');                  // 2 × 1 + 1 × 5 + 2 × 4 (estimated)
  await expect(page.getByTestId('value-estimated')).toHaveText('Inclui 2 foil com preço estimado (sem cotação foil; usamos o preço normal)');
  await expect(page.getByTestId('value-unpriced')).toHaveCount(0);
  await page.locator('[data-view="list"]').click();
  await expect(page.locator('button.list-row[data-card="LOR13-27"] [data-testid="unit-price"]')).toHaveText('R$ 4,00 foil estimado');
  await expect(page.locator('button.list-row[data-card="LOR10-10"] [data-testid="unit-price"]')).toHaveText('R$ 5,00 foil');   // a real foil price: no mark
  await page.locator('button.list-row[data-card="LOR13-27"]').click();
  await expect(page.getByTestId('card-prices')).toContainText('Normal R$ 4,00');                       // the normal price as it is
  await expect(page.getByTestId('card-prices')).toContainText('Foil R$ 4,00 estimado sem cotação foil · preço normal');
  await expect(page.getByTestId('foil-est').first()).toHaveAttribute('title', 'Sem cotação específica para foil: usamos o preço normal como referência.');
  await expect(page.getByTestId('card-value')).toHaveText('R$ 8,00 foil estimado');
  await page.keyboard.press('Escape');
  await more(page);
  await page.locator('[data-testid="export"]').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-go"]').click()]);
  const lines = (await (await import('node:fs')).promises.readFile(await dl.path(), 'utf8')).slice(1).trim().split('\r\n');
  const est = lines.find((l) => l.startsWith('LOR13-27;')).split(';'), real = lines.find((l) => l.startsWith('LOR10-10;')).split(';');
  expect(est.slice(13)).toEqual(['4,00', '4,00', '8,00', 'TCGplayer · foil estimado pelo preço normal']);
  expect(real.at(-1)).not.toContain('estimado');
});

test('every card priced: no "sem preço" line under the value', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 1 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 1, nl: 1, f: 5, fl: 5 } } }) }));
  await page.goto(BASE);
  await expect(page.locator('[data-testid="to-prices"] b')).toHaveText('R$ 7,00');
  await expect(page.getByTestId('value-unpriced')).toHaveCount(0);
});

test('"Mais valiosas": by one copy\'s price (the foil when it is worth more), not by the sum of the copies; that price is shown', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 8, f: 0 }, 'LOR13-27': { n: 0, f: 1 }, 'LOR10-1': { n: 1, f: 0 } } });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4,
    prices: { 'LOR10-10': { n: 2, nl: 2, f: 3, fl: 3 }, 'LOR13-27': { n: 1, nl: 1, f: 9, fl: 9 }, 'LOR10-1': { n: 5, nl: 5 } } }) }));
  await page.route('**/data/prices-br.json', (r) => r.fulfill({ status: 404, body: '' }));
  await page.addInitScript(() => localStorage.setItem('inkwell-coll-view-v2', JSON.stringify({ sort: 'value' })));
  await page.goto(BASE);
  // Gurgi 8 × R$ 2 = R$ 16 in total, but one copy is R$ 2: last
  expect(await page.locator('.ccard[data-card]').evaluateAll((els) => els.map((e) => e.dataset.card))).toEqual(['LOR13-27', 'LOR10-1', 'LOR10-10']);
  await expect(page.locator('[data-card="LOR13-27"] [data-testid="unit-price"]')).toHaveText('R$ 9,00 foil');
  await expect(page.locator('[data-card="LOR10-10"] [data-testid="unit-price"]')).toHaveText('R$ 2,00');
});

test('scanner review on a phone: a long name wraps, and − / count / + stay on screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await fakeCamera(page, { file: 'Mrs._Beakley_-_Former_S.H.U.S.H._Agent__LOR10-11.jpg' });
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Escanear' }).click();
  await expect(page.locator('[data-testid="scan-last"]')).toContainText('Beakley', { timeout: 15000 });
  await page.getByRole('button', { name: 'Concluir' }).click();
  const item = page.locator('[data-testid="scan-review"] [data-rev]').first();
  const plus = await item.locator('[data-rq="1"]').boundingBox();
  expect(plus.x + plus.width).toBeLessThanOrEqual(390);
  await expect(item.locator('output')).toBeInViewport();
  await item.locator('[data-rq="1"]').click();
  await expect(item.locator('output')).toHaveText('2');
});

test('export: a CSV of the collection (Excel-friendly in Portuguese) that Importar reads back', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 6, f: 1 }, 'LOR13-27': { n: 2, f: 0 } },
    home: [{ profile: 'luiscredie', card_id: 'LOR13-27', n: 1, f: 0 }], trade: [{ profile: 'luiscredie', card_id: 'LOR10-10', n: 2, f: 0 }] });
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-10-28T00:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: 1.5, nl: 1.5, f: 3, fl: 3 } } }) }));
  await page.route('**/data/prices-br.json', (r) => r.fulfill({ status: 404, body: '' }));
  await page.goto(BASE);
  await more(page);
  await page.locator('[data-testid="export"]').click();
  await expect(page.locator('[data-testid="export-count"]')).toContainText('2 cartas, 9 cópias');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-go"]').click()]);
  expect(dl.suggestedFilename()).toMatch(/^inkwell-colecao-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await (await import('node:fs')).promises.readFile(await dl.path(), 'utf8');
  expect(text.charCodeAt(0)).toBe(0xfeff);
  const lines = text.slice(1).trim().split('\r\n');
  expect(lines[0]).toBe('card_id;name;set;set_name;number;rarity;ink;normal;foil;binder;home;trades;lent;price_normal_brl;price_foil_brl;value_brl;price_source');
  const gurgi = lines.find((l) => l.startsWith('LOR10-10;')).split(';');
  expect(gurgi.slice(7, 13)).toEqual(['6', '1', '5', '0', '2', '0']);   // normal, foil, binder, home, trades, lent
  expect(gurgi.slice(13, 16)).toEqual(['1,50', '3,00', '12,00']);
  const noPrice = lines.find((l) => l.startsWith('LOR13-27;')).split(';');
  expect(noPrice.slice(13, 16)).toEqual(['', '', '']);   // no price: empty, not "0,00"
});   // reading it back: tools/collimport.test.mjs

test('export in the Liga Lorcana template: one line per finish, set code, card number', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 4, f: 1 }, 'LOR13-27': { n: 2, f: 0 } } });
  await page.goto(BASE);
  await more(page);
  await page.locator('[data-testid="export"]').click();
  await page.locator('[name="exFmt"][value="liga"]').check();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-go"]').click()]);
  expect(dl.suggestedFilename()).toMatch(/^ligalorcana-colecao-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = (await (await import('node:fs')).promises.readFile(await dl.path(), 'utf8')).trim().split('\r\n');
  expect(lines[0]).toBe('Edicao (PTBR),Edicao (EN),Edicao (Sigla),Card (PT),Card (EN),Quantidade,Qualidade (M NM SP MP HP D),Idioma (BR EN DE ES FR IT JP KO RU TW),Raridade,Cor (C D O E Y F R G L M P W),Extras,Card #,Comentario,# Cards na Edicao');
  expect(lines).toContain(',Whispers in the Well,LOR10,,Gurgi - Apple Lover,4,NM,EN,C,,,10,,');
  expect(lines).toContain(',Whispers in the Well,LOR10,,Gurgi - Apple Lover,1,NM,EN,C,,Foil,10,,');
  expect(lines.some((l) => /^,[^,]*,LOR13,,Pocahontas & Meeko - Adventurous Friends,2,NM,EN,/.test(l))).toBe(true);
  expect(lines).toHaveLength(4);
  expect(await page.evaluate(() => localStorage.getItem('inkwell-export-format'))).toBe('liga');   // remembered
});

test('Decks place: copies set aside for built decks leave the binder, and the card says which deck', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 6, f: 0 } }, home: [{ profile: 'luiscredie', card_id: 'LOR10-10', n: 1, f: 0 }], trade: [],
    decked: [{ profile: 'luiscredie', deck_id: 'd1', deck_name: 'Amber Steel', card_id: 'LOR10-10', n: 4, f: 0 }] });
  await page.goto(BASE);
  const places = page.locator('[data-testid="places"]');
  await expect(places.locator('[data-place="decks"]')).toContainText('4');
  await expect(places.locator('[data-place="binder"]')).toContainText('1');   // 6 − 1 home − 4 in the deck
  await page.locator('[data-card="LOR10-10"]').click();
  const deck = page.locator('[data-testid="stocks"] a[href="../decks/?deck=d1"]');
  await expect(deck).toContainText('Amber Steel');
  await expect(deck).toContainText('4 normal');
  await expect(page.locator('[data-testid="stocks"] [data-n="binder-n"]')).toHaveText('1');
  // "Desmontar" here (also for a deck that no longer exists): asks twice, then the cards go back to the binder
  const builds = [];
  await page.route('**/rest/v1/rpc/build_deck', (r) => { builds.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 204, body: '' }); });
  await page.locator('[data-testid="undeck"]').click();
  await expect(page.locator('[data-testid="undeck"]')).toContainText('Toque de novo');
  expect(builds).toEqual([]);
  await page.locator('[data-testid="undeck"]').click();
  await expect(page.locator('[data-testid="stocks"] [data-n="binder-n"]')).toHaveText('5');
  await expect(page.locator('[data-testid="stock-decks"]')).toHaveCount(0);
  expect(builds[0]).toMatchObject({ p_owner: null, p_profile: 'luiscredie', p_deck: 'd1', p_items: [], p_from_home: [] });
});

// 18/11 (print from Luis): 4 copies, all in a built deck — the sheet showed six big "0" and read as "I have none"
test('card sheet: says first where the copies are; empty Casa and Fichário de trocas fold into one line that opens on tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await setup(page, { collection: { 'LOR10-10': { n: 3, f: 1 }, 'LOR13-27': { n: 0, f: 0 } }, home: [], trade: [],
    decked: [{ profile: 'luiscredie', deck_id: 'd1', deck_name: 'Evasives', card_id: 'LOR10-10', n: 3, f: 1 }] });
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').click();
  await expect(page.getByTestId('stock-sum')).toHaveText('Você tem 4, todas no deck Evasives');
  const st = page.locator('[data-testid="stocks"]');
  // Conselho 18/11: an empty Fichário folds too when the copies are elsewhere; its + is one tap away
  await expect(st.locator('[data-n="binder-n"]')).toHaveCount(0);
  await expect(page.getByTestId('stock-binder-empty')).toContainText('Fichário');
  await expect(page.getByTestId('stock-binder-empty')).toContainText('Adicionar');
  // neutral, not the gold of the main action
  const [word, gold] = await page.getByTestId('stock-binder-empty').locator('.open-word').evaluate((e) => { const g = document.createElement('span'); g.style.color = 'var(--accent-ink)'; e.parentNode.append(g); const r = [getComputedStyle(e).color, getComputedStyle(g).color]; g.remove(); return r; });
  expect(word).not.toBe(gold);
  await expect(st.locator('[data-n="home-n"]')).toHaveCount(0);                    // Casa: one line, no steppers
  await expect(page.getByTestId('undeck')).toHaveClass(/undeck/);                  // "Desmontar": secondary text
  await expect(page.getByTestId('stock-home-empty')).toContainText('Casa');
  await expect(page.getByTestId('stock-trade-empty')).toContainText('Fichário de trocas');
  await expect(page.getByTestId('stock-decks')).toContainText('4');
  // one tap opens Casa with its steppers, the + focused; adding there works as before
  await page.getByTestId('stock-home-empty').click();
  await expect(st.locator('[data-n="home-n"]')).toHaveText('0');
  await expect(st.locator('[data-d="n:1:home"]')).toBeFocused();
  await st.locator('[data-d="n:1:home"]').click();
  await expect(page.getByTestId('stock-sum')).toHaveText('Você tem 5: 1 em casa · 4 no deck Evasives');
  // the Fichário opens on tap with its + focused
  await page.getByTestId('stock-binder-empty').click();
  await expect(st.locator('[data-n="binder-n"]')).toHaveText('0');
  await expect(st.locator('[data-d="n:1:binder"]')).toBeFocused();
  await expect.poll(() => calls.filter((c) => c.path === 'rpc/collection_change').length).toBe(1);
  // the stock that just got a copy stays open even back at 0
  await st.locator('[data-d="n:-1:home"]').click();
  await expect(st.locator('[data-n="home-n"]')).toHaveText('0');
});

test('card sheet: copies only in the Fichário keep it open; one place reads "Você tem 1, no fichário"', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 1, f: 0 }, 'LOR13-27': { n: 0, f: 0 } }, home: [], trade: [] });
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').click();
  await expect(page.getByTestId('stock-sum')).toHaveText('Você tem 1, no fichário');
  await expect(page.locator('[data-testid="stocks"] [data-n="binder-n"]')).toHaveText('1');
  await expect(page.getByTestId('stock-binder-empty')).toHaveCount(0);
});

for (const W of [320, 360]) test(`card sheet on a ${W}px phone: the stocks fit the screen (move buttons under the counter)`, async ({ page }) => {
  await page.setViewportSize({ width: W, height: 844 });
  await setup(page, { collection: { 'LOR10-10': { n: 3, f: 1 } }, home: [{ profile: 'luiscredie', card_id: 'LOR10-10', n: 1, f: 0 }], trade: [] });
  await page.goto(BASE);
  await page.locator('[data-card="LOR10-10"]').click();
  await page.getByTestId('stocks').waitFor();
  const wide = await page.evaluate(() => [...document.querySelectorAll('#cardSheet [data-testid="stocks"] *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName));
  expect(wide).toEqual([]);
  await expect(page.locator('[data-testid="stocks"] [data-mv="n:home"]')).toBeVisible();
});

test('#145 P0-C: collection value shows — and a clear notice when prices do not load; the collection still works', async ({ page }) => {
  await setup(page);
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 503, body: '' }));
  await page.goto(BASE);
  await expect(page.getByTestId('price-note')).toHaveAttribute('data-state', 'unavailable');
  await expect(page.getByTestId('to-prices')).toContainText('—');
  await expect(page.locator('[data-card="LOR10-10"]')).toBeVisible();
});
test('#145 P0-C: fresh prices are labelled as indicative, in reais, with the date', async ({ page }) => {
  await setup(page);
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: new Date().toISOString(), usd_brl: 5.4, prices: { 'LOR10-10': { n: 1, nl: 1 } } }) }));
  await page.goto(BASE);
  await expect(page.locator('#sub')).toContainText('Preços indicativos em R$: TCGplayer');
  await expect(page.getByTestId('price-note')).toHaveCount(0);
});

test('Pacote 2: Escanear is the one main action; the rest is in Mais ações, which closes on a choice, outside tap or Esc', async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto(BASE);
  const head = page.locator('#headActions');
  await expect(head.locator('.btn.primary')).toHaveCount(1);
  await expect(head.locator('.btn.primary')).toHaveText('Escanear');
  const scan = await page.getByTestId('scan').boundingBox(), moreB = await page.getByTestId('more-actions').locator('summary').boundingBox();
  expect(scan.height).toBeGreaterThanOrEqual(44); expect(moreB.height).toBeGreaterThanOrEqual(44); expect(moreB.width).toBeGreaterThanOrEqual(44);
  expect(Math.abs(scan.y - moreB.y)).toBeLessThan(4);                          // one row: Escanear and the menu
  await expect(page.getByTestId('more-actions').locator('summary')).toHaveAccessibleName('Mais ações');
  for (const id of ['import', 'export', 'share']) await expect(page.getByTestId(id)).toBeHidden();
  if (process.env.COLECAO_EVIDENCE) await page.screenshot({ path: 'docs/evidencias/colecao/390-cabecalho.png' });
  await more(page);
  const menu = page.getByTestId('more-menu');
  await expect(menu.locator('.menu-item')).toHaveText(['Importar', 'Exportar', 'Compartilhar', 'Conferir estoque']);
  await menu.evaluate((m) => Promise.all(m.getAnimations({ subtree: true }).map((x) => x.finished)));   // the menu opens with a short scale-in
  for (const b of await menu.locator('.menu-item').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
  { const mb = await menu.boundingBox(), sb = await page.getByTestId('more-actions').locator('summary').boundingBox();   // opens right under its button, inside the screen
    expect(mb.y).toBeGreaterThanOrEqual(sb.y + sb.height); expect(mb.y - (sb.y + sb.height)).toBeLessThan(16);
    expect(Math.abs((mb.x + mb.width) - (sb.x + sb.width))).toBeLessThan(2); expect(mb.x).toBeGreaterThanOrEqual(0); }
  if (process.env.COLECAO_EVIDENCE) await page.screenshot({ path: 'docs/evidencias/colecao/390-mais-acoes.png' });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await more(page);
  await page.locator('h1').click();                                            // outside
  await expect(menu).toBeHidden();
  await more(page);
  await page.getByTestId('export').click();                                    // a choice closes it and opens the sheet
  await expect(menu).toBeHidden();
  await expect(page.getByTestId('export-go')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('export-go')).toBeHidden();
  for (const w of [320, 768, 860, 1280]) {
    await page.setViewportSize({ width: w, height: 900 });
    await expect(page.getByTestId('scan')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.COLECAO_EVIDENCE) { await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: `docs/evidencias/colecao/${w}-cabecalho.png` }); }
  }
});

test('Conselho (#244): an empty collection shows Importar next to Escanear and in the empty state; with cards it moves to Mais ações', async ({ page }) => {
  await setup(page, { collection: {} });
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto(BASE);
  const head = page.locator('#headActions');
  await expect(head.locator('.btn.primary')).toHaveText('Escanear');                 // still one main action
  await expect(head.getByTestId('import')).toBeVisible();                            // Importar visible, no menu to open
  await expect(head.getByTestId('import')).toHaveText('Importar');
  expect((await head.getByTestId('import').boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(page.getByTestId('more-menu').getByTestId('import')).toHaveCount(0);  // not twice
  await expect(page.locator('[data-testid="import"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  if (process.env.COLECAO_EVIDENCE) await page.screenshot({ path: 'docs/evidencias/colecao/390-colecao-vazia.png' });
  await head.getByTestId('import').click();
  await expect(page.locator('#impFile')).toBeAttached();                            // the same import sheet as before
  await expect(page.locator('#impFile').locator('xpath=ancestor::dialog[1]')).toBeVisible();
});

// #244 in production: the header is drawn again when late data arrives (prices, the stocks); an open "Mais ações"
// must stay open, with the focus where it was, instead of closing under the user's finger.
test('Mais ações stays open (and keeps the focus) when the header is drawn again by the late language state', async ({ page }) => {
  await setup(page);
  let release; const late = new Promise((r) => { release = r; });
  await page.route('**/rest/v1/rpc/collection_lang_state', async (route) => {                     // the language state arrives after the menu opens
    await late; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ revision: 1, prefs: {}, unknown: 0 }) }); });
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto(BASE);
  const sum = page.getByTestId('more-actions').locator('summary');
  await sum.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('more-menu')).toBeVisible();
  await page.evaluate(() => { document.getElementById('moreActions').dataset.old = '1'; });   // mark the menu drawn first
  release();                                                                  // the late data redraws the header
  await expect.poll(() => page.evaluate(() => !document.querySelector('#moreActions[data-old]'))).toBe(true);   // it was drawn again
  await expect(page.getByTestId('more-menu')).toBeVisible();
  await expect(page.getByTestId('more-actions').locator('summary')).toBeFocused();
  await page.getByTestId('export').click();                                   // and the choice still works
  await expect(page.getByTestId('export-go')).toBeVisible();
});

// ---------- the estimated value on top fits its tile on a phone (reported 18/11 on an iPhone: "R$ 24.451,…" cut off) ----------
for (const [value, shown] of [[24451.37, 'R$ 24.451'], [1234567.89, 'R$ 1.234.568'], [987.65, 'R$ 987,65']]) {
  for (const width of [320, 360, 390, 430, 768]) {
    test(`value ${shown} fits its tile at ${width}px (no cut, no spill into "Emprestadas")`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await setup(page, { collection: { 'LOR10-10': { n: 1, f: 0 } } });
      await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generated_at: '2026-11-17T09:00:00Z', usd_brl: 5.4, prices: { 'LOR10-10': { n: value, nl: value } } }) }));
      await page.goto(BASE);
      const b = page.locator('[data-testid="to-prices"] b');
      await expect(b).toHaveText(shown);
      if (value >= 1000) await expect(b).toHaveAttribute('title', /,\d\d$/);          // the exact value, with cents
      const m = await page.evaluate(() => {
        const tile = document.querySelector('[data-testid="to-prices"]'), t = tile.getBoundingClientRect();
        const others = [...document.querySelectorAll('[data-testid="coll-stats"] > *')].filter((e) => e !== tile).map((e) => e.getBoundingClientRect());
        const overlaps = others.filter((o) => o.left < t.right - 0.5 && o.right > t.left + 0.5 && o.top < t.bottom - 0.5 && o.bottom > t.top + 0.5).length;
        const b = tile.querySelector('b');
        return { over: b.scrollWidth - b.clientWidth, right: b.getBoundingClientRect().right, tileRight: t.right, overlaps, size: parseFloat(getComputedStyle(b).fontSize), page: document.documentElement.scrollWidth - innerWidth };
      });
      expect(m.over, 'the number is not cut').toBeLessThanOrEqual(0);
      expect(m.right, 'the number stays inside its tile').toBeLessThanOrEqual(m.tileRight);
      expect(m.overlaps, 'the tile does not overlap another').toBe(0);
      expect(m.size, 'the number stays readable (16px or more)').toBeGreaterThanOrEqual(16);
      expect(m.page, 'no sideways scroll').toBeLessThanOrEqual(0);
      if (process.env.SHOT_DIR && value === 24451.37) await page.locator('[data-testid="coll-stats"]').screenshot({ path: `${process.env.SHOT_DIR}/valor-${width}.png` });
    });
  }
}

test('search: one letter filters nothing; the grid is drawn once after a pause in typing, and Enter or clearing applies at once', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 2, f: 0 }, 'LOR1-1': { n: 1, f: 0 } } });
  await page.goto(BASE);
  const grid = page.locator('#grid');
  await expect(grid.locator('> *').first()).toBeVisible();
  const all = await grid.locator('> *').count();
  await page.evaluate(() => { window.__draws = 0; new MutationObserver(() => window.__draws++).observe(document.getElementById('app'), { childList: true }); });
  const q = page.locator('#q');
  await q.pressSequentially('a', { delay: 30 });
  await page.waitForTimeout(450);
  expect(await page.evaluate(() => window.__draws)).toBe(0);              // one letter: nothing redrawn
  await expect(grid.locator('> *')).toHaveCount(all);
  await q.pressSequentially('rielxyz', { delay: 40 });                  // fast typing: one redraw after the pause
  await expect(page.locator('#grid')).toHaveCount(0);
  await expect(page.locator('.empty')).toBeVisible();
  expect(await page.evaluate(() => window.__draws)).toBe(1);
  await expect(page.locator('#q')).toBeFocused();
  await expect(page.locator('#q')).toHaveValue('arielxyz');
  await page.locator('#q').fill('');                                    // clearing: right away
  await expect(page.locator('#grid > *')).toHaveCount(all, { timeout: 200 });
});

// 15/12/2026 (Luis): a card the Liga Lorcana doesn't price shows "N/A", with the TCGplayer price below in smaller type,
// and counts in no total. Phone and computer widths, nothing overflowing.
for (const w of [320, 390, 1280]) test(`no Liga price: "N/A" with the TCGplayer price below, out of the value (${w}px)`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 });
  await setup(page, { collection: { 'D23C-3': { n: 2, f: 1 }, 'LOR10-10': { n: 1, f: 0 } } });
  const prices = { schema_version: 2, generated_at: new Date().toISOString(), usd_brl: 5.7, liga_date: new Date().toISOString().slice(0, 10),
    liga_prices: { 'LOR10-10': { n: 2, nl: 2, nh: 2 } }, tcg_prices: { 'D23C-3': { n: 312.4, nl: 312.4, nh: 312.4, f: 455.9, fl: 455.9, fh: 455.9 } },
    prices: { 'LOR10-10': { n: 2, nl: 2, nh: 2 } } };
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(prices) }));
  await page.goto(BASE);
  await page.locator('[data-card="D23C-3"]').click();
  const unit = page.getByTestId('card-unit');
  await expect(unit.getByTestId('price-na')).toHaveText(/^N\/ATCGplayer R\$\s312,40$/);
  const pr = page.getByTestId('card-prices');
  await expect(pr.getByTestId('price-na').first()).toHaveText(/^N\/ATCGplayer R\$\s312,40$/);
  await expect(pr.getByTestId('price-na').nth(1)).toHaveText(/^N\/ATCGplayer R\$\s455,90$/);
  await expect(page.getByTestId('card-value')).toHaveText('sem preço');   // not counted
  // "N/A" on top, the TCGplayer line below it and smaller
  const [na, sm] = await unit.getByTestId('price-na').evaluate((e) => { const s = e.querySelector('small'), r = e.getBoundingClientRect(), q = s.getBoundingClientRect();
    return [{ top: r.top, fs: parseFloat(getComputedStyle(e).fontSize) }, { top: q.top, fs: parseFloat(getComputedStyle(s).fontSize) }]; });
  expect(sm.top).toBeGreaterThan(na.top); expect(sm.fs).toBeLessThan(na.fs);
  const over = await page.evaluate(() => { const W = document.documentElement.clientWidth; return [...document.querySelectorAll('#cardSheet *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > W + 1; }).map((e) => e.className || e.tagName).slice(0, 5); });
  expect(over).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.locator('#cardSheet').screenshot({ path: `/tmp/na-colecao-${w}.png` }).catch(() => {});
});
