// Decks page (/decks/) against a fake Supabase.
//   (cd site && python3 -m http.server 8080) &
//   INKWELL_URL=http://localhost:8080/index.html npx playwright test tools/decks.spec.mjs
import { test, expect } from '@playwright/test';

const BASE = new URL('decks/', process.env.INKWELL_URL || 'http://localhost:8080/index.html').href;
const ME = '11111111-1111-4111-8111-111111111111';
const FRIEND = '22222222-2222-4222-8222-222222222222';
const SELLER = '33333333-3333-4333-8333-333333333333';
const IDS = ['LOR10-1', 'LOR10-10', 'LOR10-11', 'LOR10-12', 'LOR10-13', 'LOR10-14', 'LOR10-15', 'LOR10-16',
  'LOR10-17', 'LOR10-18', 'LOR10-2', 'LOR10-21', 'LOR10-22', 'LOR10-23', 'LOR10-26'];

function fixtures() {
  const cards = Object.fromEntries(IDS.map((id) => [id, 4]));
  const collection = Object.fromEntries(IDS.map((id) => [id, { n: id === 'LOR10-1' ? 2 : 4, f: 0 }]));
  return {
    profiles: [{ profile: 'luiscredie', updated_at: '2026-10-20T10:00:00Z', collection,
      decks: [{ id: 'deck-a', name: 'Amber Test', format: 'core', colors: ['Amber'], cards, created_at: '2026-10-01', targetCopies: 1 }] }],
    listings: [
      { id: 'l1', user_id: FRIEND, kind: 'lend', card_id: 'LOR10-1', qty: 1, foil: false, price_brl: null },
      { id: 'l2', user_id: SELLER, kind: 'sell', card_id: 'LOR10-1', qty: 2, foil: false, price_brl: 12.5 },
    ],
    friendships: [{ requester: ME, addressee: FRIEND, status: 'accepted' }],
    names: [{ user_id: FRIEND, display_name: 'Ana Souza' }, { user_id: SELLER, display_name: 'Bruno Lima' }],
    games: [{ game_id: 'duels-1', played_at: '2026-10-19T20:00:00Z',
      summary: { result: 'win', my_lore: 20, opp_lore: 14, opp_inks: 'Ruby/Sapphire', went_first: true },
      players: [{ is_me: true, deck: { list: IDS.map((card_id) => ({ card_id, qty: 4 })) } }, { is_me: false }] }],
  };
}

async function setup(page, { signedIn = true, extraDecks = [], marks = [], coll = null } = {}) {
  const db = fixtures();
  db.profiles[0].decks.push(...extraDecks);
  if (coll) db.profiles[0].collection = coll;
  const calls = [];
  await page.addInitScript(([signed, me]) => {
    localStorage.setItem('inkwell-lang', 'pt');
    if (signed) {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me, email: 'luis@example.com' } }));
    } else localStorage.removeItem('inkwell-counter-auth');
  }, [signedIn, ME]);
  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace(/.*\/rest\/v1\//, '');
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    calls.push({ method: req.method(), path, body });
    const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (path === 'inkwell_profiles') return json(db.profiles);
    if (path === 'listings' && req.method() === 'POST') return json(body.map((r, i) => ({ id: 'new' + i, ...r })));
    if (path === 'listings') return json(db.listings);
    if (path === 'friendships') return json(db.friendships);
    if (path === 'profiles') return json(url.search.includes(ME) ? [{ user_id: ME, display_name: 'Luis' }] : db.names);
    if (path === 'game_logs') return json(db.games);
    if (path === 'rpc/save_deck') return json({ ...body.p_deck, updated_at: '2026-10-21T10:00:00Z' });
    if (path === 'rpc/delete_deck') return route.fulfill({ status: 204, body: '' });
    if (path === 'rpc/my_duels_sync') return json(null);
    if (path === 'rpc/my_event_marks') return json(marks);
    return json([]);
  });
  return calls;
}
const saves = (calls) => calls.filter((c) => c.path === 'rpc/save_deck');

test('signed out: the page offers the one sign-in', async ({ page }) => {
  await setup(page, { signedIn: false });
  await page.goto(BASE);
  await expect(page.getByRole('button', { name: 'Entrar' }).last()).toBeVisible();
  await expect(page.locator('.appbar a[data-iw="decks"]')).toHaveAttribute('aria-current', 'page');
});

test('list shows readiness, games and what is missing', async ({ page }) => {
  await setup(page);
  await page.goto(BASE);
  const row = page.locator('[data-deck="deck-a"]');
  await expect(row).toContainText('Amber Test');
  await expect(row).toContainText('60/60 cartas');
  await expect(row).toContainText('97% na coleção');
  await expect(row).toContainText('1 jogo');
  await expect(row).toContainText('100%');
  await expect(row).toContainText('faltam');
  await expect(row.locator('.trail .tag')).toContainText(/^faltam 2 cartas · R\$/);
  await expect(page.locator('#sub')).toContainText('1 deck');
});

test('deck detail: list, analysis, missing with friends and board, games', async ({ page }) => {
  await setup(page);
  await page.goto(BASE + '?deck=deck-a');
  await expect(page.locator('h1')).toHaveText('Amber Test');
  await expect(page.locator('[data-testid="deck-stats"]')).toContainText('60/60');
  await expect(page.locator('.dl-row').first()).toBeVisible();
  await expect(page.locator('.dl-row', { hasText: 'Baloo' })).toContainText('falta 2');
  const img = page.locator('.dl-row', { hasText: 'Baloo' }).locator('.thumb img');   // each card in the list shows its picture
  await expect(img).toHaveAttribute('src', /lorcana-card-images\//);
  expect(await page.locator('.dl-row .thumb').first().evaluate((e) => e.getBoundingClientRect().width)).toBeLessThan(40);

  await page.getByRole('tab', { name: 'Análise' }).click();
  await expect(page).toHaveURL(/tab=analysis/);
  await expect(page.locator('[data-testid="curve"] .bars > div')).toHaveCount(8);
  await expect(page.locator('[data-testid="inkable"]')).toContainText('de 60');
  await expect(page.locator('[data-testid="health"]')).toContainText('Todas as cartas valem no formato Core.');

  await page.getByRole('tab', { name: /Faltando/ }).click();
  await expect(page.locator('[data-testid="missing-summary"]')).toContainText('2 cartas faltando');
  // Pacote 2 + Conselho: copies actually offered — Ana lends 1 of the 2, Bruno sells the other on the board, nothing to buy
  await expect(page.getByTestId('plan-lend')).toContainText('Até 1 emprestada por amigo');
  await expect(page.getByTestId('plan-board')).toContainText('Até 1 no Mural');
  await expect(page.getByTestId('plan-buy')).toHaveCount(0);
  const miss = page.locator('[data-miss="LOR10-1"]');
  await expect(miss).toContainText('Ana Souza empresta');
  await expect(miss).toContainText('Bruno Lima vende no Mural');
  await expect(miss.getByRole('link', { name: 'Pedir emprestado' })).toHaveAttribute('href', /trades\/\?tab=board&q=Baloo/);
  // buying is always offered, after friends and the board: Liga Lorcana (Brazil) and TCGplayer, in a new tab
  const buy = miss.getByTestId('buy-links');
  await expect(buy).toContainText('Comprar');
  await expect(buy.getByTestId('buy-liga')).toHaveAttribute('href', /^https:\/\/www\.ligalorcana\.com\.br\/\?view=cards%2Fcard&card=Baloo/);
  await expect(buy.getByTestId('buy-tcg')).toHaveAttribute('href', /^https:\/\/www\.tcgplayer\.com\/search\/lorcana\/product\?.*q=Baloo/);
  await expect(buy.getByTestId('buy-liga')).toHaveAttribute('target', '_blank');
  await expect(buy.getByTestId('buy-liga')).toHaveAttribute('rel', /noopener/);
  expect(await page.locator('[data-testid="buy-links"]').count()).toBe(await page.locator('[data-miss]').count());   // one per missing card

  await page.getByRole('tab', { name: 'Jogos' }).click();
  await expect(page.locator('[data-testid="games-stats"]')).toContainText('100%');
  const g = page.locator('.game-row').first();
  await expect(g).toContainText('vs Ruby/Sapphire');
  await expect(g).toContainText('20–14');
  await expect(g).toHaveAttribute('href', /coach\/\?player=.*&game=duels-1/);

  await page.locator('#back').click();
  await expect(page.locator('[data-deck="deck-a"]')).toBeVisible();
});

test('edit list: change a quantity, block an illegal add, undo', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(BASE + '?deck=deck-a');
  await page.getByRole('button', { name: 'Editar lista' }).click();
  await page.getByTestId('bld-deck').getByRole('button', { name: 'Tirar uma · Gurgi' }).click();
  await expect.poll(() => saves(calls).length).toBe(1);
  expect(saves(calls)[0].body.p_deck.cards['LOR10-10']).toBe(3);
  await expect(page.locator('[data-testid="deck-stats"]')).toContainText('59/60');
  // a card out of Core shows only with "Legais no Core" off, with the reason and no +
  await page.locator('#addQ').fill('ariel on human legs');
  await expect(page.getByTestId('bgrid-empty')).toBeVisible();
  await page.locator('[data-blegal]').click();
  await expect(page.getByTestId('bgrid')).toContainText('Fora do Core');
  await page.locator('[data-blegal]').click();
  await page.locator('#addQ').fill('gurgi');
  await page.getByTestId('bgrid').getByRole('button', { name: 'Pôr uma · Gurgi' }).click();
  await expect.poll(() => saves(calls).length).toBe(2);
  expect(saves(calls)[1].body.p_deck.cards['LOR10-10']).toBe(4);
  await page.locator('#undo').click();
  await expect.poll(() => saves(calls).length).toBe(3);
  expect(saves(calls)[2].body.p_deck.cards['LOR10-10']).toBe(3);
});

test('new deck and import', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(BASE);
  await page.locator('#new').click();
  await page.locator('#fName').fill('Meu deck novo');
  await page.locator('[data-ink-pick="Ruby"]').click();
  await page.locator('#fSave').click();
  await expect.poll(() => saves(calls).length).toBe(1);
  expect(saves(calls)[0].body.p_deck).toMatchObject({ name: 'Meu deck novo', format: 'core', colors: ['Ruby'] });
  await expect(page).toHaveURL(/deck=deck-/);
  await expect(page.locator('#addQ')).toBeVisible();

  await page.locator('#back').click();
  await page.locator('#import').click();
  await page.locator('#iName').fill('Colado');
  await page.locator('#iText').fill('4 Gurgi - Apple Lover\n2x Baloo - Friend and Guardian\n3 Not A Real Card');
  await expect(page.locator('#iInfo')).toContainText('6 cartas reconhecidas');
  await expect(page.locator('#iInfo')).toContainText('Not A Real Card');
  await page.locator('#iSave').click();
  await expect.poll(() => saves(calls).length).toBe(2);
  expect(saves(calls)[1].body.p_deck).toMatchObject({ name: 'Colado', cards: { 'LOR10-10': 4, 'LOR10-1': 2 }, colors: ['Amber'] });
  await expect(page.locator('h1')).toHaveText('Colado');
});

// Missão 2027, etapa 6: getting a deck ready for an event marked "Vou" in Eventos (no new table: the choice stays on the device)
test('tournament: Eventos › "Preparar meu deck" picks the deck, and the deck shows a checklist from real data', async ({ page }) => {
  const start = new Date(Date.now() + 5 * 86400e3).toISOString();
  await setup(page, { marks: [{ rph_id: 77, status: 'going', registered: true, paid: false, snap: { name: 'Liga de Sábado', start, store: 'Loja Exemplo', format: 'Core Constructed' } }] });
  await page.goto(BASE + '?evento=77');
  const pick = page.getByTestId('prep-pick');
  await expect(pick).toContainText('Preparação para Liga de Sábado');
  await expect(pick).toContainText('Loja Exemplo');
  await expect(pick).toContainText('A escolha fica salva só neste aparelho.');
  await pick.locator('[data-prep-deck="deck-a"]').click();
  await expect(page).toHaveURL(/deck=deck-a/);
  const prep = page.getByTestId('event-prep');
  await expect(prep).toContainText('Campeonato: Liga de Sábado');
  await expect(prep.getByTestId('prep-registered')).toHaveAttribute('data-ok', 'true');
  await expect(prep.getByTestId('prep-registered')).toHaveText('Inscrição: marcada por você em Eventos');   // what the player marked, not the Play Hub
  await expect(prep.getByTestId('prep-paid')).toHaveAttribute('data-ok', 'false');
  await expect(prep.getByTestId('prep-paid')).toContainText('Pagamento: ainda não marcado por você');
  await expect(prep.getByTestId('prep-note')).toHaveText('Inscrição e pagamento são o que você marcou em Eventos, não uma confirmação do Play Hub. A escolha do deck fica salva só neste aparelho.');
  // format: the deck's own check, never "legal in the event"
  await expect(prep.getByTestId('prep-legal')).toContainText('É o mesmo formato do evento (Core Constructed); o Inkwell não confere regras próprias do evento.');
  await expect(prep.getByTestId('prep-legal')).not.toContainText('legal no evento');
  await expect(prep.getByTestId('prep-missing')).toContainText('Faltam 2 cartas.');                 // the official count (LOR10-1: 2 of 4)
  await expect(prep.getByTestId('prep-practice')).toContainText('Nenhum jogo com o deck nos últimos 14 dias.');   // the only game is from October
  await expect(prep.getByTestId('prep-review')).toBeVisible();
  await prep.getByTestId('prep-missing').getByRole('button', { name: 'Ver o que falta' }).click();
  await expect(page).toHaveURL(/tab=missing/);
  await expect(page.getByTestId('event-prep')).toBeVisible();                                        // stays on every tab of the deck
  await page.getByRole('button', { name: 'Não usar neste evento' }).click();
  await expect(page.getByTestId('event-prep')).toHaveCount(0);
});

test('tournament: a direct link to a past event, a "Talvez" one or one not marked shows no deck choice', async ({ page }) => {
  const past = new Date(Date.now() - 3 * 86400e3).toISOString(), soon = new Date(Date.now() + 2 * 86400e3).toISOString();
  await setup(page, { marks: [{ rph_id: 1, status: 'going', snap: { name: 'Passado', start: past } }, { rph_id: 2, status: 'maybe', snap: { name: 'Talvez', start: soon } }] });
  for (const id of ['1', '2', '999']) {
    await page.goto(BASE + '?evento=' + id);
    await expect(page.getByTestId('prep-unavailable')).toHaveText('A preparação vale para eventos que ainda não terminaram e que você marcou como “Vou” em Eventos.');
    await expect(page.getByTestId('prep-pick')).toHaveCount(0);
  }
});

test('tournament: same rule as Eventos — started 1 h ago and not over counts; ended (its end time passed) or 6 h after a start with no end does not', async ({ page }) => {
  const h = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  await setup(page, { marks: [
    { rph_id: 11, status: 'going', snap: { name: 'Começou há 1 h', start: h(-1) } },                    // no end: over at start + 6 h
    { rph_id: 12, status: 'going', snap: { name: 'Já terminou', start: h(-2), end: h(-0.5) } },          // its end passed
    { rph_id: 13, status: 'going', snap: { name: 'Começou há 7 h', start: h(-7) } },
    { rph_id: 14, status: 'going', snap: { name: 'Dia inteiro', start: h(-7), end: h(3) } }] });      // long event, still on
  for (const [id, ok] of [['11', true], ['12', false], ['13', false], ['14', true]]) {
    await page.goto(BASE + '?evento=' + id);
    await expect(page.getByTestId(ok ? 'prep-pick' : 'prep-unavailable')).toBeVisible();
    await expect(page.getByTestId(ok ? 'prep-unavailable' : 'prep-pick')).toHaveCount(0);
  }
});

test('tournament format: a limited event says the list doesn\'t apply; another constructed format flags the deck; no format says what was checked', async ({ page }) => {
  const soon = new Date(Date.now() + 2 * 86400e3).toISOString();
  await page.addInitScript((me) => { for (const k of [5, 6, 7]) localStorage.setItem(`inkwell-event-deck:${me}:${k}`, 'deck-a'); }, ME);
  for (const [id, format, want, ok] of [[5, 'Sealed', 'Evento Sealed: o deck é montado no próprio evento, então esta lista não se aplica.', 'null'],
    [6, 'Infinity Constructed', 'O evento é Infinity Constructed; este deck está como Core. Confira o formato do deck.', 'false'],
    [7, undefined, 'Conferido só pelo formato do deck; o evento não informa o formato.', null]]) {
    await setup(page, { marks: [{ rph_id: id, status: 'going', snap: { name: 'Evento ' + id, start: soon, ...(format ? { format } : {}) } }] });
    await page.goto(BASE + '?deck=deck-a');
    const legal = page.getByTestId('prep-legal');
    await expect(legal).toContainText(want);
    if (ok) await expect(legal).toHaveAttribute('data-ok', ok);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('tournament: a past event or one only marked "Talvez" shows no checklist', async ({ page }) => {
  const past = new Date(Date.now() - 3 * 86400e3).toISOString(), soon = new Date(Date.now() + 2 * 86400e3).toISOString();
  await page.addInitScript((me) => { localStorage.setItem(`inkwell-event-deck:${me}:1`, 'deck-a'); localStorage.setItem(`inkwell-event-deck:${me}:2`, 'deck-a'); }, ME);
  await setup(page, { marks: [{ rph_id: 1, status: 'going', snap: { name: 'Passado', start: past } }, { rph_id: 2, status: 'maybe', snap: { name: 'Talvez', start: soon } }] });
  await page.goto(BASE + '?deck=deck-a');
  await expect(page.locator('h1')).toHaveText('Amber Test');
  await expect(page.getByTestId('event-prep')).toHaveCount(0);
});

// Missão 2027, etapa 2: Deck ↔ Coleção
test('an imported deck is compared with the collection at once: the notice says how many are missing and opens Faltando', async ({ page }) => {
  await setup(page, { coll: { 'LOR10-10': { n: 1, f: 0 } } });
  await page.goto(BASE);
  await page.locator('#import').click();
  await page.locator('#iName').fill('Colado');
  await page.locator('#iText').fill('4 Gurgi - Apple Lover\n2x Baloo - Friend and Guardian');
  await page.locator('#iSave').click();
  await expect(page.locator('h1')).toHaveText('Colado');
  await expect(page.locator('#toast')).toContainText('Deck importado: faltam 5 cartas na sua coleção.');
  await page.getByTestId('toast-action').click();
  await expect(page).toHaveURL(/tab=missing/);
  await expect(page.getByTestId('missing-summary')).toBeVisible();
  await expect(page.getByTestId('miss-empty-coll')).toHaveCount(0);
});

test('Faltando with an empty collection says why everything is missing, and offers both ways out', async ({ page }) => {
  await setup(page, { coll: {} });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  const box = page.getByTestId('miss-empty-coll');
  await expect(box).toContainText('Sua coleção ainda está vazia, então todas as cartas aparecem como faltando.');
  await expect(box.getByTestId('miss-add-cards')).toHaveAttribute('href', '../colecao/');
  await box.getByTestId('miss-have-deck').click();
  await expect(page.getByTestId('dtc-missing')).toBeVisible();          // the existing "Adicionar deck à coleção" sheet
});

test('a complete deck offers to play a game or see its games — nothing social', async ({ page }) => {
  await setup(page, { coll: Object.fromEntries(IDS.map((id) => [id, { n: 4, f: 0 }])) });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.locator('#tabBody')).toContainText('Você tem todas as cartas deste deck.');
  await expect(page.getByTestId('complete-play')).toHaveAttribute('href', '../counter/?new');
  await page.getByTestId('complete-games').click();
  await expect(page).toHaveURL(/tab=games/);
});

test('delete asks for a second tap', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(BASE + '?deck=deck-a');
  await page.locator('#more').click();
  await page.locator('#mDelete').click();
  await expect(page.locator('#mDelete')).toContainText('Toque de novo');
  expect(calls.some((c) => c.path === 'rpc/delete_deck')).toBe(false);
  await page.locator('#mDelete').click();
  await expect.poll(() => calls.filter((c) => c.path === 'rpc/delete_deck').length).toBe(1);
  await expect(page.locator('.empty')).toContainText('Nenhum deck ainda');
});

test('advisor: shared cards, buying plan, priority and copies', async ({ page }) => {
  const twin = { id: 'deck-b', name: 'Twin', format: 'core', colors: ['Amber'], cards: Object.fromEntries(IDS.slice(1).map((id) => [id, 4])), created_at: '2026-10-02' };
  const calls = await setup(page, { extraDecks: [twin] });
  await page.goto(BASE);
  await expect(page.locator('[data-testid="plan-notice"]')).toContainText('1 das 2');
  await page.locator('#planNotice').click();
  await expect(page).toHaveURL(/view=plan/);
  await expect(page.locator('[data-testid="plan-stats"]')).toContainText('1/2');
  await expect(page.locator('[data-testid="buy-list"]')).toContainText('Gurgi');
  await expect(page.locator('[data-testid="conflicts"]')).toContainText('você tem 4 · os decks pedem 8');
  // each card names its printing (set code and number)
  await expect(page.locator('[data-testid="next-best"]')).toContainText(/\d+× .+ \(LOR10-\d+\)/);
  await expect(page.locator('[data-testid="buy-list"] .meta').first()).toContainText(/^LOR10-\d+ · /);
  await expect(page.locator('[data-testid="conflicts"] .meta').first()).toContainText(/^LOR10-\d+ · /);
  await page.locator('[data-prio="deck-a"]').click();
  await expect(page.locator('[data-prio="deck-a"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => saves(calls).length).toBe(1);
  expect(saves(calls)[0].body.p_deck).toEqual({ id: 'deck-a', name: 'Amber Test', targetCopies: 1, portfolioPriority: 1 });

  await page.goto(BASE + '?deck=deck-b&tab=plan');
  await expect(page.locator('[data-testid="plan-status"]')).toContainText('Montável junto com os outros');
  await expect(page.locator('[data-testid="plan-shared"]')).toContainText('Amber Test');
  await page.getByRole('button', { name: 'Pôr uma cópia' }).click();
  await expect(page.locator('[data-testid="target"]')).toHaveText('2');
  await expect.poll(() => saves(calls).length).toBe(2);
  expect(saves(calls)[1].body.p_deck).toMatchObject({ id: 'deck-b', targetCopies: 2 });
});

test('a list under 60 says how many cards it is short, not that cards are missing', async ({ page }) => {
  const cards = Object.fromEntries(IDS.map((id) => [id, 4])); cards['LOR10-26'] = 3;   // 59 cards
  await setup(page, { extraDecks: [{ id: 'deck-59', name: 'Short List', format: 'core', colors: ['Amber'], cards, created_at: '2026-10-02' }] });
  await page.goto(BASE);
  const row = page.locator('[data-deck="deck-59"]');
  await expect(row).toContainText('59/60');
  await expect(row.locator('.tag.warn')).toHaveText('lista: falta 1 carta');
  await expect(row).toContainText('faltam 2 na coleção');   // LOR10-1: 4 in the list, 2 in the collection
});

test('meta: automatic from the newest set, chosen on the deck page, filter on the list', async ({ page }) => {
  const s13 = { 'LOR13-12': 4, 'LOR13-8': 4, 'LOR10-1': 4 };   // newest set: 13
  const calls = await setup(page, { extraDecks: [{ id: 'deck-13', name: 'Set 13 Deck', format: 'core', colors: ['Amber'], cards: s13, created_at: '2026-10-03' }] });
  await page.goto(BASE);
  await expect(page.locator('[data-deck="deck-a"]')).toContainText('Set 10');
  await expect(page.locator('[data-deck="deck-a"] [data-testid="meta-tag"]')).toHaveText('(Set 10)');
  await expect(page.locator('[data-deck="deck-a"] [data-testid="meta-tag"]')).toHaveCSS('background-color', 'rgb(40, 84, 106)');   // #28546A
  await expect(page.locator('[data-deck="deck-13"] [data-testid="meta-tag"]')).toHaveCSS('color', 'rgb(28, 20, 4)');   // light green: dark text
  await expect(page.locator('[data-deck="deck-13"]')).toContainText('Set 13');
  await page.locator('#metaF').selectOption('LOR13');
  await expect(page.locator('[data-deck]')).toHaveCount(1);
  await expect(page.locator('[data-deck="deck-13"]')).toBeVisible();
  await page.locator('#metaF').selectOption('all');
  // choose Set 14 for the Amber deck on its page
  await page.locator('[data-deck="deck-a"]').click();
  await expect(page.locator('#metaSel')).toHaveValue('');
  await expect(page.locator('#metaSel option').first()).toHaveText('Automático (Set 10)');
  await page.locator('#metaSel').selectOption('LOR14');
  await expect.poll(() => saves(calls).map((c) => c.body.p_deck)).toContainEqual({ id: 'deck-a', name: 'Amber Test', meta: 'LOR14' });
  await page.goto(BASE);
  await expect(page.locator('[data-deck="deck-a"]')).toContainText('Set 14');   // kept on this device too
});

test('import a list into an existing deck: replaces the cards, Desfazer brings them back', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(BASE + '?deck=deck-a');
  await page.locator('#more').click();
  await page.locator('#mImport').click();
  await expect(page.locator('[data-testid="import-replaces"]')).toContainText('Amber Test');
  await page.locator('#iText').fill('4 Gurgi - Apple Lover\n4 Pocahontas - Guiding the Tribe');
  await page.locator('#iSave').click();
  await expect.poll(() => saves(calls).at(-1)?.body.p_deck.cards).toEqual({ 'LOR10-10': 4, 'LOR13-12': 4 });
  await expect(page.locator('[data-testid="deck-stats"]')).toContainText('8');
  await page.locator('#toast #undo').click();
  await expect.poll(() => Object.keys(saves(calls).at(-1)?.body.p_deck.cards || {}).length).toBe(15);
});

test('import recognises names with special dashes and apostrophes in the catalog', async ({ page }) => {
  await setup(page);
  await page.goto(BASE);
  await page.locator('#import').click();
  await page.locator('#iText').fill(["4 Mrs. Incredible - Super Stretchy", "2 Jack-Jack Parr - Incredible Potential", "1 Ariel's Grotto - A Secret Place",
    "1 I Find 'Em, I Flatten 'Em", "2 Daisy Duck - Trendy Traveler", "1 Wind-Up Frog - Sid's Toy"].join("\n"));
  await expect(page.locator('#iInfo')).toHaveText('11 cartas reconhecidas');
});

// ---------- trying a list without an account ----------
const LIST = '4 Elsa - Snow Queen\n4 Stitch - Rock Star\n2 Elza Snow Quen';
async function publicSetup(page, prices, br) {
  const calls = await setup(page, { signedIn: false });
  if (prices) await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(prices) }));
  if (br) await page.addInitScript(() => { window.INKWELL_PRICES_BR = true; });   // MYP Cards is off by default (cloud.js)
  if (prices || br) await page.route('**/data/prices-br.json', (r) => (br ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(br) }) : r.fulfill({ status: 404, body: '' })));
  return calls;
}

test('signed out: paste a list and see the cards, the rules used and the price', async ({ page }) => {
  const calls = await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-text').fill(LIST);
  await expect(page.getByTestId('public-summary')).toContainText('8/60');
  await expect(page.getByTestId('public-legal')).toContainText('ainda não é legal');
  await expect(page.getByTestId('public-rules')).toContainText('Validado no formato Core: sets 9, 10, 11, 12, 13, 14');
  await expect(page.getByTestId('public-issues')).toContainText('faltam 52 cartas');
  await expect(page.getByTestId('public-list').locator('.pd-row')).toHaveCount(2);
  await expect(page.getByTestId('public-prices')).toContainText('Liga Lorcana');   // the prices are the Liga's (15/12/2026)
  await page.getByRole('button', { name: 'Infinity' }).click();
  await expect(page.getByTestId('public-rules')).toContainText('Infinity: todos os sets');
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);   // nothing is saved without an account
});

test('signed out: Coconut asks for the leader, allows 3 inks, 1 copy of each and 4 of the leader\'s card', async ({ page }) => {
  await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-text').fill('4 Stitch - Rock Star\n2 Bend to My Will\n1 Moana - Curious Explorer\n2 Scar - Finally King');
  await page.getByRole('button', { name: 'Coconut' }).click();
  const issues = page.getByTestId('public-issues');
  await expect(page.getByTestId('public-rules')).toContainText('até 3 tintas, 1 cópia de cada carta');
  await expect(issues).toContainText('Escolha o Coconut do deck.');
  await expect(issues).toContainText('Stitch: 4 cópias (máximo 1');
  await page.getByTestId('coco-select').selectOption('stitch-rock-star');
  await expect(page.getByTestId('coco-card')).toContainText('Lilo or Stitch');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);   // the picture never widens the page
  await expect(issues).not.toContainText('Escolha o Coconut');
  await expect(issues).not.toContainText('Stitch: 4');
  await expect(issues).toContainText('Scar: 2 cópias (máximo 1');
  await expect(issues).toContainText('Bend to My Will está banida no formato Coconut');
  await expect(issues).toContainText('4 tintas (máximo 3)');
  await page.getByTestId('coco-select').selectOption('winnie-the-pooh-hunny-wizard');
  await expect(issues).toContainText('O deck precisa ter a tinta do Coconut: Ametista');
  await page.reload();   // the choice stays with the list
  await expect(page.getByTestId('coco-select')).toHaveValue('winnie-the-pooh-hunny-wizard');
});

test('Coconut: a new deck keeps its leader and inks; back to Core clears the leader; Core and Infinity decks never send one', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Novo deck' }).click();
  await page.locator('#fName').fill('Coco');
  await page.locator('[data-ff="coconut"]').click();
  await page.locator('#fLeader').selectOption('belle-and-beast-certain-as-the-sun');
  await page.locator('[data-ink-pick="Steel"]').click();
  await page.locator('#fSave').click();
  await expect.poll(() => saves(calls).length).toBe(1);
  expect(saves(calls)[0].body.p_deck).toMatchObject({ name: 'Coco', format: 'coconut', leader: 'belle-and-beast-certain-as-the-sun', colors: ['Ruby', 'Sapphire', 'Steel'] });
  await expect(page.locator('#app').getByTestId('coco-card')).toContainText('Belle & Beast - Certain as the Sun');
  await expect(page.locator('.sub').first()).toContainText('Coconut');
  await page.locator('#more').click();
  await page.getByRole('menuitem', { name: 'Nome, formato e tintas' }).click();
  await page.locator('[data-ff="core"]').click();
  await page.locator('#fSave').click();
  await expect.poll(() => saves(calls).length).toBe(2);
  expect(saves(calls)[1].body.p_deck).toMatchObject({ format: 'core', leader: null, colors: ['Ruby', 'Sapphire'] });
});

test('signed out: a banned card is flagged per format, and Microbots / Dalmatian Puppy may pass 4 copies', async ({ page }) => {
  await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-text').fill('2 My Adventure Book\n8 Microbots\n2 Hiram Flaversham - Toymaker');
  await expect(page.getByTestId('public-issues')).toContainText('My Adventure Book está banida no formato Core');
  await expect(page.getByTestId('public-issues')).not.toContainText('Microbots: 8');   // out of Core (set 6), but no copy limit
  await page.getByRole('button', { name: 'Infinity' }).click();
  await expect(page.getByTestId('public-issues')).toContainText('Hiram Flaversham - Toymaker está banida no formato Infinity');
  await expect(page.getByTestId('public-issues')).not.toContainText('My Adventure Book');
  await expect(page.getByTestId('public-issues')).not.toContainText('Microbots');
});

test('signed out: a line not recognised can be fixed by picking the card', async ({ page }) => {
  await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-text').fill(LIST);
  const fix = page.getByTestId('public-fixes');
  await expect(fix).toContainText('2 Elza Snow Quen');
  await fix.getByRole('button', { name: 'Elsa - Snow Queen' }).click();
  await expect(page.getByTestId('public-fixes')).toHaveCount(0);
  await expect(page.getByTestId('public-text')).toHaveValue(/2 Elsa - Snow Queen/);
  await expect(page.getByTestId('public-summary')).toContainText('10/60');
});

test('signed out: a card with no price is "sem preço", left out of the total, never R$ 0', async ({ page }) => {
  await publicSetup(page, { generated_at: '2026-10-25T00:00:00Z', currency: 'BRL', prices: { 'LOR9-3': { n: 3, nl: 3 } } });
  await page.goto(BASE);
  await page.getByTestId('public-text').fill('4 Stitch - Rock Star\n4 Elsa - Snow Queen');
  await expect(page.getByTestId('public-total')).toHaveText('R$ 12,00');
  await expect(page.getByTestId('public-summary')).toContainText('4 de 8 cartas com preço');
  await expect(page.getByTestId('no-price')).toHaveCount(1);
});

test('the list stays through a reload and sign-up, then becomes a deck only when asked', async ({ page }) => {
  await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-text').fill('4 Stitch - Rock Star');
  await page.reload();
  await expect(page.getByTestId('public-text')).toHaveValue('4 Stitch - Rock Star');
  await page.getByTestId('public-save').click();
  await expect(page.locator('#iwSignSheet')).toBeVisible();
  // signed in now (same browser): the list is offered, not saved by itself
  const calls = await setup(page);
  await page.addInitScript((me) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me } }));
  }, ME);
  await page.goto(BASE);
  await expect(page.getByTestId('pending-deck')).toContainText('4 cartas');
  expect(saves(calls)).toHaveLength(0);
  // "Criar conta e salvar" was pressed before: the save opens by itself, and still waits for the person
  await expect(page.locator('#iSave')).toBeVisible();
  expect(saves(calls)).toHaveLength(0);
  await page.locator('#iSave').click();
  await expect.poll(() => saves(calls).length).toBe(1);
  expect(Object.values(saves(calls)[0].body.p_deck.cards)).toEqual([4]);
  await expect(page.getByTestId('pending-deck')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('inkwell-public-deck-v1'))).toBeNull();
});

test('a list older than a day is gone', async ({ page }) => {
  await publicSetup(page);
  await page.addInitScript(() => localStorage.setItem('inkwell-public-deck-v1', JSON.stringify({ v: 1, text: '4 Stitch - Rock Star', format: 'core', at: Date.now() - 2 * 864e5 })));
  await page.goto(BASE);
  await expect(page.getByTestId('public-text')).toHaveValue('');
});

test('a collection a friend shares with me does not make the card mine: still missing, the friend shows as "Possui"; a lender can be asked', async ({ page }) => {
  await setup(page);
  const posts = [];
  await page.route('**/rest/v1/rpc/shared_collections', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ owner: SELLER, owner_name: 'Bruno', profile: 'principal', can_edit: true, collection: { 'LOR10-1': { n: 1, f: 0 } }, home: [] }]) }));
  await page.route('**/rest/v1/rpc/friends_lending', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ user: FRIEND, name: 'Ana Souza', handle: 'ana', card_id: 'LOR10-1', free: 3, lend: true }]) }));
  await page.route('**/rest/v1/user_loans', (r) => { posts.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 201, body: '' }); });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.locator('[data-testid="missing-summary"]')).toContainText('2 cartas faltando');   // needs 4, I have 2: Bruno's shared copy does not count
  await expect(page.locator('[data-miss="LOR10-1"] .tag.warn')).toHaveText('falta 2');
  const bruno = page.locator('[data-testid="friend-has"]').filter({ hasText: 'Bruno' });
  await expect(bruno.locator('[data-tag]')).toHaveText('Possui');
  await expect(bruno).toContainText('Na coleção · não ofereceu empréstimo');   // a shared collection is not an offer:
  await expect(bruno.locator('.meta')).not.toContainText('1');                 // no quantity
  await expect(bruno.locator('[data-borrow]')).toHaveCount(0);                 // and no request
  await expect(page.locator('[data-testid="friend-has"]').filter({ hasText: 'Ana Souza' })).toContainText('Ana Souza tem');
  await page.locator(`[data-borrow="${FRIEND}"]`).click();
  await expect(page.locator('[data-testid="friend-has"]').filter({ hasText: 'Ana Souza' })).toContainText('Pedido enviado');
  expect(posts[0]).toEqual({ lender: FRIEND, borrower: ME, created_by: ME, items: [{ card_id: 'LOR10-1', qty: 2, foil: false }], note: 'Para o deck Amber Test' });
});

test('requests already made survive a reload: the row shows their state, nothing is asked twice, and the plan lists them', async ({ page }) => {
  await setup(page);
  const posts = [], reads = [];
  await page.route('**/rest/v1/friendships*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { requester: ME, addressee: FRIEND, status: 'accepted' }, { requester: SELLER, addressee: ME, status: 'accepted' }]) }));
  await page.route('**/rest/v1/rpc/friends_lending', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { user: FRIEND, name: 'Ana Souza', handle: 'ana', card_id: 'LOR10-1', free: 3, lend: true },
    { user: SELLER, name: 'Bruno Lima', handle: 'b', card_id: 'LOR10-1', free: 2, lend: true }]) }));
  await page.route('**/rest/v1/user_loans*', (r) => {
    const u = decodeURIComponent(r.request().url());
    if (r.request().method() === 'POST') { posts.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 201, body: '' }); }
    reads.push(u);
    const mine = u.includes(`borrower=eq.${ME}`) ? [{ lender: FRIEND, status: 'accepted', items: [{ card_id: 'LOR10-1', qty: 2, foil: false }] }] : [];
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mine) });
  });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  // only my own open requests are read, as the borrower
  await expect.poll(() => reads.some((u) => u.includes(`borrower=eq.${ME}`) && u.includes('status=in.(requested,accepted,delivered)'))).toBe(true);
  const ana = page.locator('[data-miss="LOR10-1"] [data-testid="friend-has"]').filter({ hasText: 'Ana Souza' });
  await expect(ana.getByTestId('asked')).toHaveText('Pedido aceito');
  await expect(ana.getByTestId('asked')).toHaveAttribute('href', '../trades/?tab=loans');
  await expect(ana.locator('[data-borrow]')).toHaveCount(0);
  await expect(page.getByTestId('who-helps').locator(`[data-helper="${FRIEND}"] [data-hborrow]`)).toHaveCount(0);
  await expect(page.getByTestId('plan-asked')).toContainText('1 pedido de empréstimo em andamento');
  await expect(page.getByTestId('plan-asked')).toContainText('1 aceito');
  // Bruno was not asked yet: asking him adds a second request to the plan
  await page.locator(`[data-miss="LOR10-1"] [data-borrow="${SELLER}"]`).click();
  await expect(page.locator('[data-miss="LOR10-1"] [data-testid="friend-has"]').filter({ hasText: 'Bruno' }).getByTestId('asked')).toHaveText('Pedido enviado');
  await expect(page.getByTestId('plan-asked')).toContainText('2 pedidos de empréstimo em andamento');
  await expect(page.getByTestId('plan-asked')).toContainText('1 aguardando resposta · 1 aceito');
  expect(posts.map((p) => p.lender)).toEqual([SELLER]);
});

test('a friend whose collection is only visible (no lending) shows as Possui: no quantity, no request — and a tampered button sends nothing', async ({ page }) => {
  const OTHER = '99999999-9999-4999-8999-999999999999';
  await setup(page);
  const posts = [];
  await page.route('**/rest/v1/friendships*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { requester: ME, addressee: FRIEND, status: 'accepted' }, { requester: SELLER, addressee: ME, status: 'accepted' }]) }));
  await page.route('**/rest/v1/rpc/friends_lending', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { user: FRIEND, name: 'Ana Souza', handle: 'ana', card_id: 'LOR10-1', free: 2, lend: false },   // only opened the collection
    { user: SELLER, name: 'Bruno Lima', handle: 'b', card_id: 'LOR10-1', free: 5, lend: true },     // lends
    { user: OTHER, name: 'Zé', handle: 'z', card_id: 'LOR10-1', free: 9, lend: true }]) }));        // lends, but is not my friend
  await page.route('**/rest/v1/user_loans', (r) => { posts.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 201, body: '' }); });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  const ana = page.locator('[data-testid="friend-has"]').filter({ hasText: 'Ana Souza' });
  await expect(ana.locator('[data-tag]')).toHaveText('Possui');
  await expect(ana).toHaveAttribute('data-state', 'has');
  await expect(ana).toContainText('Na coleção · não ofereceu empréstimo');
  await expect(ana.locator('.meta')).not.toContainText('2');
  await expect(ana.locator('[data-borrow]')).toHaveCount(0);
  await expect(page.getByTestId('who-helps').locator(`[data-helper="${FRIEND}"] [data-hborrow]`)).toHaveCount(0);
  await expect(page.getByTestId('who-helps').locator(`[data-helper="${OTHER}"]`)).toHaveCount(0);   // not a friend: not a helper
  // tamper with the one real button (the handler reads its data when clicked): Possui, non-friend, card not lent
  await page.locator(`[data-miss="LOR10-1"] [data-borrow="${SELLER}"]`).evaluate((b) => { b.id = 'realbtn'; });
  const btn = page.locator('#realbtn');
  for (const [borrow, bcard] of [[FRIEND, 'LOR10-1'], [OTHER, 'LOR10-1'], [SELLER, 'LOR10-2']]) {
    await btn.evaluate((b, [u, c]) => { b.dataset.borrow = u; b.dataset.bcard = c; }, [borrow, bcard]);
    await btn.click();
    await expect(page.locator('#toast, .toast').first()).toContainText('não ofereceu esta carta');
  }
  expect(posts).toHaveLength(0);
  await btn.evaluate((b, u) => { b.dataset.borrow = u; b.dataset.bcard = 'LOR10-1'; b.dataset.bq = '99'; }, SELLER);   // a legit request, quantity tampered
  await btn.click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ lender: SELLER, items: [{ card_id: 'LOR10-1', qty: 5, foil: false }] });   // capped at the free copies
});



test('a deck can be shown on the public profile', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(BASE);
  await page.locator('#new').click();
  await page.locator('#fName').fill('Vitrine');
  await expect(page.locator('#fPub')).not.toBeChecked();
  await page.locator('#fPub').check();
  await page.locator('#fSave').click();
  await expect.poll(() => saves(calls).length).toBe(1);
  expect(saves(calls)[0].body.p_deck).toMatchObject({ name: 'Vitrine', public: true });
  await page.locator('#back').click();
  await expect(page.locator('.deck-row', { hasText: 'Vitrine' }).getByTestId('deck-public')).toHaveText('público');
  await expect(page.locator('[data-testid="deck-public"]')).toHaveCount(1);   // the others never had it
  for (const c of saves(calls)) if (c.body.p_deck.name !== 'Vitrine') expect(c.body.p_deck).not.toHaveProperty('public');
});

test('signed out: the total is an estimate in reais — MYP Cards when listed there, TCGplayer otherwise', async ({ page }) => {
  await publicSetup(page, { generated_at: '2026-10-25T00:00:00Z', currency: 'BRL', usd_brl: 5.4, prices: { 'LOR9-3': { n: 3, nl: 3 }, 'LOR9-53': { n: 10, nl: 10 } } },
    { retrieved_at: '2026-10-21T17:28:47Z', product_url: 'https://mypcards.com/lorcana/produto/{path}', cards: { 'LOR9-53': [2, 'x/elsa'] } });
  await page.goto(BASE);
  await page.getByTestId('public-text').fill('4 Stitch - Rock Star\n4 Elsa - Snow Queen (9-53)');
  await expect(page.getByTestId('public-total')).toHaveText('R$ 20,00');   // 4 × 3 (TCGplayer) + 4 × 2 (MYP)
  const row = page.getByTestId('public-list').locator('.pd-row').first();
  await expect(row.getByTestId('unit')).toHaveText(/R\$\s\d/);            // the price of one card stands out
  await expect(row.getByTestId('subtotal')).toContainText('4× = R$');      // the copies' subtotal under it
  await expect(page.getByTestId('public-summary')).toContainText('estimativa');
  await expect(page.getByTestId('public-prices')).toContainText('Estimativa em reais: menor anúncio na MYP Cards');
});

test('signed out: one tap fills an example deck — 60 cards, legal in Core, marked as an example', async ({ page }) => {
  await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-sample').click();
  await expect(page.getByTestId('public-summary')).toContainText('60/60');
  await expect(page.getByTestId('public-legal')).toContainText('legal');
  await expect(page.getByTestId('public-legal')).not.toContainText('ainda');
  await expect(page.getByTestId('public-fixes')).toHaveCount(0);
  await expect(page.getByTestId('public-sample-note')).toContainText('não é lista competitiva');
  await expect(page.getByTestId('public-sample')).toHaveCount(0);
});

test('physical or virtual: virtual moves nothing; physical sets the cards aside (binder first, then home) and can be taken apart', async ({ page }) => {
  const calls = await setup(page);
  // fixtures: LOR10-1 2 owned (deck wants 4), the rest 4 each; one LOR10-10 copy is at home
  await page.route('**/rest/v1/collection_home**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ profile: 'luiscredie', card_id: 'LOR10-10', n: 1, f: 0 }]) }));
  await page.route('**/rest/v1/collection_decked**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  const builds = [];
  await page.route('**/rest/v1/rpc/build_deck', (r) => { builds.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 204, body: '' }); });
  await page.goto(BASE + '?deck=deck-a');
  const box = page.locator('[data-testid="deck-build"]');
  await expect(box.locator('[data-kind="virtual"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(box.locator('[data-testid="build-state"]')).toContainText('Virtual: as cartas ficam onde estão');
  await box.locator('[data-kind="physical"]').click();
  await expect(box.locator('[data-testid="build-plan"]')).toContainText('58 cartas vão ficar separadas para este deck na minha coleção: 57 do fichário, 1 de casa.');
  await expect(box.locator('[data-testid="build-plan"]')).toContainText('2 que você não tem livres');
  expect(builds).toEqual([]);   // nothing until confirmed
  await box.locator('[data-testid="build-go"]').click();
  await expect(box.locator('[data-testid="build-state"]')).toContainText('58 cartas separadas');
  expect(builds[0]).toMatchObject({ p_owner: null, p_profile: 'luiscredie', p_deck: 'deck-a', p_name: 'Amber Test', p_from_home: [{ card_id: 'LOR10-10', qty: 1, foil: false }] });
  expect(builds[0].p_items.find((x) => x.card_id === 'LOR10-1')).toEqual({ card_id: 'LOR10-1', n: 2, f: 0 });
  expect(builds[0].p_items.reduce((t, x) => t + x.n + x.f, 0)).toBe(58);
  // back to virtual: asks, then takes it apart
  await box.locator('[data-kind="virtual"]').click();
  await expect(box).toContainText('As 58 cartas voltam para o fichário');
  await box.locator('[data-testid="unbuild-go"]').click();
  await expect(box.locator('[data-kind="virtual"]')).toHaveAttribute('aria-pressed', 'true');
  expect(builds[1]).toMatchObject({ p_deck: 'deck-a', p_items: [], p_from_home: [] });
  expect(calls.length).toBeGreaterThan(0);
});

test('deleting a physical deck puts its cards back in the binder first', async ({ page }) => {
  const calls = await setup(page);
  await page.route('**/rest/v1/collection_decked**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { profile: 'luiscredie', deck_id: 'deck-a', deck_name: 'Amber Test', card_id: 'LOR10-10', n: 4, f: 0 }, { profile: 'luiscredie', deck_id: 'deck-a', deck_name: 'Amber Test', card_id: 'LOR10-11', n: 3, f: 1 }]) }));
  const order = [];
  await page.route('**/rest/v1/rpc/build_deck', (r) => { order.push(['build', JSON.parse(r.request().postData())]); return r.fulfill({ status: 204, body: '' }); });
  await page.route('**/rest/v1/rpc/delete_deck', (r) => { order.push(['delete']); return r.fulfill({ status: 204, body: '' }); });
  await page.goto(BASE + '?deck=deck-a');
  await expect(page.locator('[data-testid="build-state"]')).toContainText('8 cartas separadas');
  await page.locator('#more').click();
  await page.locator('#mDelete').click();
  await expect(page.locator('#mDelete')).toContainText('devolver as 8 cartas ao fichário');
  await page.locator('#mDelete').click();
  await expect(page.locator('#toast')).toContainText('As 8 cartas voltaram para o fichário');
  expect(order.map((x) => x[0])).toEqual(['build', 'delete']);   // taken apart before deleting
  expect(order[0][1]).toMatchObject({ p_owner: null, p_profile: 'luiscredie', p_deck: 'deck-a', p_items: [], p_from_home: [] });
  expect(calls.length).toBeGreaterThan(0);
});

test('a list kept without pressing "save" is offered after sign-in, but nothing opens by itself', async ({ page }) => {
  await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-text').fill('4 Stitch - Rock Star');
  const calls = await setup(page);
  await page.addInitScript((me) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem('inkwell-counter-auth', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ sub: me, exp })) + '.y', refresh_token: 'r', expires_at: exp, user: { id: me } }));
  }, ME);
  await page.goto(BASE);
  await expect(page.getByTestId('pending-deck')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.locator('#iSave')).toHaveCount(0);
  expect(saves(calls)).toHaveLength(0);
});

test('MYP Cards is off by default: TCGplayer only, prices-br.json is not even asked for', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => { if (r.url().includes('prices-br.json')) asked.push(r.url()); });
  await publicSetup(page);
  await page.goto(BASE);
  await page.getByTestId('public-sample').click();
  await expect(page.getByTestId('public-prices')).not.toContainText('MYP');
  expect(asked).toEqual([]);
});

test('tap a card in a deck: it opens large, with your copies of that printing; add one and save to the collection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await setup(page);
  await page.route('**/rest/v1/rpc/apply_collection_delta', (r) => { calls.push({ path: 'rpc/apply_collection_delta', body: JSON.parse(r.request().postData()) }); return r.fulfill({ status: 204, body: '' }); });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.locator('[data-testid="missing-summary"]')).toContainText('2 cartas faltando');
  await page.locator('[data-miss="LOR10-1"] .thumb').click();
  const z = page.locator('#iwZoom');
  await expect(z).toBeVisible();
  const box = z.getByTestId('zoom-collection');
  await expect(box).toContainText('Na sua coleção “luiscredie” · esta arte');
  await expect(box.getByTestId('zx-n')).toHaveText('2');
  await expect(box.getByTestId('zx-f')).toHaveText('0');
  await expect(box).toContainText('No deck: 4');
  await expect(box.locator('[data-zx-save]')).toBeDisabled();
  await box.locator('[data-zx="n:1"]').click();                 // taps inside don't close the card
  await box.locator('[data-zx="f:1"]').click();
  await expect(z).toBeVisible();
  await expect(box.getByTestId('zx-n')).toHaveText('3');
  await box.locator('[data-zx-save]').click();
  await expect(z).toBeHidden();
  expect(calls.filter((c) => c.path === 'rpc/apply_collection_delta').map((c) => c.body)).toEqual([{ p_profile: 'luiscredie', p_delta: [{ card_id: 'LOR10-1', qty: 1, foil: false }, { card_id: 'LOR10-1', qty: 1, foil: true }] }]);
  await expect(page.locator('[data-miss="LOR10-1"]')).toHaveCount(0);   // 3 normal + 1 foil = the 4 the deck needs
  // the picture has its size before it loads (it used to open small on iPhone)
  await page.goto(BASE + '?deck=deck-a');
  await page.locator('#tabBody .thumb').first().click();
  await expect(z).toBeVisible();
  const w = await z.locator('img').evaluate((i) => i.getBoundingClientRect().width);
  expect(w).toBeGreaterThan(250);
});

test('foil with no price of its own: "estimado com base no preço normal" in Fada Madrinha and the large card; no price: out of the totals and said', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Stable fixture: new LigaLorcana collections can price cards that used to be unpriced.
  // Keep Russell unpriced *only in this test* to verify Gala excludes unknown values.
  await page.route('**/data/prices.json', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    delete data.prices?.['LOR14-20'];
    delete data.liga_prices?.['LOR14-20'];
    delete data.ligalorcana_last_valid_at?.['LOR14-20'];
    // the Ariel promo pinned too (14/12/2026: a new Liga collection moved it from R$ 380 to R$ 399,90): normal only
    data.prices['DLPC1-43-P3'] = { n: 380, nl: 380, nh: 380 };
    for (const k of ['liga_prices', 'ligalorcana_last_valid_at', 'liga_archive_prices', 'liga_archive_at']) delete data[k]?.['DLPC1-43-P3'];
    await route.fulfill({ response, body: JSON.stringify(data) });
  });
  // DLPC1-43-P3 (Ariel promo): normal price only (R$ 380); Russell: unpriced fixture.
  await setup(page, { extraDecks: [{ id: 'deck-e', name: 'Estimado', format: 'core', colors: ['Amber'], cards: { 'DLPC1-43-P3': 2, 'LOR14-20': 1, 'LOR10-1': 4 }, created_at: '2026-10-01' }] });
  await page.goto(BASE + '?deck=deck-e&tab=gala');
  const grid = page.getByTestId('gala-grid');
  await expect(grid.locator('[data-gala="DLPC1-43-P3"]')).toContainText('R$ 380,00 cada estimado com base no preço normal');
  await expect(grid.locator('[data-gala="LOR14-20"]')).toContainText('sem preço');
  await expect(grid.locator('[data-testid="gala-est"]')).toHaveCount(1);                 // only the card at the normal price
  await expect(page.getByTestId('gala-price-notes')).toHaveText('2 cópias foil com preço estimado (com base no preço normal) · 1 cópia sem preço, fora dos totais');
  // the large card: the foil line says it is the normal price
  await page.goto(BASE + '?deck=deck-e');
  await page.locator('#tabBody .thumb[data-card="DLPC1-43-P3"]').first().click();
  const box = page.locator('#iwZoom').getByTestId('zoom-collection');
  await expect(box.getByTestId('zx-price')).toContainText('R$ 380,00 normal · R$ 380,00 foil estimado com base no preço normal');
  await page.keyboard.press('Escape');
  await page.locator('#tabBody .thumb[data-card="LOR10-1"]').first().click();          // a card with its own foil price: no mark
  await expect(page.locator('#iwZoom').getByTestId('zx-foil-est')).toHaveCount(0);
});

test('Fada Madrinha: each card in its rarest printing, in foil, with the cost, what you have and where to buy (partner first)', async ({ page }) => {
  await page.addInitScript(() => { window.INKWELL_PARTNER_STORE = { name: 'Loja Parceira', search: 'https://loja.example/busca?q={q}' }; });
  await setup(page, { extraDecks: [{ id: 'deck-g', name: 'Gala', format: 'core', colors: ['Amber'], cards: { 'LOR9-188': 2, 'LOR11-89': 4 }, created_at: '2026-10-01' }] });
  await page.goto(BASE + '?deck=deck-g&tab=gala');
  const grid = page.getByTestId('gala-grid');
  await expect(grid.locator('[data-gala]')).toHaveCount(2);
  await expect(grid.locator('[data-gala]').first()).toHaveAttribute('data-gala', 'LOR1-216');   // Tinker Bell: the Enchanted one
  await expect(grid.locator('[data-gala="LOR1-216"]')).toContainText('Encantada');
  await expect(grid.locator('[data-gala="LOR1-216"]')).toContainText('Você tem 0 de 2');
  await expect(grid.locator('[data-gala="DLPC1-29-P3"]')).toContainText('Promo');            // White Rabbit: the promo
  await expect(page.getByTestId('gala-summary')).toContainText('Fada Madrinha');
  const partner = grid.locator('[data-gala="LOR1-216"] [data-testid="buy-partner"]');
  await expect(partner).toHaveText(/Loja Parceira/);
  await expect(partner).toHaveAttribute('href', /^https:\/\/loja\.example\/busca\?q=Tinker%20Bell/);
  await expect(partner).toHaveAttribute('rel', /sponsored/);
  // Liga Lorcana opens that very printing (edition and number), not the plain card
  await expect(grid.locator('[data-gala="LOR1-216"] [data-testid="buy-liga"]')).toHaveAttribute('href', 'https://www.ligalorcana.com.br/?card=Tinker+Bell+-+Giant+Fairy+%28Alternate+Art%29%28216%29&ed=LOR1&num=216&view=cards%2Fcard');
  await expect(page.locator('[data-tab="gala"]')).toHaveText('✨ Fada Madrinha');
});

test('without a partner store the buy row has only Liga Lorcana and TCGplayer', async ({ page }) => {
  await setup(page);
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.locator('[data-testid="buy-links"]').first()).toBeVisible();
  await expect(page.locator('[data-testid="buy-partner"]')).toHaveCount(0);
});

test('Fada Madrinha: the most expensive art first; the arrows (or a swipe) show the other arts and the totals follow', async ({ page }) => {
  await setup(page, { extraDecks: [{ id: 'deck-p', name: 'Pegasus', format: 'core', colors: ['Amber'], cards: { 'LOR4-84': 4 }, created_at: '2026-10-01' }] });
  await page.goto(BASE + '?deck=deck-p&tab=gala');
  const card = page.locator('[data-gkey]').first();
  await expect(card).toHaveAttribute('data-gala', 'DLPC1-1-C2');            // the promo, R$ 405 in foil — dearer than the Epic
  await expect(card.getByTestId('gala-pos')).toHaveText(/^1\/\d+$/);
  const total1 = await page.getByTestId('gala-stats').locator('.stat').first().innerText();
  await card.locator('[data-gnav$=":1"]').click();
  await expect(page.locator('[data-gkey]').first()).not.toHaveAttribute('data-gala', 'DLPC1-1-C2');
  await expect(page.locator('[data-gkey]').first().getByTestId('gala-pos')).toHaveText(/^2\//);
  expect(await page.getByTestId('gala-stats').locator('.stat').first().innerText()).not.toBe(total1);
  await page.locator('[data-gkey]').first().locator('[data-gnav$=":-1"]').click();
  await expect(page.locator('[data-gkey]').first()).toHaveAttribute('data-gala', 'DLPC1-1-C2');
  await expect(page.locator('#iwZoom')).toBeHidden();                         // the arrows don't open the card
});

test.describe('phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('Fada Madrinha: swiping the art left shows the next one', async ({ page }) => {
    await setup(page, { extraDecks: [{ id: 'deck-p', name: 'Pegasus', format: 'core', colors: ['Amber'], cards: { 'LOR4-84': 4 }, created_at: '2026-10-01' }] });
    await page.goto(BASE + '?deck=deck-p&tab=gala');
    await expect(page.locator('[data-gkey]').first()).toHaveAttribute('data-gala', 'DLPC1-1-C2');
    await page.locator('[data-gkey] .gala-art').first().evaluate((el) => {
      const r = el.getBoundingClientRect(), y = r.top + r.height / 2;
      const t = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchstart', { touches: [t(r.right - 20)], changedTouches: [t(r.right - 20)], bubbles: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t(r.left + 20)], bubbles: true, cancelable: true }));
    });
    await expect(page.locator('[data-gkey]').first().getByTestId('gala-pos')).toHaveText(/^2\//);
  });
});

// ---------- #145 P0-C: price transparency ----------
const pricesAt = (iso) => ({ generated_at: iso, usd_brl: 5.4, prices: { 'LOR10-1': { n: 2, nl: 2, f: 6, fl: 6 }, 'LOR10-10': { n: 1, nl: 1 } } });
test('prices: the deck says source, currency, date and that values are indicative', async ({ page }) => {
  await setup(page);
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pricesAt(new Date().toISOString())) }));
  await page.goto(BASE + '?deck=deck-a');
  const note = page.getByTestId('price-note').first();
  await expect(note).toHaveAttribute('data-state', 'ok');
  await expect(note).toContainText('Valores indicativos em reais');
  await expect(note).toContainText('TCGplayer');
  await expect(note).toContainText('R$ 5,4');
  await expect(note).toContainText('atualizado em');
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.getByTestId('price-note').first()).toHaveAttribute('data-state', 'ok');
});
test('prices: older than 3 days are flagged as out of date, the deck still works', async ({ page }) => {
  await setup(page);
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pricesAt(new Date(Date.now() - 5 * 864e5).toISOString())) }));
  await page.goto(BASE + '?deck=deck-a');
  await expect(page.getByTestId('price-note').first()).toHaveAttribute('data-state', 'stale');
  await expect(page.getByTestId('price-note').first()).toContainText('Preços desatualizados');
  await expect(page.locator('[data-testid="deck-stats"]')).toContainText('R$');
});
test('prices: when the price file does not load, values show — (never R$ 0) and the deck, list and missing cards work', async ({ page }) => {
  await setup(page);
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 503, body: '' }));
  await page.goto(BASE + '?deck=deck-a');
  await expect(page.getByTestId('price-note').first()).toHaveAttribute('data-state', 'unavailable');
  await expect(page.getByTestId('price-note').first()).toContainText('Preços indisponíveis');
  await expect(page.locator('[data-testid="deck-stats"] .stat').nth(2)).toContainText('—');
  await expect(page.locator('[data-testid="deck-stats"]')).not.toContainText('R$ 0');
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.locator('[data-testid="missing-summary"]')).toContainText('faltando');
  await expect(page.locator('[data-testid="missing-summary"]')).not.toContainText('R$');
});

// ---------- Pacote 1, item 5: the whole deck into the collection ----------
// A fake database that remembers the collection: apply_collection_delta changes it (never below zero, like the real one).
async function collDb(page, { extraDecks = [], collection = null, apply = 'ok', delay = 0, undoFn = true } = {}) {
  const calls = await setup(page, { extraDecks });
  const db = fixtures(); db.profiles[0].decks.push(...extraDecks);
  if (collection) db.profiles[0].collection = collection;
  // a fake database that behaves like supabase/collection_undo.sql: operations by id, added once, undone once
  const st = { applied: [], addCalls: [], undone: [], undoCalls: [], ops: new Map(), tracked: [], db, mode: apply };
  const col = () => db.profiles[0].collection;
  const json = (r, v, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(v) });
  const pgErr = (r, msg) => json(r, { code: 'P0001', message: msg }, 400);
  await page.route('**/rest/v1/inkwell_profiles**', (r) => json(r, db.profiles));
  await page.route('**/rest/v1/rpc/track', (r) => { st.tracked.push(JSON.parse(r.request().postData()).p_name); return r.fulfill({ status: 204, body: '' }); });
  await page.route('**/rest/v1/rpc/add_collection_op', async (r) => {
    const b = JSON.parse(r.request().postData());
    st.addCalls.push(b);
    if (!undoFn) return json(r, { code: 'PGRST202', message: 'Could not find the function' }, 404);
    if (delay) await new Promise((res) => setTimeout(res, delay));
    if (st.mode === 'fail') return pgErr(r, 'bad delta');
    if (st.ops.has(b.p_op)) return json(r, { status: 'already_applied' });
    for (const x of b.p_delta) { const e = col()[x.card_id] || (col()[x.card_id] = { n: 0, f: 0 }); const k = x.foil ? 'f' : 'n'; e[k] = (e[k] || 0) + x.qty; }
    st.ops.set(b.p_op, { delta: b.p_delta, undone: false }); st.applied.push(b.p_delta);
    if (st.mode === 'lost') { st.mode = 'ok'; return r.abort('failed'); }   // saved, but the answer never arrives
    return json(r, { status: 'applied' });
  });
  await page.route('**/rest/v1/rpc/undo_collection_op', (r) => {
    const b = JSON.parse(r.request().postData()), o = st.ops.get(b.p_op);
    st.undoCalls.push(b);
    if (!undoFn) return json(r, { code: 'PGRST202', message: 'Could not find the function' }, 404);
    if (!o) return pgErr(r, 'op_not_found');
    if (o.undone) return pgErr(r, 'already_undone');
    if (o.delta.some((x) => ((col()[x.card_id] || {})[x.foil ? 'f' : 'n'] || 0) < x.qty)) return pgErr(r, 'collection_changed');
    for (const x of o.delta) col()[x.card_id][x.foil ? 'f' : 'n'] -= x.qty;
    o.undone = true; st.undone.push(o.delta);
    if (st.undoMode === 'lost') { st.undoMode = 'ok'; return r.abort('failed'); }
    return json(r, { status: 'undone' });
  });
  return st;
}
const sum = (delta) => delta.reduce((t, x) => t + x.qty, 0);
const TINK = { id: 'deck-t', name: 'Sininho', format: 'core', colors: ['Amber'], cards: { 'LOR9-188': 2, 'LOR1-216': 2, 'NOPE-999': 3 }, created_at: '2026-10-01' };

test('deck to collection: "all the cards" is chosen first, asks before saving, and Cancel changes nothing', async ({ page }) => {
  const st = await collDb(page);
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  const sh = page.getByTestId('dtc');
  await expect(page.getByTestId('dtc-all')).toBeChecked();                                         // 1. option B by default
  await expect(page.getByTestId('dtc-missing')).not.toBeChecked();
  await expect(page.getByTestId('dtc-dest')).toHaveText('Deck: Amber Test → minha coleção');
  await expect(page.getByTestId('dtc-warn')).toHaveText('Estas cartas serão acrescentadas mesmo que você já tenha cópias iguais.');
  await expect(page.getByTestId('dtc-total')).toHaveText('60 cartas a adicionar');
  expect(st.applied).toEqual([]);                                                                  // 2. nothing saved before confirming
  await page.locator('#sheet .sheet-foot [data-close]').click();                                   // 3. Cancel
  await expect(sh).toBeHidden();
  expect(st.applied).toEqual([]);
  await page.getByTestId('deck-to-coll').click();                                                  // a new operation: B again, nothing reused
  await expect(page.getByTestId('dtc-all')).toBeChecked();
  await page.getByTestId('dtc-missing').check();
  await page.keyboard.press('Escape');
  await page.getByTestId('deck-to-coll').click();
  await expect(page.getByTestId('dtc-all')).toBeChecked();
});

test('deck to collection, all the cards: the 60 cards are added on top of what you have, in one call; survives a reload', async ({ page }) => {
  const st = await collDb(page);
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-go').click();
  await expect(page.getByTestId('dtc')).toBeHidden();
  expect(st.applied.length).toBe(1);                                                               // one transaction
  expect(sum(st.applied[0])).toBe(60);                                                             // 4. the 60 cards
  expect(st.applied[0].find((x) => x.card_id === 'LOR10-1')).toEqual({ card_id: 'LOR10-1', qty: 4, foil: false });   // had 2: +4 = 6
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 6, f: 0 });
  await expect(page.locator('#toast')).toContainText('Cartas adicionadas à coleção.');
  await page.reload();                                                                             // 12. persisted
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await expect(page.getByTestId('dtc-none')).toHaveText('Você já tem todas as cartas deste deck. Não há nada a acrescentar.');
});

test('deck to collection, only what is missing: adds just that; complete: says so and cannot confirm', async ({ page }) => {
  const st = await collDb(page);
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await expect(page.getByTestId('dtc-warn')).toHaveCount(0);
  await expect(page.locator('[data-dtc]')).toHaveCount(1);                                         // only the card that is missing
  await expect(page.locator('[data-dtc="LOR10-1"] [data-testid="dtc-n"]')).toHaveText('2');        // 5. has 2 of 4
  await page.getByTestId('dtc-go').click();
  await expect.poll(() => st.applied).toEqual([[{ card_id: 'LOR10-1', qty: 2, foil: false }]]);
  await page.getByTestId('deck-to-coll').click();                                                  // 9. now complete
  await page.getByTestId('dtc-missing').check();
  await expect(page.getByTestId('dtc-none')).toBeVisible();
  await expect(page.getByTestId('dtc-go')).toBeDisabled();
});

test('deck to collection: alternate arts of one card, foil-only rarity, a card not in the catalogue', async ({ page }) => {
  // Tinker Bell - Giant Fairy: 2 × LOR9-188 (Super Rare) + 2 × LOR1-216 (Enchanted, foil only); you have 1 LOR1-216 foil
  const col = { ...fixtures().profiles[0].collection, 'LOR1-216': { n: 0, f: 1 } };
  const st = await collDb(page, { extraDecks: [TINK], collection: col });
  await page.goto(BASE + '?deck=deck-t');
  await page.getByTestId('deck-to-coll').click();
  await expect(page.getByTestId('dtc-unknown')).toHaveText('Fora do catálogo, ficam de fora: 3× NOPE-999');   // 8.
  await expect(page.getByTestId('dtc-total')).toHaveText('4 cartas a adicionar');                    // B: the 4 listed, none of the unknown
  await expect(page.locator('[data-dtc="LOR1-216"] [data-testid="dtc-f"]')).toHaveText('2');        // 7. foil only: foil
  await expect(page.locator('[data-dtc="LOR1-216"] [data-testid="dtc-n"]')).toHaveCount(0);        // no normal for it
  await expect(page.locator('[data-dtc="LOR9-188"] [data-testid="dtc-n"]')).toHaveText('2');        // normal by default
  await expect(page.locator('[data-dtc="LOR1-216"]')).toContainText('você tem: 0 normal · 1 foil');
  // A: 4 needed − 1 owned = 3, first to the art you have fewer of, never more than the deck lists (6.)
  await page.getByTestId('dtc-missing').check();
  await expect(page.locator('[data-dtc="LOR9-188"] [data-testid="dtc-n"]')).toHaveText('2');
  await expect(page.locator('[data-dtc="LOR1-216"] [data-testid="dtc-f"]')).toHaveText('1');
  await expect(page.getByTestId('dtc-total')).toHaveText('3 cartas a adicionar');
  // per card: one normal LOR9-188 becomes a foil, by hand
  await page.locator('[data-dtc="LOR9-188"] [data-dq="LOR9-188:n:-1"]').click();
  await page.locator('[data-dtc="LOR9-188"] [data-dq="LOR9-188:f:1"]').click();
  await page.getByTestId('dtc-go').click();
  await expect.poll(() => st.applied.length).toBe(1);
  expect(st.applied[0]).toEqual([{ card_id: 'LOR9-188', qty: 1, foil: false }, { card_id: 'LOR9-188', qty: 1, foil: true }, { card_id: 'LOR1-216', qty: 1, foil: true }]);
  expect(st.db.profiles[0].collection['LOR1-216']).toEqual({ n: 0, f: 2 });                          // existing foil kept, not turned into normal
});

test('deck to collection: a failed save changes nothing and says so; no event', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  const st = await collDb(page, { apply: 'fail' });
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-go').click();
  await expect(page.getByTestId('dtc-err')).toHaveText('Não foi possível salvar. Nada foi alterado. Tente de novo.');   // 10.
  await expect(page.getByTestId('dtc')).toBeVisible();
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 2, f: 0 });
  await expect(page.getByTestId('dtc-go')).toBeEnabled();
  await page.keyboard.press('Escape');
  expect(st.tracked).not.toContain('deck_added_to_collection');
});

test('deck to collection: a double tap sends once; a lost answer is checked, not sent again; the event once', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  const st = await collDb(page, { delay: 400 });
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-go').dblclick();                                                     // 11.
  await expect(page.getByTestId('dtc')).toBeHidden();
  await page.waitForTimeout(600);
  expect(st.applied.length).toBe(1);
  await expect.poll(() => st.tracked.filter((n) => n === 'deck_added_to_collection').length).toBe(1);
  // the save goes through but its answer is lost: sent once more with the same operation id, the database adds nothing more
  st.mode = 'lost'; st.applied.length = 0;
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await page.getByTestId('dtc-all').check();
  await page.getByTestId('dtc-go').click();
  await expect(page.getByTestId('dtc')).toBeHidden();
  await expect(page.locator('#toast')).toContainText('Cartas adicionadas à coleção.');
  await page.waitForTimeout(300);
  expect(st.applied.length).toBe(1);                                                               // added once
  const lostOp = st.addCalls.at(-1).p_op;
  expect(st.addCalls.filter((c) => c.p_op === lostOp).length).toBe(2);                             // sent again with the same id
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 10, f: 0 });                         // 2 + 4 + 4, not + 8 more
});

test('deck to collection: Undo within 10 s takes out exactly what was added; later changes block it; after 10 s it is gone', async ({ page }) => {
  await page.clock.install();
  const st = await collDb(page, { undoFn: true });
  await page.goto(BASE + '?deck=deck-a');
  // 13. undo in time: back to how it was, in one call to undo_collection_delta
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await page.getByTestId('dtc-go').click();
  await expect(page.locator('#toast')).toContainText('Cartas adicionadas à coleção.');
  await page.clock.runFor(8000);
  await page.locator('#undo').click();
  await expect(page.locator('#toast')).toContainText('Desfeito: as cartas adicionadas foram retiradas.');
  expect(st.undone).toEqual([[{ card_id: 'LOR10-1', qty: 2, foil: false }]]);
  expect(st.applied.length).toBe(1);                                                               // never a negative apply_collection_delta
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 2, f: 0 });
  // 14. a copy taken out after (here or on another device): the database refuses; nothing changes; the card is named
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-go').click();                                                        // all: +4 of each
  await expect(page.locator('#toast')).toContainText('Cartas adicionadas à coleção.');
  st.db.profiles[0].collection['LOR10-10'] = { n: 1, f: 0 };                                       // was 4 + 4 = 8, now 1
  await page.locator('#undo').click();
  await expect(page.locator('#toast')).toContainText('Não foi possível desfazer: Gurgi mudou depois de adicionada (aqui ou em outro aparelho). Nada foi alterado.');
  expect(st.applied.length).toBe(2);
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 6, f: 0 });
  // after 10 s the Undo button is gone
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-go').click();
  await expect(page.locator('#undo')).toBeVisible();
  await page.clock.runFor(10500);
  await expect(page.locator('#toast')).toBeHidden();
});

test('deck to collection: without the functions of collection_undo.sql, nothing is added and it says so (no weaker way)', async ({ page }) => {
  const st = await collDb(page, { undoFn: false });
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-go').click();
  await expect(page.getByTestId('dtc-err')).toHaveText('Adicionar o deck inteiro não está disponível agora. Nada foi alterado.');
  expect(st.applied).toEqual([]);
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 2, f: 0 });
});

test('deck to collection: one operation id per confirmation; the same undo again (even straight through the API) takes nothing; a lost undo answer is not a second undo', async ({ page }) => {
  const st = await collDb(page);
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await page.getByTestId('dtc-go').click();
  await expect(page.locator('#undo')).toBeVisible();
  const op1 = st.addCalls[0].p_op;
  expect(op1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  await page.locator('#undo').click();
  await expect(page.locator('#toast')).toContainText('Desfeito');
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 2, f: 0 });
  // the same undo again, straight to the API: refused, the 2 Baloo you had stay
  const again = await page.evaluate((op) => window.INKWELL_CLOUD.api('rpc/undo_collection_op', { method: 'POST', body: { p_op: op } }).then(() => 'ok', (e) => e.why || e.message), op1);
  expect(again).toContain('already_undone');
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 2, f: 0 });
  // a new confirmation: a new id; its undo answer is lost: sent once more with the same id → already_undone → taken as done, once
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await page.getByTestId('dtc-go').click();
  await expect(page.locator('#undo')).toBeVisible();
  const op2 = st.addCalls.at(-1).p_op;
  expect(op2).not.toBe(op1);
  st.undoMode = 'lost';
  await page.locator('#undo').click();
  await expect(page.locator('#toast')).toContainText('Desfeito: as cartas adicionadas foram retiradas.');
  expect(st.undoCalls.filter((c) => c.p_op === op2).length).toBe(2);
  expect(st.undone.length).toBe(2);                                                                // each operation undone once
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 2, f: 0 });
});

for (const w of [320, 360, 390]) {
  test(`deck to collection on a ${w}px phone: the sheet fits, no horizontal scroll, steppers clear of each other`, async ({ page }) => {   // 15.
    await page.setViewportSize({ width: w, height: 760 });
    const col = { ...fixtures().profiles[0].collection, 'LOR1-216': { n: 0, f: 1 } };
    await collDb(page, { extraDecks: [TINK], collection: col });
    await page.goto(BASE + '?deck=deck-t');
    await page.getByTestId('deck-to-coll').click();
    const sh = page.locator('#sheet');
    await expect(page.getByTestId('dtc-go')).toBeVisible();
    const r = await sh.evaluate((d) => {
      const rect = (e) => e.getBoundingClientRect(), over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0;
      const groups = [...d.querySelectorAll('.dtc-line'), d.querySelector('.sheet-foot')].map((g) => [...g.querySelectorAll('.btn')].map(rect));   // within a line, and the footer
      const btns = groups.flat();
      let clash = 0; for (const g of groups) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if (over(g[i], g[j])) clash++;
      const wide = [...d.querySelectorAll('.sheet-body *, .sheet-foot *')].filter((e) => rect(e).right > innerWidth + 1).length;
      // the sheet itself (the top bar's overflow at 320px with an account is older than this: its own fix)
      const box = rect(d);
      const tall = [...d.querySelectorAll('[data-dtc]')].filter((e) => rect(e).height > 240 || rect(e).height < 40).length;   // a short row (it was 812px when the art grew to its full size)
      return { tall, scroll: Math.max(0, Math.round(box.right - innerWidth), Math.round(-box.left)), bodyScroll: d.querySelector('.sheet-body').scrollWidth - d.querySelector('.sheet-body').clientWidth, clash, wide, small: btns.filter((b) => b.height < 36).length };
    });
    expect(r).toEqual({ tall: 0, scroll: 0, bodyScroll: 0, clash: 0, wide: 0, small: 0 });
    await expect(page.locator('[data-dtc="LOR9-188"]')).toBeInViewport();                         // the list is on screen, not only in the page
    const loaded = () => page.waitForFunction(() => [...document.querySelectorAll('[data-dtc] img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 5000 }).catch(() => {});
    if (process.env.SHOT_DIR) { await page.getByTestId('dtc-missing').check(); await loaded(); await page.screenshot({ path: `${process.env.SHOT_DIR}/dtc-${w}-faltantes.png` }); await page.getByTestId('dtc-all').check(); await loaded(); await page.screenshot({ path: `${process.env.SHOT_DIR}/dtc-${w}-todas.png` }); }
  });
}

test('deck to collection, only what is missing: a collection a friend shares with you is not yours (it does not lower what is added)', async ({ page }) => {
  // a friend shares a collection with 2 Baloo (LOR10-1); you have 2 of the 4 the deck needs: still 2 to add, not 0
  const st = await collDb(page);
  await page.route('**/rest/v1/rpc/shared_collections', (r) => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify([{ owner: FRIEND, owner_name: 'Ana Souza', profile: 'ana', can_edit: false, collection: { 'LOR10-1': { n: 2, f: 0 } } }]) }));
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await expect(page.locator('[data-dtc="LOR10-1"] [data-testid="dtc-n"]')).toHaveText('2');
  await page.getByTestId('dtc-go').click();
  await expect.poll(() => st.applied).toEqual([[{ card_id: 'LOR10-1', qty: 2, foil: false }]]);
});

test('deck to collection: with supabase/collection_undo.sql installed, Undo is one call that checks and takes out together', async ({ page }) => {
  const st = await collDb(page, { undoFn: true });
  await page.goto(BASE + '?deck=deck-a');
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-missing').check();
  await page.getByTestId('dtc-go').click();
  await expect(page.locator('#undo')).toBeVisible();
  await page.locator('#undo').click();
  await expect(page.locator('#toast')).toContainText('Desfeito: as cartas adicionadas foram retiradas.');
  expect(st.undone).toEqual([[{ card_id: 'LOR10-1', qty: 2, foil: false }]]);      // the exact copies, in one call
  expect(st.applied.length).toBe(1);                                               // no second apply_collection_delta
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 2, f: 0 });
  // changed after (another device): the database refuses, the page says which card and changes nothing
  await page.getByTestId('deck-to-coll').click();
  await page.getByTestId('dtc-go').click();
  await expect(page.locator('#undo')).toBeVisible();
  st.db.profiles[0].collection['LOR10-10'] = { n: 1, f: 0 };
  await page.locator('#undo').click();
  await expect(page.locator('#toast')).toContainText('Não foi possível desfazer: Gurgi mudou depois de adicionada (aqui ou em outro aparelho). Nada foi alterado.');
  expect(st.db.profiles[0].collection['LOR10-1']).toEqual({ n: 6, f: 0 });
  expect(st.applied.length).toBe(2);
});

test('Faltando: friends who can help, as Possui / Empresta / Troca, with face and profile only for public profiles', async ({ page }) => {
  await setup(page);
  const OTHER = '99999999-9999-4999-8999-999999999999';
  await page.route('**/rest/v1/listings**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { id: 'l1', user_id: FRIEND, kind: 'lend', card_id: 'LOR10-1', qty: 1, foil: false, price_brl: null },
    { id: 't1', user_id: FRIEND, kind: 'trade', card_id: 'LOR10-1', qty: 2, foil: false, price_brl: null },
    { id: 't2', user_id: OTHER, kind: 'trade', card_id: 'LOR10-1', qty: 1, foil: false, price_brl: null }]) }));   // not a friend: no "Troca"
  await page.route('**/rest/v1/rpc/friends_lending', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { user: FRIEND, name: 'Ana Souza', handle: 'ana', card_id: 'LOR10-1', free: 3, lend: true },
    { user: SELLER, name: 'Bruno Lima', handle: 'bruno_privado', card_id: 'LOR10-1', free: 2, lend: false }]) }));
  await page.route('**/rest/v1/rpc/my_friends', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { id: FRIEND, name: 'Ana Souza', handle: 'ana', avatar: 'LOR10-17' }, { id: SELLER, name: 'Bruno Lima', handle: null, avatar: null }]) }));
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  const card = page.locator('[data-miss="LOR10-1"]');
  const has = card.locator('[data-testid="friend-has"]');
  await expect(has).toHaveCount(2);
  const ana = has.filter({ hasText: 'Ana Souza' }), bruno = has.filter({ hasText: 'Bruno Lima' });
  await expect(ana.locator('[data-tag]')).toHaveText('Empresta');
  await expect(ana).toContainText('3 livres');
  await expect(ana.locator('a.fav')).toHaveAttribute('href', '../perfil/?u=ana');
  await expect(ana.locator('a.fav img')).toHaveCount(1);
  await expect(bruno.locator('[data-tag]')).toHaveText('Possui');
  await expect(bruno).toContainText('Na coleção · não ofereceu empréstimo');
  await expect(bruno.locator('.meta')).not.toContainText('2');
  await expect(bruno.locator('[data-borrow]')).toHaveCount(0);
  await expect(bruno.locator('a.fav')).toHaveCount(0);                      // private profile: no link, no avatar
  expect(await card.innerHTML()).not.toContain('bruno_privado');           // its address never reaches the page
  await expect(card.locator('[data-testid="friend-lends"] [data-tag]')).toHaveText('Empresta');
  const trades = card.locator('[data-testid="friend-trades"]');
  await expect(trades).toHaveCount(1);                                       // only the friend's explicit offer
  await expect(trades.locator('[data-tag]')).toHaveText('Troca');
  await expect(trades).toContainText('Ana Souza oferece em troca');
  await expect(trades).toContainText('2 no Mural');
  if (process.env.SHOT_DIR) await card.screenshot({ path: process.env.SHOT_DIR + '/faltando-amigos.png' });
});

// C5.5: "Quem mais ajuda" — the missing cards grouped by friend, explicit offers first
test('Quem mais ajuda: friends ranked by cards they lend or trade (not by collection size); exact printing named; Possui has no quantity or action', async ({ page }) => {
  const CAIO = '44444444-4444-4444-8444-444444444444', AD = 'aaaaaaaa-0000-4000-8000-000000000009';
  await setup(page);
  const db = fixtures();
  db.profiles[0].collection['LOR10-17'] = { n: 0, f: 0 }; db.profiles[0].collection['LOR10-10'] = { n: 0, f: 0 };
  await page.route('**/rest/v1/inkwell_profiles*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(db.profiles) }));
  await page.route('**/rest/v1/friendships*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([...db.friendships, { requester: CAIO, addressee: ME, status: 'accepted' }]) }));
  await page.route('**/rest/v1/listings*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([...db.listings,
    { id: AD, user_id: CAIO, kind: 'trade', card_id: 'LOR10-10', qty: 1, foil: true, price_brl: null }]) }));
  await page.route('**/rest/v1/rpc/my_friends', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: FRIEND, name: 'Ana Souza', handle: 'ana' }, { id: CAIO, name: 'Caio', handle: null }]) }));
  await page.route('**/rest/v1/rpc/friends_lending', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { user: FRIEND, name: 'Ana Souza', card_id: 'LOR10-1', free: 3, lend: true },
    { user: FRIEND, name: 'Ana Souza', card_id: 'LOR10-17', free: 9, lend: false },    // Possui: a big collection does not rank her up
    { user: CAIO, name: 'Caio', card_id: 'LOR10-241', free: 1, lend: true },           // another printing of LOR10-17
    { user: CAIO, name: 'Caio', card_id: 'LOR10-10', free: 4, lend: true }]) }));
  const posts = [];
  await page.route('**/rest/v1/user_loans', (r) => { posts.push(JSON.parse(r.request().postData())); return r.fulfill({ status: 201, body: '' }); });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  const box = page.getByTestId('who-helps'), helpers = box.getByTestId('helper');
  await expect(helpers).toHaveCount(2);
  await expect(helpers.nth(0)).toHaveAttribute('data-helper', CAIO);   // 2 cards, 5 copies
  await expect(helpers.nth(1)).toHaveAttribute('data-helper', FRIEND); // 1 card, 2 copies (+ Possui, which does not count)
  await expect(helpers.nth(0).getByTestId('helper-sum')).toHaveText('Ajuda com 2 cartas · 5 cópias disponíveis');
  await expect(helpers.nth(1).getByTestId('helper-sum')).toHaveText('Ajuda com 1 carta · 2 cópias disponíveis · Possui 1 carta do deck · decide se empresta');
  const caio17 = helpers.nth(0).locator('[data-hcard="LOR10-17"]');
  await expect(caio17.getByTestId('help-other')).toHaveText('Outra edição · LOR10-241');
  await expect(helpers.nth(0).locator('[data-hcard="LOR10-10"] [data-testid="help-trade"]')).toContainText('Troca 1 foil');
  await expect(helpers.nth(0).locator('[data-hcard="LOR10-10"] [data-testid="help-trade"] a')).toHaveAttribute('href', `../trades/?tab=trades&anuncio=${AD}`);
  await helpers.nth(1).locator('summary').click();
  const ana17 = helpers.nth(1).locator('[data-hcard="LOR10-17"]');
  await expect(ana17.getByTestId('help-owns')).toBeVisible();
  await expect(ana17).not.toContainText('9');                     // Possui: no quantity
  await expect(ana17.locator('a, button')).toHaveCount(0);        // and no action
  await expect(helpers.nth(1).getByRole('link', { name: 'Ver perfil' })).toHaveAttribute('href', '../perfil/?u=ana');
  await expect(box).not.toContainText('Bruno');                    // a seller who is not a friend is not a helper
  await caio17.locator('[data-hborrow]').click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ lender: CAIO, borrower: ME, items: [{ card_id: 'LOR10-241', qty: 1, foil: false }] });   // the friend's printing
  await expect(page.getByTestId('who-helps').getByTestId('helper').nth(0).locator('[data-hcard="LOR10-17"]')).toContainText('Pedido enviado');
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.getByTestId('who-helps').evaluate((el) => [...el.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5))).toBe(true);   // phone: the section fits 320px
});

test('Faltando: the missing copies as a deck list, to copy or download', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
  await setup(page);
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  const box = page.locator('[data-testid="miss-export"]');
  await expect(box).toContainText('Lista do que falta');
  await box.getByRole('button', { name: 'Copiar lista' }).click();
  await expect(page.locator('#toast')).toContainText('Lista do que falta copiada');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^2 Baloo - .+ \(LOR10-1\)\n$/);
  const [dl] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: 'Baixar .txt' }).click()]);
  expect(dl.suggestedFilename()).toBe('amber-test-faltando.txt');
  const text = await (await import('node:fs')).promises.readFile(await dl.path(), 'utf8');
  expect(text).toBe(copied);
});

test('deck list: Todos / Virtual / Físico, next to the format filter', async ({ page }) => {
  const twin = { id: 'deck-b', name: 'Twin', format: 'core', colors: ['Amber'], cards: Object.fromEntries(IDS.slice(1).map((id) => [id, 4])), created_at: '2026-10-02' };
  await setup(page, { extraDecks: [twin] });
  await page.route('**/rest/v1/collection_decked**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { profile: 'luiscredie', deck_id: 'deck-b', deck_name: 'Twin', card_id: IDS[1], n: 4, f: 0 }]) }));
  await page.goto(BASE);
  const kind = page.locator('[data-testid="kind-filter"]');
  await expect(kind.getByRole('button')).toHaveText(['Todos', 'Virtual', 'Físico']);
  await expect(page.locator('[data-deck]')).toHaveCount(2);
  await kind.getByRole('button', { name: 'Físico' }).click();
  await expect(page.locator('[data-deck]')).toHaveCount(1);
  await expect(page.locator('[data-deck="deck-b"]')).toBeVisible();
  await kind.getByRole('button', { name: 'Virtual' }).click();
  await expect(page.locator('[data-deck]')).toHaveCount(1);
  await expect(page.locator('[data-deck="deck-a"]')).toBeVisible();
  await page.reload();   // the choice is remembered, like the format
  await expect(page.locator('[data-testid="kind-filter"] [aria-pressed="true"]')).toHaveText('Virtual');
  await page.locator('[data-fmt="infinity"]').click();
  await expect(page.locator('[data-testid="deck-list"]')).toHaveCount(0);
  await expect(page.getByText('Nenhum deck com estes filtros.')).toBeVisible();
});

test('deck list: no Virtual / Físico filter before deck_built.sql (collection_decked unreadable)', async ({ page }) => {
  await setup(page);
  await page.route('**/rest/v1/collection_decked**', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"42P01"}' }));
  await page.goto(BASE);
  await expect(page.locator('[data-deck="deck-a"]')).toBeVisible();
  await expect(page.locator('[data-testid="kind-filter"]')).toHaveCount(0);
});

// Pacote 2: the Faltando tab says how to complete the deck, in order: friends who lend, the board, then buying.
async function completion(page, { partial = false } = {}) {
  const CAIO = '44444444-4444-4444-8444-444444444444';
  await setup(page);
  const db = fixtures();
  db.profiles[0].collection['LOR10-17'] = { n: 0, f: 0 }; db.profiles[0].collection['LOR10-10'] = { n: 0, f: 0 };
  await page.route('**/rest/v1/inkwell_profiles*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(db.profiles) }));
  await page.route('**/rest/v1/friendships*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([...db.friendships, { requester: CAIO, addressee: ME, status: 'accepted' }]) }));
  await page.route('**/rest/v1/rpc/my_friends', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: FRIEND, name: 'Ana Souza', handle: 'ana' }, { id: CAIO, name: 'Caio', handle: null }]) }));
  await page.route('**/rest/v1/rpc/friends_lending', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { user: FRIEND, name: 'Ana Souza', card_id: 'LOR10-1', free: 3, lend: true },
    { user: CAIO, name: 'Caio', card_id: 'LOR10-10', free: partial ? 1 : 4, lend: true }]) }));
  if (partial) await page.route('**/rest/v1/listings*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([...db.listings,
    { id: 'l9', user_id: SELLER, kind: 'sell', card_id: 'LOR10-10', qty: 1, foil: false, price_brl: 1 }]) }));
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.getByTestId('missing-summary')).toBeVisible();
}
test('Faltando: Como completar adds up, cards grouped friends → board → buy, extras after the cards, opened on the tabs', async ({ page }) => {
  await completion(page);
  // a link with ?tab=missing lands on the tabs (the page scrolls on the next frame after drawing)
  await expect.poll(() => page.locator('.tabs[role=tablist]').evaluate((e) => Math.round(e.getBoundingClientRect().top))).toBeLessThan(140);
  await expect(page.getByTestId('missing-summary')).toContainText('10 cartas faltando');
  await expect(page.getByTestId('missing-summary')).not.toContainText('podem vir de amigos');
  await expect(page.getByTestId('missing-summary')).toContainText(/Comprando tudo: cerca de R\$\s[\d.,]+ pelo preço de mercado/);   // not mistaken for what is left to buy
  const plan = page.getByTestId('completion-plan');
  await expect(plan).toContainText('Como completar');
  // Baloo: 2 missing, Ana offers 3 free → 2; Gurgi: 4 missing, Caio offers 4 free → 4; Ariel: nobody → 4 to buy
  await expect(plan.getByTestId('plan-lend')).toContainText('Até 6 emprestadas por amigos');
  await expect(plan.getByTestId('plan-lend')).toContainText('2 cartas diferentes · cópias livres que ofereceram; cada amigo decide');
  await expect(plan.getByTestId('plan-buy')).toContainText('4 para comprar');      // 6 + 4 = 10
  await expect(plan.getByTestId('plan-buy')).toContainText(/cerca de R\$\s[\d.,]+ pelo preço de mercado/);
  await expect(plan.getByTestId('plan-board')).toHaveCount(0);
  await expect(plan.getByTestId('plan-trade')).toHaveCount(0);
  await expect(plan.getByTestId('plan-note')).toHaveText('“Até”: o que foi oferecido hoje, sem reserva. As linhas somam o que falta.');
  await expect(page.locator('#tabBody')).not.toContainText('de graça');            // a trade is not free
  await expect(plan.getByTestId('plan-lend').getByRole('link')).toHaveAttribute('href', '#who-helps-anchor');
  await expect(plan.getByTestId('plan-buy').getByRole('link', { name: 'Ver lojas' })).toHaveAttribute('href', '#miss-buy');
  for (const b of await plan.locator('.btn').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const order = await page.locator('[data-miss]').evaluateAll((els) => els.map((e) => e.dataset.where));
  expect(order).toEqual([...order].sort((x, y) => ['friends', 'board', 'buy'].indexOf(x) - ['friends', 'board', 'buy'].indexOf(y)));
  expect(order[0]).toBe('friends');
  await expect(page.getByTestId('miss-group-friends')).toContainText('Amigos ofereceram');
  await expect(page.getByTestId('miss-group-friends')).toContainText('Empréstimo não tem custo; troca pede cartas suas em troca.');
  await expect(page.getByTestId('miss-group-buy')).toContainText('Para comprar');
  // copy/download and posting on the board come after the cards; the price note is not repeated in the tab
  expect(await page.evaluate(() => !!(document.querySelector('[data-miss]:last-of-type').compareDocumentPosition(document.querySelector('[data-testid="miss-export"]')) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(page.locator('#tabBody [data-testid="price-note"]')).toHaveCount(0);
  // a friend's name is never cut
  expect(await page.locator('.miss [data-testid="friend-has"] .fwho').evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1))).toBe(true);
  await plan.getByTestId('plan-buy').getByRole('link').click();
  await expect.poll(() => page.getByTestId('miss-group-buy').evaluate((e) => Math.round(e.getBoundingClientRect().top))).toBeLessThan(140);
  for (const w of [320, 390, 768, 860, 1280]) {
    await page.setViewportSize({ width: w, height: w < 700 ? 760 : 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.DECKS_EVIDENCE) { await page.evaluate(() => { const t = document.querySelector('.tabs[role=tablist]'); scrollTo({ top: t.getBoundingClientRect().top + scrollY - document.querySelector('.appbar').offsetHeight - 8, behavior: 'instant' }); }); await page.waitForTimeout(100); await page.screenshot({ path: `docs/evidencias/central/depois-${w}.png` }); }
  }
});

test('Faltando: the buy row asks for the copies left to buy (not all missing) and says what they cost; a card with no price shows no cost', async ({ page }) => {
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pricesAt(new Date().toISOString())) }));
  await completion(page, { partial: true });
  const num = (t) => +t.replace(/[^\d,]/g, '').replace(',', '.');
  // Gurgi: 4 missing, 1 lent + 1 on the board → buy 2, at 2× the unit price shown on the card
  const gurgi = page.locator('[data-miss="LOR10-10"]');
  await expect(gurgi.getByTestId('miss-split')).toContainText('2 para comprar');
  await expect(gurgi.getByTestId('buy-links')).toContainText('Comprar 2 cópias');
  const unit = num(await gurgi.locator('.small.muted .money').first().innerText());
  expect(unit).toBeGreaterThan(0);
  expect(num(await gurgi.getByTestId('buy-cost').innerText())).toBeCloseTo(unit * 2, 2);
  await expect(gurgi.getByTestId('buy-cost')).toContainText('cerca de R$');
  // every buy row says copies that are really left to buy, and none says R$ 0
  for (const t of await page.getByTestId('buy-cost').allInnerTexts()) expect(num(t)).toBeGreaterThan(0);
  // a card with no price: the row still offers the stores, with no cost
  const noPrice = page.locator('[data-miss]').filter({ has: page.locator('.small.muted .money', { hasText: '–' }) });
  await expect(noPrice.first().getByTestId('buy-links')).toBeVisible();
  await expect(noPrice.first().getByTestId('buy-cost')).toHaveCount(0);
});

for (const W of [320, 390, 430]) test(`Faltando on a ${W}px phone: friend rows are never cut (tag, name, "vende no Mural"); no horizontal scroll`, async ({ page }) => {
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(pricesAt(new Date().toISOString())) }));
  await completion(page, { partial: true });
  await page.setViewportSize({ width: W, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const cut = await page.locator('.miss .list-row').evaluateAll((rows) => rows.flatMap((r) => [...r.querySelectorAll('.ftag, .t > span:first-child')]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > e.closest('.t').getBoundingClientRect().right + 1).map((e) => e.textContent)));
  expect(cut).toEqual([]);
});

test('Faltando: each card says where its price comes from — Liga Lorcana with the day, or TCGplayer', async ({ page }) => {
  await page.route('**/data/prices.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    ...pricesAt(new Date().toISOString()), liga_prices: { 'LOR10-1': { n: 2, nl: 2, nh: 2 } }, ligalorcana_last_valid_at: { 'LOR10-1': { normal: '2026-11-18T15:00:00Z' } } }) }));
  await completion(page, { partial: true });
  await expect(page.locator('[data-miss="LOR10-1"] [data-testid="price-src"]')).toHaveText(/^Liga Lorcana · 18 de nov/);
  await expect(page.locator('[data-miss="LOR10-10"] [data-testid="price-src"]')).toHaveText('TCGplayer');
  await expect(page.getByTestId('price-note')).toContainText('Liga Lorcana em 1 carta');   // the cards the Liga lacks are N/A, not TCGplayer (15/12/2026)
  await expect(page.getByTestId('price-note')).not.toContainText('nas demais');
});

test('Faltando: only copies actually offered count — a friend with 1 free of 4 covers 1; the board 1; the rest is to buy', async ({ page }) => {
  await completion(page, { partial: true });
  const plan = page.getByTestId('completion-plan');
  // Gurgi: 4 missing → Caio offers 1 free, someone sells 1 on the board, 2 to buy. Baloo: 2 lent. Ariel: 4 to buy.
  await expect(plan.getByTestId('plan-lend')).toContainText('Até 3 emprestadas por amigos');
  await expect(plan.getByTestId('plan-board')).toContainText('Até 1 no Mural');
  await expect(plan.getByTestId('plan-board')).toContainText('à venda, pelo preço do anúncio');
  await expect(plan.getByTestId('plan-buy')).toContainText('6 para comprar');      // 3 + 1 + 6 = 10, the heading
  await expect(page.getByTestId('missing-summary')).toContainText('10 cartas faltando');
  const gurgi = page.locator('[data-miss="LOR10-10"]');
  await expect(gurgi).toHaveAttribute('data-where', 'friends');
  await expect(gurgi.getByTestId('miss-split')).toHaveText('até 1 emprestada · até 1 no Mural · 2 para comprar');
  // a friend who only has the card (did not offer) adds nothing
  const sums = await plan.locator('[data-testid^="plan-"] b').allInnerTexts();
  expect(sums.map((t) => +t.match(/\d+/)[0]).reduce((a, b) => a + b, 0)).toBe(10);
});

// Partner store stock (supabase/partner_stock.sql): "Tem na Tuzzy" goes first in the buy row, above Liga Lorcana and TCGplayer,
// only for a card the store has; its link is the row's own, else the store's card pattern, else its site
test('Tem na Tuzzy: the partner store button leads the buy row when the store has the card', async ({ page }) => {
  await setup(page);
  let asked = 0;
  await page.route('**/rest/v1/rpc/partner_stock', (route) => { asked++; route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
    { slug: 'tuzzy', name: 'Tuzzy Cards', site_url: 'https://tuzzy.example', card_url: 'https://tuzzy.example/busca?q={name}', updated_at: '2026-12-16T10:00:00Z',
      items: [['LOR10-1', 0, 3, null], ['LOR10-1', 1, 1, null], ['LOR10-2', 0, 5, 'https://tuzzy.example/p/outra']] }]) }); });
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  const buy = page.locator('[data-miss="LOR10-1"]').getByTestId('buy-links');
  const btn = buy.getByTestId('stock-btn');
  await expect(btn).toHaveText(/Tem na Tuzzy Cards · 3 em estoque \+ 1 foil/);
  await expect(btn).toHaveAttribute('href', /^https:\/\/tuzzy\.example\/busca\?q=Baloo/);
  await expect(btn).toHaveAttribute('target', '_blank');
  await expect(btn).toHaveClass(/primary/);
  // first in the row, wider than the other stores
  const [b, l] = [await btn.boundingBox(), await buy.getByTestId('buy-liga').boundingBox()];
  expect(b.y).toBeLessThan(l.y);
  expect(b.width).toBeGreaterThan(l.width);
  expect(asked).toBe(1);
  if (process.env.STOCK_SHOT) { await buy.scrollIntoViewIfNeeded(); await page.locator('[data-miss="LOR10-1"]').screenshot({ path: process.env.STOCK_SHOT }); }
});

test('Tem na Tuzzy: nothing when no store has stock', async ({ page }) => {
  await setup(page);
  await page.goto(BASE + '?deck=deck-a&tab=missing');
  await expect(page.locator('[data-miss="LOR10-1"]').getByTestId('buy-liga')).toBeVisible();
  await expect(page.getByTestId('stock-btn')).toHaveCount(0);
});
