// Meta Scout contract, Node side: the manifest hash and the command line (contract.mjs stays pure for the site).
//   node tools/meta-scout/contract-cli.mjs DATASET.json      → report (exit 1 when it is not valid)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validate } from './contract.mjs';

// the manifest entry the site expects for an artefact (sha256 and bytes)
export const manifestEntry = (buf) => ({ sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length });

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const file = process.argv[2];
  if (!file) { console.error('uso: node tools/meta-scout/contract-cli.mjs DATASET.json'); process.exit(2); }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const buf = fs.readFileSync(file);
  const r = validate(JSON.parse(buf), { cards: read(path.join(root, 'site/data/cards.json')), legality: read(path.join(root, 'site/data/legality.json')) });
  console.log(JSON.stringify({ ok: r.ok, errors: r.errors, warnings: r.warnings, derived: r.derived, manifest: manifestEntry(buf) }, null, 1));
  process.exit(r.ok ? 0 : 1);
}
