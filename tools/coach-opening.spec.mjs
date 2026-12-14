// Jogos (/coach/) › revisão do jogo › Mão inicial e mulligan, against a fake Supabase.
// The recorded opening (converter 2) is analysed with handlab.js: the page must show the same numbers as Node does here.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/coach-opening.spec.mjs
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = process.env.INKWELL_URL || 'http://localhost:8080/index.html';
const url = (p) => new URL(p, ROOT).href;
const ME = '11111111-1111-4111-8111-111111111111';

// 15 real cards × 4: cost 1–8, inkable and not (site/data/cards.json)
const IDS = ['LOR1-100', 'LOR1-197', 'LOR1-102', 'LOR1-101', 'LOR1-103', 'LOR1-119', 'LOR1-1', 'LOR1-136', 'LOR1-10', 'LOR1-130', 'LOR1-125', 'LOR1-121', 'LOR1-104', 'LOR1-107', 'LOR1-115'];
const LIST = IDS.map((card_id) => ({ card_id, qty: 4 }));
const c = (card_id) => ({ card_id, duels_id: 1 });
const HAND = ['LOR1-100', 'LOR1-197', 'LOR1-121', 'LOR1-107', 'LOR1-1', 'LOR1-103', 'LOR1-130'];
const OPENING = {
  status: 'recorded', hand: HAND.map(c),
  mulligan: { count: 2, returned: [c('LOR1-100'), c('LOR1-130')], drawn: [c('LOR1-102'), c('LOR1-104')] },
  kept: ['LOR1-197', 'LOR1-121', 'LOR1-107', 'LOR1-1', 'LOR1-103'].map(c), final: ['LOR1-197', 'LOR1-121', 'LOR1-107', 'LOR1-1', 'LOR1-103', 'LOR1-102', 'LOR1-104'].map(c),
};
const game = (id, opening, extra = {}) => ({
  format_version: '1.0', game_id: id, source: 'duels.ink', played_at: '2026-11-30T22:00:00Z',
  event: { kind: 'online', name: 'Core Constructed BO1' }, source_ref: { game_id: id },
  players: [{ seat: 'p1', name: 'Luís', is_me: true, went_first: false, deck: { inks: ['Amber', 'Emerald'], list: LIST }, ...(opening ? { opening } : {}), ...extra },
    { seat: 'p2', name: 'Zé', went_first: true, deck: { inks: ['Ruby'] }, opening: { status: 'recorded', hand: [] } }],
  turns: [{ number: 1, player: 'p2', lore_end: { p1: 0, p2: 1 }, actions: [] }, { number: 2, player: 'p1', lore_end: { p1: 2, p2: 1 }, actions: [] }],
  result: { winner: 'p1', reason: 'lore', final_lore: { p1: 20, p2: 11 } },
});
const LOGS = {
  ok: game('ok', OPENING),
  unk: game('unk', { ...OPENING, mulligan: null, kept: null, final: null, mulligan_unknown: 'no_event' }),
  old: game('old', null),
};
const ROWS = Object.values(LOGS).map((l) => ({ user_id: ME, game_id: l.game_id, source: 'duels.ink', played_at: l.played_at, visibility: 'private', created_at: l.played_at,
  summary: { result: 'win', my_deck: 'Amber/Emerald', opp_deck: 'Ruby', my_lore: 20, opp_lore: 11, went_first: false } }));

// the numbers, computed in Node from the same files the page loads
function expected() {
  const ctx = { window: {} }; vm.createContext(ctx);
  for (const f of ['handlab.js', 'openingreview.js']) vm.runInContext(fs.readFileSync(new URL(`../src/site/${f}`, import.meta.url), 'utf8'), ctx);
  const cards = JSON.parse(fs.readFileSync(new URL('../site/data/cards.json', import.meta.url), 'utf8').replace(/^﻿/, '')).cards;
  const by = new Map(cards.map((x) => [x.card_id, x]));
  const info = (id) => ({ known: true, cost: by.get(id).ink_cost, inkable: !!by.get(id).inkable });
  const r = ctx.window.INKWELL_OPENING.fromLog(LOGS.ok);
  return ctx.window.INKWELL_HANDLAB.analyze(r.state, info, r.order);
}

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

test('the recorded mulligan shows the same chances as Test a hand, and writes nothing', async ({ page }) => {
  const a = expected(), pc = (p) => `${Math.round(p * 100)}%`;
  const writes = await open(page, 'ok');
  const box = page.getByTestId('opening');
  await expect(box).toHaveAttribute('data-status', 'ok');
  await box.locator('summary').click();
  await expect(box.locator('summary')).toHaveText('Mão inicial e mulligan');
  for (const k of ['ink', 'early', 'three']) {
    const cells = box.locator(`[data-testid="opening-probs"] tr[data-p="${k}"] td`);
    await expect(cells).toHaveText([pc(a.probs.keep[k]), pc(a.probs.expect[k]), pc(a.probs.final[k])]);
  }
  await expect(page.getByTestId('opening-lead')).toContainText(pc(a.probs.keep.ink));
  // the returned cards are marked, the new ones too
  await expect(box.locator('.ohand').first().locator('li.ret')).toHaveCount(2);
  await expect(box.locator('.ohand').nth(1).locator('li.new')).toHaveCount(2);
  // points to consider name the cards
  const notes = page.getByTestId('opening-notes');
  await expect(notes).toContainText('Vicious Betrayal');
  await expect(notes).toContainText('Rapunzel');
  await expect(box).toContainText('Segundo jogador: você compra no turno 1.');
  await expect(box).toContainText('não de vencer');
  // fits a phone: no sideways scroll
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(writes).toEqual([]);
});

test('an unknown mulligan says so, with no numbers', async ({ page }) => {
  await open(page, 'unk');
  const box = page.getByTestId('opening');
  await expect(box).toHaveAttribute('data-status', 'mulligan_unknown');
  await box.locator('summary').click();
  await expect(page.getByTestId('opening-why')).toContainText('não foi registrado');
  await expect(box.locator('[data-testid="opening-probs"]')).toHaveCount(0);
  await expect(box.locator('.ohand li')).toHaveCount(7);
});

test('a game without an opening shows nothing new', async ({ page }) => {
  await open(page, 'old');
  await expect(page.getByTestId('opening')).toHaveCount(0);
});
