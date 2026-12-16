// Estoque da loja (/loja/, supabase/partner_stock.sql): a partner store's spreadsheet becomes Inkwell cards.
import { test, expect } from '@playwright/test';
const BASE = new URL('loja/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;
const ME = '00000000-0000-4000-8000-000000000042';

async function signedIn(page, stores) {
  await page.addInitScript((me) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'caique@example.com' } }));
  }, ME);
  const sent = [];
  await page.route('**/rest/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/.*\/rest\/v1\//, '');
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'rpc/my_partner_stores') return json(stores);
    if (path === 'rpc/partner_stock_replace') { const b = route.request().postDataJSON(); sent.push(b); return json(b.p_items.length); }
    return json(path.startsWith('rpc/') ? null : []);
  });
  await page.goto(BASE);
  return sent;
}
const TUZZY = { slug: 'tuzzy', name: 'Tuzzy Cards', site_url: null, card_url: null, active: true, stale_days: 14, updated_at: null, count: 0, managers: ['caique@example.com'] };

test('Loja: set + number, name, Enchanted and foil lines become cards; the rest is listed with the reason', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const sent = await signedIn(page, [TUZZY]);
  await expect(page.getByTestId('store-status')).toContainText('Nenhum estoque enviado ainda');
  await expect(page.getByTestId('store-status')).toContainText('Falta o link da loja');
  await page.getByTestId('paste').fill([
    'Coleção\tNúmero\tNome\tFoil\tQuantidade',
    '1\t18\tRapunzel - Gifted with Healing\tnão\t3',
    '1\t18\tRapunzel - Gifted with Healing\tsim\t1',
    'LOR1\t1\t\t\t2',
    '\t\tHades - King of Olympus\tEnchanted\t1',
    '\t\tRapunzel - Gifted with Healing\t\t2',      // two printings (LOR1, promo): the main set one
    '\t\tCarta Que Não Existe\t\t1',
    '1\t18\tRapunzel - Gifted with Healing\tnão\t0',  // zero: left out, no complaint
  ].join('\n'));
  await page.getByTestId('check').click();
  const st = page.getByTestId('preview-stats');
  await expect(st).toContainText('4cartas reconhecidas');
  await expect(st).toContainText('9cópias');
  await expect(page.getByTestId('bad')).toContainText('Carta Que Não Existe: carta não encontrada no catálogo');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('sent')).toContainText('Estoque atualizado: 4 cartas.');
  const items = [...sent[0].p_items].sort((a, b) => `${a.card_id}|${+a.foil}` < `${b.card_id}|${+b.foil}` ? -1 : 1);
  expect(sent[0].p_store).toBe('tuzzy');
  expect(items).toHaveLength(4);
  expect(items).toEqual(expect.arrayContaining([
    { card_id: 'LOR1-1', foil: false, qty: 2, url: null },
    { card_id: 'LOR1-18', foil: false, qty: 5, url: null },
    { card_id: 'LOR1-18', foil: true, qty: 1, url: null },
    { card_id: 'LOR1-205', foil: false, qty: 1, url: null },
  ]));
  expect(errors).toEqual([]);
});

test('Loja: a CSV with ";" and a Link column; a sheet with no quantity column is refused', async ({ page }) => {
  const sent = await signedIn(page, [TUZZY]);
  await page.getByTestId('paste').fill('Nome;Qtd\nRapunzel - Gifted with Healing;1');
  await page.getByTestId('paste').fill('Coleção;Número;Estoque;Link\n1;18;2;https://tuzzy.example/p/rapunzel\n1;18;1;');
  await page.getByTestId('check').click();
  await page.getByTestId('send').click();
  await expect(page.getByTestId('sent')).toBeVisible();
  expect(sent[0].p_items).toEqual([{ card_id: 'LOR1-18', foil: false, qty: 3, url: 'https://tuzzy.example/p/rapunzel' }]);
  await page.getByTestId('paste').fill('Nome;Preço\nRapunzel - Gifted with Healing;10');
  await page.getByTestId('check').click();
  await expect(page.getByTestId('preview')).toContainText('Não achei a coluna de quantidade');
});

test('Loja: an account that manages no store says so', async ({ page }) => {
  await signedIn(page, []);
  await expect(page.getByTestId('no-store')).toContainText('não gerencia nenhuma loja parceira');
});
