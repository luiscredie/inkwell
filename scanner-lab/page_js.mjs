// "Escanear página" in production, unchanged (pagescan.js scanPage + scanengine.js identifyPocket), without a browser.
//   node page_js.mjs FOLDER    (pages.json: [{file, w, h, quad}], one .rgba per page) -> js-pages.json and the pocket crops it looked at last
import fs from 'node:fs'; import path from 'node:path';
await import('../src/site/scanengine.js'); await import('../src/site/pagescan.js');
const E = globalThis.INKWELL_SCANENGINE, PS = globalThis.INKWELL_PAGESCAN, dir = process.argv[2], data = path.resolve(import.meta.dirname, '../site/data');
const { ids, dims } = JSON.parse(fs.readFileSync(data + '/scan-index.json')), raw = fs.readFileSync(data + '/scan-index.bin'), D = new Int8Array(raw.buffer, raw.byteOffset, raw.length), n = ids.length, norm = new Float32Array(n);
for (let i = 0; i < n; i++) { let q = 0; for (let k = i * dims; k < (i + 1) * dims; k++) q += D[k] * D[k]; norm[i] = Math.sqrt(q) || 1; }
E.use({ ids, D, dims, n, norm }); const out = [], fd = fs.openSync(dir + '/pockets.bin', 'w');
for (const p of JSON.parse(fs.readFileSync(dir + '/pages.json'))) {
  const b = fs.readFileSync(`${dir}/${p.file}.rgba`), image = { width: p.w, height: p.h, data: new Uint8ClampedArray(b.buffer, b.byteOffset, b.length) };
  const identify = (im) => E.identifyPocket(im, { detrend: true }), t = performance.now();
  const r = await PS.refinePage({ image, quad: p.quad, layout: '3x3', card: { W: 250, H: 350, M: 0.1 }, run: (quad, only) => PS.scanPage({ image, quad, identify, only: only || undefined }) }), ms = performance.now() - t;
  const cells = PS.cells('3x3', 750, 1050), page = PS.warp(image, r.quad, 750, 1050);   // the page as finally straightened: what engine E gets too
  r.pockets.forEach((k, i) => { fs.writeSync(fd, PS.crop(page, cells[i], 0.1, 300, 420).data); const x = PS.texture(PS.crop(page, cells[i], 0, 60, 84));
    out.push({ file: p.file, i, status: k.status, id: k.id, group: k.group || [], top: (k.top || []).map((z) => z.id), page_ms: ms, flat: x.luma < PS.EMPTY_LUMA, empty: PS.looksEmpty(x) }); });
}
fs.writeFileSync(dir + '/js-pages.json', JSON.stringify(out));
