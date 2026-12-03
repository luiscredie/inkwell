// Jogos (/coach/) › revisão do jogo › Verificar ameaças de vitória, against a fake Supabase.
// The page loads the simulator's rules engine (site/coach/rules-engine.js) and the catalogue, and marks the turns.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/coach-threat.spec.mjs
import { test, expect } from '@playwright/test';

const ROOT = process.env.INKWELL_URL || 'http://localhost:8080/index.html';
const url = (p) => new URL(p, ROOT).href;
const ME = '11111111-1111-4111-8111-111111111111';
const STITCH = 'LOR1-125', HANS = 'LOR1-78', MAUI = 'LOR1-185', MINNIE = 'LOR1-116';
const play = (by, card_id) => ({ by, type: 'play', card_id });
const quest = (by, card_id, value) => ({ by, type: 'quest', card_id, value });
let seq = 0;
const T = (number, player, actions, p1, p2) => ({ number, player, actions: actions.map((a) => ({ ...a, seq: ++seq })), lore_end: { p1, p2 } });
const turns = (mine, last) => [
  T(1, 'p1', [play('p1', mine)], 0, 0), T(2, 'p2', [play('p2', STITCH)], 0, 9), T(3, 'p1', [], 0, 9),
  T(4, 'p2', [play('p2', HANS), quest('p2', STITCH, 3)], 0, 12), T(5, 'p1', [], 0, 12),
  T(6, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], 0, 15),
  T(7, 'p1', [quest('p1', mine, last)], last, 15), T(8, 'p2', [quest('p2', STITCH, 3), quest('p2', HANS, 3)], last, 21),
];
const game = (id, t, extra = {}) => ({
  format_version: '1.0', game_id: id, source: 'duels.ink', played_at: '2026-11-30T22:00:00Z',
  event: { kind: 'online', name: 'Core Constructed BO1' }, source_ref: { game_id: id },
  players: [{ seat: 'p1', name: 'Luís', is_me: true, went_first: true, deck: { inks: ['Ruby'] } }, { seat: 'p2', name: 'Zé', went_first: false, deck: { inks: ['Ruby'] } }],
  turns: t, result: { winner: 'p2', reason: 'lore', final_lore: t.at(-1).lore_end }, ...extra,
});
const LOGS = {
  maui: game('maui', turns(MAUI, 3)),
  minnie: game('minnie', turns(MINNIE, 1)),
  calm: game('calm', [T(1, 'p1', [play('p1', MAUI)], 0, 0), T(2, 'p2', [play('p2', HANS)], 0, 0), T(3, 'p1', [quest('p1', MAUI, 3)], 3, 0)], { result: { winner: null, reason: 'concede', final_lore: { p1: 3, p2: 0 } } }),
};
const ROWS = Object.values(LOGS).map((l) => ({ user_id: ME, game_id: l.game_id, source: 'duels.ink', played_at: l.played_at, visibility: 'private', created_at: l.played_at,
  summary: { result: 'loss', my_deck: 'Ruby', opp_deck: 'Ruby', my_lore: 3, opp_lore: 21, went_first: true } }));

async function open(page, id) {
  await page.addInitScript((me) => {
    localStorage.setItem('inkwell-lang', 'pt');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'luis@example.com' } }));
  }, ME);
  const writes = [];
  await page.route('**/rest/v1/**', (route) => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname.replace(/.*\/rest\/v1\//, '');
    // the page's own profile upsert on sign-in is not this feature; games and notes must not be written
    if (!['GET', 'HEAD'].includes(req.method()) && /^game_/.test(path)) writes.push(`${req.method()} ${path}`);
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'game_logs') {
      const g = (u.searchParams.get('game_id') || '').replace(/^eq\./, '');
      return json(g ? [{ log: LOGS[g] }] : ROWS);
    }
    if (path === 'rpc/my_profile') return json({ display_name: 'Luís', adult: true });
    return json(path.startsWith('rpc/') ? null : []);
  });
  await page.goto(url(`coach/?game=${id}`));
  await expect(page.locator('#review .head')).toBeVisible();
  return writes;
}

const box = (page, n) => page.locator(`[data-thr-turn="${n}"]`);

test('a threat the cards in play could answer: evidence, decision, the engine line and the verdict; nothing written', async ({ page }) => {
  const writes = await open(page, 'maui');
  await expect(page.getByTestId('threat-summary')).toBeHidden();
  await page.getByTestId('threat-check').click();
  await expect(page.getByTestId('threat-summary')).toContainText('2 turnos com algo para olhar');
  // turn 5: 12 + 6 = 18 → only a hypothetical risk, never judged
  await expect(box(page, 5)).toHaveAttribute('data-verdict', 'depends_on_hidden');
  await expect(box(page, 5)).toContainText('Risco hipotético: faltam 2 de lore');
  const b = box(page, 7);
  await expect(b).toBeVisible();
  await expect(b).toHaveAttribute('data-level', 'demonstrable');
  await expect(b).toHaveAttribute('data-verdict', 'unanswered_with_answer');
  await expect(b).toContainText('Vitória demonstrável do adversário no próximo turno');
  await expect(b.getByTestId('threat-evidence')).toContainText('Adversário com 15 de lore');
  await expect(b.getByTestId('threat-evidence')).toContainText('= 21');
  await expect(b.getByTestId('threat-evidence')).toContainText('Stitch');
  await expect(b.getByTestId('threat-decision')).toContainText('fez quest com Maui');
  await expect(b.getByTestId('threat-lines').locator('li').first()).toContainText('Maui');
  await expect(b.getByTestId('threat-lines')).toContainText('desafia');
  await expect(b.getByTestId('threat-verdict')).toContainText('as cartas em jogo tinham uma');
  await expect(b).toContainText('No turno seguinte o adversário venceu.');
  await expect(box(page, 1)).toBeHidden();
  if (process.env.THREAT_SHOT) await b.screenshot({ path: process.env.THREAT_SHOT });   // evidence for the PR, off in CI
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(writes).toEqual([]);
});

test('no defence on the board is never called a mistake', async ({ page }) => {
  await open(page, 'minnie');
  await page.getByTestId('threat-check').click();
  const b = box(page, 7);
  await expect(b).toHaveAttribute('data-verdict', 'no_answer_found');
  await expect(b.getByTestId('threat-verdict')).toContainText('Nenhuma defesa encontrada entre as ações analisadas');
  await expect(b.getByTestId('threat-lines')).toHaveCount(0);
});

test('a calm game says nothing was found', async ({ page }) => {
  await open(page, 'calm');
  await page.getByTestId('threat-check').click();
  await expect(page.getByTestId('threat-summary')).toContainText('Nenhum turno em que o adversário pudesse chegar a 20');
  await expect(page.locator('.thr:not([hidden])')).toHaveCount(0);
});
