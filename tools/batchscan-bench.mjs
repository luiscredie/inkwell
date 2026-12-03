// Escanear lote (beta) — benchmark on labelled photos (tools/batchscan-truth.json).
//
//   node tools/batchscan-bench.mjs PHOTOS_DIR [--ocr NODE_MODULES] [--out report.json] [--truth other-truth.json]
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
const SCANOPTS = process.env.BATCH_OPTS ? JSON.parse(process.env.BATCH_OPTS) : {};   // experiments only
const has = (id) => CAT.has(id), truth = JSON.parse(fs.readFileSync(opt('--truth') || ROOT + 'tools/batchscan-truth.json', 'utf8'));

// minimal PNG writer, for the OCR
import zlib from 'node:zlib';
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

const report = { created: new Date().toISOString(), ocr: !!ocr, photos: [] };
for (const ph of truth.photos) {
  const file = path.join(DIR, ph.file); if (!fs.existsSync(file)) { report.photos.push({ file: ph.file, missing: true }); continue; }
  const img = decode(file), t0 = Date.now(), res = B.scan(img, SCANOPTS), stacks = [];
  for (const st of res.stacks) {
    const H = B.artHypotheses(img, st, { quick: (p) => E.identify(p, [[1, 0, 0], [0.93, 0, 0], [1.07, 0, 0]]), full: (p) => E.identifyPocket(p, { detrend: true }) }, PS.warp, { full: 3 });
    const texts = H[0] ? await readCodes(img, H[0].card) : [];
    const dec = B.decideCard(texts, H.map((h) => ({ id: h.id, score: h.score, group: h.group })), has, PS.parseCollector);
    if (B.likelyNoCard(st, H.map((h) => ({ id: h.id, score: h.score })))) continue;   // the page leaves these out (the person can include them)
    const cx = st.symbols.reduce((a, q) => a + q.x, 0) / st.symbols.length / img.width, cy = st.symbols.reduce((a, q) => a + q.y, 0) / st.symbols.length / img.height;
    stacks.push({ count: st.count, uncertain: st.uncertain, center: [+cx.toFixed(3), +cy.toFixed(3)], id: dec.id, by: dec.by, confidence: dec.confidence, options: dec.options || null, art: H[0] ? H[0].id : null, artScore: H[0] ? +H[0].score.toFixed(3) : null, read: texts.filter((x) => /\d{2}/.test(x)).slice(0, 3) });
  }
  const ms = Date.now() - t0, used = new Set(), rows = [];
  for (const t of ph.stacks) {
    const [x0, y0, x1, y1] = t.region, k = stacks.findIndex((s, i) => !used.has(i) && s.center[0] >= x0 && s.center[0] <= x1 && s.center[1] >= y0 && s.center[1] <= y1);
    if (k >= 0) used.add(k);
    const s = stacks[k];
    rows.push({ truth: { id: t.id, qty: t.qty }, found: !!s, artScore: s ? s.artScore : null, id: s ? s.id : null, qty: s ? s.count : null, idRight: !!s && s.id === t.id, idUndecided: !!s && !s.id, qtyRight: !!s && s.count === t.qty, by: s ? s.by : null, confidence: s ? s.confidence : null, uncertain: s ? s.uncertain : null, read: s ? s.read : [] });
  }
  const falseStacks = stacks.filter((_, i) => !used.has(i));
  report.photos.push({ file: ph.file, size: `${img.width}x${img.height}`, ms, rows, falseStacks });
}
// totals
const all = report.photos.flatMap((p) => p.rows || []), N = all.length, c = (f) => all.filter(f).length;
report.summary = { stacks: N, found: c((r) => r.found), id_right: c((r) => r.idRight), id_wrong: c((r) => r.found && r.id && !r.idRight), id_undecided: c((r) => r.idUndecided), qty_exact: c((r) => r.qtyRight),
  both_right: c((r) => r.idRight && r.qtyRight), false_stacks: report.photos.reduce((a, p) => a + (p.falseStacks || []).length, 0),
  cards_true: all.reduce((a, r) => a + r.truth.qty, 0), cards_counted: all.reduce((a, r) => a + (r.qty || 0), 0) };
if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify(report, null, 1));
const S = report.summary;
console.log(`Escanear lote — ${report.photos.filter((p) => !p.missing).length} foto(s), ${N} pilhas rotuladas, OCR ${ocr ? 'ligado' : 'desligado (só arte)'}`);
for (const p of report.photos) {
  if (p.missing) { console.log(`  ${p.file}: foto não encontrada`); continue; }
  console.log(`  ${p.file} (${p.size}, ${(p.ms / 1000).toFixed(1)} s): ${p.rows.map((r) => `${CAT.get(r.truth.id)?.split(' - ')[0]} ${r.idRight ? '✓' : r.idUndecided ? '?' : '✗'}${r.qty ?? '–'}/${r.truth.qty}${r.qtyRight ? '✓' : '✗'}`).join(' · ')}${p.falseStacks.length ? ` · ${p.falseStacks.length} pilha(s) falsa(s)` : ''}`);
}
console.log(`Identificação certa: ${S.id_right}/${N} (errada ${S.id_wrong}, sem decisão ${S.id_undecided}) · Quantidade exata: ${S.qty_exact}/${N} · Ambas: ${S.both_right}/${N} · Pilhas falsas: ${S.false_stacks} · Cartas: ${S.cards_counted} contadas / ${S.cards_true} rotuladas`);
if (ocr) await ocr.w.terminate();
