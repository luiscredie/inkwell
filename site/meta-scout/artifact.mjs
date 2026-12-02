// Meta Scout — the published artefact the site reads (site/data/meta-scout/meta-scout.json) and how the screens use
// it. Pure JavaScript, no Node imports: the site loads this same file (site/meta-scout/, copied by
// tools/build_site_pages.py). The numbers are computed offline by most-played.mjs and deck-fit.mjs (publish.mjs
// builds the artefact); here they are only checked, selected and sorted, never recalculated.
//
// Three kinds of evidence are never mixed on screen:
//   tournament  inclusion of cards in tournament lists from AUTHORIZED sources (this artefact)
//   community   what Inkwell users build or share (popularity, not tournament evidence)
//   local       the analysis of the person's own deck and collection, in the browser
export const ARTIFACT_SCHEMA = 'inkwell-meta-scout/1';
export const ARTIFACT_PATH = 'data/meta-scout/meta-scout.json';
export const WINDOWS = [15, 30, 60, 90];
export const EVIDENCE = {
  tournament: { pt: 'Torneios', en: 'Tournaments', note_pt: 'inclusão de cartas em listas de torneio de fontes autorizadas', note_en: 'card inclusion in tournament lists from authorized sources' },
  community: { pt: 'Comunidade', en: 'Community', note_pt: 'o que pessoas do Inkwell montam ou compartilham; popularidade, não resultado de torneio', note_en: 'what Inkwell users build or share; popularity, not tournament results' },
  local: { pt: 'Seu deck', en: 'Your deck', note_pt: 'análise do seu deck e da sua coleção, feita neste aparelho', note_en: 'analysis of your deck and collection, done on this device' },
};

// Synthetic (test) data may be shown only by a test on a local server that sets the flag itself: never on the
// published site, whatever the address, its parameters or the page's state say.
export const syntheticAllowed = (win) => win?.__inkwellAllowSynthetic === true && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(win?.location?.hostname || '');

// Can the site show this artefact as tournament evidence? Anything not explicitly authorized is "unavailable".
export function artifactStatus(a, { allowSynthetic = false } = {}) {
  if (!a || typeof a !== 'object') return { ok: false, reason: 'missing' };
  if (a.schema !== ARTIFACT_SCHEMA) return { ok: false, reason: 'schema' };
  if (a.kind !== 'tournament' || a.format !== 'core') return { ok: false, reason: 'kind' };
  if (a.synthetic && !allowSynthetic) return { ok: false, reason: 'synthetic' };
  if (!Array.isArray(a.sources) || !a.sources.length || a.sources.some((s) => s?.authorization_status !== 'granted' || !s?.url)) return { ok: false, reason: 'unauthorized' };
  if (a.publishable !== true) return { ok: false, reason: 'not_publishable' };
  if (!a.windows || !WINDOWS.every((w) => a.windows[w])) return { ok: false, reason: 'windows' };
  if (!a.generated_at || Number.isNaN(Date.parse(a.generated_at))) return { ok: false, reason: 'date' };
  return { ok: true, reason: null };
}

// The ranking of one window, optionally narrowed to an ink pair or an archetype. Each row keeps the numerator and
// the denominator computed offline; a segment without enough evidence shows its reason instead of rows.
export function rankingView(win, { inks = '', archetype = '' } = {}) {
  const base = { period: win.period, events: win.events, lists: win.lists, sources: win.sources, updated_at: win.updated_at };
  if (!win.sufficient) return { ...base, rows: [], scope: 'all', denominator: win.lists, reason: win.reasons.join('; ') };
  if (!archetype && !inks) return { ...base, rows: win.ranking.map((c) => ({ ...c, share: c.decks })), scope: 'all', denominator: win.lists, reason: null };
  const [field, key, segs] = archetype ? ['by_archetype', archetype, win.archetypes] : ['by_inks', inks, win.ink_pairs];
  const seg = segs.find((s) => s.id === key);
  if (!seg) return { ...base, rows: [], scope: field, segment: null, denominator: 0, reason: 'none' };
  if (!seg.sufficient) return { ...base, rows: [], scope: field, segment: seg, denominator: seg.lists, reason: seg.reasons.join('; ') };
  const rows = win.ranking.filter((c) => c[field]?.[key]).map((c) => ({ ...c, share: c[field][key] }))
    .sort((a, b) => b.share.numerator - a.share.numerator || a.card.localeCompare(b.card));
  return { ...base, rows, scope: field, segment: seg, denominator: seg.lists, reason: null };
}

// The trend that matches the view: with an archetype (or an ink pair) chosen, the change INSIDE that segment
// (segment_trends); with no filter, the change of presence in the whole field (trends). A filtered view never
// falls back to the field trend.
export function trendView(a, { inks = '', archetype = '' } = {}) {
  if (archetype || inks) {
    const kind = archetype ? 'archetype' : 'inks', id = archetype || inks;
    const t = a.segment_trends?.[kind]?.[id];
    return t ? { measure: kind, ...t } : { measure: kind, scope: { kind, id }, sufficient: false, reason: 'none', tested: 0, cards: [] };
  }
  return a.trends ? { measure: 'field', ...a.trends } : { measure: 'field', sufficient: false, reason: 'none', tested: 0, cards: [] };
}

// How a segment is named on screen. Names come only from the data (a classified archetype keeps the name its source
// gives it); when only the inks are known, the name is the ink pair and says that there is no finer classification.
const INK_NAMES = { pt: { amber: 'Âmbar', amethyst: 'Ametista', emerald: 'Esmeralda', ruby: 'Rubi', sapphire: 'Safira', steel: 'Aço' },
  en: { amber: 'Amber', amethyst: 'Amethyst', emerald: 'Emerald', ruby: 'Ruby', sapphire: 'Sapphire', steel: 'Steel' } };
export const inkPairName = (key, lang = 'pt') => {
  const n = String(key || '').split('-').filter(Boolean).map((k) => INK_NAMES[lang === 'en' ? 'en' : 'pt'][k] || k);
  return n.length > 1 ? n.slice(0, -1).join(', ') + (lang === 'en' ? ' and ' : ' e ') + n.at(-1) : n[0] || '';
};
export function segmentLabel(seg, lang = 'pt') {
  const id = seg?.id ?? seg?.archetype ?? '', inks = seg?.inks && !Array.isArray(seg.inks) ? seg.inks : Array.isArray(seg?.inks) ? seg.inks.map((i) => i.toLowerCase()).join('-') : '';
  if (seg?.name) return { text: seg.name, inksOnly: false, inks: inkPairName(inks, lang) };
  if (!id || id === inks || /^(amber|amethyst|emerald|ruby|sapphire|steel)(-(amber|amethyst|emerald|ruby|sapphire|steel))?$/.test(id))
    return { text: inkPairName(inks || id, lang), inksOnly: true, inks: inkPairName(inks || id, lang) };
  return { text: id, inksOnly: false, inks: inkPairName(inks, lang) };
}

// the archetypes a filter can offer: those of the window, narrowed to an ink pair when one is chosen
export const archetypeOptions = (win, inks = '') => (win.archetypes || []).filter((a) => !inks || a.inks === inks);
