// Real OCR (Tesseract.js 5.1.1 with the site's own eng.traineddata) over the collector strips written by run.py.
//   NODE_PATH-style: node scanner-lab/ocr.mjs STRIPS.json OUT.json TESSERACT_JS_DIR
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const [jobs, out, tess] = process.argv.slice(2), { createWorker } = createRequire(path.resolve(tess, 'x.js'))('tesseract.js');
const J = JSON.parse(fs.readFileSync(jobs)), langPath = path.resolve(import.meta.dirname, '../site/ocr'), done = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out)) : {};
const w = await createWorker('eng', 1, { langPath, gzip: true, cachePath: '/tmp', cacheMethod: 'none' });
const LISTS = { app: '0123456789/EN-. ', all: '0123456789/ABCDEFGHILMNPQRSTUabcde-. ' }; let mode = '';
for (const { key, files, list } of J) {
  if (done[key]) continue;
  if (mode !== list) { await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: LISTS[list] }); mode = list; }
  const t = performance.now(), texts = []; for (const f of files) texts.push((await w.recognize(f)).data.text.trim());
  done[key] = { texts, ms: performance.now() - t };
}
await w.terminate(); fs.writeFileSync(out, JSON.stringify(done)); console.log(Object.keys(done).length, 'strips');
