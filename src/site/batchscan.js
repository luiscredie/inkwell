// Escanear lote (beta): several stacks of identical cards in one photo. For each stack: the card (collector code first,
// the art as fallback) and how many copies (the ink-cost symbols that show, one per card). Pure functions on RGBA images
// ({ width, height, data }), shared by the page (src/site/lote/lote.template.html) and Node (tools/batchscan.test.mjs,
// tools/batchscan-bench.mjs).
//
//   BATCH.detectSymbols(img)            -> [{ x, y, r, score }]       the ink-cost symbols, in image pixels
//   BATCH.groupStacks(symbols)          -> [{ symbols, axis, count, gaps, uncertain }]   one per stack
//   BATCH.frontHypotheses(stack)        -> [{ end, up, quad }]        where the front card can be (portrait quad)
//   BATCH.CARD                          card geometry measured on the catalogue's images (portrait, ink symbol top-left)
//   BATCH.decideCard(ocr, art, has)     -> { id, by, confidence, note }   collector code first, art only as fallback
//
// The ink-cost symbol of an inkable card is a light gold disc with a dark hexagon in the middle (the cost, in white,
// inside the hexagon). That shape is what is found: a ring of gold all around a darker hole. A stack of copies fanned
// out shows one such symbol per card, in a row at regular steps; the number in the symbol is not read: counting the
// symbols counts the cards (five symbols showing "1" = five copies).
(function (root) {
  "use strict";

  // Card geometry relative to its ink symbol, as fractions of the card's width W and height H, portrait (the catalogue
  // stores locations portrait too, symbol top-left). Measured on LOR14-111 / LOR14-136 (1468 × 2048).
  const CARD = { aspect: 63 / 88, sx: 0.098, sy: 0.076, sr: 0.079 };   // symbol centre (sx·W, sy·H), radius sr·W

  // ---------- colour ----------
  // gold ("tan"): hue 25-58°, saturation 0.18-0.70, value ≥ 0.58 (the disc under room light, with some glare)
  // the gold of the ink symbol's ring, in HSV (hue in degrees)
  const GOLD = { h0: 25, h1: 58, s0: 0.18, s1: 0.7, v0: 0.58 }, WARM_GOLD = { h0: 18, h1: 50, s0: 0.25, s1: 0.85, v0: 0.32 }, PALE_GOLD = { h0: 22, h1: 62, s0: 0.08, s1: 0.45, v0: 0.55 };
  function maps(img, k, o = {}) {
    const G = o.gold || GOLD;
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k)), n = w * h;
    const tan = new Uint8Array(n), warm = new Uint8Array(n), V = new Float32Array(n), L = new Float32Array(n), st = 1 / k, { data, width: W0, height: H0 } = img;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // box average of the source pixels (sub-sampled), so a small working copy still sees the disc's colour
      const x0 = Math.floor(x * st), y0 = Math.floor(y * st), x1 = Math.min(W0, Math.max(x0 + 1, Math.floor((x + 1) * st))), y1 = Math.min(H0, Math.max(y0 + 1, Math.floor((y + 1) * st)));
      const sx = Math.max(1, (x1 - x0) >> 1), sy = Math.max(1, (y1 - y0) >> 1);
      let r = 0, g = 0, b = 0, c = 0;
      for (let yy = y0; yy < y1; yy += sy) for (let xx = x0; xx < x1; xx += sx) { const o = (yy * W0 + xx) * 4; r += data[o]; g += data[o + 1]; b += data[o + 2]; c++; }
      r /= c * 255; g /= c * 255; b /= c * 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, i = y * w + x;
      V[i] = mx; L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      if (d <= 1e-6 || mx <= 0) continue;
      const s = d / mx; let hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hue *= 60; if (hue < 0) hue += 360;
      if (hue >= G.h0 && hue <= G.h1 && s >= G.s0 && s <= G.s1 && mx >= G.v0) tan[i] = 1;
      if (hue >= 15 && hue <= 65 && s >= 0.12 && mx >= 0.35) warm[i] = 1;   // loose: the thin gold outline of an uninkable card's symbol
    }
    // integral of tan, for a quick "is there enough gold around here" test
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += tan[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
    return { w, h, k, tan, warm, V, L, I };
  }
  const boxTan = (M, x0, y0, x1, y1) => { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(M.w, x1); y1 = Math.min(M.h, y1); if (x1 <= x0 || y1 <= y0) return 0;
    const W = M.w + 1; return (M.I[y1 * W + x1] - M.I[y0 * W + x1] - M.I[y1 * W + x0] + M.I[y0 * W + x0]) / ((x1 - x0) * (y1 - y0)); };

  // ---------- the symbol ----------
  const RING = 32, HOLE = 16, SECT = 8;
  const ringPts = (n, f) => Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n) * f, Math.sin((2 * Math.PI * i) / n) * f]);
  const P_RING = [0.68, 0.84].map((f) => ringPts(RING, f)), P_HOLE = ringPts(HOLE, 0.36), P_OUT = ringPts(RING, 1.32);
  // score of a symbol of radius R centred on (cx, cy) in the working maps; 0 = not a symbol
  function symbolScore(M, cx, cy, R) {
    const { w, h, tan, V } = M, at = (x, y) => { const xi = Math.round(x), yi = Math.round(y); return xi < 0 || yi < 0 || xi >= w || yi >= h ? -1 : yi * w + xi; };
    // the ring: gold all around (most sectors), the hole: not gold and darker than the ring
    const sect = new Float32Array(SECT); let ringTan = 0, ringV = 0, n = 0;
    // (speed, same result) after the inner ring, stop when the outer one could no longer bring the mean to 0.62
    for (let r = 0; r < P_RING.length; r++) { const P = P_RING[r];
      for (let i = 0; i < RING; i++) { const j = at(cx + P[i][0] * R, cy + P[i][1] * R); if (j < 0) return 0; const t = tan[j]; ringTan += t; ringV += V[j]; n++; sect[Math.floor((i * SECT) / RING)] += t; }
      if (ringTan + RING * (P_RING.length - 1 - r) < 0.62 * RING * P_RING.length) return 0; }
    ringTan /= n; ringV /= n;
    if (ringTan < 0.62) return 0;
    let goodSect = 0; for (let s = 0; s < SECT; s++) if (sect[s] / ((RING / SECT) * P_RING.length) >= 0.5) goodSect++;
    if (goodSect < SECT - 1) return 0;   // one sector may be covered (the next card's border over a partly hidden symbol)
    let holeTan = 0, holeV = 0;
    for (const [dx, dy] of P_HOLE) { const j = at(cx + dx * R, cy + dy * R); if (j < 0) return 0; holeTan += tan[j]; holeV += V[j]; }
    holeTan /= HOLE; holeV /= HOLE;
    if (holeTan > 0.45 || holeV > ringV - 0.1) return 0;
    // outside: not one big gold area (a yellow text box, gold art)
    let outTan = 0; for (const [dx, dy] of P_OUT) { const j = at(cx + dx * R, cy + dy * R); outTan += j < 0 ? 0 : tan[j]; } outTan /= RING;
    if (outTan > 0.8) return 0;
    return ringTan * (1 - holeTan) * (1 - 0.5 * outTan) * Math.min(1, (ringV - holeV) / 0.3) * (goodSect / SECT);
  }



  // ---------- a symbol half covered by the next card's frame, between two counted symbols of the same fan ----------
  // At the fan's own radius: a continuous gold arc (≥ 135°) with the dark hole inside it, and where the arc stops,
  // the covering card's dark frame. Never looked for beyond a fan's ends or where nothing at all shows (no hidden copies).
  function partialScore(M, cx, cy, R, full = false) {
    const { w, h, tan, warm, L } = M, N = 16, at = (x, y) => { const xi = Math.round(x), yi = Math.round(y); return xi < 0 || yi < 0 || xi >= w || yi >= h ? -1 : yi * w + xi; };
    const gold = new Array(N), dark = new Array(N);
    for (let i = 0; i < N; i++) { const a = (2 * Math.PI * i) / N, c = Math.cos(a), s = Math.sin(a);
      const j1 = at(cx + c * 0.7 * R, cy + s * 0.7 * R), j2 = at(cx + c * 0.86 * R, cy + s * 0.86 * R), jh = at(cx + c * 0.34 * R, cy + s * 0.34 * R);
      if (j1 < 0 || j2 < 0 || jh < 0) return 0;
      const g = (tan[j1] || warm[j1]) && (tan[j2] || warm[j2]);
      gold[i] = g && !tan[jh] && L[jh] < Math.min(L[j1], L[j2]) - 0.08;   // ring gold, the hole darker just inside it
      dark[i] = L[j1] < 0.33 && L[j2] < 0.33; }
    let run = 0, best = 0; for (let i = 0; i < 2 * N; i++) { run = gold[i % N] ? run + 1 : 0; best = Math.max(best, Math.min(run, N)); }
    if (best < 6 || (best > 13 && !full)) return 0;   // under 135° is noise; a full ring only where a whole step is missing
    if (best > 13) return best / N;
    const rest = gold.map((g, i) => !g).reduce((a, v, i) => a + (v && dark[i] ? 1 : 0), 0), restN = gold.filter((g) => !g).length;
    if (rest < 0.7 * restN) return 0;      // the arc ends at a dark frame (the card that covers it), not at art or table
    return best / N;
  }
  function addPartials(M, row, opts = {}) {
    const k = M.k, R = row.r * k, syms = row.symbols.map((q) => ({ ...q, X: q.x * k, Y: q.y * k })), found = [];
    const pos = (q) => (q.X - syms[0].X) * row.axis[0] + (q.Y - syms[0].Y) * row.axis[1];
    syms.sort((a, b) => pos(a) - pos(b));
    const gaps = syms.slice(1).map((b, i) => Math.hypot(b.X - syms[i].X, b.Y - syms[i].Y)), med = median(gaps);
    for (let i = 0; i + 1 < syms.length; i++) {
      const a = syms[i], b = syms[i + 1], d = gaps[i];
      // only where this pair is spaced wider than the fan's usual step: a covered card leaves its trace there
      if (d < 3 * R || d < (opts.partialGap ?? 1.12) * med) continue;
      const full = d >= 4.3 * R, ux = (b.X - a.X) / d, uy = (b.Y - a.Y) / d; let best = null;
      for (let t = 1.5 * R; t <= d - 1.5 * R; t += 1) for (let o = -0.3 * R; o <= 0.31 * R; o += 1) {
        const x = a.X + ux * t - uy * o, y = a.Y + uy * t + ux * o, s = partialScore(M, x, y, R, full);
        if (s && (!best || s > best.s)) best = { x, y, s }; }
      if (best && best.s >= (opts.partialMin ?? 0.4)) found.push({ x: best.x / k, y: best.y / k, r: row.r, score: Math.round(best.s * 1000) / 1000, by: best.s > 13 / 16 ? "fileira (vão)" : "parcial (encoberto)", partial: true });
    }
    // a suggestion, not a count: the person confirms it (an arc can also be the rest of a symbol already counted)
    if (!found.length) return row;
    return { ...row, maybe: found, uncertain: true };
  }

  // ---------- the uninkable card's symbol: a thin gold hexagon, dark inside, the white cost in the middle ----------
  // R = the hexagon's circumradius (about 0.65 of the gold disc's radius on the same photo)
  const HEX_RAYS = 12, HEX_RAD = [0.8, 0.86, 0.92, 0.98, 1.04], HEX_TO_DISC = 0.65;
  const HEX_C = Array.from({ length: 16 }, (_, i) => Math.cos((2 * Math.PI * i) / 16)), HEX_S = Array.from({ length: 16 }, (_, i) => Math.sin((2 * Math.PI * i) / 16));
  function hexScore(M, cx, cy, R) {
    const { w, h, L, warm } = M, at = (x, y) => { const xi = Math.round(x), yi = Math.round(y); return xi < 0 || yi < 0 || xi >= w || yi >= h ? -1 : yi * w + xi; };
    let dark = 0; for (let i = 0; i < 16; i++) { const j = at(cx + HEX_C[i] * 1.32 * R, cy + HEX_S[i] * 1.32 * R); if (j < 0) return 0; if (L[j] < 0.33) dark++; else if (i + 1 - dark > 5) return 0; }
    if (dark < 11) return 0;   // on the card's dark frame (most of the way round: a neighbour card's light edge may cross it)
    let cmax = 0; for (let dy = -0.3; dy <= 0.31; dy += 0.15) for (let dx = -0.3; dx <= 0.31; dx += 0.15) cmax = Math.max(cmax, L[at(cx + dx * R, cy + dy * R)]);
    if (cmax < 0.5) return 0;          // the white number
    let good = 0, gold = 0, con = 0, inn = 0;
    for (let i = 0; i < HEX_RAYS; i++) { const a = (2 * Math.PI * (i + 0.5)) / HEX_RAYS, c = Math.cos(a), s = Math.sin(a); let mx = 0, mj = -1;
      for (const f of HEX_RAD) { const j = at(cx + c * f * R, cy + s * f * R); if (L[j] > mx) { mx = L[j]; mj = j; } }
      const ji = at(cx + c * 0.6 * R, cy + s * 0.6 * R), jo = at(cx + c * 1.32 * R, cy + s * 1.32 * R); inn += L[ji];
      const d = mx - Math.max(L[ji], L[jo]); if (d >= 0.15) good++; if (warm[mj]) gold++; con += d; }
    if ((inn /= HEX_RAYS) > 0.35 || good < 10 || gold < 7) return 0;
    return (good / HEX_RAYS) * Math.min(1, con / HEX_RAYS / 0.35);
  }
  // uninkable symbols at the size the gold discs set (rRef, working px), away from gold symbols; r = the disc-equivalent radius
  function detectHex(M, rRef, ink, opts = {}) {
    const cand = [], lo = (opts.hexLo ?? 0.5) * rRef, hi = (opts.hexHi ?? 0.8) * rRef;
    for (let R = lo; R <= hi; R *= 1.08) { const st = Math.max(1, Math.floor(R / 4));
      for (let y = Math.ceil(2 * R); y < M.h - 2 * R; y += st) for (let x = Math.ceil(2 * R); x < M.w - 2 * R; x += st) {
        if (boxTan(M, Math.round(x - R), Math.round(y - R), Math.round(x + R), Math.round(y + R)) >= 0.2) continue;   // a gold disc, not a thin outline
        const s = hexScore(M, x, y, R); if (s > 0) cand.push({ x, y, R, s }); } }
    cand.sort((a, b) => b.s - a.s); const keep = [];
    for (const c of cand) if (!keep.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < 1.2 * Math.max(q.R, c.R)) && !ink.some((q) => Math.hypot(q.x * M.k - c.x, q.y * M.k - c.y) < 1.6 * q.r * M.k)) keep.push(c);
    return keep.filter((c) => c.s >= (opts.hexMin ?? 0.6)).map((c) => ({ x: c.x / M.k, y: c.y / M.k, r: c.R / HEX_TO_DISC / M.k, hr: c.R / M.k, score: Math.round(c.s * 1000) / 1000, by: "hexágono (sem tinta)", hex: true }));
  }

  // All symbols in the photo. Works on a copy whose long side is `work` px; radii from rMin to rMax (fractions of the long
  // side), so a stack photographed from near or far is found the same way.
  function detectSymbols(img, opts = {}) {
    const work = opts.work || 1000, k = Math.min(1, work / Math.max(img.width, img.height)), M = maps(img, k, opts), long = Math.max(M.w, M.h);
    const rMin = Math.max(4, (opts.rMin || 0.006) * long), rMax = (opts.rMax || 0.035) * long, cand = [];
    for (let R = rMin; R <= rMax; R *= 1.12) {
      const step = Math.max(1, Math.floor(R / 4));
      for (let y = Math.ceil(R * 1.35); y < M.h - R * 1.35; y += step) for (let x = Math.ceil(R * 1.35); x < M.w - R * 1.35; x += step) {
        const bt = boxTan(M, Math.round(x - R), Math.round(y - R), Math.round(x + R), Math.round(y + R));
        if (bt < (opts.boxMin ?? 0.18) || bt > 0.95) continue;   // a disc with a hole fills a fifth (thin ring around a big hexagon, set 14 frames) to three quarters of its box with gold
        const s = symbolScore(M, x, y, R); if (s > 0) cand.push({ x, y, r: R, score: s });
      }
    }
    // refine each candidate on a finer grid around it, then keep the best one per place
    for (const c of cand) { const st = Math.max(1, Math.floor(c.r / 4)); let best = c;
      for (let dy = -st; dy <= st; dy++) for (let dx = -st; dx <= st; dx++) for (const f of [0.94, 1, 1.06]) { const s = symbolScore(M, c.x + dx, c.y + dy, c.r * f); if (s > best.score) best = { x: c.x + dx, y: c.y + dy, r: c.r * f, score: s }; }
      Object.assign(c, best); }
    cand.sort((a, b) => b.score - a.score);
    const keep = [];
    for (const c of cand) if (!keep.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < 1.1 * Math.max(q.r, c.r))) keep.push(c);
    const minScore = opts.minScore ?? 0.3;
    const out = keep.filter((c) => c.score >= minScore).map((c) => ({ x: c.x / k, y: c.y / k, r: c.r / k, score: Math.round(c.score * 1000) / 1000, by: "cor" }));
    if (opts.withMaps) out.maps = M;
    return out;
  }

  // ---------- whole cards, by their outline ----------
  // Single cards laid side by side on a plain surface show their whole outline: a card is a blob that is not the
  // background, as long as a card (63 × 88) and filling its rectangle. Found first, a card needs no symbol to be seen
  // (glare on the symbol, an uninkable card), and nothing inside it (an ink icon in its rules text, a stat badge) can
  // be taken for another card. The background is the colour of the photo's edges, or any pale grey-white.
  // Returns [{ quad: [4 points, image px, clockwise], w, h, area }] — not yet oriented.
  function findCards(img, opts = {}) {
    // Each card's black frame against the table. Under strong light the frame reads mid-grey, so "dark" is taken
    // against the brightest thing nearby (a running maximum a few card-borders wide), not a fixed level; the thin strip
    // of table between neighbours stays bright and keeps them apart. A few sizes and openings, as each separates some
    // pairs the others join; the same card found twice is kept once, with the most frame.
    const out = [];
    for (const [work, rel, rad] of opts.cardPasses || [[750, 0.72, 0], [750, 0.72, 1], [1050, 0.72, 1], [750, 0.8, 1]]) {
      const k = Math.min(1, work / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k)), n = w * h;
      const L = lumaDown(img, k, w, h), win = Math.max(3, Math.round(0.06 * Math.min(w, h))) | 1, mx = maxFilter(L, w, h, win), fg = new Uint8Array(n);
      for (let i = 0; i < n; i++) fg[i] = L[i] < rel * mx[i] ? 1 : 0;
      const M = rad ? morph(morph(fg, w, h, true, rad), w, h, false, rad) : fg;
      for (const c of blobCards(M, fg, w, h, k, opts)) out.push(c);
    }
    out.sort((a, b) => b.frame - a.frame);
    const keep = [], ctr = (c) => c.quad.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    for (const c of out) { const m = ctr(c); if (!keep.some((o) => { const p = ctr(o); return Math.hypot(p[0] - m[0], p[1] - m[1]) < 0.4 * Math.min(o.w, c.w); })) keep.push(c); }
    // cards on one table are one size: a blob of two or three joined cards that happened to look like one goes
    const mw = median(keep.map((c) => c.w)), mh = median(keep.map((c) => c.h)), cards = [];
    for (const c of keep) {
      if (keep.length < 3 || (c.w < 1.25 * mw && c.w > 0.75 * mw)) { cards.push(c); continue; }
      // two or three cards side by side whose frames touch: one blob a card tall and two or three cards wide; cut it
      const nSide = Math.round(c.h / mw);
      if (nSide < 2 || nSide > 3 || Math.abs(c.w / mh - 1) > 0.15 || Math.abs(c.h / (nSide * mw) - 1) > 0.15) continue;
      const Q = c.quad, s01 = Math.hypot(Q[1][0] - Q[0][0], Q[1][1] - Q[0][1]), s12 = Math.hypot(Q[2][0] - Q[1][0], Q[2][1] - Q[1][1]);
      const [p0, p1, p2, p3] = s01 >= s12 ? Q : [Q[1], Q[2], Q[3], Q[0]], at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      for (let j = 0; j < nSide; j++) cards.push({ quad: [at(p0, p1, j / nSide), at(p0, p1, (j + 1) / nSide), at(p3, p2, (j + 1) / nSide), at(p3, p2, j / nSide)], w: c.h / nSide, h: c.w, aspect: c.h / nSide / c.w, frame: c.frame, split: nSide });
    }
    return cards;
  }
  function lumaDown(img, k, w, h) {
    const { data, width: W0, height: H0 } = img, st = 1 / k, L = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * st), y0 = Math.floor(y * st), x1 = Math.min(W0, Math.max(x0 + 1, Math.floor((x + 1) * st))), y1 = Math.min(H0, Math.max(y0 + 1, Math.floor((y + 1) * st)));
      let s = 0, c = 0; const sx = Math.max(1, (x1 - x0) >> 1), sy = Math.max(1, (y1 - y0) >> 1);
      for (let yy = y0; yy < y1; yy += sy) for (let xx = x0; xx < x1; xx += sx) { const o = (yy * W0 + xx) * 4; s += 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]; c++; }
      L[y * w + x] = s / c; }
    return L;
  }
  // running maximum over a win × win square (separable, a monotone deque per line)
  function maxFilter(src, w, h, win) {
    const r = win >> 1, tmp = new Float32Array(w * h), out = new Float32Array(w * h), q = new Int32Array(Math.max(w, h));
    const line = (get, set, len) => { let hd = 0, tl = 0;
      for (let i = 0; i < len + r; i++) { if (i < len) { const v = get(i); while (tl > hd && get(q[tl - 1]) <= v) tl--; q[tl++] = i; }
        const c = i - r; if (c >= 0) { while (q[hd] < c - r) hd++; set(c, get(q[hd])); } } };
    for (let y = 0; y < h; y++) line((i) => src[y * w + i], (i, v) => { tmp[y * w + i] = v; }, w);
    for (let x = 0; x < w; x++) line((i) => tmp[i * w + x], (i, v) => { out[i * w + x] = v; }, h);
    return out;
  }
  function morph(src, w, h, erode, rad) {
    // separable square erosion / dilation
    const n = w * h, tmp = new Uint8Array(n), out = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = erode ? 1 : 0; for (let d = -rad; d <= rad; d++) { const xx = x + d, s = xx < 0 || xx >= w ? 0 : src[y * w + xx]; if (erode ? !s : s) { v = erode ? 0 : 1; break; } } tmp[y * w + x] = v; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = erode ? 1 : 0; for (let d = -rad; d <= rad; d++) { const yy = y + d, s = yy < 0 || yy >= h ? 0 : tmp[yy * w + x]; if (erode ? !s : s) { v = erode ? 0 : 1; break; } } out[y * w + x] = v; }
    return out;
  }
  // blobs that are a card: as long as a card (63 × 88) and dark nearly all the way round just inside their rectangle
  function blobCards(M, fg, w, h, k, opts) {
    const n = w * h, lab = new Int32Array(n).fill(-1), q = new Int32Array(n), out = [];
    for (let s0 = 0; s0 < n; s0++) if (M[s0] && lab[s0] < 0) {
      let head = 0, tail = 0, edge = 0; q[tail++] = s0; lab[s0] = 1; const pts = [];
      while (head < tail) { const i = q[head++], x = i % w, y = (i - x) / w; pts.push(i); if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge++;
        if (x > 0 && M[i - 1] && lab[i - 1] < 0) { lab[i - 1] = 1; q[tail++] = i - 1; }
        if (x < w - 1 && M[i + 1] && lab[i + 1] < 0) { lab[i + 1] = 1; q[tail++] = i + 1; }
        if (y > 0 && M[i - w] && lab[i - w] < 0) { lab[i - w] = 1; q[tail++] = i - w; }
        if (y < h - 1 && M[i + w] && lab[i + w] < 0) { lab[i + w] = 1; q[tail++] = i + w; } }
      if (pts.length < (opts.cardMinArea ?? 0.003) * n || pts.length > 0.5 * n || edge > 2) continue;
      const rect = minAreaRect(pts.map((i) => [i % w, Math.floor(i / w)])); if (!rect) continue;
      const short = Math.min(rect.a, rect.b), long = Math.max(rect.a, rect.b), aspect = short / long;
      // a card (63 × 88, up to 0.86 when the phone is tilted and the far cards look shorter: 09/12/2026), or three side
      // by side whose frames touch (88 × 189), cut apart later
      const three = aspect > 0.42 && aspect < 0.52;
      if (short * long < (opts.cardMinArea ?? 0.003) * 3 * n || (!three && (aspect < (opts.aspectLo ?? 0.66) || aspect > (opts.aspectHi ?? 0.86)))) continue;
      const [a0, a1, a2, a3] = rect.pts, cx = (a0[0] + a2[0]) / 2, cy = (a0[1] + a2[1]) / 2;
      let ring = 0, tot = 0;
      for (const [p0, p1] of [[a0, a1], [a1, a2], [a2, a3], [a3, a0]]) for (let t = 0.04; t < 0.97; t += 0.02) {
        const ex = p0[0] + (p1[0] - p0[0]) * t, ey = p0[1] + (p1[1] - p0[1]) * t; let hit = 0;
        for (const f of [0.012, 0.022, 0.032]) { const x = Math.round(ex + (cx - ex) * f * 2), y = Math.round(ey + (cy - ey) * f * 2); if (x >= 0 && y >= 0 && x < w && y < h && fg[y * w + x]) hit = 1; }
        ring += hit; tot++; }
      if (ring / tot < (three ? 0.65 : opts.frameCover ?? 0.8)) continue;
      out.push({ quad: rect.pts.map(([x, y]) => [(x + 0.5) / k, (y + 0.5) / k]), w: short / k, h: long / k, aspect, frame: ring / tot });
    }
    return out;
  }
  // minimum-area rectangle around points (convex hull + rotating edges); { pts: 4 corners clockwise, a, b side lengths }
  function minAreaRect(P) {
    const pts = P.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]); if (pts.length < 3) return null;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
    for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    const hull = lo.slice(0, -1).concat(up.slice(0, -1)); let best = null;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!L) continue;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L; let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const p of hull) { const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const area = (u1 - u0) * (v1 - v0); if (!best || area < best.area) best = { area, ux, uy, u0, u1, v0, v1 };
    }
    if (!best) return null;
    const { ux, uy, u0, u1, v0, v1 } = best, at = (u, v) => [u * ux - v * uy, u * uy + v * ux];
    return { pts: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], a: u1 - u0 + 1, b: v1 - v0 + 1 };
  }
  // A found card as a "stack" of one: its symbol where the card geometry puts it, for the orientation (of the two
  // portrait ones) where a symbol — gold disc or uninkable hexagon — actually is; both when neither shows clearly.
  function cardStack(c, M, seen = []) {
    const ctr = c.quad.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
    // the long axis
    const e0 = [c.quad[1][0] - c.quad[0][0], c.quad[1][1] - c.quad[0][1]], e1 = [c.quad[2][0] - c.quad[1][0], c.quad[2][1] - c.quad[1][1]];
    const L = Math.hypot(...e0) >= Math.hypot(...e1) ? e0 : e1, nL = Math.hypot(...L), ax = [L[0] / nL, L[1] / nL];
    const W = c.w, H = c.h, opts = [];
    for (const up of [[-ax[0], -ax[1]], ax]) {
      const right = [-up[1], up[0]], down = [-up[0], -up[1]];
      const tl = [ctr[0] - right[0] * W / 2 - down[0] * H / 2, ctr[1] - right[1] * W / 2 - down[1] * H / 2];
      const s = { x: tl[0] + right[0] * CARD.sx * W + down[0] * CARD.sy * H, y: tl[1] + right[1] * CARD.sx * W + down[1] * CARD.sy * H, r: CARD.sr * W };
      const near = seen.filter((q) => Math.hypot(q.x - s.x, q.y - s.y) < 0.9 * s.r && q.r > 0.6 * s.r && q.r < 1.5 * s.r);
      let sc = near.length ? Math.max(...near.map((q) => Math.max(0.5, q.score || 0))) : 0; const K = M.k;
      for (const f of [0.9, 1, 1.1]) for (const d of [-0.15, 0, 0.15]) for (const e of [-0.15, 0, 0.15]) {
        const cx = (s.x + d * s.r) * K, cy = (s.y + e * s.r) * K, R = s.r * f * K;
        sc = Math.max(sc, symbolScore(M, cx, cy, R), hexScore(M, cx, cy, R * 0.7)); }
      opts.push({ up, s, sc });
    }
    opts.sort((a, b) => b.sc - a.sc);
    const sure = opts[0].sc >= 0.3 && opts[0].sc - opts[1].sc >= 0.15, ups = sure ? [opts[0].up] : opts.map((o) => o.up);
    const sym = { ...opts[0].s, score: Math.round(opts[0].sc * 1000) / 1000, by: "contorno da carta" };
    return { symbols: [sym], outliers: [], axis: [1, 0], center: [sym.x, sym.y], r: sym.r, step: 0, count: 1, gaps: 0, uncertain: false, ups, card: c.quad, byOutline: true };
  }

  // ---------- stacks ----------
  // Symbols of one stack: about the same size, in a row, each within a few radii of the next. Connected chains of such
  // symbols are the stacks; a chain is checked to be (roughly) straight. Gaps of about twice the usual step mean a card
  // whose symbol is hidden or was not seen: the count does not include it, the stack is marked uncertain.
  function groupStacks(sym, opts = {}) {
    const n = sym.length, parent = sym.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const reach = opts.reach || 4.6;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = sym[i], b = sym[j], r = Math.max(a.r, b.r), ratio = Math.max(a.r, b.r) / Math.min(a.r, b.r), d = Math.hypot(a.x - b.x, a.y - b.y);
      if (ratio < 1.35 && d > 1.2 * r && d < reach * r) parent[find(i)] = find(j);
    }
    const groups = new Map(); sym.forEach((s, i) => { const g = find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(s); });
    const out = [];
    for (const g of groups.values()) {
      // principal axis
      const mx = g.reduce((a, s) => a + s.x, 0) / g.length, my = g.reduce((a, s) => a + s.y, 0) / g.length;
      let sxx = 0, sxy = 0, syy = 0; for (const s of g) { sxx += (s.x - mx) ** 2; sxy += (s.x - mx) * (s.y - my); syy += (s.y - my) ** 2; }
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), axis = g.length > 1 ? [Math.cos(th), Math.sin(th)] : [1, 0];
      const along = (s) => (s.x - mx) * axis[0] + (s.y - my) * axis[1], across = (s) => -(s.x - mx) * axis[1] + (s.y - my) * axis[0];
      const S = g.slice().sort((a, b) => along(a) - along(b)), rMed = median(S.map((s) => s.r));
      const off = S.filter((s) => Math.abs(across(s)) > 1.2 * rMed);   // not on the row: not counted, shown as doubtful
      const row = S.filter((s) => !off.includes(s));
      const steps = row.slice(1).map((s, i) => along(s) - along(row[i])), step = median(steps);
      const gaps = steps.filter((d) => step > 0 && d > 1.7 * step).length;
      out.push({ symbols: row, outliers: off, axis, center: [mx, my], r: rMed, step: step || 0, count: row.length, gaps,
        uncertain: gaps > 0 || off.length > 0 || row.length === 1 });
    }
    return out.sort((a, b) => a.center[1] - b.center[1] || a.center[0] - b.center[0]);
  }
  function pointInQuad(p, Q) { let sgn = 0; for (let i = 0; i < 4; i++) { const a = Q[i], b = Q[(i + 1) % 4], c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]); if (c !== 0) { if (sgn && Math.sign(c) !== sgn) return false; sgn = Math.sign(c); } } return true; }
  function median(a) { const s = a.filter((v) => isFinite(v)).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; }


  // ---------- the rest of a row ----------
  // The colour test misses symbols washed out by glare (the gold turns almost white, the hexagon light). Once a row is
  // known from its clear symbols, the others are searched along the same line with a template made from that row's own
  // clear symbols (same light, same orientation, same size): normalised correlation of the luma, which does not depend
  // on contrast. A symbol is accepted on the row's line, one step (or a whole number of steps) from the others.
  function sampler(M) { const { w, h, L } = M; return (x, y) => { x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y)); const xi = x | 0, yi = y | 0, ax = x - xi, ay = y - yi, o = yi * w + xi;
    return (L[o] * (1 - ax) + L[o + 1] * ax) * (1 - ay) + (L[o + w] * (1 - ax) + L[o + w + 1] * ax) * ay; }; }
  const TP = 15;   // template: TP × TP samples over a square of 2.4 radii, in the row's frame
  function patch(at, cx, cy, R, ax) {   // luma patch around (cx, cy), axis-aligned to the row, normalised (mean 0, norm 1)
    const v = new Float32Array(TP * TP), e = (2.4 * R) / (TP - 1); let m = 0;
    for (let j = 0; j < TP; j++) for (let i = 0; i < TP; i++) { const u = (i - (TP - 1) / 2) * e, t = (j - (TP - 1) / 2) * e; v[j * TP + i] = at(cx + u * ax[0] - t * ax[1], cy + u * ax[1] + t * ax[0]); m += v[j * TP + i]; }
    m /= v.length; let q = 0; for (let i = 0; i < v.length; i++) { v[i] -= m; q += v[i] * v[i]; } q = Math.sqrt(q) || 1; for (let i = 0; i < v.length; i++) v[i] /= q;
    return v;
  }
  const ncc = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d; };
  function extendRow(M, row, opts = {}) {
    const at = sampler(M), k = M.k, ax = row.axis, R = row.r * k, seeds = row.symbols.map((s) => [s.x * k, s.y * k]);
    if (!seeds.length) return row;
    const T = new Float32Array(TP * TP); for (const [x, y] of seeds) { const p = patch(at, x, y, R, ax); for (let i = 0; i < T.length; i++) T[i] += p[i]; }
    let q = 0; for (const v of T) q += v * v; q = Math.sqrt(q) || 1; for (let i = 0; i < T.length; i++) T[i] /= q;
    const c = [row.center[0] * k, row.center[1] * k], pos = (s) => (s[0] - c[0]) * ax[0] + (s[1] - c[1]) * ax[1], off = (s) => -(s[0] - c[0]) * ax[1] + (s[1] - c[1]) * ax[0];
    const line = seeds.map(off).reduce((a, b) => a + b, 0) / seeds.length, P = seeds.map(pos).sort((a, b) => a - b);
    const step = row.step > 0 ? row.step * k : 2.8 * R;
    // scan the line from one step before the first symbol to one step after the last, every pixel, ±R/3 across
    const lo = P[0] - step * (opts.beyond ?? 1.25), hi = P[P.length - 1] + step * (opts.beyond ?? 1.25), found = [];
    for (let t = lo; t <= hi; t += 1) {
      let best = -1, bo = 0;
      for (let o = -R / 3; o <= R / 3; o += Math.max(1, R / 6)) { const x = c[0] + t * ax[0] - (line + o) * ax[1], y = c[1] + t * ax[1] + (line + o) * ax[0], v = ncc(T, patch(at, x, y, R, ax)); if (v > best) { best = v; bo = o; } }
      found.push([t, best, bo]);
    }
    // local maxima above the threshold, at least 0.6 step apart, strongest first
    const thr = opts.ncc ?? 0.55, peaks = [];
    for (let i = 1; i < found.length - 1; i++) if (found[i][1] >= thr && found[i][1] >= found[i - 1][1] && found[i][1] >= found[i + 1][1]) peaks.push(found[i]);
    peaks.sort((a, b) => b[1] - a[1]);
    const keep = [];
    for (const p of peaks) if (!keep.some((q) => Math.abs(q[0] - p[0]) < 0.6 * step)) keep.push(p);
    // beyond the ends, only at about one step from the last kept symbol (a fan has no holes at its ends)
    keep.sort((a, b) => a[0] - b[0]);
    const inside = (t) => t >= P[0] - 0.3 * step && t <= P[P.length - 1] + 0.3 * step;
    let acc = keep.filter((p) => inside(p[0]));
    for (const dir of [-1, 1]) {
      let edge = dir < 0 ? Math.min(...acc.map((p) => p[0])) : Math.max(...acc.map((p) => p[0]));
      for (const p of (dir < 0 ? keep.slice().reverse() : keep)) if (!inside(p[0]) && (p[0] - edge) * dir > 0 && Math.abs(Math.abs(p[0] - edge) - step) < 0.35 * step && p[1] >= thr + 0.1) { acc.push(p); edge = p[0]; }
    }
    acc.sort((a, b) => a[0] - b[0]);
    const symbols = acc.map(([t, v, o]) => { const x = c[0] + t * ax[0] - (line + o) * ax[1], y = c[1] + t * ax[1] + (line + o) * ax[0];
      const seed = row.symbols.find((s) => Math.hypot(s.x * k - x, s.y * k - y) < 0.6 * R);
      return seed ? { ...seed, ncc: Math.round(v * 1000) / 1000 } : { x: x / k, y: y / k, r: row.r, score: 0, ncc: Math.round(v * 1000) / 1000, by: "fileira" }; });
    // seeds the template did not confirm stay (they passed the stricter colour test), unless they duplicate a kept one
    for (const s of row.symbols) if (!symbols.some((q) => Math.hypot(q.x - s.x, q.y - s.y) < 0.6 * row.r * 1.0 + 0.4 * (row.step || 0))) symbols.push({ ...s, ncc: null });
    symbols.sort((a, b) => ((a.x - row.center[0]) * ax[0] + (a.y - row.center[1]) * ax[1]) - ((b.x - row.center[0]) * ax[0] + (b.y - row.center[1]) * ax[1]));
    const steps = symbols.slice(1).map((s, i) => Math.hypot(s.x - symbols[i].x, s.y - symbols[i].y)), st = median(steps);
    const gaps = steps.filter((d) => st > 0 && d > 1.7 * st).length;
    return { ...row, symbols, count: symbols.length, step: st || row.step, gaps, added: symbols.filter((s) => s.by === "fileira").length, uncertain: gaps > 0 || row.outliers.length > 0 || symbols.length === 1 };
  }


  // Grow a row from its clear symbols (one is enough), as a chain that may bend (real fans are not straight: cards pushed
  // a little higher or lower). At each end, look for the best match of the row's own template: one step away (0.6–1.7
  // of the local step, or 1.3–4.6 radii while there is no step yet) and within ±50° of the chain's direction there.
  // Accept it if the correlation is ≥ thr; repeat until nothing is added. Two symbols closer than 1.6 radii are one
  // (a symbol that shows takes at least its diameter).
  function dedupe(list, r) {
    const out = [];
    for (const s of list.slice().sort((a, b) => (b.score || 0) - (a.score || 0) || (b.ncc || 0) - (a.ncc || 0))) if (!out.some((q) => Math.hypot(q.x - s.x, q.y - s.y) < 1.6 * r)) out.push(s);
    return out;
  }
  function growRow(M, row, opts = {}) {
    const at = sampler(M), k = M.k, R = row.r * k, thr = opts.ncc ?? 0.58, F = [1, 0], cone = Math.cos(((opts.cone ?? 50) * Math.PI) / 180);
    const pos = (s) => (s.x - row.center[0]) * row.axis[0] + (s.y - row.center[1]) * row.axis[1];
    let chain = dedupe(row.symbols, row.r).sort((a, b) => pos(a) - pos(b)).map((s) => ({ x: s.x * k, y: s.y * k, s }));
    // the template: the row's colour-detected symbols plus those the row itself accepted clearly (ncc ≥ 0.75), so it
    // follows the light along the row (the front card's symbol on its own art can look unlike the ones behind)
    const tmpl = () => { const T = new Float32Array(TP * TP); for (const m of chain.filter((c) => c.s.by !== "fileira" || c.s.ncc >= 0.65).slice(-8)) { const p = patch(at, m.x, m.y, R, F); for (let i = 0; i < T.length; i++) T[i] += p[i]; }
      let q = 0; for (const v of T) q += v * v; q = Math.sqrt(q) || 1; for (let i = 0; i < T.length; i++) T[i] /= q; return T; };
    let T = tmpl();
    for (let it = 0; it < 40; it++) {
      let best = null;   // the nearest clear match (a fan's next symbol is one step away, not the best match two steps away)
      for (const head of chain.length > 1 ? [0, 1] : [0]) {
        const cands = [];
        const e = head ? chain[chain.length - 1] : chain[0], nb = chain.length > 1 ? (head ? chain[chain.length - 2] : chain[1]) : null;
        const dir = nb ? [(e.x - nb.x), (e.y - nb.y)] : null, st = nb ? Math.hypot(dir[0], dir[1]) : 0;
        // with two or more steps known, the next one must be like them (a fan's steps are even): the row cannot run on
        // into the front card's own text box
        const steps = chain.slice(1).map((c, i) => Math.hypot(c.x - chain[i].x, c.y - chain[i].y)), ms = steps.length >= 2 ? median(steps) : 0;
        // a lone symbol has no step of its own: the other stacks' steps (relative to the symbol's size) bound it
        const g = opts.stepR ? opts.stepR * R : 0;
        // never under 1.3 symbol radii: no fan steps that short (the shortest measured is 1.9; 1.6 cost real glare rows), so a closer "symbol" is the same one again
        const lo = Math.max((opts.minStepR ?? 1.3) * R, ms ? 0.7 * ms : nb ? 0.6 * st : g ? 0.6 * g : 1.3 * R), hi = ms ? 1.4 * ms : nb ? 1.7 * st : g ? 1.6 * g : 4.6 * R;
        for (let y = Math.round(e.y - hi); y <= e.y + hi; y++) for (let x = Math.round(e.x - hi); x <= e.x + hi; x++) {
          const dx = x - e.x, dy = y - e.y, d = Math.hypot(dx, dy); if (d < lo || d > hi) continue;
          if (dir && (dx * dir[0] + dy * dir[1]) / (d * st) < cone) continue;
          if (x < R || y < R || x >= M.w - R || y >= M.h - R) continue;
          if (chain.some((m) => Math.hypot(m.x - x, m.y - y) < 1.6 * R)) continue;
          const v = ncc(T, patch(at, x, y, R, F)); if (v >= (chain.length > 1 ? thr : Math.max(thr, opts.nccLone ?? 0.7))) cands.push({ x, y, v, d, head });
        }
        // local maxima (one per symbol), then the nearest of them
        cands.sort((a, b) => b.v - a.v); const peaks = [];
        for (const c of cands) if (!peaks.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < 0.9 * R)) peaks.push(c);
        peaks.sort((a, b) => a.d - b.d);
        if (peaks.length && (!best || peaks[0].d < best.d)) best = peaks[0];
      }
      if (!best) break;
      const m = { x: best.x, y: best.y, s: { x: best.x / k, y: best.y / k, r: row.r, score: 0, ncc: Math.round(best.v * 1000) / 1000, by: "fileira" } };
      if (best.head) chain.push(m); else chain.unshift(m);
      if (best.v >= 0.65) T = tmpl();
    }
    // a gap of about two steps inside the chain: look in it for the symbol that was skipped
    for (let pass = 0; pass < 3; pass++) {
      const d = chain.slice(1).map((c, i) => Math.hypot(c.x - chain[i].x, c.y - chain[i].y)), md = median(d); let added = false;
      for (let i = d.length - 1; i >= 0; i--) if (md > 0 && d[i] > 1.6 * md) {
        const a = chain[i], b = chain[i + 1]; let best = null;
        for (let y = Math.round(Math.min(a.y, b.y) - R); y <= Math.max(a.y, b.y) + R; y++) for (let x = Math.round(Math.min(a.x, b.x) - R); x <= Math.max(a.x, b.x) + R; x++) {
          if (chain.some((m) => Math.hypot(m.x - x, m.y - y) < 1.6 * R)) continue;
          const v = ncc(T, patch(at, x, y, R, F)); if (v >= thr && (!best || v > best.v)) best = { x, y, v };
        }
        if (best) { chain.splice(i + 1, 0, { x: best.x, y: best.y, s: { x: best.x / k, y: best.y / k, r: row.r, score: 0, ncc: Math.round(best.v * 1000) / 1000, by: "fileira" } }); added = true; }
      }
      if (!added) break;
    }
    const syms = chain.map((c) => c.s), steps = syms.slice(1).map((q, i) => Math.hypot(q.x - syms[i].x, q.y - syms[i].y)), st = median(steps);
    const gaps = steps.filter((d) => st > 0 && d > 1.7 * st).length;
    const ax = syms.length > 1 ? (() => { const d = [syms[syms.length - 1].x - syms[0].x, syms[syms.length - 1].y - syms[0].y], n = Math.hypot(d[0], d[1]) || 1; return [d[0] / n, d[1] / n]; })() : row.axis;
    const cx = syms.reduce((a, q) => a + q.x, 0) / syms.length, cy = syms.reduce((a, q) => a + q.y, 0) / syms.length;
    return { symbols: syms, outliers: row.outliers || [], axis: ax, center: [cx, cy], r: row.r, step: st, count: syms.length, gaps,
      added: syms.filter((q) => q.by === "fileira").length, uncertain: gaps > 0 || (row.outliers || []).length > 0 || syms.length === 1 };
  }

  // Everything for one photo: the symbols, the stacks (rows merged when one was split by a missed symbol), each row
  // completed along its line, and the stray detections set aside (a single "symbol" far smaller or larger than the
  // stacks' ones: a willpower shield, a round shape on the playmat).
  function scan(img, opts = {}) {
    const sym = detectSymbols(img, { ...opts, withMaps: true }), M = sym.maps;
    // single cards with their whole outline in view: found by the outline first (see findCards)
    const cards = opts.outline === false ? [] : findCards(img, opts);
    const inCard = (q) => cards.some((c) => pointInQuad([q.x, q.y], c.quad));
    // more passes for other lights: a warm, dim lamp (redder, more saturated, darker gold) and glare (pale, washed-out
    // gold). A symbol they find joins where the neutral pass found none, or replaces a weaker one at the same place.
    const passes = [];
    if (opts.warm !== false) passes.push([opts.warmGold || WARM_GOLD, "cor (luz quente)"]);
    if (opts.pale !== false) passes.push([opts.paleGold || PALE_GOLD, "cor (reflexo)"]);
    for (const [gold, by] of passes) for (const q of detectSymbols(img, { ...opts, gold })) {
      if (q.score < (opts.warmMin ?? 0.55)) continue;
      const near = sym.findIndex((p) => Math.hypot(p.x - q.x, p.y - q.y) < 1.1 * Math.max(p.r, q.r));
      if (near < 0) sym.push({ ...q, by }); else if (sym[near].score < q.score) sym[near] = { ...q, by };
    }
    // with a few clear symbols the size is known: the smaller gold rings (ink/lore icons in text boxes, a stat badge)
    // are not symbols. Copies of one photo show their symbols at the same size, give or take the perspective.
    const clear0 = sym.filter((q) => (q.score || 0) >= 0.7);
    if (clear0.length >= 3) { const r0 = median(clear0.map((q) => q.r)); for (let i = sym.length - 1; i >= 0; i--) if (sym[i].r < (opts.minRFrac ?? 0.84) * r0 || sym[i].r > 1.4 * r0) sym.splice(i, 1); }
    const byCard = cards.map((c) => cardStack(c, M, sym));   // after every colour pass: the symbols found tell each card's top
    let rows = groupStacks(sym, opts);
    rows = mergeRows(rows);
    // the symbols' size: from the clearest symbols when there are a few (single cards laid out side by side have no
    // rows of two, and the small ink/lore icons in their text boxes do line up in rows), else from the rows of two or more
    const multi = rows.filter((r) => r.count >= 2), clear = sym.filter((q) => (q.score || 0) >= 0.7);
    const rRef = clear.length >= 3 ? median(clear.map((q) => q.r)) : median(multi.length ? multi.map((r) => r.r) : rows.map((r) => r.r));
    const fits = (r) => rRef > 0 && r.r > 0.72 * rRef && r.r < 1.4 * rRef;
    const stacks = [], stray = [];
    // a stack needs at least one symbol that passed the colour test clearly (the shapes on a playmat or in a text box
    // that look a little like a symbol do not); one-symbol stacks too
    // single cards side by side (several clear symbols of one size): a stack needs a clear symbol of its own, so the
    // weaker rings of a text box do not make one
    const needScore = clear.length >= 3 ? Math.max(0.7, opts.stackScore ?? 0.55) : (opts.stackScore ?? 0.55);
    for (const r of rows) (fits(r) && Math.max(...r.symbols.map((q) => q.score || 0)) >= needScore ? stacks : stray).push(r);
    // grow each stack; a stack that grew into another one's symbols is the same stack
    // uninkable cards: their hexagons, in rows of at least two (one alone is too easy to mistake), at the gold discs' size
    if (opts.hex !== false && rRef > 0) {
      const hx = detectHex(M, rRef * M.k, sym, opts);
      const hrows = mergeRows(groupStacks(hx, opts));
      // a hexagon alone counts too when the photo has several clear gold symbols of the same size (single cards laid
      // side by side: an uninkable card among them shows only its own hexagon)
      const loose = clear.length >= 3;
      for (const r of hrows) ((r.count >= 2 || (loose && Math.max(...r.symbols.map((q) => q.score || 0)) >= 0.8)) && fits(r) ? stacks : stray).push(r);
      // a clear hexagon row wins over weak gold "symbols" on the same cards (gold art near the frame)
      const strongHex = hrows.filter((r) => r.count >= 2 && fits(r)).flatMap((r) => r.symbols).filter((q) => q.score >= 0.8);
      for (let i = stacks.length - 1; i >= 0; i--) { const r = stacks[i]; if (r.symbols.some((q) => q.hex)) continue;
        if (r.symbols.every((q) => q.score < 0.7) && r.symbols.some((q) => strongHex.some((h) => Math.hypot(h.x - q.x, h.y - q.y) < 3 * h.r))) stray.push(...stacks.splice(i, 1)); }
    }
    // half-covered symbols need finer detail than the working copy: a second map at up to 2000 px, made only if needed
    let MPc = null; const MP = () => MPc || (MPc = M.k * Math.max(img.width, img.height) >= Math.min(2000, Math.max(img.width, img.height)) ? M : maps(img, Math.min(1, 2000 / Math.max(img.width, img.height)), opts));
    // a "symbol" squeezed between two others at well under the fan's usual step is an echo of a neighbour (weak gold
    // between two strong rings): keep the stronger of the two that are too close
    const squeeze = (g) => {
      if (g.count < 4) return g;
      let sy = g.symbols.slice();
      for (let pass = 0; pass < 3; pass++) {
        const d = sy.slice(1).map((q, i) => Math.hypot(q.x - sy[i].x, q.y - sy[i].y)), med = median(d.slice());
        const i = d.findIndex((v) => v < 0.65 * med && v < 2 * g.r); if (i < 0) break;
        const sc = (q) => (q.by === "fileira" ? q.ncc ?? 0 : q.score ?? 0), drop = sc(sy[i]) < sc(sy[i + 1]) ? i : i + 1;
        sy = sy.filter((_, j) => j !== drop);
      }
      return sy.length === g.symbols.length ? g : { ...g, symbols: sy, count: sy.length };
    };
    const multiSteps = stacks.filter((r) => r.count >= 2 && r.step && r.r).map((r) => r.step / r.r), stepR = multiSteps.length ? median(multiSteps) : 0;
    // a fan's steps are 2–4 symbol radii (5 where one symbol is missing): a "row" whose every step is far longer is
    // unrelated gold spots (text boxes, art), not a stack
    const splitOut = [];
    const grown0 = stacks.map((r) => growRow(M, r, { stepR, ...opts })).filter((g) => {
      if (g.count < 2) return true;
      const st = g.symbols.slice(1).map((q, i) => Math.hypot(q.x - g.symbols[i].x, q.y - g.symbols[i].y) / g.r);
      // closer than a disc's width: not copies showing their symbols but a column of small icons on one card (lore
      // diamonds in a text box, 09/12/2026); in real fans the steps measured 1.95 radii or more
      if (median(st.slice()) < (opts.minStepR ?? 1.85)) { stray.push(g); return false; }
      if (median(st.slice()) <= (opts.maxStepR ?? (clear.length >= 3 ? 4.5 : 5.5))) return true;   // single cards side by side: a fan is tighter
      // far apart: not a fan but separate cards; each symbol that passed the colour test clearly is one card
      for (const q of g.symbols) if (q.by !== "fileira" ? (q.score || 0) >= 0.7 : (q.ncc || 0) >= (opts.splitNcc ?? 0.8)) splitOut.push({ symbols: [q], outliers: [], axis: [1, 0], center: [q.x, q.y], r: q.r, step: 0, count: 1, gaps: 0, uncertain: true });
      stray.push(g); return false; }).map(squeeze).map((g) => (opts.partial !== false && g.count >= 2 && !g.symbols.some((q) => q.hex) ? addPartials(MP(), g, opts) : g)), done = [];
    const grown = grown0.concat(splitOut);
    for (const g of grown.sort((a, b) => b.count - a.count)) if (!done.some((d) => g.symbols.some((q) => d.symbols.some((p) => Math.hypot(p.x - q.x, p.y - q.y) < 1.6 * d.r)))) done.push(g);
    // single cards side by side are one size: one symbol's own radius is noisy (glare, the template's guess), the
    // median of the clear ones is not, and the card's place for the art follows from it
    if (clear.length >= 3) for (let i = 0; i < done.length; i++) if (done[i].count === 1 && done[i].symbols[0].by === "fileira" && Math.abs(done[i].r / rRef - 1) > 0.06) {
      const q = { ...done[i].symbols[0], r: rRef }; done[i] = { ...done[i], symbols: [q], r: rRef }; }
    // single cards side by side: a "symbol" inside another card's body (an ink icon in its rules text, a stat badge) is
    // that card's print, not a card of its own. The true symbol is at its card's top-left, so it is never inside the
    // card of the false one. Cards lie square to the camera here; the card is taken upright, a little inside its edges.
    if (clear.length >= 3) {
      const singles = done.filter((g) => g.count === 1), inside = (q, g) => { const c = cardQuad(g.symbols[0], [0, -1]);
        const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
        return q.x > Math.min(...xs) + 0.05 * w && q.x < Math.max(...xs) - 0.05 * w && q.y > Math.min(...ys) + 0.05 * h && q.y < Math.max(...ys) - 0.05 * h && Math.hypot(q.x - g.symbols[0].x, q.y - g.symbols[0].y) > 3 * g.r; };
      for (const g of singles) if (singles.some((o) => o !== g && inside(g.symbols[0], o))) { stray.push(g); done.splice(done.indexOf(g), 1); }
    }
    // the cards found by their outline replace whatever the symbols made of them; stacks outside every card stay
    // A fan's front card shows its whole outline too: a stack of two or more keeps its count, and the outline found
    // over it (or over any of its symbols) is dropped; single symbols inside an outline give way to the outline.
    if (byCard.length) {
      const inQ = (q, C) => pointInQuad([q.x, q.y], C);
      // a "fan" whose symbols all lie inside cards found whole, two or more of them apart from each other, is print on
      // those cards (lore and ink icons lined up from card to card; 09/12/2026, loose cards on a white table counted
      // as 13). A real fan's copies overlap, and its copies behind show no whole outline. So is a weak fan (no symbol
      // that passed the colour test clearly) with a symbol in the body of a whole card, away from that card's own symbol.
      const ctrOf = (c) => c.card.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]), wOf = (c) => Math.min(Math.hypot(c.card[1][0] - c.card[0][0], c.card[1][1] - c.card[0][1]), Math.hypot(c.card[2][0] - c.card[1][0], c.card[2][1] - c.card[1][1]));
      const apart = (a, b) => { const p = ctrOf(a), q = ctrOf(b); return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.9 * Math.min(wOf(a), wOf(b)); };
      for (let i = done.length - 1; i >= 0; i--) { const g = done[i]; if (g.count < 2) continue;
        const hit = g.symbols.map((q) => byCard.find((c) => inQ(q, c.card)));
        const weak = Math.max(...g.symbols.map((q) => (q.by === "fileira" ? 0 : q.score || 0))) < 0.7;
        const inBody = g.symbols.some((q, j) => hit[j] && Math.hypot(q.x - hit[j].symbols[0].x, q.y - hit[j].symbols[0].y) > 0.35 * wOf(hit[j]));
        if ((hit.every(Boolean) && hit.some((c) => c !== hit[0] && apart(c, hit[0]))) || (weak && inBody)) stray.push(...done.splice(i, 1)); }
      const fans = done.filter((g) => g.count >= 2);
      const cardsKept = byCard.filter((c) => !fans.some((g) => g.symbols.some((q) => inQ(q, c.card)) || pointInQuad(g.center, c.card)));
      const ok = (g) => g.count >= 2 || !cardsKept.some((c) => g.symbols.some((q) => inQ(q, c.card)));
      for (let i = done.length - 1; i >= 0; i--) if (!ok(done[i])) stray.push(...done.splice(i, 1));
      done.push(...cardsKept);
    }
    done.sort((a, b) => a.center[1] - b.center[1] || a.center[0] - b.center[0]);
    return { cards, symbols: sym.slice(), stacks: done, stray, rRef, work: { w: M.w, h: M.h, k: M.k } };
  }
  // two rows that are one row split by a missed symbol: same size, same line, same direction, the gap a few steps
  function mergeRows(rows) {
    let changed = true;
    while (changed) {
      changed = false;
      outer: for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
        const a = rows[i], b = rows[j], ratio = Math.max(a.r, b.r) / Math.min(a.r, b.r); if (ratio > 1.3) continue;
        const ref = a.count >= b.count ? a : b, ax = ref.axis, step = ref.step || b.step || a.step || 3 * ref.r;
        const off = (s) => -(s.x - ref.center[0]) * ax[1] + (s.y - ref.center[1]) * ax[0], pos = (s) => (s.x - ref.center[0]) * ax[0] + (s.y - ref.center[1]) * ax[1];
        const all = [...a.symbols, ...b.symbols];
        if (all.some((s) => Math.abs(off(s)) > 0.9 * ref.r)) continue;
        const pa = a.symbols.map(pos), pb = b.symbols.map(pos), gap = Math.min(Math.abs(Math.min(...pb) - Math.max(...pa)), Math.abs(Math.min(...pa) - Math.max(...pb)));
        if (gap > 3.6 * step) continue;
        rows.splice(j, 1); rows.splice(i, 1, regroup(all)); changed = true; break outer;
      }
    }
    return rows;
  }
  const regroup = (all) => groupStacks(all, { reach: 1e9 })[0];

  // ---------- copies behind a front card that was counted as one ----------
  // A copy behind shows the same strip of card as the front one (its left side when the fan opens to the left, its top
  // when it opens upwards), shifted by the fan's step. So the front card's own strip is looked for one step out, then
  // one step out from there. Gold discs, uninkable hexagons and sleeves all work, and no symbol has to be detected.
  // card = the front card [TL, TR, BR, BL], in photo px. Returns { count, steps, best, sure }: best is the strongest match
  // beyond the last copy counted; sure = false when that is neither a copy nor clearly something else.
  const BEHIND = { yes: 0.64, next: 0.6, no: 0.5, min: 0.08, max: 0.5, drift: 0.12 };
  function copiesBehind(img, card, opts = {}) {
    const o = { ...BEHIND, ...opts }, [tl, tr, , bl] = card, X = [tr[0] - tl[0], tr[1] - tl[1]], Y = [bl[0] - tl[0], bl[1] - tl[1]];
    const W = Math.hypot(...X), H = Math.hypot(...Y), w = img.width, h = img.height, D = img.data;
    if (!(W > 40 && H > 40)) return { count: 1, steps: [], best: 0, sure: false };
    // the card's surroundings, straightened once: N px per card width, colour, from one and a half cards out
    const N = 120, M = Math.round(N / CARD.aspect), PAD = Math.round(1.6 * N), w2 = PAD + N, h2 = PAD + M, I = new Float32Array(w2 * h2 * 3), sub = Math.max(1, Math.round(W / N));
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) { let r = 0, g = 0, b = 0, n = 0;
      for (let a = 0; a < sub; a++) for (let c = 0; c < sub; c++) { const u = (x - PAD + (a + 0.5) / sub) / N, v = (y - PAD + (c + 0.5) / sub) / M, px = Math.floor(tl[0] + X[0] * u + Y[0] * v), py = Math.floor(tl[1] + X[1] * u + Y[1] * v);
        if (px < 0 || py < 0 || px >= w || py >= h) continue; const q = (py * w + px) * 4; r += D[q]; g += D[q + 1]; b += D[q + 2]; n++; }
      const i = (y * w2 + x) * 3; if (n) { I[i] = r / n; I[i + 1] = g / n; I[i + 2] = b / n; } else I[i] = -1; }
    // the match of a strip of the front card (x0..x1, y0..y1) with the same strip moved by (dx, dy) and turned by t
    const match = (x0, x1, y0, y1, st, dx, dy, t) => { let n = 0, m = 0, aa = 0, bb = 0, ab = 0; const A = [0, 0, 0], Bm = [0, 0, 0];
      for (let y = y0; y < y1; y += st) for (let x = x0; x < x1; x += st) { m++;
        const qx = Math.round(x + dx - t * y), qy = Math.round(y + dy + t * x) + PAD; if (qx + PAD < 0 || qy < 0 || qx >= N || qy >= h2) continue;
        const p = ((y + PAD) * w2 + x + PAD) * 3, q = (qy * w2 + qx + PAD) * 3; if (I[p] < 0 || I[q] < 0) continue; n++;
        for (let c = 0; c < 3; c++) { const a = I[p + c], b = I[q + c]; A[c] += a; Bm[c] += b; aa += a * a; bb += b * b; ab += a * b; } }
      if (n < m / 2) return 0;
      for (let c = 0; c < 3; c++) { aa -= (A[c] * A[c]) / n; bb -= (Bm[c] * Bm[c]) / n; ab -= (A[c] * Bm[c]) / n; }
      return aa < 60 * n || bb < 60 * n ? 0 : ab / Math.sqrt(aa * bb); };
    let res = { count: 1, steps: [], best: 0 };
    for (const left of [true, false]) {
      let px = 0, py = 0, pt = 0, best = 0; const steps = [];
      const score = (d, e, t, st) => { const c = Math.round(Math.min(d - 2, 0.19 * N)), dx = px - (left ? d : e), dy = py - (left ? e : d);
        const a = left ? match(2, c, 3, M - 4, st, dx, dy, t) : match(3, N - 3, 2, c, st, dx, dy, t); if (st > 2 && a < 0.2) return 0;
        const b = left ? match(2, c, 2, Math.round(0.19 * N), 1, dx, dy, t) : match(2, Math.round(0.19 * N), 2, c, 1, dx, dy, t); return 0.5 * a + 0.5 * b; };
      while (steps.length < 12) {
        let c = [];
        for (let d = Math.round(o.min * N); d <= o.max * N; d += 2) for (let e = -Math.round(o.drift * N); e <= o.drift * N; e += 2) for (const t of [pt - 0.035, pt, pt + 0.035]) { const v = score(d, e, t, 3); if (v > 0.3) c.push([v, d, e, t]); }
        c.sort((a, b) => b[0] - a[0]); c = c.slice(0, 5); let top = [0];
        for (const [, d, e, t] of c) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const f of [-0.017, 0, 0.017]) { const v = score(d + a, e + b, t + f, 2); if (v > top[0]) top = [v, d + a, e + b, t + f]; }
        best = top[0]; if (best < (steps.length ? o.next : o.yes)) break;
        steps.push(top[1] / N); px -= left ? top[1] : top[2]; py -= left ? top[2] : top[1]; pt = top[3];
      }
      if (steps.length + 1 > res.count || (steps.length + 1 === res.count && best > res.best)) res = { count: steps.length + 1, steps, best };
    }
    return { ...res, sure: res.best < o.no };
  }

  // The quantity of a stack counted as one, once its front card is known. "1" is only stated when nothing like a copy
  // shows behind a card the art recognised; copies found are counted but stay to be checked; in doubt the person is
  // asked (ask: true) and no number is claimed. Stacks of two or more symbols keep their count.
  function settleCount(img, stack, front, opts = {}) {
    if (stack.count !== 1) return stack;
    if (!front || !front.card || !(front.score >= (opts.minArt ?? 0.76))) return { ...stack, uncertain: true, ask: true };
    const b = copiesBehind(img, front.card, opts), behind = { steps: b.steps, best: Math.round(b.best * 1000) / 1000 };
    if (b.count > 1) return { ...stack, count: b.count, behind, uncertain: true, ask: false };
    return { ...stack, behind, uncertain: !b.sure, ask: !b.sure };
  }

  // ---------- the front card ----------
  // The front card's symbol is at one end of the row. Its card lies, in portrait, below its symbol ("up" points from the
  // card's body to the symbol). Cards are fanned so that each one behind shows its symbol: the fan runs along the row, so
  // "up" is along the row or across it. Both ends × four directions = up to 8 places for the front card; the art (and the
  // collector code) decide which is right. Returns the portrait quad [TL, TR, BR, BL] of each hypothesis.
  function cardQuad(sym, up) {
    const W = sym.r / CARD.sr, H = W / CARD.aspect, right = [-up[1], up[0]], down = [-up[0], -up[1]];
    // the symbol centre is sx·W right of the left edge and sy·H below the top edge
    const tl = [sym.x - right[0] * CARD.sx * W - down[0] * CARD.sy * H, sym.y - right[1] * CARD.sx * W - down[1] * CARD.sy * H];
    const pt = (u, v) => [tl[0] + right[0] * u * W + down[0] * v * H, tl[1] + right[1] * u * W + down[1] * v * H];
    return [pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)];
  }
  function frontHypotheses(stack) {
    // "up" candidates: along / across the whole row, along / across its first and last steps (a bent fan), and the photo's
    // own axes (cards usually lie square to the camera). Near-duplicates (< 8°) are dropped.
    const S = stack.symbols, base = [stack.axis];
    if (S.length > 1) for (const [a, b] of [[S[0], S[1]], [S[S.length - 2], S[S.length - 1]]]) { const d = [b.x - a.x, b.y - a.y], n = Math.hypot(d[0], d[1]) || 1; base.push([d[0] / n, d[1] / n]); }
    base.push([1, 0], [0, 1]);
    const dirs = [];
    if (stack.ups) {
      // found by its outline: the card's own corners, named for each way up (TL, TR, BR, BL)
      const out = [], C = stack.card, ctr = C ? C.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]) : null;
      for (const up of stack.ups) {
        let quad = cardQuad(S[0], up);
        if (C) { const right = [-up[1], up[0]], down = [-up[0], -up[1]], at = (sa, sb) => C.find((p) => Math.sign((p[0] - ctr[0]) * right[0] + (p[1] - ctr[1]) * right[1]) === sa && Math.sign((p[0] - ctr[0]) * down[0] + (p[1] - ctr[1]) * down[1]) === sb);
          const q = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)]; if (q.every(Boolean)) quad = q; }
        out.push({ end: "only", symbol: S[0], up, quad }); }
      return out;
    }
    for (const a of base) for (const d of [a, [-a[0], -a[1]], [-a[1], a[0]], [a[1], -a[0]]]) if (!dirs.some((q) => q[0] * d[0] + q[1] * d[1] > Math.cos((8 * Math.PI) / 180))) dirs.push(d);
    const ends = S.length > 1 ? [["first", S[0]], ["last", S[S.length - 1]]] : [["only", S[0]]], out = [];
    for (const [end, s] of ends) for (const up of dirs) out.push({ end, symbol: s, up, quad: cardQuad(s, up) });
    return out;
  }

  // The quad with a margin m around it (in the card's own frame), as the art engine wants a pocket: card + 10% each side.
  function withMargin(q, m) {
    const [tl, tr, br, bl] = q, L = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const u = (p, s, t) => { const top = L(tl, tr, s), bot = L(bl, br, s); return L(top, bot, t); };
    return [u(tl, -m, -m), u(tr, 1 + m, -m), u(br, 1 + m, 1 + m), u(bl, -m, 1 + m)];
  }
  // Art for each place the front card may be: identify(pocketImage) is the engine's identifyPocket; warp(img, quad, W, H)
  // is pagescan's. Returns the hypotheses with the engine's answer, best first.
  // identify: { quick(pocket) -> {id, score, ...}, full(pocket) } — a quick pass (colour fingerprint) ranks every place,
  // the full one (with the lightness fallback) only checks the best few.
  function artHypotheses(img, stack, identify, warp, opts = {}) {
    const quick = identify.quick || identify, full = identify.full || identify, scored = [];
    for (const h of frontHypotheses(stack)) {
      const q = withMargin(h.quad, 0.1);
      if (q.some(([x, y]) => x < -0.15 * img.width || y < -0.15 * img.height || x > 1.15 * img.width || y > 1.15 * img.height)) continue;   // mostly off the photo
      let pocket; try { pocket = { width: 300, height: 420, data: warp(img, q, 300, 420).data }; } catch { continue; }
      const res = (identify.screen || quick)(pocket); if (res) scored.push({ ...h, pocket, res });
    }
    scored.sort((a, b) => b.res.score - a.res.score);
    // a one-scale screen ranks every hypothesis; the few best are then scored at all scales (same result, a third of the work)
    if (identify.screen) { for (const h of scored.slice(0, opts.rescore ?? 4)) h.res = quick(h.pocket) || h.res; scored.sort((a, b) => b.res.score - a.res.score); }
    const out = scored.slice(0, opts.full ?? 3).map((h) => { const r = full(h.pocket) || h.res, box = r.box || h.res.box || null;
      return { ...h, pocket: undefined, id: r.id, score: r.score, gap: r.gap, top: r.top || [], group: r.group || [], confident: !!r.confident, box, card: box ? refineQuad(h.quad, box) : h.quad }; });
    return out.sort((a, b) => b.score - a.score);
  }


  // The card where the art engine found it: box = { x, y, w, h } as fractions of the pocket (card quad + 10% margin).
  function refineQuad(q, box, m = 0.1) {
    const P = withMargin(q, m), at = (u, v) => { const top = [P[0][0] + (P[1][0] - P[0][0]) * u, P[0][1] + (P[1][1] - P[0][1]) * u], bot = [P[3][0] + (P[2][0] - P[3][0]) * u, P[3][1] + (P[2][1] - P[3][1]) * u]; return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v]; };
    return [at(box.x, box.y), at(box.x + box.w, box.y), at(box.x + box.w, box.y + box.h), at(box.x, box.y + box.h)];
  }
  // Grey images for the OCR, as the one-card scanner prepares them: contrast stretched (5th–99th percentile), then
  // light-on-dark inverted, thresholded, and as is (the reader is tried on each until a code is read).
  function ocrImages(im) {
    const { width: W, height: H, data } = im, g = new Float32Array(W * H);
    for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    const sorted = Float32Array.from(g).sort(), lo = sorted[Math.floor(g.length * 0.05)], hi = sorted[Math.floor(g.length * 0.99)] || 255, k = 255 / Math.max(1, hi - lo);
    const st = g.map((x) => Math.max(0, Math.min(255, (x - lo) * k))); let mean = 0; for (const x of st) mean += x; mean /= st.length;
    const make = (f) => { const d = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < st.length; i++) { const y = f(st[i]); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = y; d[i * 4 + 3] = 255; } return { width: W, height: H, data: d }; };
    return [make((x) => 255 - x), make((x) => (x > mean ? 0 : 255)), make((x) => x)];
  }


  // The code is the lowest line of light text on the card's dark bottom border (the artist's name is the line above).
  // From the stretched strip: rows where light pixels sit on a dark background, grouped in lines; the lowest line that
  // is not the card's edge, cut with a little margin. Returns the line's rows [y0, y1) or null.
  function codeLine(im) {
    const { width: W, height: H, data } = im, g = new Float32Array(W * H);
    for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    const sorted = Float32Array.from(g).sort(), lo = sorted[Math.floor(g.length * 0.05)], hi = sorted[Math.floor(g.length * 0.99)] || 255;
    const light = lo + (hi - lo) * 0.62, dark = lo + (hi - lo) * 0.3, rows = new Float32Array(H);
    for (let y = 0; y < H; y++) { let l = 0, d = 0; for (let x = 0; x < W; x++) { const v = g[y * W + x]; if (v > light) l++; else if (v < dark) d++; } rows[y] = d / W > 0.35 ? l / W : 0; }
    const lines = []; let y = 0;
    while (y < H) { if (rows[y] > 0.02) { const a = y; while (y < H && rows[y] > 0.02) y++; if (y - a >= Math.max(3, H * 0.04)) lines.push([a, y]); } else y++; }
    if (!lines.length) return null;
    const [a, b] = lines[lines.length - 1], pad = Math.round((b - a) * 0.35);
    return [Math.max(0, a - pad), Math.min(H, b + pad)];
  }
  function cropRows(im, y0, y1, scale = 2) {
    const W = im.width * scale, H = (y1 - y0) * scale, d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const sx = Math.min(im.width - 1, Math.floor(x / scale)), sy = Math.min(im.height - 1, y0 + Math.floor(y / scale)), o = (sy * im.width + sx) * 4, t = (y * W + x) * 4;
      d[t] = im.data[o]; d[t + 1] = im.data[o + 1]; d[t + 2] = im.data[o + 2]; d[t + 3] = 255; }
    return { width: W, height: H, data: d };
  }

  // Where the collector line is, on the portrait card (u right, v down, 0–1), and how to turn it into a level strip:
  // characters, items, actions: along the bottom edge, at the left; locations (stored portrait): along the right edge,
  // reading upwards. Each is a quad in card coordinates [TL, TR, BR, BL] of the level strip.
  const CODE_STRIPS = [
    // a little beyond the card's edges: in a tilted photo the corners found are a few percent short
    { kind: "baixo", q: [[-0.14, 0.9], [0.52, 0.9], [0.52, 1.08], [-0.14, 1.08]] },
    { kind: "lateral", q: [[0.9, 1.06], [0.9, 0.5], [1.08, 0.5], [1.08, 1.06]] },
  ];
  function codeStrips(cardQuadPts, warp, img, scale = 3) {
    const [tl, tr, br, bl] = cardQuadPts, at = (u, v) => { const top = [tl[0] + (tr[0] - tl[0]) * u, tl[1] + (tr[1] - tl[1]) * u], bot = [bl[0] + (br[0] - bl[0]) * u, bl[1] + (br[1] - bl[1]) * u]; return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v]; };
    return CODE_STRIPS.map((c) => { const q = c.q.map(([u, v]) => at(u, v)), w = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), h = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]);
      const W = Math.max(240, Math.min(1400, Math.round(w * scale))), H = Math.max(24, Math.round((W * h) / Math.max(1, w)));
      let out = null; try { out = { width: W, height: H, data: warp(img, q, W, H).data }; } catch { out = null; }
      return { kind: c.kind, quad: q, image: out }; });
  }
  const LANG = /\b(EN|FR|DE|IT|ES|JA|JP|ZH|CN)\b/;
  // the collector line's text -> { id, num, total, set, lang, tolerant }. id only when the set was read and the card
  // exists. Strict first (pagescan's parseCollector: "111/204 · EN · 14"); when the slash was lost ("111204 - EN - 14"),
  // a tolerant reading that splits off a printed total of 200–210 — marked tolerant: it settles nothing unless the art
  // agrees (decideCard).
  function readCode(text, parse, has) {
    const t = String(text || ""), lang = (t.toUpperCase().match(LANG) || [])[1] || null;
    let p = parse(t), tolerant = false;
    if (!p) {
      const m = /(?:^|[^0-9])(\d{1,3})(20\d|210)(?!\d)[^0-9]{1,8}?(\d{1,2})(?!\d)/.exec(t);
      if (m && +m[1] >= 1 && +m[3] >= 1 && +m[3] <= 30) { p = { num: +m[1], total: +m[2], set: +m[3] }; tolerant = true; }
    }
    if (!p) return null;
    const id = p.set != null ? `LOR${p.set}-${p.num}` : null;
    return { ...p, lang, tolerant, id: id && has(id) ? id : null, raw: t.trim().slice(0, 60) };
  }

  // ---------- the card ----------
  // texts: everything the OCR read on the front card's collector line (several images, several lines); art: [{ id,
  // score }] best first plus the art's reprint group; has(id): in the catalogue; parse: pagescan's parseCollector.
  //   1. a complete reading (number/total · set) naming a card the art also points to: that card, high confidence;
  //   2. a complete reading the art does not support: only if the art is unsure (then medium); otherwise the art's card,
  //      low confidence, both shown (never a code alone against clear art);
  //   3. partial readings (a lost slash, a lost digit): they only choose AMONG the art's candidates (same art in several
  //      printings: Héctor Rivera 117 and its Epic 215): the candidate whose number is within one digit of a number read,
  //      and whose set was read, wins if it is the only one; medium confidence;
  //   4. nothing usable: the art's card (medium if the art is clear, low otherwise); 5. no art either: not identified.
  function lev(a, b) { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; }
  function numbersIn(text) {   // number candidates: "111/204" -> 111; "111204" -> 111; plain tokens of 1–3 digits
    const out = new Set(), t = String(text || "");
    for (const m of t.matchAll(/(\d{1,3})\s*\/\s*\d/g)) out.add(m[1]);
    for (const m of t.matchAll(/(\d{1,3})(20\d|210)(?!\d)/g)) out.add(m[1]);
    for (const m of t.matchAll(/(?:^|\D)(\d{1,3})(?!\d)/g)) out.add(m[1]);
    return [...out];
  }
  function setsIn(text) { const out = new Set(); for (const m of String(text || "").matchAll(/(?:EN|FR|DE|IT|ES|JA|ZH)\W{0,4}(\d{1,2})(?!\d)/gi)) out.add(+m[1]); return out; }
  function decideCard(texts, art, has, parse, opts = {}) {
    const top = (art || [])[0], second = (art || [])[1], gap = top && second ? top.score - second.score : top ? top.score : 0;
    const artSure = !!top && top.score >= (opts.artSure ?? 0.72) && gap >= (opts.artGap ?? 0.05);
    const cands = [...new Set([...(art || []).slice(0, 8).map((c) => c.id), ...(top && top.group ? top.group : [])])].filter(Boolean);
    const readings = (texts || []).map((t) => readCode(t, parse, has)).filter(Boolean);
    const lang = (readings.find((r) => r.lang) || {}).lang || null, base = { lang, read: readings.map((r) => r.raw) };
    // 1–2: complete strict readings
    const strict = readings.filter((r) => r.id && !r.tolerant), named = [...new Set(strict.map((r) => r.id))];
    if (named.length === 1) {
      const id = named[0];
      if (cands.includes(id)) return { ...base, id, by: "código + arte", confidence: "alta" };
      // the number agrees with the art's card and the set differs by one digit ("EN · 4" read for "EN · 14", the "1"
      // lost against the frame): the art's card, not another set's card that happens to share the number
      // (the art's card, or the printing of the same art that carries that number: Dante 14-43 behind its Epic)
      const mc = /^LOR(\d+)-(\d+)$/.exec(id), pool = top && top.score >= (opts.artNumber ?? 0.6) ? [top.id, ...(top.group || [])] : [];
      const hit = mc && pool.find((g) => { const m = /^LOR(\d+)-(\d+)$/.exec(g || ""); return m && m[2] === mc[2] && m[1] !== mc[1] && lev(mc[1], m[1]) === 1; });
      if (hit) return { ...base, id: hit, by: "arte + número do código", confidence: "média", note: `código lido como ${id}; o número bate com a arte (${hit})` };
      if (!artSure) return { ...base, id, by: "código", confidence: "média", note: "identificada pelo código; a arte não confirmou" };
      // code and clear art disagree: no card until the person picks one of the two (never a low-confidence guess)
      return { ...base, id: null, by: "arte", confidence: "baixa", alt: id, options: [top.id, id], note: `o código lido (${id}) e a arte apontam cartas diferentes: escolha` };
    }
    // 3: partial readings choose among the art's candidates
    const allText = (texts || []).join(" | "), nums = numbersIn(allText), sets = setsIn(allText);
    for (const r of readings) if (r.set != null) sets.add(r.set);
    const ev = cands.map((id) => { const m = /^LOR(\d+)-(\d+)$/.exec(id); if (!m) return { id, e: 0 };
      const dn = nums.length ? Math.min(...nums.map((x) => lev(x, m[2]))) : 9;
      return { id, e: (dn === 0 ? 2 : dn === 1 ? 1 : 0) + (sets.has(+m[1]) ? 1 : 0), dn }; })
      // a number alone (no set read) only settles it when the art is sure: two digits read off a scratch ("50") must not
      // confirm an unsure art match of another set (Flash 14-171 taken for 2-50)
      .filter((x) => x.e >= (artSure || (top && top.group && top.group.length > 1 && top.group.includes(x.id)) ? 2 : 3)).sort((a, b) => b.e - a.e);   // same art in several printings: the art is sure of the card, the number picks the printing
    if (ev.length && (ev.length === 1 || ev[0].e > ev[1].e)) {
      const id = ev[0].id, exact = ev[0].dn === 0 && ev[0].e >= 3;
      return { ...base, id, by: id === (top && top.id) ? "arte + código parcial" : "código parcial entre as impressões da arte", confidence: exact && id === (top && top.id) ? "alta" : "média",
        note: id === (top && top.id) ? undefined : `a arte apontou ${top.id}; o código lido aponta ${id}` };
    }
    // 4–5
    const group = top && top.group && top.group.length > 1 ? top.group : null;
    if (top && artSure && !group) return { ...base, id: top.id, by: "arte", confidence: "média", note: "código ilegível: identificada pela arte" };
    // same art in several printings and no code to tell them apart: no card until the person picks the printing
    // (a guess here would put copies of the wrong printing in the list)
    if (top && group) return { ...base, id: null, by: "arte", confidence: "baixa", options: group, note: "há versões com arte igual ou parecida e o código não foi lido: escolha a versão. Se a pilha mistura versões, fotografe cada uma em sua pilha" };
    // unsure art and no code: candidates only — a low-confidence guess would still be a fabricated match
    if (top) return { ...base, id: null, by: "arte", confidence: "baixa", options: [...new Set((art || []).map((c) => c.id).filter(Boolean))].slice(0, 5), note: "código ilegível e arte incerta: escolha a carta" };
    return { ...base, id: null, by: null, confidence: "nenhuma", note: "não identificada: escolha a carta" };
  }

  // a lone "symbol" whose card the art cannot place at all is most likely not a card (the playmat's logo, a print on a
  // sleeve): the page leaves it out of the list until the person includes it
  function likelyNoCard(stack, art, opts = {}) { const top = (art || [])[0]; return stack.count === 1 && (!top || top.score < (opts.noCardArt ?? 0.53)); }

  // ---------- versions of one card whose art is alike ----------
  // Printings with the same name (the "(Store Championship)" part aside) whose art descriptors are close: the art alone
  // must not pick one of them (Tinker Bell 33/P3 and 34/P3). Different art (an Enchanted, most Epics) stays apart.
  // ix = { ids, D, dims, norm }; nameOf(id) -> the card's name. Returns id -> [ids alike, itself included].
  function alikeVersions(ix, nameOf, min = 0.5) {
    const by = new Map(), out = new Map();
    ix.ids.forEach((id, i) => { const n = String(nameOf(id) || "").replace(/\s*\([^)]*\)\s*$/, "").toLowerCase(); if (n) by.set(n, [...(by.get(n) || []), i]); });
    for (const L of by.values()) for (const i of L) { const g = L.filter((j) => { if (j === i) return true; let q = 0; for (let k = 0; k < ix.dims; k++) q += ix.D[i * ix.dims + k] * ix.D[j * ix.dims + k]; return q / (ix.norm[i] * ix.norm[j]) >= min; });
      if (g.length > 1) out.set(ix.ids[i], [...new Set(g.map((j) => ix.ids[j]))]); }
    return out;
  }
  // the art's hypotheses as decideCard wants them, the alike versions in each group
  const artList = (H, alike) => (H || []).map((h) => ({ id: h.id, score: h.score, group: [...new Set([...(h.group || []), ...((alike && alike.get(h.id)) || [])])] }));

  // does this stack need its collector code read? Yes where the art alone leaves a choice (several printings of the
  // same art, an unsure match, nothing named); no where the art alone already names one card. The code is then only a
  // confirmation, read afterwards if there is time.
  function needsCode(art, has, parse) { if (!art || !art.length || !art[0].id) return false; const d = decideCard([], art, has, parse); return !d.id || !!(d.options && d.options.length) || d.confidence === "baixa"; }

  // no card named, low confidence and art that matches nothing well: most likely not a stack at all (a print on the
  // playmat, the table's edge); a real stack in this state needs the person to name the card anyway
  function unrecognised(dec, art, opts = {}) { const top = (art || [])[0]; return !!dec && !dec.id && dec.confidence !== "alta" && dec.confidence !== "média" && (!top || top.score < (opts.unrecognisedArt ?? 0.65)) && !(top && top.group && top.group.length > 1); }

  const API = { alikeVersions, artList, copiesBehind, settleCount, findCards, maxFilter, minAreaRect, cardStack, pointInQuad, unrecognised, needsCode, partialScore, addPartials, likelyNoCard, CARD, maps, symbolScore, hexScore, detectHex, detectSymbols, groupStacks, mergeRows, extendRow, growRow, scan, cardQuad, frontHypotheses, withMargin, artHypotheses, numbersIn, setsIn, lev, codeStrips, readCode, CODE_STRIPS, refineQuad, ocrImages, codeLine, cropRows, decideCard, patch, sampler, ncc };
  root.INKWELL_BATCH = API;
})(typeof window !== "undefined" ? window : globalThis);
