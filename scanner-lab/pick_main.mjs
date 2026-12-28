// Engine A's printing step: pickByCollector exactly as on main.  node pick_main.mjs PAGESCAN.js JOBS.json OUT.json
import fs from 'node:fs'; const [src, jobs, out] = process.argv.slice(2);
new Function('window', 'module', fs.readFileSync(src, 'utf8'))(globalThis, undefined); const PS = globalThis.INKWELL_PAGESCAN, r = {};
for (const { key, texts, group } of JSON.parse(fs.readFileSync(jobs))) { const reads = []; let pick = null; for (const t of texts) { reads.push(t); pick = PS.pickByCollector(reads.join(' | '), group) || PS.pickByCollector(t, group); if (pick) break; } r[key] = pick; }
fs.writeFileSync(out, JSON.stringify(r));
