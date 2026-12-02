// Meta Scout and Deck Fit on screen: the Meta page (Most Played Cards) and Decks › Campo.
// Without an authorized source (the situation today) both say the data is unavailable and show no tournament numbers.
// With the SYNTHETIC artefact of tools/meta-scout/synthetic.mjs, served only inside this test and only with
// window.__inkwellAllowSynthetic, the screens render the numbers computed by the contracts (publish.mjs). Accessibility
// with axe. Chromium, and WebKit with an iPhone viewport (PW_WEBKIT=1, project iphone). Fake Supabase; nothing saved.
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildArtifact } from './meta-scout/publish.mjs';
import { syntheticDataset } from './meta-scout/synthetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json');
const { dataset, ids } = syntheticDataset(cards);
const BUILT = buildArtifact(dataset, { cards, legality }, { asOf: '2026-11-30' }).artifact;   // synthetic: true, publishable: false
const SYNTH = { ...BUILT, publishable: true };   // still synthetic: refused unless the test allows it
const SITE = new URL('./', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;
const ME = '11111111-1111-4111-8111-111111111111';
const NAME = new Map((Array.isArray(cards) ? cards : cards.cards).map((c) => [c.card_id, c.name_en]));

async function setup(page, { artifact = null, allow = false, deck = null, coll = null } = {}) {
  const writes = [];
  await page.addInitScript(([me, allow, signed]) => {
    localStorage.setItem('inkwell-lang', 'pt');
    if (allow) window.__inkwellAllowSynthetic = true;
    if (signed) { const exp = Math.floor(Date.now() / 1000) + 3600; localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'luis@example.com' } })); }
  }, [ME, allow, !!deck]);
  await page.route('**/data/meta-scout/meta-scout.json', (route) => (artifact ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(artifact) }) : route.fulfill({ status: 404, body: 'not found' })));
  await page.route('**/rest/v1/**', (route) => {
    const req = route.request(), p = new URL(req.url()).pathname.replace(/.*\/rest\/v1\//, '');
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (req.method() !== 'GET' && !/^rpc\/(my_|shared_|collection_lang_state|last_lang_op)/.test(p)) writes.push(p);
    if (p === 'inkwell_profiles') return json(deck ? [{ profile: 'luiscredie', updated_at: '2026-11-20T10:00:00Z', collection: coll || {}, decks: [deck] }] : []);
    if (p === 'profiles') return json([{ user_id: ME, display_name: 'Luis' }]);
    if (p.startsWith('rpc/')) return json(null);
    return json([]);
  });
  return { writes };
}
async function axe(page) {
  const r = await new AxeBuilder({ page }).include('#page, main').disableRules(['color-contrast']).analyze();   // contrast is the design system's (tokens.css), checked there
  return r.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}
const shot = async (page, name) => { if (process.env.MS_SHOTS) await page.screenshot({ path: path.join(process.env.MS_SHOTS, `${test.info().project.name}-${name}.png`), fullPage: true }); };

// ---------------- Meta (Most Played Cards) ----------------
test('Meta without an authorized source: "unavailable", the three kinds of data, no numbers', async ({ page }) => {
  await setup(page);
  await page.goto(SITE + 'meta/');
  const u = page.getByTestId('ms-unavailable');
  await expect(u).toBeVisible(); await expect(u).toHaveAttribute('data-reason', 'missing');
  await expect(u).toContainText('Dados de torneio ainda indisponíveis');
  await expect(page.getByTestId('ms-kinds').locator('[data-kind]')).toHaveCount(3);
  await expect(page.getByTestId('ms-ranking')).toHaveCount(0);
  await expect(page.getByTestId('ms-trends')).toHaveCount(0);
  expect(await page.locator('#app').innerText()).not.toMatch(/\d+\s?%|\d+ de \d+ listas/);   // no tournament-looking numbers
  await expect(page.locator('a[data-iw="meta"]').first()).toBeAttached();   // in the navigation (side bar, or "Mais" on a phone)
  await expect(page.locator('a[data-iw="meta"][aria-current="page"]').first()).toBeAttached();
  expect(await axe(page)).toEqual([]);
  await shot(page, 'meta-indisponivel');
});

test('Meta refuses synthetic or unauthorized data even when a file exists', async ({ page }) => {
  await setup(page, { artifact: SYNTH });   // synthetic, test flag not set
  await page.goto(SITE + 'meta/');
  await expect(page.getByTestId('ms-unavailable')).toHaveAttribute('data-reason', 'synthetic');
  await expect(page.getByTestId('ms-ranking')).toHaveCount(0);
});
test('Meta refuses a source that is not authorized', async ({ page }) => {
  await setup(page, { artifact: { ...SYNTH, sources: SYNTH.sources.map((s) => ({ ...s, authorization_status: 'pending_approval' })) }, allow: true });
  await page.goto(SITE + 'meta/');
  await expect(page.getByTestId('ms-unavailable')).toHaveAttribute('data-reason', 'unauthorized');
});

test('Meta with (test) data: ranking with denominators, period, inks and archetype filters, insufficient segments, trends', async ({ page }) => {
  await setup(page, { artifact: SYNTH, allow: true });
  await page.goto(SITE + 'meta/?p=15');
  const table = page.getByTestId('ms-ranking');
  await expect(table).toBeVisible();
  await expect(page.getByTestId('ms-evidence')).toContainText('4 eventos'); await expect(page.getByTestId('ms-evidence')).toContainText('43 listas');
  await expect(page.getByTestId('ms-evidence')).toContainText('Organizador sintético (teste)');
  await expect(page.getByTestId('ms-measure')).toContainText('Não mede cartas jogadas');
  await expect(table.locator('caption')).toContainText('todas as listas (43)');
  await expect(table.locator('tbody tr').first().getByTestId('ms-share')).toContainText('de 43 listas');
  await expect(page.locator('#fFmt')).toBeDisabled();
  await shot(page, 'meta-ranking');
  // archetype: the denominator becomes the archetype's lists
  await page.getByTestId('ms-arch').selectOption('amber-steel');
  await expect(page).toHaveURL(/arch=amber-steel/);
  const x = table.locator(`tr[data-card="${ids.AS[15]}"] [data-testid="ms-share"]`);
  await expect(x).toContainText('83%'); await expect(x).toContainText('20 de 24 listas');
  await expect(page.getByTestId('ms-evidence')).toContainText('recorte: 24 listas de 4 eventos');
  // inks: the archetype list narrows; ruby-sapphire has 16 lists
  await page.getByTestId('ms-arch').selectOption('');
  await page.getByTestId('ms-inks').selectOption('ruby-sapphire');
  await expect(page.getByTestId('ms-arch').locator('option')).toHaveCount(2);
  await expect(table.locator('caption')).toContainText('(16)');
  // a segment without enough evidence: no rows, the reason
  await page.getByTestId('ms-inks').selectOption('');
  await page.getByTestId('ms-arch').selectOption('emerald-amethyst');
  await expect(page.getByTestId('ms-insufficient')).toContainText('3/12 listas, 1/3 eventos');
  await expect(page.getByTestId('ms-ranking')).toHaveCount(0);
  await shot(page, 'meta-insuficiente');
  // period
  await page.getByTestId('ms-arch').selectOption('');
  await page.getByTestId('ms-period').selectOption('90');
  await expect(page.getByTestId('ms-evidence')).toContainText('8 eventos'); await expect(page.getByTestId('ms-evidence')).toContainText('67 listas');
  // trends: a direction only for significant changes; the rest labelled descriptive
  const tr = page.getByTestId('ms-trends');
  await expect(tr).toBeVisible();
  for (const r of await tr.getByTestId('ms-trend-sig').all()) await expect(r).toContainText(/mais usada|menos usada/);
  for (const r of await tr.getByTestId('ms-trend-desc').all()) { await expect(r).toContainText('p.p.'); await expect(r).not.toContainText(/mais usada|menos usada/); }
  expect(await axe(page)).toEqual([]);
});

// ---------------- Decks › Campo (Deck Fit) ----------------
const deckOf = (list, over = {}) => ({ id: 'deck-f', name: 'Âmbar Aço teste', format: 'core', colors: ['Amber', 'Steel'], created_at: '2026-11-01', cards: Object.fromEntries(list.map((id) => [id, 4])), ...over });

test('Campo without an authorized source: "unavailable", local analysis offered, no numbers, nothing saved', async ({ page }) => {
  const { writes } = await setup(page, { deck: deckOf([...ids.AS.slice(0, 14), ids.AS[16]]) });
  await page.goto(SITE + 'decks/?deck=deck-f&tab=fit');
  await expect(page.getByRole('tab', { name: 'Campo' })).toHaveAttribute('aria-selected', 'true');
  const u = page.getByTestId('fit-unavailable');
  await expect(u).toBeVisible(); await expect(u).toContainText('Comparação com torneios ainda indisponível');
  await expect(page.getByTestId('fit-kinds')).toContainText('Torneios'); await expect(page.getByTestId('fit-kinds')).toContainText('Seu deck');
  expect(await page.getByTestId('fit-box').innerText()).not.toMatch(/\d+\s?%|\d+ de \d+ listas/);
  await page.getByTestId('fit-local').getByRole('link', { name: 'Análise' }).click();
  await expect(page).toHaveURL(/tab=analysis/);
  expect(writes).toEqual([]);
  await page.goto(SITE + 'decks/?deck=deck-f&tab=fit');
  await expect(page.getByTestId('fit-unavailable')).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await shot(page, 'campo-indisponivel');
});

test('Campo with (test) data: common cards missing, copy gaps, collection, with denominators; the deck is not changed', async ({ page }) => {
  // the deck plays AS[16] instead of AS[15] (in 20 of 24 amber-steel lists) and 2 copies of AS[0]; the collection has 1 AS[15]
  const deck = deckOf([...ids.AS.slice(1, 14), ids.AS[16]], {}); deck.cards[ids.AS[0]] = 2; deck.cards[ids.AS[17]] = 2;
  const { writes } = await setup(page, { artifact: SYNTH, allow: true, deck, coll: { [ids.AS[15]]: { n: 1, f: 0 } } });
  await page.goto(SITE + 'decks/?deck=deck-f&tab=fit');
  await expect(page.getByTestId('fit-evidence')).toContainText('amber-steel');
  await expect(page.getByTestId('fit-evidence')).toContainText('24 listas'); await expect(page.getByTestId('fit-evidence')).toContainText('4 eventos');
  const miss = page.getByTestId('fit-missing').locator(`[data-card="${ids.AS[15]}"]`);
  await expect(miss).toContainText(NAME.get(ids.AS[15]));
  await expect(miss).toContainText('em 83% das listas'); await expect(miss).toContainText('20 de 24 listas');
  await expect(miss).toContainText('você tem 1, faltam 3');
  await expect(page.getByTestId('fit-copies').locator(`[data-card="${ids.AS[0]}"]`)).toContainText('seu deck: 2');
  await expect(page.getByTestId('fit-unusual')).toContainText('não necessariamente ruim');
  await expect(page.getByTestId('fit-acquire')).toContainText('ainda 3 cópias');
  await expect(page.getByTestId('fit-measure')).toContainText('Não mede cartas jogadas');
  await expect(page.getByTestId('fit-box').getByRole('button')).toHaveCount(0);   // nothing here changes the deck
  expect(writes).toEqual([]);
  expect(await axe(page)).toEqual([]);
  await shot(page, 'campo-comparado');
});

test('Campo with (test) data: an archetype without enough evidence, and a deck with other inks', async ({ page }) => {
  const ea = deckOf(ids.EA.slice(0, 15), { id: 'deck-f', colors: ['Emerald', 'Amethyst'] });
  await setup(page, { artifact: SYNTH, allow: true, deck: ea });
  await page.goto(SITE + 'decks/?deck=deck-f&tab=fit');
  await expect(page.getByTestId('fit-insufficient')).toContainText('3/12 listas, 1/3 eventos');
  await expect(page.getByTestId('fit-missing')).toHaveCount(0);
});
