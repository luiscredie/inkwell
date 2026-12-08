// node --test tools/batchscan.test.mjs — Escanear lote (beta): symbols, stacks, codes, decisions (src/site/batchscan.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

await import('../src/site/pagescan.js');
await import('../src/site/batchscan.js');
const B = globalThis.INKWELL_BATCH, PS = globalThis.INKWELL_PAGESCAN;
const CAT = new Set(JSON.parse(fs.readFileSync(new URL('../site/data/cards.json', import.meta.url), 'utf8').replace(/^﻿/, '')).cards.map((c) => c.card_id));
const has = (id) => CAT.has(id);

// ---------- synthetic photos ----------
// a playmat-ish background with noise, on which ink-cost symbols are drawn: a light gold disc, a dark hexagon, a white bar
function canvas(w, h, seed = 1) {
  const d = new Uint8ClampedArray(w * h * 4); let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let i = 0; i < w * h; i++) { const n = rnd() * 30; d[i * 4] = 40 + n; d[i * 4 + 1] = 70 + n; d[i * 4 + 2] = 60 + n; d[i * 4 + 3] = 255; }
  return { width: w, height: h, data: d };
}
function fill(img, f, [r, g, b]) { for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (f(x, y)) { const o = (y * img.width + x) * 4; img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; } }
// a card whose ink symbol is at (cx, cy): its body runs back from the symbol, away from the cards behind it (dir = the
// direction in which the cards behind it are shifted), and to one side; dark border, red art
function card(img, cx, cy, R, dir = [1, 0]) {
  const back = [-dir[0], -dir[1]], side = [-dir[1], dir[0]];
  const inside = (x, y, m) => { const u = (x - cx) * back[0] + (y - cy) * back[1], v = (x - cx) * side[0] + (y - cy) * side[1]; return u >= -1.4 * R + m && u <= 11 * R - m && v >= -1.4 * R + m && v <= 8 * R - m; };
  fill(img, (x, y) => inside(x, y, 0), [28, 24, 30]); fill(img, (x, y) => inside(x, y, 4), [180, 60, 70]);
}
function symbol(img, cx, cy, R, { glare = 0 } = {}) {
  const gold = [218, 182, 104].map((v) => Math.min(255, v + glare)), hex = [70, 52, 34].map((v) => Math.min(255, v + glare * 1.4));
  fill(img, (x, y) => Math.hypot(x - cx, y - cy) <= R, gold);
  const inHex = (x, y) => { const dx = Math.abs(x - cx), dy = Math.abs(y - cy), r = R * 0.46; return dy <= r * 0.866 && dx * 0.866 + dy * 0.5 <= r * 0.866; };
  fill(img, inHex, hex);
  fill(img, (x, y) => Math.abs(y - cy) <= R * 0.07 && Math.abs(x - cx) <= R * 0.2, [240, 240, 240]);
}
// a fanned stack: n cards, each showing its symbol, one step apart along (dx, dy)
function fan(img, x, y, n, { R = 18, step = 52, dx = 1, dy = 0, hide = [], glare = [] } = {}) {
  const pts = [];
  for (let i = n - 1; i >= 0; i--) { const cx = x + dx * step * i, cy = y + dy * step * i; card(img, cx, cy, R, [dx, dy]); if (!hide.includes(i)) symbol(img, cx, cy, R, { glare: glare.includes(i) ? 30 : 0 }); pts.push([cx, cy]); }
  return pts;
}
const counts = (img) => B.scan(img).stacks.map((s) => s.count);

// ---------- counting ----------
test('one stack of five: five symbols, five copies (the number printed in the symbol is not read)', () => {
  const img = canvas(700, 500); fan(img, 300, 120, 5);
  assert.deepEqual(counts(img), [5]);
});

test('several stacks in one photo: one region each, each counted on its own', () => {
  const img = canvas(1000, 900, 3); fan(img, 300, 60, 5); fan(img, 300, 340, 4, { step: 58 }); fan(img, 300, 620, 7, { step: 46 });
  const st = B.scan(img).stacks;
  assert.deepEqual(st.map((s) => s.count), [5, 4, 7]);
  assert.equal(st.every((s) => !s.uncertain), true);
});

test('no symbol is counted twice', () => {
  const img = canvas(800, 500); fan(img, 300, 120, 6);
  const st = B.scan(img).stacks[0];
  const close = st.symbols.some((a, i) => st.symbols.some((b, j) => i !== j && Math.hypot(a.x - b.x, a.y - b.y) < 1.6 * st.r));
  assert.equal(st.count, 6); assert.equal(close, false);
});

test('a symbol partly covered by the next card still counts', () => {
  const img = canvas(700, 500); const pts = fan(img, 300, 120, 5);
  const [cx, cy] = pts[2]; fill(img, (x, y) => x > cx + 12 && x < cx + 22 && Math.abs(y - cy) < 22, [28, 24, 30]);   // the right edge of one disc under a border
  assert.deepEqual(counts(img), [5]);
});

test('a card whose symbol is completely hidden is not counted, and the stack is marked uncertain', () => {
  const img = canvas(800, 500); fan(img, 300, 120, 6, { hide: [3] });
  const st = B.scan(img).stacks[0];
  assert.equal(st.count, 5);
  assert.equal(st.gaps, 1); assert.equal(st.uncertain, true);
});

test('washed-out symbols (glare) along a row are found from the row\'s clear ones', () => {
  const img = canvas(800, 500); fan(img, 300, 120, 6, { glare: [3, 4, 5] });
  assert.deepEqual(counts(img), [6]);
});

test('a bent fan (cards pushed up or down) is followed', () => {
  const img = canvas(900, 600); const R = 18;
  for (const [x, y] of [[300, 300], [352, 300], [402, 270], [452, 245], [502, 230]].reverse()) { card(img, x, y, R); symbol(img, x, y, R); }
  assert.deepEqual(counts(img), [5]);
});

test('vertical fans (cards one above the other) are counted the same way', () => {
  const img = canvas(700, 900); fan(img, 80, 600, 5, { dx: 0, dy: -1, step: 50 }); fan(img, 400, 600, 3, { dx: 0, dy: -1, step: 50 });
  assert.deepEqual(counts(img).sort(), [3, 5]);
});

test('stray gold shapes that are not ink symbols are not stacks', () => {
  const img = canvas(700, 500); fan(img, 300, 120, 4);
  fill(img, (x, y) => Math.hypot(x - 550, y - 380) < 40, [218, 182, 104]);   // a gold disc with no hole (playmat art)
  fill(img, (x, y) => Math.hypot(x - 400, y - 420) < 7, [218, 182, 104]);    // a tiny one
  assert.deepEqual(counts(img), [4]);
});

test('an empty photo has no stacks', () => { assert.deepEqual(counts(canvas(500, 400)), []); });

// ---------- the collector code ----------
test('collector code: number, printed set size, language, set', () => {
  const c = B.readCode('133/204 · EN · 14', PS.parseCollector, has);
  assert.deepEqual([c.num, c.total, c.lang, c.set, c.id, c.tolerant], [133, 204, 'EN', 14, 'LOR14-133', false]);
  assert.equal(B.readCode('206/204 · EN · 4', PS.parseCollector, has).id, 'LOR4-206');   // beyond the set size (Enchanted)
  assert.equal(B.readCode('111/204 · FR · 14', PS.parseCollector, has).lang, 'FR');
});
test('collector code: never a card from the number alone, without its set', () => {
  const c = B.readCode('111/204', PS.parseCollector, has);
  assert.equal(c.set, null); assert.equal(c.id, null);
  assert.equal(B.readCode('Amanda Duarte', PS.parseCollector, has), null);
  assert.equal(B.readCode('999/204 · EN · 14', PS.parseCollector, has)?.id ?? null, null);   // not a number a set prints
  assert.ok(!has('LOR14-250')); assert.equal(B.readCode('250/204 · EN · 14', PS.parseCollector, has).id, null);   // no such card
});
test('collector code: a lost slash is read tolerantly, and marked so', () => {
  const c = B.readCode('A D 111204 -EN- 14', PS.parseCollector, has);
  assert.deepEqual([c.num, c.total, c.set, c.id, c.tolerant], [111, 204, 14, 'LOR14-111', true]);
});

// ---------- which card ----------
const art = (...l) => l.map(([id, score, group]) => ({ id, score, group: group || [] }));
test('code and art agree: high confidence', () => {
  const d = B.decideCard(['111/204 · EN · 14'], art(['LOR14-111', 0.85], ['LOR10-57', 0.6]), has, PS.parseCollector);
  assert.deepEqual([d.id, d.confidence], ['LOR14-111', 'alta']);
});
test('a clear code against clear art of another card: no card, both offered', () => {
  const d = B.decideCard(['10/204 · EN · 14'], art(['LOR14-111', 0.85], ['LOR10-57', 0.6]), has, PS.parseCollector);
  assert.deepEqual([d.id, d.confidence, d.options], [null, 'baixa', ['LOR14-111', 'LOR14-10']]);
});
test('set read one digit short ("EN · 4" for "EN · 14") with the same number as the art: the art\'s card (Tinker Bell 14-45, not Isabela 4-45)', () => {
  const d = B.decideCard(['45/204 · EN · 4'], art(['LOR14-45', 0.8], ['LOR6-34', 0.6]), has, PS.parseCollector);
  assert.deepEqual([d.id, d.confidence], ['LOR14-45', 'média']);
});
test('a code alone decides when the art is unsure', () => {
  const d = B.decideCard(['117/204 · EN · 14'], art(['LOR3-5', 0.55], ['LOR4-9', 0.53]), has, PS.parseCollector);
  assert.deepEqual([d.id, d.by, d.confidence], ['LOR14-117', 'código', 'média']);
});
test('a tolerant reading the art does not support is not taken (wrong digits: "EN 4" for "EN 14")', () => {
  const d = B.decideCard(['111204 -EN- 4'], art(['LOR14-111', 0.85], ['LOR10-57', 0.6]), has, PS.parseCollector);
  assert.equal(d.id, 'LOR14-111');   // LOR4-111 exists but the art says set 14: the partial reading only confirms
});
test('same art, two printings (Héctor Rivera 117 and its Epic 215): partial code readings choose', () => {
  const group = ['LOR14-117', 'LOR14-215'];
  const d = B.decideCard(['17/204 - EN - 34', '177204. - EN - 14'], art(['LOR14-215', 0.8, group], ['LOR14-117', 0.79, group]), has, PS.parseCollector);
  assert.equal(d.id, 'LOR14-117'); assert.equal(d.confidence, 'média');
});
test('same art, two printings, no code: no card until the person picks the printing', () => {
  const group = ['LOR14-117', 'LOR14-215'];
  const d = B.decideCard([], art(['LOR14-215', 0.8, group], ['LOR14-117', 0.79, group]), has, PS.parseCollector);
  assert.equal(d.id, null); assert.deepEqual(d.options, group);
});
test('no code, clear art: the art\'s card, said so; nothing at all: not identified', () => {
  const d = B.decideCard(['@@'], art(['LOR14-132', 0.78], ['LOR4-117', 0.61]), has, PS.parseCollector);
  assert.deepEqual([d.id, d.by, d.confidence], ['LOR14-132', 'arte', 'média']);
  const n = B.decideCard([], [], has, PS.parseCollector);
  assert.deepEqual([n.id, n.confidence], [null, 'nenhuma']);
});
test('unsure art and no code: no card is named (never a low-confidence guess), options offered', () => {
  const d = B.decideCard([], art(['LOR1-146', 0.62], ['LOR4-34', 0.6]), has, PS.parseCollector);
  assert.equal(d.id, null); assert.equal(d.confidence, 'baixa'); assert.ok(d.options.length >= 2);
});

// ---------- geometry ----------
test('the front card lies below its symbol, portrait, for every direction tried', () => {
  const st = { symbols: [{ x: 500, y: 500, r: 20 }], axis: [1, 0], r: 20 };
  const H = B.frontHypotheses(st);
  assert.ok(H.length >= 4);
  for (const h of H) {
    const [tl, tr, , bl] = h.quad, W = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), Hh = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
    assert.ok(Math.abs(W / Hh - B.CARD.aspect) < 0.01);
    assert.ok(Math.abs(W - 20 / B.CARD.sr) < 0.5);
  }
});

test('options never repeat a card (several hypotheses can land on the same printing)', () => {
  const d = B.decideCard([], [{ id: 'LOR14-136', score: 0.5 }, { id: 'LOR14-136', score: 0.48 }, { id: 'LOR10-135', score: 0.4 }], has, PS.parseCollector);
  assert.deepEqual(d.options, [...new Set(d.options)]);
});

// ---------- uninkable cards, warm light, lone cards, the playmat's logo ----------
// an uninkable card's symbol: a thin gold hexagon outline, dark inside, the white cost in the middle
function hexSymbol(img, cx, cy, R) {   // R: the gold disc's radius on the same photo; the hexagon is about half of it
  const Rh = R * 0.5, hexD = (x, y) => { const dx = Math.abs(x - cx), dy = Math.abs(y - cy); return Math.max(dy / 0.866, dx + dy * 0.577); };
  fill(img, (x, y) => Math.hypot(x - cx, y - cy) <= Rh * 1.7, [24, 20, 26]);   // on the card's dark frame
  fill(img, (x, y) => { const d = hexD(x, y); return d <= Rh && d >= Rh - 2; }, [214, 184, 120]);
  fill(img, (x, y) => Math.abs(y - cy) <= Rh * 0.14 && Math.abs(x - cx) <= Rh * 0.32, [240, 240, 240]);
}
function hexFan(img, x, y, n, { R = 18, step = 52 } = {}) {
  for (let i = n - 1; i >= 0; i--) { const cx = x + step * i; card(img, cx, y, R, [1, 0]); hexSymbol(img, cx, y, R); }
}
test('uninkable cards (a thin hexagon, no gold disc) are found and counted next to inkable stacks', () => {
  const img = canvas(1000, 700, 5); fan(img, 300, 100, 4); hexFan(img, 300, 400, 3);
  const st = B.scan(img).stacks;
  assert.deepEqual(st.map((s) => s.count), [4, 3]);
  assert.ok(st[1].symbols.some((q) => /hexágono/.test(q.by)));
});
test('warm, dim light: the darker, redder gold is still found', () => {
  const img = canvas(800, 500, 6); fan(img, 250, 150, 5);
  for (let i = 0; i < img.data.length; i += 4) { img.data[i] *= 0.78; img.data[i + 1] *= 0.62; img.data[i + 2] *= 0.42; }
  assert.deepEqual(B.scan(img, { warm: false, outline: false }).stacks.map((s) => s.count), []);   // the neutral gold alone misses it (the front card's outline aside)
  assert.deepEqual(B.scan(img).stacks.map((s) => s.count), [5]);
});
test('a lone card next to fans stays one card (its row does not grow into the noise)', () => {
  const img = canvas(1000, 700, 7); fan(img, 300, 100, 5); card(img, 300, 420, 18); symbol(img, 300, 420, 18);
  assert.deepEqual(B.scan(img).stacks.map((s) => s.count).sort(), [1, 5]);
});
test('a lone symbol the art cannot place is left out; a fan never is', () => {
  assert.equal(B.likelyNoCard({ count: 1 }, [{ id: 'LOR3-100', score: 0.49 }]), true);
  assert.equal(B.likelyNoCard({ count: 1 }, []), true);
  assert.equal(B.likelyNoCard({ count: 1 }, [{ id: 'LOR12-131', score: 0.63 }]), false);
  assert.equal(B.likelyNoCard({ count: 3 }, [{ id: 'LOR3-100', score: 0.3 }]), false);
});

// ---------- OCR priority, long-step rows, half-covered symbols ----------
test('the code is read only where the art leaves a choice', () => {
  assert.equal(B.needsCode(art(['LOR14-111', 0.85], ['LOR10-57', 0.6]), has, PS.parseCollector), false);   // clear art names one card
  assert.equal(B.needsCode([{ id: 'LOR14-117', score: 0.8, group: ['LOR14-117', 'LOR14-215'] }], has, PS.parseCollector), true);   // printings of one art
  assert.equal(B.needsCode(art(['LOR1-146', 0.62], ['LOR4-34', 0.6]), has, PS.parseCollector), true);   // unsure art
  assert.equal(B.needsCode([], has, PS.parseCollector), false);   // nothing to confirm
});
test('gold spots far apart in a line are not a stack (a fan steps 2–5 symbol radii)', () => {
  const img = canvas(1400, 500, 8); fan(img, 200, 120, 4);
  for (const x of [250, 520, 790]) { card(img, x, 360, 18); symbol(img, x, 360, 18); }   // three lone cards, 15 radii apart
  const st = B.scan(img).stacks.map((s) => s.count).sort();
  assert.ok(!st.includes(3), `no 3-card "stack" from three lone cards: ${st}`);
  assert.ok(st.includes(4));
});
test('a half-covered symbol between two counted ones is offered as "+1", never counted on its own', () => {
  const img = canvas(1000, 500, 9), R = 18, xs = [300, 352, 430, 482];
  for (let i = xs.length - 1; i >= 0; i--) { card(img, xs[i], 200, R, [1, 0]); symbol(img, xs[i], 200, R); }
  // a fifth card between the 2nd and 3rd, its symbol half under the 3rd card's dark frame
  symbol(img, 395, 200, R); fill(img, (x, y) => x >= 395 + 2 && x <= 430 - R * 1.2 && Math.abs(y - 200) < 2 * R, [24, 20, 26]);
  const st = B.scan(img).stacks;
  assert.equal(st.length, 1); assert.equal(st[0].count, 4);   // never counted by itself
});

test('cards by their black frame: three cards on a light table, one sideways; a dark blob of the wrong shape is not a card', () => {
  const W = 600, H = 400, data = new Uint8ClampedArray(W * H * 4).fill(225);
  const rect = (x0, y0, w, h, inner) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const o = (y * W + x) * 4, edge = x < x0 + 6 || x >= x0 + w - 6 || y < y0 + 6 || y >= y0 + h - 6;
    const c = edge ? [20, 20, 22] : inner; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255; } };
  rect(30, 40, 126, 176, [180, 140, 90]); rect(200, 40, 126, 176, [90, 120, 200]); rect(360, 60, 176, 126, [200, 190, 120]);   // the last one sideways
  rect(60, 300, 200, 40, [30, 30, 30]);   // a dark bar: wrong shape
  const found = B.findCards({ width: W, height: H, data }, { cardWork: 600 });
  assert.equal(found.length, 3);
  for (const c of found) assert.ok(Math.abs(c.w / c.h - 126 / 176) < 0.04);
});

// ---------- copies behind a card counted as one ----------
// a card with print of its own (colour blocks), n copies one step apart to the left or upwards, the front one last
function printed(n, { left = true, step = 30, other = false } = {}) {
  const W = 800, H = 500, data = new Uint8ClampedArray(W * H * 4).fill(255), w = 180, h = Math.round(w / B.CARD.aspect), x0 = 420, y0 = 200;
  for (let i = 0; i < W * H; i++) data.set([60, 90, 80], i * 4);
  const hue = (a, b, k) => [(a * 73 + b * 151 + k * 37) % 255, (a * 199 + b * 41 + k * 91) % 255, (a * 29 + b * 113 + k * 53) % 255];
  for (let i = n - 1; i >= 0; i--) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const px = x0 + x - (left ? i * step : 0), py = y0 + y - (left ? 0 : i * step); if (px < 0 || py < 0 || px >= W || py >= H) continue;
    const edge = x < 5 || y < 5 || x >= w - 5 || y >= h - 5; data.set(edge ? [20, 20, 22] : hue(Math.floor(x / 12), Math.floor(y / 12), other && i ? 5 : 0), (py * W + px) * 4); }
  return { img: { width: W, height: H, data }, card: [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]] };
}
test('copies behind the front card are counted by the strip they show: to the left, upwards, or none', () => {
  for (const [n, o] of [[1, {}], [3, {}], [4, { step: 34 }], [3, { left: false }]]) { const { img, card } = printed(n, o); assert.equal(B.copiesBehind(img, card).count, n, JSON.stringify([n, o])); }
});
test('a different card behind is not a copy', () => {
  const { img, card } = printed(2, { other: true }); assert.equal(B.copiesBehind(img, card).count, 1);
});
test('a stack counted as one: "1" only for a recognised card with nothing behind; found copies stay to be checked; else asked', () => {
  const one = { count: 1, uncertain: false, symbols: [] }, a = printed(1), c = printed(3);
  assert.deepEqual((({ count, ask, uncertain }) => ({ count, ask, uncertain }))(B.settleCount(a.img, one, { card: a.card, score: 0.9 })), { count: 1, ask: false, uncertain: false });
  assert.deepEqual((({ count, ask, uncertain }) => ({ count, ask, uncertain }))(B.settleCount(c.img, one, { card: c.card, score: 0.9 })), { count: 3, ask: false, uncertain: true });
  assert.equal(B.settleCount(a.img, one, { card: a.card, score: 0.6 }).ask, true); assert.equal(B.settleCount(a.img, one, null).ask, true);
  const fan = { count: 4, uncertain: false }; assert.equal(B.settleCount(a.img, fan, null), fan);
});

// ---------- versions whose art is alike ----------
test('versions of one card with alike art are never told apart by the art alone (Tinker Bell 33/P3 and 34/P3)', () => {
  const meta = JSON.parse(fs.readFileSync(new URL('../site/data/scan-index.json', import.meta.url))), b = fs.readFileSync(new URL('../site/data/scan-index.bin', import.meta.url)), D = new Int8Array(b.buffer, b.byteOffset, b.length);
  const norm = meta.ids.map((_, i) => Math.hypot(...D.subarray(i * meta.dims, (i + 1) * meta.dims)));
  const names = new Map(JSON.parse(fs.readFileSync(new URL('../site/data/cards.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')).cards.map((c) => [c.card_id, c.name_en]));
  const alike = B.alikeVersions({ ids: meta.ids, D, dims: meta.dims, norm }, (id) => names.get(id));
  assert.deepEqual([...alike.get('DLPC1-33-P3')].sort(), ['DLPC1-33-P3', 'DLPC1-34-P3']);   // the Legendary has other art
  assert.ok(alike.get('LOR9-73').includes('LOR4-87')); assert.equal(alike.get('LOR13-92'), undefined);
  const d = B.decideCard([], B.artList([{ id: 'DLPC1-33-P3', score: 0.9, group: [] }, { id: 'LOR1-1', score: 0.4 }], alike), has, PS.parseCollector);
  assert.equal(d.id, null); assert.deepEqual([...d.options].sort(), ['DLPC1-33-P3', 'DLPC1-34-P3']);
});
