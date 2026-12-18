// Jogos (/coach/): a player an admin gave the Inkkeeper turns it on and off (adds or removes it as a coach); a player
// without access sees nothing of it (supabase/ai_coach_access.sql, supabase/coach_replays.sql).
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/coach-ai.spec.mjs
import { test, expect } from '@playwright/test';

const ROOT = process.env.INKWELL_URL || 'http://localhost:8080/index.html';
const ME = '11111111-1111-4111-8111-111111111111';
const INK = 'inkkeeper@inkwell.com.br';

async function open(page, { access }) {
  await page.addInitScript((me) => {
    localStorage.setItem('inkwell-lang', 'pt');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'anny@example.com' } }));
  }, ME);
  const links = [], calls = [];
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request(), u = new URL(req.url()), path = u.pathname.replace(/.*\/rest\/v1\//, '');
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'ai_coach_access') return json(access ? [{ enabled: true, since: '2026-12-18T03:00:00Z' }] : []);
    if (path === 'coach_links' && req.method() === 'POST') {
      const [row] = JSON.parse(req.postData()); calls.push(['add', row.coach_email]);
      links.push({ owner_id: ME, owner_email: 'anny@example.com', coach_email: row.coach_email, created_at: '2026-12-18' });
      return route.fulfill({ status: 201, body: '' });
    }
    if (path === 'coach_links' && req.method() === 'DELETE') {
      calls.push(['remove', u.searchParams.get('coach_email')]); links.length = 0;
      return route.fulfill({ status: 204, body: '' });
    }
    if (path === 'coach_links') return json(links);
    if (path === 'rpc/my_profile') return json({ display_name: 'Anny', adult: true });
    return json(path.startsWith('rpc/') ? null : []);
  });
  await page.goto(new URL('coach/', ROOT).href);
  return calls;
}

test('a player given the Inkkeeper turns it on and off', async ({ page }) => {
  const calls = await open(page, { access: true });
  const box = page.locator('[data-testid="aicoach"]');
  await expect(box).toContainText('Você ganhou acesso ao Inkkeeper');
  await expect(box).toContainText('18/12/2026');
  await box.getByRole('button', { name: 'Ativar o Inkkeeper' }).click();
  await expect(box).toContainText('Ativo: o Inkkeeper comenta seus jogos');
  await box.getByRole('button', { name: 'Desativar' }).click();
  await expect(box.getByRole('button', { name: 'Ativar o Inkkeeper' })).toBeVisible();
  expect(calls).toEqual([['add', INK], ['remove', `eq.${INK}`]]);
});

test('a player without access sees no Inkkeeper box', async ({ page }) => {
  await open(page, { access: false });
  await expect(page.locator('[data-testid="setup"]')).toBeVisible();
  await expect(page.locator('[data-testid="aicoach"]')).toHaveCount(0);
});
