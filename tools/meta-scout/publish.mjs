// Meta Scout — builds the artefact the site reads (artifact.mjs) from a dataset that passed the contract, reusing
// most-played.mjs (rankings, segments, trends) and archetypeProfiles (Deck Fit). Node only.
//
//   node tools/meta-scout/publish.mjs DATASET.json --out build/meta-scout/meta-scout.json [--as-of AAAA-MM-DD]
//   … --publish   writes site/data/meta-scout/meta-scout.json, and only when every source is authorized for derived
//                 statistics and nothing is synthetic. Publishing still needs the owner's authorization and a deploy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mostPlayed, archetypeProfiles, MEASURE } from './most-played.mjs';
import { ARTIFACT_SCHEMA, ARTIFACT_PATH, artifactStatus } from './artifact.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SYNTHETIC_HOST = /(^|\.)example\.(org|com|net)$/i;

export function buildArtifact(ds, ctx, { asOf, profileWindow = 30 } = {}) {
  const mp = mostPlayed(ds, ctx, { asOf });
  if (!mp.ok) return { ok: false, errors: mp.errors };
  const pr = archetypeProfiles(ds, ctx, { asOf, window: profileWindow });
  if (!pr.ok) return { ok: false, errors: pr.errors };
  const synthetic = !!ds.synthetic || (ds.sources || []).some((s) => { try { return SYNTHETIC_HOST.test(new URL(s.url).hostname); } catch { return true; } });
  const sources = (ds.sources || []).map((s) => ({ id: s.id, name: s.name, url: s.url, authorization_status: s.authorization?.status || 'not_requested', derived_stats: s.authorization?.permits?.derived_stats === true }));
  const artifact = {
    schema: ARTIFACT_SCHEMA, kind: 'tournament', format: 'core', measure: MEASURE,
    generated_at: ds.generated_at, as_of: mp.meta.as_of, synthetic, publishable: mp.meta.publishable && !synthetic,
    sources, windows: mp.windows, trends: mp.trends, segment_trends: mp.segment_trends, profiles: pr.profiles.map((p) => ({ ...p, window: profileWindow })),
  };
  return { ok: true, errors: [], artifact, status: artifactStatus(artifact) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const publish = args.includes('--publish'); if (publish) args.splice(args.indexOf('--publish'), 1);
  const out = opt('--out'), asOf = opt('--as-of'), file = args[0];
  if (!file || (!out && !publish)) { console.error('uso: node tools/meta-scout/publish.mjs DATASET.json --out ARQUIVO [--as-of AAAA-MM-DD] | --publish'); process.exit(2); }
  const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const r = buildArtifact(read(file), { cards: read(path.join(ROOT, 'site/data/cards.json')), legality: read(path.join(ROOT, 'site/data/legality.json')) }, { asOf });
  if (!r.ok) { console.error(JSON.stringify({ ok: false, errors: r.errors }, null, 1)); process.exit(1); }
  const target = publish ? path.join(ROOT, 'site', ARTIFACT_PATH) : path.resolve(out);
  if (target.startsWith(path.join(ROOT, 'site') + path.sep) && !(publish && r.status.ok)) {
    console.error(`recusado: só --publish grava em site/, e só com fontes autorizadas e sem dados de teste (${r.status.reason})`); process.exit(3);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(r.artifact) + '\n');
  console.log(JSON.stringify({ ok: true, out: path.relative(ROOT, target), status: r.status }, null, 1));
}
