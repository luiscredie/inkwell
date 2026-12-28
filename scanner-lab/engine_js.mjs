// The scanner in production, unchanged: src/site/scanengine.js run on what the app would cut out of the picture.
//   node scanner-lab/engine_js.mjs FOLDER OUT.json [identify|pocket]     (FOLDER: crops.bin + crops.json, written by run.py)
import fs from 'node:fs';
import path from 'node:path';
await import('../src/site/scanengine.js');
const E = globalThis.INKWELL_SCANENGINE, [dir, out, mode = 'identify'] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, '..');
const { ids, dims } = JSON.parse(fs.readFileSync(process.env.SCAN_INDEX ? process.env.SCAN_INDEX + '/scan-index.json' : root + '/site/data/scan-index.json'));
const t0 = performance.now(), raw = fs.readFileSync(process.env.SCAN_INDEX ? process.env.SCAN_INDEX + '/scan-index.bin' : root + '/site/data/scan-index.bin');
const D = new Int8Array(raw.buffer, raw.byteOffset, raw.length), n = ids.length, norm = new Float32Array(n);
for (let i = 0; i < n; i++) { let q = 0; for (let k = i * dims; k < (i + 1) * dims; k++) q += D[k] * D[k]; norm[i] = Math.sqrt(q) || 1; }
E.use({ ids, D, dims, n, norm });
const init_ms = performance.now() - t0, { w, h, files, hide } = JSON.parse(fs.readFileSync(dir + '/crops.json')), px = fs.readFileSync(dir + '/crops.bin'), rows = [];
for (let i = 0; i < files.length; i++) {
  const data = new Uint8ClampedArray(px.buffer, px.byteOffset + i * w * h * 4, w * h * 4), img = { width: w, height: h, data };
  if (!i) E.identify(img);   // warm the JIT once
  const t = performance.now(), r = mode === 'pocket' ? E.identifyPocket(img, { detrend: true }) : E.identify(img), took = performance.now() - t;
  // the same picture with its art taken out of the index: a card of a set not indexed yet
  let unseen = null;
  if (hide?.[i]?.length) { const at = hide[i].map((x) => ids.indexOf(x)).filter((x) => x >= 0), keep = at.map((k) => D.slice(k * dims, (k + 1) * dims));
    at.forEach((k) => D.fill(0, k * dims, (k + 1) * dims)); const u = mode === 'pocket' ? E.identifyPocket(img, { detrend: false }) : E.identify(img); unseen = { id: u.id, confident: u.confident, score: u.score, gap: u.gap }; at.forEach((k, z) => D.set(keep[z], k * dims)); }
  rows.push({ unseen, file: files[i], ms: took, id: r.id, score: r.score, gap: r.gap, group: r.group, confident: r.confident, box: r.box, top: r.top });
}
fs.writeFileSync(out, JSON.stringify({ init_ms, rss_mb: process.memoryUsage().rss / 2 ** 20, rows }));
