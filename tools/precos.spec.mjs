// Preços (/precos/) against a fake Supabase, with the real prices and price history files.
import { test, expect } from '@playwright/test';

const BASE = new URL('precos/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;
const ME = '11111111-1111-4111-8111-111111111111';

async function setup(page, { collection = { 'LOR10-10': { n: 4, f: 0 }, 'LOR13-31': { n: 1, f: 1 } } } = {}) {
  const calls = [];
  await page.addInitScript((me) => {
    localStorage.setItem('inkwell-lang', 'pt');
    localStorage.removeItem('inkwell-prices-view-v1');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'luis@example.com' } }));
  }, ME);
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace(/.*\/rest\/v1\//, '');
    calls.push({ path, body: req.postData() ? JSON.parse(req.postData()) : null });
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'inkwell_profiles') return json([{ profile: 'luiscredie', collection, wishlist: { 'LOR13-31': { t: 999 }, 'LOR10-1': 1 } }]);
    if (path === 'rpc/set_wishlist') return route.fulfill({ status: 204, body: '' });
    if (path === 'rpc/my_duels_sync') return json(null);
    return json([]);
  });
  return calls;
}
// MYP Cards left the price strategy (01/11, Conselho 17/11): prices-br.json is not published (tools/build_pages_artifact.py),
// so the site answers 404 for it. The tests that switch MYP on keep that code path working from their own fixture,
// with the values of the last file, and depend on no published MYP file (as tools/colecao.spec.mjs).
const MYP_FIXTURE = { retrieved_at: '2026-10-21T17:28:47Z', product_url: 'https://mypcards.com/lorcana/produto/{path}',
  cards: { 'LOR13-31': [19.0, '341976/lilo-stitch-fun-loving-friends'], 'LOR10-10': [0.15, '302039/gurgi-apple-lover'], 'LOR10-1': [0.25, '302105/baloo-friend-and-guardian'] } };
const mypOn = async (page) => {
  await page.addInitScript(() => { window.INKWELL_PRICES_BR = true; });   // MYP Cards is off by default (cloud.js)
  await page.route('**/data/prices-br.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MYP_FIXTURE) }));
};
const wl = (calls) => calls.filter((c) => c.path === 'rpc/set_wishlist').map((c) => c.body);

test('movers, wishlist and collection value', async ({ page }) => {
  await mypOn(page);
  const calls = await setup(page);
  await page.goto(BASE);
  await expect(page.locator('h1')).toHaveText('Preços');
  await expect(page.locator('#sub')).not.toBeEmpty();
  // Movers: the 'Última' period always compares the last two snapshots
  await page.locator('[data-period="latest"]').click();
  await expect(page.locator('[data-testid="gainers"] .list-row, [data-testid="losers"] .list-row').first()).toBeVisible({ timeout: 15000 });
  const first = page.locator('[data-mover]').first(), id = await first.getAttribute('data-mover');
  await first.locator('[data-star]').click();
  await expect.poll(() => wl(calls).length).toBe(1);
  expect(wl(calls)[0]).toMatchObject({ p_profile: 'luiscredie', p_card_id: id });

  await page.getByRole('tab', { name: /Lista de desejos/ }).click();
  await expect(page.locator('[data-wish="LOR13-31"]')).toContainText('comprar agora');
  await expect(page.locator('[data-wish="LOR13-31"] [data-testid="wish-br"]')).toHaveAttribute('href', /^https:\/\/mypcards\.com\/lorcana\/produto\/341976\//);
  const t = page.locator('[data-target="LOR10-1"]');
  await t.fill('12,50'); await t.press('Tab');
  await expect.poll(() => wl(calls).length).toBe(2);
  expect(wl(calls)[1]).toMatchObject({ p_card_id: 'LOR10-1', p_target: 12.5 });
  await page.locator('#addQ').fill('gurgi apple');
  await page.locator('#addRes [data-star]').first().click();
  await expect.poll(() => wl(calls).length).toBe(3);

  await page.getByRole('tab', { name: 'Valor da coleção' }).click();
  await expect(page.locator('[data-testid="value-stats"]')).toContainText('6');
  await expect(page.locator('svg.vchart')).toBeVisible();
  await expect(page.locator('[data-testid="value-br"]')).toContainText('Na MYP Cards');
  await expect(page.locator('[data-testid="top-cards"] .list-row')).toHaveCount(2);
});

test('Valor da coleção: a card with no price is left out of "Valor agora" and counted apart, never as R$ 0', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 4, f: 0 }, 'D23-1': { n: 1, f: 1 } } });   // D23-1: a D23 promo with no price
  await page.goto(BASE + '?tab=value');
  await expect(page.getByTestId('value-unpriced')).toHaveText('+ 2 cartas sem preço (fora do valor)');
  await expect(page.locator('[data-testid="top-cards"] [data-card="D23-1"], [data-testid="top-cards"] .list-row:has-text("Brave Little Tailor")')).toHaveCount(0);
});

test('Valor da coleção: a foil with no foil price counts at the normal price and is marked estimated', async ({ page }) => {
  await setup(page, { collection: { 'LOR10-10': { n: 4, f: 1 }, 'LOR8-1': { n: 1, f: 1 } } });   // LOR8-1: only a normal price
  await page.goto(BASE + '?tab=value');
  await expect(page.getByTestId('value-estimated')).toHaveText('Inclui 1 foil com preço estimado (sem cotação foil; usamos o preço normal)');
  await expect(page.locator('[data-testid="top-cards"] .list-row', { hasText: 'Louie' })).toContainText('1× foil (estimado)');
  await expect(page.locator('[data-testid="top-cards"] .list-row', { hasText: 'Gurgi' })).not.toContainText('estimado');   // LOR10-10 has a foil price
});

test('Coleção links its value to Preços', async ({ page }) => {
  await setup(page);
  await page.goto(new URL('../colecao/', BASE).href);
  await page.locator('[data-testid="to-prices"]').click();
  await expect(page).toHaveURL(/precos\/\?tab=value/);
  await expect(page.getByRole('tab', { name: 'Valor da coleção' })).toHaveAttribute('aria-selected', 'true');
});

test('movers use the Liga Lorcana history only, even with a TCGplayer history; a card not read that day keeps its last Liga price', async ({ page }) => {
  await setup(page);
  let tcgAsked = false;
  await page.route('**/data/price-history-tcg**', (r) => { tcgAsked = true; r.abort(); });
  // 22/10: the collector read only Gurgi (1 → 2); Mulan (4 → 6 on 21/10) isn't read that day and keeps R$ 6
  const series = [
    { date: '2026-10-20', prices: { 'LOR10-10': { nl: 1, n: 1 }, 'LOR13-31': { nl: 4, n: 4 } } },
    { date: '2026-10-21', prices: { 'LOR10-10': { nl: 1, n: 1 }, 'LOR13-31': { nl: 6, n: 6 } } },
    { date: '2026-10-22', prices: { 'LOR10-10': { nl: 2, n: 2 } } },
  ];
  await page.route('**/data/price-history.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ schema_version: 1, series }) }));
  await page.goto(BASE);
  await page.locator('[data-period="latest"]').click();
  await expect(page.locator('[data-testid="gainers"] [data-mover="LOR10-10"]')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('[data-testid="gainers"] .list-row')).toHaveCount(1);   // Mulan didn't "drop" to nothing
  await expect(page.locator('[data-testid="losers"] .list-row')).toHaveCount(0);
  await expect(page.locator('#app')).toContainText('As altas e quedas vêm do histórico de preços da Liga Lorcana.');
  expect(tcgAsked).toBe(false);
});

test('sources and dates: each source with its own date, and values are estimates', async ({ page }) => {
  await mypOn(page);
  await setup(page);
  await page.goto(BASE);
  const s = page.getByTestId('price-sources');
  await s.locator('summary').click();
  await expect(s).toContainText('TCGplayer (via Lorcast)');
  await expect(s).toContainText('MYP Cards: menor anúncio, lido em');   // only while MYP Cards is on
  await expect(s).toContainText('estimativas');
});

test('with Liga Lorcana prices in the file, the page says both sources and how many cards come from the Liga', async ({ page }) => {
  await setup(page);
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    schema_version: 2, generated_at: new Date().toISOString(), usd_brl: 5.7, liga_date: '2026-11-18',
    liga_prices: { 'LOR10-10': { n: 3, nl: 3, nh: 3 }, 'LOR13-31': { n: 5, nl: 5, nh: 5 } }, ligalorcana_last_valid_at: {},
    prices: { 'LOR10-10': { n: 3, nl: 3, nh: 3 }, 'LOR13-31': { n: 5, nl: 5, nh: 5, f: 8, fl: 8 }, 'LOR10-1': { n: 1, nl: 1 } },
    tcg_prices: { 'LOR10-1': { n: 1, nl: 1 }, 'D23C-3': { n: 300, nl: 300 } } }) }));   // D23C-3: the Liga doesn't have it -> N/A
  await page.goto(BASE);
  await expect(page.locator('#sub')).toContainText('Preços indicativos: Liga Lorcana em 2 cartas; 1 sem preço na Liga aparece como N/A');
  const s = page.getByTestId('price-sources');
  await s.locator('summary').click();
  await expect(s).toContainText('Liga Lorcana: 2 cartas, coletadas até 18 de nov');
  await expect(s).toContainText('usado nas cartas que a Liga Lorcana ainda não cobre');
  await expect(s).not.toContainText('usada só onde o TCGplayer não tem preço');   // no longer true
});

test('by default the prices are TCGplayer only (MYP Cards off)', async ({ page }) => {
  await setup(page);
  await page.goto(BASE);
  const s = page.getByTestId('price-sources');
  await s.locator('summary').click();
  await expect(s).toContainText('TCGplayer (via Lorcast)');
  await expect(s).not.toContainText('MYP');
});
