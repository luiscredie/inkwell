// Meta Scout P0 pipeline: a local batch (events + decklists as text) -> a schema 2 dataset, validated by contract.mjs.
// Offline and outside the site: no network, no scraping, nothing written under site/. The batch is prepared by a
// person from the approved source (tools/meta-scout/sources.json); player names are never kept (player: null).
//
//   node tools/meta-scout/ingest.mjs LOTE.json [--out build/meta-scout/dataset.json] [--generated-at ISO]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate, canonical, legalityOn, manifestEntry } from './contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const INKS = ['Amber', 'Amethyst', 'Emerald', 'Ruby', 'Sapphire', 'Steel'];

export const inksOf = (card) => String(card?.ink_color || '').split(/\s*(?:[\/,-]|\band\b)\s*/i).map((s) => s.trim()).filter((s) => INKS.includes(s));

// "4 Woody - Helping a Friend" / "4x Woody - Helping a Friend" -> { count, name }
export function parseListText(text) {
  const lines = [], bad = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line || /^(#|\/\/)/.test(line)) continue;
    const m = line.match(/^(\d{1,2})\s*x?\s+(.+?)\s*$/i);
    if (m) lines.push({ count: +m[1], name: m[2] }); else bad.push(line);
  }
  return { lines, bad };
}

// "5-1-0" or "5-1" -> { w, l, d }
export function parseRecord(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'object') return { w: +v.w || 0, l: +v.l || 0, d: +v.d || 0 };
  const m = String(v).trim().match(/^(\d+)\s*-\s*(\d+)(?:\s*-\s*(\d+))?$/);
  return m ? { w: +m[1], l: +m[2], d: +(m[3] || 0) } : undefined;
}

// "1st", "Top8", "Top 32", 3 -> 1, 8, 32, 3 (Top N counts as the worst place of the cut)
export function parsePlacement(v) {
  if (v == null || v === '') return null;
  if (Number.isInteger(v)) return v;
  const s = String(v).trim(), top = s.match(/^top\s*(\d+)$/i), ord = s.match(/^(\d+)(?:st|nd|rd|th|º|°)?$/i);
  return top ? +top[1] : ord ? +ord[1] : undefined;
}

// card name -> card_id: the printing legal on the event's date (lowest set, then number); names compared canonically
export function resolver(cards, legality, legalityVersions = []) {
  const list = Array.isArray(cards) ? cards : Array.isArray(cards?.cards) ? cards.cards : Object.values(cards || {});
  const byName = new Map();
  for (const c of list) { const k = canonical(c.name_en); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(c); }
  const setNo = (s) => { const m = String(s).match(/(\d+)$/); return m ? +m[1] : 999; };
  return (name, date) => {
    const all = byName.get(canonical(String(name).replace(/\s+[–—]\s+/g, ' - '))) || [];
    if (!all.length) return null;
    const L = legalityOn(date, legality, legalityVersions), legal = new Set(L?.legal_sets || []);
    const pick = (xs) => xs.slice().sort((a, b) => setNo(a.set_code) - setNo(b.set_code) || (+a.card_number || 0) - (+b.card_number || 0))[0];
    return pick(all.filter((c) => legal.has(c.set_code))) || pick(all);
  };
}

// archetype by rules: the deck's inks, in the game's order ("amber-steel"); a manual id in the batch wins
export function archetypeOf(cardsOfList, manual) {
  if (manual) return { id: String(manual), method: 'manual' };
  const inks = new Set(); for (const c of cardsOfList) for (const i of inksOf(c)) inks.add(i);
  const id = INKS.filter((i) => inks.has(i)).map((i) => i.toLowerCase()).join('-') || 'sem-tinta';
  return { id, method: 'rules' };
}

export function ingest(batch, { cards, legality, registry, generatedAt }) {
  const problems = [];
  const P = (m) => problems.push(m);
  const SRC = new Map((registry?.sources || []).map((s) => [s.id, s]));
  const used = new Set();
  const resolve = resolver(cards, legality, batch.legality_versions || []);
  const events = [], decklists = [];
  for (const [i, e] of (batch.events || []).entries()) {
    if (!SRC.has(e.source_id)) { P(`evento ${e.event_id || i}: fonte "${e.source_id}" não está aprovada em sources.json`); continue; }
    used.add(e.source_id);
    events.push({ event_id: e.event_id, name: e.name, date: e.date, format: e.format || 'core', kind: e.kind, region: e.region ?? null,
      players: e.players ?? null, source_id: e.source_id, source_url: e.source_url });
  }
  const evDate = new Map(events.map((e) => [e.event_id, e.date]));
  for (const [i, d] of (batch.decklists || []).entries()) {
    const id = d.list_id || `#${i}`;
    if (!SRC.has(d.source_id)) { P(`lista ${id}: fonte "${d.source_id}" não está aprovada em sources.json`); continue; }
    const date = evDate.get(d.event_id);
    if (!date) { P(`lista ${id}: evento ${d.event_id} ausente do lote`); continue; }
    used.add(d.source_id);
    const { lines, bad } = parseListText(d.list_text);
    for (const b of bad) P(`lista ${id}: linha não reconhecida: "${b}"`);
    const out = new Map(), found = [];
    for (const { count, name } of lines) {
      const c = resolve(name, date);
      if (!c) { P(`lista ${id}: carta não encontrada no catálogo: "${name}"`); continue; }
      found.push(c); out.set(c.card_id, (out.get(c.card_id) || 0) + count);
    }
    const record = parseRecord(d.record), placement = parsePlacement(d.placement);
    if (record === undefined) P(`lista ${id}: campanha "${d.record}" não reconhecida (use 5-1-0)`);
    if (placement === undefined) P(`lista ${id}: colocação "${d.placement}" não reconhecida (use 1st, Top8 ou um número)`);
    decklists.push({ list_id: d.list_id, event_id: d.event_id, placement: placement ?? null, record: record ?? null,
      player: null,   // decisão do titular (30/11): nome de jogador não é guardado
      archetype: archetypeOf(found, d.archetype), cards: [...out].map(([card_id, count]) => ({ card_id, count })),
      source_id: d.source_id, source_url: d.source_url });
  }
  const sources = [...used].map((k) => { const { approved_by_owner_at, notes, ...s } = SRC.get(k); return s; });
  const dataset = { schema_version: 2, generated_at: generatedAt || new Date().toISOString(), format: 'core', sources, events, decklists,
    ...(batch.legality_versions?.length ? { legality_versions: batch.legality_versions } : {}) };
  const report = validate(dataset, { cards, legality });
  return { dataset, problems, report, ok: !problems.length && report.ok };
}

export function safeOut(out) {
  const abs = path.resolve(out), site = path.join(ROOT, 'site') + path.sep;
  if (abs.startsWith(site)) throw new Error(`a saída não pode ficar em site/ (${out}): o pipeline não publica nada`);
  return abs;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const outArg = opt('--out') || 'build/meta-scout/dataset.json', gen = opt('--generated-at');
  const file = args[0];
  if (!file) { console.error('uso: node tools/meta-scout/ingest.mjs LOTE.json [--out build/meta-scout/dataset.json] [--generated-at ISO]'); process.exit(2); }
  const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const out = safeOut(outArg);
  const r = ingest(read(file), { cards: read(path.join(ROOT, 'site/data/cards.json')), legality: read(path.join(ROOT, 'site/data/legality.json')),
    registry: read(path.join(ROOT, 'tools/meta-scout/sources.json')), generatedAt: gen });
  const buf = Buffer.from(JSON.stringify(r.dataset, null, 1) + '\n');
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf);
  console.log(JSON.stringify({ ok: r.ok, out: path.relative(ROOT, out), problems: r.problems, errors: r.report.errors, warnings: r.report.warnings, derived: r.report.derived, manifest: manifestEntry(buf) }, null, 1));
  process.exit(r.ok ? 0 : 1);
}
