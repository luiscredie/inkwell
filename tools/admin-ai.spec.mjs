// Admin page, Members tab: give or remove the Inkkeeper (AI coach) per member (supabase/ai_coach_access.sql).
import { test, expect } from '@playwright/test';

const me = '11111111-1111-4111-8111-111111111111', anny = '22222222-2222-4222-8222-222222222222', neto = '33333333-3333-4333-8333-333333333333';

test('an admin gives and removes the Inkkeeper from the Members tab', async ({ page, baseURL }) => {
  await page.addInitScript((id) => {
    localStorage.setItem('inkwell-lang', 'pt');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: id, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id, email: 'admin@example.com' } }));
  }, me);
  const ai = {
    [me]: { user_id: me, enabled: true, since: '2026-12-16T03:00:00Z', linked: true },
    [anny]: { user_id: anny, enabled: true, since: '2026-12-18T03:00:00Z', linked: false },
    [neto]: { user_id: neto, enabled: false, since: null, linked: false },
  };
  const calls = [];
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace(/.*\/rest\/v1\//, '');
    const body = req.postData() ? JSON.parse(req.postData()) : {};
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'rpc/admin_users') return json([
      { id: me, display_name: 'Admin', email: 'admin@example.com', is_admin: true, games: 10, created_at: '2026-06-01' },
      { id: anny, display_name: 'Anny', email: 'a@example.com', games: 174, created_at: '2026-07-01' },
      { id: neto, display_name: 'Neto', email: 'n@example.com', games: 0, created_at: '2026-08-01' }]);
    if (path === 'rpc/admin_ai_coach') return json(Object.values(ai));
    if (path === 'rpc/admin_set_ai_coach') {
      calls.push(body);
      ai[body.p_user] = { ...ai[body.p_user], enabled: body.p_enabled, since: body.p_enabled ? '2026-12-18T03:00:00Z' : ai[body.p_user].since };
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    return json([]);
  });
  await page.goto(new URL('admin/', baseURL).href);
  await page.click('[data-tab="users"]');
  const row = (id) => page.locator(`[data-user="${id}"]`);
  await expect(row(anny)).toContainText('Inkkeeper desde');
  await expect(row(anny)).toContainText('ainda não adicionou o Inkkeeper');
  await expect(row(me)).not.toContainText('ainda não adicionou');
  await expect(row(neto).locator('[data-testid="ai-on"]')).toHaveCount(0);

  await row(neto).getByRole('button', { name: 'Liberar o Inkkeeper' }).click();
  await expect(row(neto)).toContainText('Inkkeeper desde');
  await row(anny).getByRole('button', { name: 'Retirar o Inkkeeper' }).click();
  await expect(row(anny).locator('[data-testid="ai-on"]')).toHaveCount(0);
  expect(calls).toEqual([{ p_user: neto, p_enabled: true }, { p_user: anny, p_enabled: false }]);
});
