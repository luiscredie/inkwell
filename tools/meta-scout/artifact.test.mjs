// artifact.mjs (what the site accepts and how it selects) and publish.mjs (how the artefact is built), with the
// SYNTHETIC dataset of synthetic.mjs and the real catalogue and legality.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { artifactStatus, rankingView, archetypeOptions, ARTIFACT_SCHEMA, WINDOWS } from './artifact.mjs';
import { buildArtifact } from './publish.mjs';
import { syntheticDataset } from './synthetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const cards = read('site/data/cards.json'), legality = read('site/data/legality.json'), CTX = { cards, legality };
const { dataset, ids } = syntheticDataset(cards, { legality });
const built = () => buildArtifact(dataset, CTX, { asOf: '2026-11-30' });

test('the artefact: computed by the contracts, marked synthetic for example.org, refused by the site unless allowed', () => {
  const r = built(); assert.equal(r.ok, true, (r.errors || []).join('\n'));
  const a = r.artifact;
  assert.equal(a.schema, ARTIFACT_SCHEMA); assert.equal(a.kind, 'tournament'); assert.equal(a.synthetic, true); assert.equal(a.publishable, false);
  assert.deepEqual(Object.keys(a.windows).map(Number), WINDOWS);
  assert.equal(artifactStatus(a).reason, 'synthetic');
  assert.equal(artifactStatus({ ...a, publishable: true }, { allowSynthetic: true }).ok, true);
  assert.deepEqual(a.sources, [{ id: 'org-sintetico', name: 'Organizador sintético (teste)', url: 'https://example.org/', authorization_status: 'granted', derived_stats: true }]);
  assert.deepEqual(a.profiles.map((p) => [p.archetype, p.lists, p.window]), [['amber-steel', 24, 30], ['ruby-sapphire', 16, 30], ['emerald-amethyst', 3, 30]]);
});

test('the site refuses anything that is not authorized tournament evidence', () => {
  const a = { ...built().artifact, synthetic: false, publishable: true };
  assert.equal(artifactStatus(a).ok, true);
  for (const [over, reason] of [[null, 'missing'], [{ schema: 'x' }, 'schema'], [{ kind: 'community' }, 'kind'], [{ format: 'infinity' }, 'kind'], [{ synthetic: true }, 'synthetic'], [{ publishable: false }, 'not_publishable'],
    [{ sources: [{ ...a.sources[0], authorization_status: 'pending_approval' }] }, 'unauthorized'], [{ sources: [] }, 'unauthorized'], [{ windows: { 15: a.windows[15] } }, 'windows']])
    assert.equal(artifactStatus(over === null ? null : { ...a, ...over }).reason, reason, JSON.stringify(over));
});

test('rankingView selects and sorts the offline numbers: all, by ink pair, by archetype; insufficient segments give their reason', () => {
  const w = built().artifact.windows[15];
  const all = rankingView(w);
  assert.equal(all.reason, null); assert.equal(all.denominator, 43); assert.equal(all.rows[0].share.denominator, 43);
  const as = rankingView(w, { archetype: 'amber-steel' });
  assert.equal(as.denominator, 24); assert.equal(as.segment.events, 4);
  const x = as.rows.find((c) => c.card_id === ids.AS[15]);
  assert.deepEqual(x.share, { numerator: 20, denominator: 24, value: 0.833 });
  assert.ok(as.rows.every((c) => c.by_archetype['amber-steel']));
  const rs = rankingView(w, { inks: 'ruby-sapphire' });
  assert.equal(rs.denominator, 16); assert.ok(rs.rows.every((c) => c.share.denominator === 16));
  const ea = rankingView(w, { archetype: 'emerald-amethyst' });
  assert.deepEqual(ea.rows, []); assert.match(ea.reason, /3\/12 listas, 1\/3 eventos/);
  assert.equal(rankingView(w, { archetype: 'nao-existe' }).reason, 'none');
  assert.deepEqual(archetypeOptions(w, 'amber-steel').map((a) => a.id), ['amber-steel']);
  assert.deepEqual(archetypeOptions(w).map((a) => a.id), ['amber-steel', 'ruby-sapphire', 'emerald-amethyst']);
});

test('publish CLI: writes outside site/, refuses site/ for synthetic or unauthorized data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-art-')), ds = path.join(dir, 'ds.json'), out = path.join(dir, 'a.json');
  fs.writeFileSync(ds, JSON.stringify(dataset));
  const ok = JSON.parse(execFileSync('node', [path.join(ROOT, 'tools/meta-scout/publish.mjs'), ds, '--out', out, '--as-of', '2026-11-30'], { encoding: 'utf8' }));
  assert.equal(ok.status.reason, 'synthetic'); assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).synthetic, true);
  for (const args of [['--publish'], ['--out', path.join(ROOT, 'site/data/meta-scout/x.json')]]) {
    let code = 0; try { execFileSync('node', [path.join(ROOT, 'tools/meta-scout/publish.mjs'), ds, ...args, '--as-of', '2026-11-30'], { stdio: 'pipe' }); } catch (e) { code = e.status; }
    assert.equal(code, 3, args.join(' '));
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'site/data/meta-scout')), false);
});

test('trendView: the field trend only without filters; a filtered view gets its own segment trend, never the field one', async () => {
  const { trendView } = await import('./artifact.mjs');
  const a = built().artifact;
  assert.equal(trendView(a).measure, 'field'); assert.equal(trendView(a).scope.kind, 'field');
  const as = trendView(a, { archetype: 'amber-steel' });
  assert.equal(as.measure, 'archetype'); assert.deepEqual(as.scope, { kind: 'archetype', id: 'amber-steel' });
  assert.notDeepEqual(as.cards, a.trends.cards);
  const rs = trendView(a, { inks: 'ruby-sapphire' });
  assert.equal(rs.measure, 'inks'); assert.equal(rs.sufficient, false);       // no previous period for it: descriptive only
  assert.equal(trendView(a, { archetype: 'nao-existe' }).reason, 'none');
});

test('segment names: ink pairs in Portuguese, saying that only the inks are known; source names kept, never invented', async () => {
  const { segmentLabel, inkPairName } = await import('./artifact.mjs');
  assert.equal(inkPairName('amber-steel'), 'Âmbar e Aço'); assert.equal(inkPairName('amber-steel', 'en'), 'Amber and Steel');
  assert.deepEqual(segmentLabel({ id: 'amber-steel', inks: 'amber-steel' }), { text: 'Âmbar e Aço', inksOnly: true, inks: 'Âmbar e Aço' });
  assert.deepEqual(segmentLabel({ archetype: 'amber-steel', inks: ['Amber', 'Steel'] }), { text: 'Âmbar e Aço', inksOnly: true, inks: 'Âmbar e Aço' });
  assert.deepEqual(segmentLabel({ id: 'x1', name: 'Nome da fonte', inks: 'ruby-sapphire' }), { text: 'Nome da fonte', inksOnly: false, inks: 'Rubi e Safira' });
  assert.equal(segmentLabel({ id: 'ruby-steel-aggro', inks: 'ruby-steel' }).text, 'ruby-steel-aggro');   // an id from the data, not a made-up name
});

test('synthetic data is allowed only on a local server with the test flag, never on the published site', async () => {
  const { syntheticAllowed } = await import('./artifact.mjs');
  const w = (host, flag) => ({ __inkwellAllowSynthetic: flag, location: { hostname: host } });
  assert.equal(syntheticAllowed(w('localhost', true)), true); assert.equal(syntheticAllowed(w('127.0.0.1', true)), true);
  for (const [h, f] of [['inkwell.com.br', true], ['luiscredie.github.io', true], ['localhost', 'true'], ['localhost', 1], ['localhost', undefined], ['localhost.evil.com', true]]) assert.equal(syntheticAllowed(w(h, f)), false, `${h} ${f}`);
  assert.equal(syntheticAllowed(undefined), false);
});
