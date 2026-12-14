// Escanear lote (beta) — benchmark on labelled photos (tools/batchscan-truth.json).
//
//   node tools/batchscan-bench.mjs PHOTOS_DIR [--ocr NODE_MODULES] [--ocr-mode needed|all] [--out report.json] [--truth other.json]
//       the training photos (split "treino" in the truth file): developed on, so never a validation
//   node tools/batchscan-bench.mjs PHOTOS_DIR --predict pred.json [--ocr …]   blind: unlabelled photos, predictions frozen
//   node tools/batchscan-bench.mjs PHOTOS_DIR --score pred.json                 the frozen predictions vs labels added later
//       (split "validação"); see tools/batchscan-blind.md
//
// PHOTOS_DIR holds the photos named in the truth file (kept outside the repository). The same pipeline as the page:
// symbols -> stacks -> front card by the art -> collector code by OCR (only with --ocr: a node_modules folder with
// tesseract.js@5.1.1 and @tesseract.js-data/eng; the page bundles the same "best_int" English model) -> decision.
// Card identification and exact quantity are measured separately; detected stacks that pair with no labelled one are
// counted as false stacks. Photos are decoded with python3 + Pillow, EXIF orientation applied as the browser does.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const args = process.argv.slice(2), DIR = args[0], opt = (k) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
if (!DIR) { console.error('usage: node tools/batchscan-bench.mjs PHOTOS_DIR [--ocr NODE_MODULES] [--out report.json] [--truth other-truth.json]'); process.exit(2); }
const ROOT = new URL('..', import.meta.url).pathname;
await import('../src/site/scanengine.js'); await import('../src/site/pagescan.js'); await import('../src/site/batchscan.js');
const E = globalThis.INKWELL_SCANENGINE, PS = globalThis.INKWELL_PAGESCAN, B = globalThis.INKWELL_BATCH;
const meta = JSON.parse(fs.readFileSync(ROOT + 'site/data/scan-index.json')), bin = fs.readFileSync(ROOT + 'site/data/scan-index.bin');
const D = new Int8Array(bin.buffer, bin.byteOffset, bin.length), n = meta.ids.length, dims = meta.dims, norm = new Float32Array(n);
for (let i = 0; i < n; i++) { let q = 0; for (let k = i * dims; k < (i + 1) * dims; k++) q += D[k] * D[k]; norm[i] = Math.sqrt(q); }
E.use({ ids: meta.ids, D, dims, n, norm });
const CAT = new Map(JSON.parse(fs.readFileSync(ROOT + 'site/data/cards.json', 'utf8').replace(/^﻿/, '')).cards.map((c) => [c.card_id, c.name_en]));
const OCRMODE = opt('--ocr-mode') || 'needed';   // needed: only where the art leaves a choice (as the page); all: every stack
const SCANOPTS = process.env.BATCH_OPTS ? JSON.parse(process.env.BATCH_OPTS) : {};   // experiments only
const has = (id) => CAT.has(id), truth = JSON.parse(fs.readFileSync(opt('--truth') || ROOT + 'tools/batchscan-truth.json', 'utf8'));
const ALIKE = B.alikeVersions({ ids: meta.ids, D, dims, norm }, (id) => CAT.get(id));

// minimal PNG writer, for the OCR
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const crcT = new Int32Array(256).map((_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const png = ({ width: w, height: h, data }) => { const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); };

let ocr = null;
if (opt('--ocr')) {
  const nm = path.resolve(opt('--ocr')), { createWorker } = createRequire(nm + '/')('tesseract.js');
  const w = await createWorker('eng', 1, { langPath: nm + '/@tesseract.js-data/eng/4.0.0_best_int', cachePath: '/tmp/batchscan-ocr-cache', gzip: true });
  ocr = { w, run: async (im, psm) => { await w.setParameters({ tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: psm === 7 ? '0123456789/ENFRDITSJAPZHC-. ' : '' }); return (await w.recognize(png(im), {}, { blocks: psm !== 7, text: true })).data; } };
}
// the page's code reading (src/site/lote/lote.template.html, readCodes), with Node's OCR
async function readCodes(img, card) {
  const texts = []; if (!ocr) return texts;
  for (const s of B.codeStrips(card, PS.warp, img)) {
    if (!s.image) continue;
    const d = await ocr.run(B.ocrImages(s.image)[0], 6);
    const lines = (d.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({ t: l.text.trim(), b: l.bbox })).filter((l) => /\d/.test(l.t));
    texts.push(...lines.map((l) => l.t));
    for (const l of lines.reverse()) {
      const y0 = Math.max(0, l.b.y0 - 4), y1 = Math.min(s.image.height, l.b.y1 + 4), x0 = Math.max(0, l.b.x0 - 6), x1 = Math.min(s.image.width, l.b.x1 + 6);
      const crop = { width: x1 - x0, height: y1 - y0, data: new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4) };
      for (let y = 0; y < crop.height; y++) crop.data.set(s.image.data.subarray(((y0 + y) * s.image.width + x0) * 4, ((y0 + y) * s.image.width + x1) * 4), y * crop.width * 4);
      for (const v of B.ocrImages(B.cropRows(crop, 0, crop.height, 2))) { const t = (await ocr.run(v, 7)).text.replace(/\s+/g, ' ').trim(); texts.push(t); const c = B.readCode(t, PS.parseCollector, has); if (c && c.id && !c.tolerant) return texts; }
    }
  }
  return texts;
}
function decode(file) {   // RGBA, EXIF orientation applied, long side ≤ 2600 (as the page analyses it)
  const out = execFileSync('python3', ['-c', `import sys,json\nfrom PIL import Image, ImageOps\nim=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGBA')\ns=min(1,2600/max(im.size))\nif s<1: im=im.resize((round(im.width*s),round(im.height*s)),Image.LANCZOS)\nsys.stdout.buffer.write(json.dumps([im.width,im.height]).encode()+b'\\n'+im.tobytes())`, file], { maxBuffer: 1 << 30 });
  const nl = out.indexOf(10), [w, h] = JSON.parse(out.subarray(0, nl).toString());
  return { width: w, height: h, data: new Uint8ClampedArray(out.buffer, out.byteOffset + nl + 1, w * h * 4) };
}

// ---------- the pipeline on one photo (as the page runs it) ----------
async function analyse(file) {
  const img = decode(file), t0 = Date.now(), res = B.scan(img, SCANOPTS), tScan = Date.now() - t0, stacks = []; let tOcr = 0, nOcr = 0;
  for (const st of res.stacks) {
    const H = B.artHypotheses(img, st, { ...(process.env.ART_SCREEN === '0' ? {} : { screen: (p) => E.identify(p, [[1, 0, 0]]) }), quick: (p) => E.identify(p, [[1, 0, 0], [0.93, 0, 0], [1.07, 0, 0]]), full: (p) => E.identifyPocket(p, { detrend: true }) }, PS.warp, { full: +(process.env.ART_FULL || 2) });
    const artL = B.artList(H, ALIKE), tO = Date.now();
    const texts = H[0] && (OCRMODE === 'all' || !B.needsCode || B.needsCode(artL, has, PS.parseCollector)) ? await readCodes(img, H[0].card) : [];
    tOcr += Date.now() - tO; if (texts.length || (ocr && H[0] && (OCRMODE === 'all' || !B.needsCode || B.needsCode(artL, has, PS.parseCollector)))) nOcr++;
    const dec = B.decideCard(texts, B.artList(H, ALIKE), has, PS.parseCollector);
    if (B.unrecognised && B.unrecognised(dec, artL)) continue;   // the page leaves these out of the list
    if (B.likelyNoCard && B.likelyNoCard(st, H.map((h) => ({ id: h.id, score: h.score })))) continue;   // the page leaves these out (the person can include them)
    const sc = B.settleCount ? B.settleCount(img, st, H[0]) : st;   // copies behind a card counted as one
    const cx = st.symbols.reduce((a, q) => a + q.x, 0) / st.symbols.length / img.width, cy = st.symbols.reduce((a, q) => a + q.y, 0) / st.symbols.length / img.height;
    stacks.push({ count: sc.ask ? null : sc.count, ask: !!sc.ask, behind: sc.behind, maybe: (st.maybe || []).length, uncertain: sc.uncertain, center: [+cx.toFixed(3), +cy.toFixed(3)], id: dec.id, by: dec.by, confidence: dec.confidence, options: dec.options || null, art: H[0] ? H[0].id : null, artScore: H[0] ? +H[0].score.toFixed(3) : null, read: texts.filter((x) => /\d{2}/.test(x)).slice(0, 3) });
  }
  return { size: `${img.width}x${img.height}`, ms: Date.now() - t0, msScan: tScan, msOcr: tOcr, ocrStacks: nOcr, stacks };
}
// ---------- one photo's predictions against its labels ----------
function score(ph, pred) {
  const stacks = pred.stacks, used = new Set(), rows = [];
  for (const t of ph.stacks) {
    // the detected stack nearest the region's centre, among those whose centre lies in the region
    const [x0, y0, x1, y1] = t.region, mx = (x0 + x1) / 2, my = (y0 + y1) / 2; let k = -1, kd = Infinity;
    stacks.forEach((s, i) => { if (used.has(i) || s.center[0] < x0 || s.center[0] > x1 || s.center[1] < y0 || s.center[1] > y1) return; const d = Math.hypot(s.center[0] - mx, s.center[1] - my); if (d < kd) { kd = d; k = i; } });
    if (k >= 0) used.add(k);
    const s = stacks[k];
    rows.push({ truth: { id: t.id, qty: t.qty }, found: !!s, artScore: s ? s.artScore : null, id: s ? s.id : null, qty: s ? s.count : null, idRight: !!s && s.id === t.id, idUndecided: !!s && !s.id, qtyRight: !!s && s.count === t.qty, ask: !!s && !!s.ask, qtyWrongSure: !!s && !s.ask && !s.uncertain && s.count !== t.qty, maybe: s ? s.maybe : 0, maybeRight: !!s && s.maybe > 0 && s.count + s.maybe === t.qty, by: s ? s.by : null, confidence: s ? s.confidence : null, uncertain: s ? s.uncertain : null, read: s ? s.read : [] });
  }
  return { file: ph.file, split: ph.split || 'treino', size: pred.size, ms: pred.ms, msScan: pred.msScan, msOcr: pred.msOcr, ocrStacks: pred.ocrStacks, rows, falseStacks: stacks.filter((_, i) => !used.has(i)) };
}
// the measures, kept apart: stack detection, identification (right / wrong / undecided), exact quantity, time
function summary(photos) {
  const all = photos.flatMap((p) => p.rows || []), N = all.length, c = (f) => all.filter(f).length, S = (k) => photos.reduce((a, p) => a + (p[k] || 0), 0);
  return { photos: photos.length, stacks: N, detected: c((r) => r.found), id_right: c((r) => r.idRight), id_wrong: c((r) => r.found && r.id && !r.idRight), id_undecided: c((r) => r.idUndecided), qty_exact: c((r) => r.qtyRight),
    qty_over: c((r) => r.found && !r.ask && r.qty > r.truth.qty), qty_under: c((r) => r.found && !r.ask && r.qty < r.truth.qty), qty_asked: c((r) => r.ask), qty_wrong_sure: c((r) => r.qtyWrongSure), both_right: c((r) => r.idRight && r.qtyRight), false_stacks: S('falseStacks_n'),
    suggestions: c((r) => r.maybe > 0), suggestions_right: c((r) => r.maybeRight), cards_true: all.reduce((a, r) => a + r.truth.qty, 0), cards_counted: all.reduce((a, r) => a + (r.qty || 0), 0), seconds: +(S('ms') / 1000).toFixed(1), seconds_ocr: +(S('msOcr') / 1000).toFixed(1) };
}
function print(title, photos) {
  for (const p of photos) p.falseStacks_n = p.falseStacks.length;
  const S = summary(photos), pc = (a) => (S.stacks ? `${a}/${S.stacks}` : '–');
  console.log(`\n${title}: ${S.photos} foto(s), ${S.stacks} pilhas rotuladas`);
  for (const p of photos) console.log(`  ${p.file} (${p.size}, ${(p.ms / 1000).toFixed(1)} s): ${p.rows.map((r) => `${CAT.get(r.truth.id)?.split(' - ')[0]} ${r.idRight ? '✓' : r.idUndecided ? '?' : r.found ? '✗' : '·'}${r.qty ?? '–'}/${r.truth.qty}${r.qtyRight ? '✓' : '✗'}`).join(' · ')}${p.falseStacks.length ? ` · ${p.falseStacks.length} pilha(s) falsa(s)` : ''}`);
  console.log(`  Pilhas detectadas ${pc(S.detected)} · Identificação certa ${pc(S.id_right)} · errada ${S.id_wrong} · sem decisão ${S.id_undecided} · Quantidade exata ${pc(S.qty_exact)} (a mais ${S.qty_over}, a menos ${S.qty_under}, perguntada ${S.qty_asked}, errada sem aviso ${S.qty_wrong_sure}) · Pilhas falsas ${S.false_stacks} · Sugestões "+1" certas ${S.suggestions_right}/${S.suggestions} · Tempo ${S.seconds} s (OCR ${S.seconds_ocr} s)`);
  return S;
}
const VERSION = (() => { try { return execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD']).toString().trim() + (execFileSync('git', ['-C', ROOT, 'status', '--porcelain', 'src/site/batchscan.js', 'src/site/lote']).toString().trim() ? '+alterado' : ''); } catch { return 'desconhecida'; } })();
const PARAMS = crypto.createHash('sha256').update(fs.readFileSync(ROOT + 'src/site/batchscan.js')).update(JSON.stringify({ SCANOPTS, OCRMODE, ocr: !!ocr })).digest('hex').slice(0, 12);

if (opt('--predict')) {
  // blind run: every photo in PHOTOS_DIR that has no labels yet; the predictions are written before any labels exist
  const labelled = new Set(truth.photos.map((p) => p.file)), files = fs.readdirSync(DIR).filter((f) => /\.(jpe?g|png|heic)$/i.test(f) && !labelled.has(f)).sort();
  const out = { created: new Date().toISOString(), version: VERSION, params: PARAMS, ocr: !!ocr, ocr_mode: OCRMODE, photos: [] };
  for (const f of files) { const a = await analyse(path.join(DIR, f)); out.photos.push({ file: f, sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, f))).digest('hex'), ...a }); console.log(`${f}: ${a.stacks.length} pilha(s), ${(a.ms / 1000).toFixed(1)} s`); }
  fs.writeFileSync(opt('--predict'), JSON.stringify(out, null, 1));
  console.log(`Previsões de ${files.length} foto(s) gravadas em ${opt('--predict')} — versão ${VERSION}, parâmetros ${PARAMS}. Rotule as fotos só depois e pontue com --score.`);
} else if (opt('--score')) {
  // score frozen predictions against labels written afterwards (split "validação"); nothing is re-run
  const pred = JSON.parse(fs.readFileSync(opt('--score'), 'utf8')), photos = [];
  for (const ph of truth.photos.filter((p) => p.split === 'validação')) { const pr = pred.photos.find((x) => x.file === ph.file); if (pr) photos.push(score(ph, pr)); }
  console.log(`Previsões congeladas: versão ${pred.version}, parâmetros ${pred.params}, gravadas em ${pred.created}.`);
  const S = print('VALIDAÇÃO (fotos inéditas)', photos);
  if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify({ version: pred.version, params: pred.params, photos, summary: S }, null, 1));
} else {
  // the labelled training photos (used to develop the scanner: their results are not a validation)
  const photos = [];
  for (const ph of truth.photos.filter((p) => (p.split || 'treino') === 'treino')) { const file = path.join(DIR, ph.file); if (!fs.existsSync(file)) { console.log(`  ${ph.file}: foto não encontrada`); continue; } photos.push(score(ph, await analyse(file))); }
  const S = print(`TREINO (fotos usadas no desenvolvimento) — versão ${VERSION}, parâmetros ${PARAMS}, OCR ${ocr ? OCRMODE === 'all' ? 'em todas' : 'onde a arte não basta' : 'desligado'}`, photos);
  if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify({ version: VERSION, params: PARAMS, photos, summary: S }, null, 1));
}
if (ocr) await ocr.w.terminate();
