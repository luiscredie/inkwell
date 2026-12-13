// TEST ONLY — a SYNTHETIC Meta Scout dataset (invented events at example.org) built from the real catalogue, for the
// artefact and interface tests. Never published: its sources are example.org, so publish.mjs marks the artefact
// synthetic and the site refuses it (artifact.mjs) unless a test explicitly allows it.
import { canonical } from './contract.mjs';

export function syntheticDataset(cards, { asOf = '2026-11-30', legality = null } = {}) {
  const list = Array.isArray(cards) ? cards : cards.cards;
  // a name banned in Core (legality.json) is never picked: the contract would rightly refuse those lists
  const seen = new Set((legality?.formats?.core?.banned_full_names || []).map(canonical));   // one printing per name (alternate printings would exceed the copy limit)
  const pick = (inks, n) => list.filter((c) => c.set_code === 'LOR13' && /^LOR13-\d+$/.test(c.card_id) && inks.includes(c.ink_color) && !seen.has(canonical(c.name_en)) && seen.add(canonical(c.name_en))).slice(0, n).map((c) => c.card_id);
  const AS = pick(['Amber', 'Steel'], 20), RS = [...pick(['Ruby'], 8), ...pick(['Sapphire'], 8)], EA = [...pick(['Emerald'], 8), ...pick(['Amethyst'], 8)];
  const src = { id: 'org-sintetico', name: 'Organizador sintético (teste)', url: 'https://example.org/', kind: 'tournament_results', terms_url: 'https://example.org/terms', terms_checked_at: '2026-10-01', redistribution: 'link_only',
    authorization: { status: 'granted', basis: 'api_agreement', granted_at: '2026-10-01', evidence: { type: 'api_approval', ref: 'https://example.org/aprovacao', date: '2026-10-01' }, permits: { store: true, cache: true, derived_stats: true, lists: 'link_only' } } };
  const events = [], decklists = [];
  const ev = (id, date) => events.push({ event_id: id, name: `Torneio sintético ${id}`, date, format: 'core', kind: 'store_championship', region: 'BR-SP', players: 32, source_id: src.id, source_url: `https://example.org/t/${id}` });
  const dl = (id, event, place, arch, ids) => decklists.push({ list_id: id, event_id: event, placement: place, record: { w: 4, l: 1, d: 0 }, player: null, archetype: { id: arch, method: 'manual' },
    cards: ids.map((card_id) => ({ card_id, count: 4 })), source_id: src.id, source_url: `https://example.org/d/${id}` });
  // previous month (for the trend): amber-steel rarely with AS[15]
  ['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'].forEach((date, e) => { ev(`p${e}`, date); for (let j = 0; j < 6; j++) dl(`p${e}-${j}`, `p${e}`, j + 1, 'amber-steel', [...AS.slice(0, 14), j === 0 && e === 0 ? AS[15] : AS[16]]); });
  // last 15 days: amber-steel (24 lists), ruby-sapphire (16), emerald-amethyst (3, one event: not enough)
  ['2026-11-20', '2026-11-22', '2026-11-25', '2026-11-28'].forEach((date, e) => {
    ev(`c${e}`, date);
    for (let j = 0; j < 6; j++) dl(`c${e}-as${j}`, `c${e}`, j + 1, 'amber-steel', [...AS.slice(0, 14), j < 5 ? AS[15] : AS[16]]);
    for (let j = 0; j < 4; j++) dl(`c${e}-rs${j}`, `c${e}`, j + 7, 'ruby-sapphire', RS.slice(0, 15));
    if (e === 0) for (let j = 0; j < 3; j++) dl(`c${e}-ea${j}`, `c${e}`, j + 11, 'emerald-amethyst', EA.slice(0, 15));
  });
  return { dataset: { schema_version: 2, generated_at: `${asOf}T12:00:00Z`, format: 'core', sources: [src], events, decklists }, ids: { AS, RS, EA } };
}
