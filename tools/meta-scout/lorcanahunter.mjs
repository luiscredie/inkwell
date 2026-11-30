// Meta Scout — Lorcanahunter API adapter (https://lorcanahunter.com/developers), READY BUT INACTIVE.
//
// Status (30/11/2026): developer access requested, pending approval. Nothing here may call the real API before
// tools/meta-scout/sources.json says authorization.status = "granted" with permission to store; assertAuthorized()
// runs before any request, and the CLI refuses without it. Tests use simulated responses only.
//
// Endpoints (as listed by the owner from the official docs; the response FIELD NAMES are not confirmed yet and live
// only in the mapping layer below, MAPPING_CONFIRMED = false, to be checked against the docs on approval):
//   GET /api/v1/tournaments · /tournaments/{id} · /tournaments/{id}/decklists · /decks/{id} · /archetypes
//
// Security: OAuth2 client credentials (and rotating refresh tokens when the provider issues them). Secrets only from
// the environment of a protected job (LORCANAHUNTER_CLIENT_ID / _CLIENT_SECRET / _TOKEN_URL), never in files, commits
// or logs; every log line and error goes through redact(). No personal data kept: player fields are dropped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorizationProblem } from './contract.mjs';

export const SOURCE_ID = 'lorcanahunter';
export const MAPPING_CONFIRMED = false;
export const ENDPOINTS = {
  tournaments: '/tournaments', tournament: (id) => `/tournaments/${encodeURIComponent(id)}`,
  decklists: (id) => `/tournaments/${encodeURIComponent(id)}/decklists`, deck: (id) => `/decks/${encodeURIComponent(id)}`, archetypes: '/archetypes',
};

export class ApiError extends Error {
  constructor(message, { status = null, retryable = false } = {}) { super(message); this.name = 'ApiError'; this.status = status; this.retryable = retryable; }
}

// ---------- secrets never leave ----------
const SECRET_KEYS = /^(access_token|refresh_token|client_secret|id_token|authorization|password|token)$/i;
export function redact(value, secrets = []) {
  let s = typeof value === 'string' ? value : JSON.stringify(value, (k, v) => (SECRET_KEYS.test(k) ? '[redacted]' : v));
  s = String(s).replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [redacted]');
  for (const x of secrets) if (x && String(x).length >= 4) s = s.split(String(x)).join('[redacted]');
  return s;
}

// ---------- authorization gate (before any request) ----------
export function assertAuthorized(registry) {
  const s = (registry?.sources || []).find((x) => x.id === SOURCE_ID);
  if (!s) throw new ApiError('Lorcanahunter não está registrado em sources.json');
  const why = authorizationProblem(s);
  if (why) throw new ApiError(`Lorcanahunter: ${why}. Nenhuma requisição foi feita.`);
  for (const scope of ['tournaments:read', 'decks:read']) if (!(s.authorization.scopes || []).includes(scope)) throw new ApiError(`Lorcanahunter: escopo ${scope} não concedido. Nenhuma requisição foi feita.`);
  return s;
}

// ---------- OAuth2 ----------
// grant: client_credentials, or refresh_token when a refresh token is stored. A rotated refresh token in the answer
// replaces the old one through store.save() (a protected secret store in production; memory in tests).
export function oauthTokenProvider({ fetch, tokenUrl, clientId, clientSecret, scopes = ['tournaments:read', 'decks:read'], store = memoryStore(), now = () => Date.now(), log = () => {} }) {
  if (!tokenUrl || !clientId || !clientSecret) throw new ApiError('credenciais OAuth ausentes (LORCANAHUNTER_CLIENT_ID, _CLIENT_SECRET, _TOKEN_URL)');
  let access = null, expires = 0;
  const secrets = () => [clientSecret, access, store.load()];
  async function fetchToken() {
    const refresh = store.load();
    const body = new URLSearchParams(refresh ? { grant_type: 'refresh_token', refresh_token: refresh } : { grant_type: 'client_credentials', scope: scopes.join(' ') });
    const res = await fetch(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64') }, body: body.toString() });
    if (!res.ok) {
      if (refresh && (res.status === 400 || res.status === 401)) { store.save(null); log('refresh token recusado; volta ao client_credentials'); return fetchToken(); }
      throw new ApiError(`token OAuth recusado (HTTP ${res.status})`, { status: res.status });
    }
    const j = await res.json();
    if (!j.access_token) throw new ApiError('resposta de token sem access_token');
    access = j.access_token; expires = now() + Math.max(0, (Number(j.expires_in) || 300) - 30) * 1000;
    if (j.refresh_token) store.save(j.refresh_token);   // rotation: the new one replaces the old one
    log(redact(`token obtido (expira em ${j.expires_in ?? '?'}s)`, secrets()));
    return access;
  }
  return {
    async get() { return access && now() < expires ? access : fetchToken(); },
    invalidate() { access = null; expires = 0; },
    secrets,
  };
}
export const memoryStore = (initial = null) => { let v = initial; return { load: () => v, save: (x) => { v = x; } }; };

// ---------- client: rate limit, retries, 429, pagination ----------
export function createClient({ fetch, baseUrl = 'https://lorcanahunter.com/api/v1', tokens, minIntervalMs = 1000, maxRetries = 4, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), log = () => {} }) {
  let last = 0;
  async function pace() { const wait = last + minIntervalMs - now(); if (wait > 0) await sleep(wait); last = now(); }
  const retryAfter = (res, attempt) => {
    const h = res.headers?.get?.('retry-after');
    if (h != null) { const s = Number(h); if (Number.isFinite(s)) return s * 1000; const t = Date.parse(h); if (!Number.isNaN(t)) return Math.max(0, t - now()); }
    const reset = res.headers?.get?.('x-ratelimit-reset');
    if (reset != null && Number.isFinite(Number(reset))) { const r = Number(reset); return Math.max(0, (r > 1e12 ? r : r * 1000) - now()); }
    return Math.min(60000, 1000 * 2 ** attempt);
  };
  async function get(pathname, params = {}) {
    const url = new URL(baseUrl.replace(/\/$/, '') + pathname);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v));
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      await pace();
      const token = await tokens.get();
      let res;
      try { res = await fetch(url.toString(), { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } }); }
      catch (e) { if (attempt < maxRetries) { await sleep(Math.min(60000, 1000 * 2 ** attempt)); continue; } throw new ApiError(redact(`falha de rede em ${url.pathname}: ${e.message}`, tokens.secrets?.()), { retryable: true }); }
      if (res.status === 401 && !refreshed) { refreshed = true; tokens.invalidate(); continue; }
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= maxRetries) throw new ApiError(`HTTP ${res.status} em ${url.pathname} após ${attempt + 1} tentativas`, { status: res.status, retryable: true });
        const ms = retryAfter(res, attempt); log(`HTTP ${res.status} em ${url.pathname}; nova tentativa em ${Math.round(ms / 1000)}s`); await sleep(ms); continue;
      }
      if (!res.ok) throw new ApiError(`HTTP ${res.status} em ${url.pathname}`, { status: res.status });
      const remaining = res.headers?.get?.('x-ratelimit-remaining');
      if (remaining != null && Number(remaining) <= 0) { const ms = retryAfter(res, 0); log(`limite de requisições atingido; pausa de ${Math.round(ms / 1000)}s`); await sleep(ms); }
      return res.json();
    }
  }
  // pages: items in data | items | results | the array itself; next by cursor (meta.next_cursor, next_cursor,
  // links.next) or by page (meta.current_page < meta.last_page). The cursor is reported so a sync can resume.
  async function* paginate(pathname, params = {}, { cursor = null } = {}) {
    let next = cursor;
    do {
      const p = !next ? { ...params } : next.startsWith('page:') ? { ...params, page: +next.slice(5) }
        : /^https?:/.test(next) ? Object.fromEntries(new URL(next).searchParams) : { ...params, cursor: next };
      const body = await get(pathname, p);
      const items = Array.isArray(body) ? body : body?.data || body?.items || body?.results || [];
      const meta = body?.meta || {};
      const nc = meta.next_cursor ?? body?.next_cursor ?? body?.links?.next ?? body?.next ?? null;
      next = nc ? String(nc) : meta.current_page != null && meta.last_page != null && meta.current_page < meta.last_page ? `page:${meta.current_page + 1}` : null;
      yield { items, cursor: next };
    } while (next);
  }
  return { get, paginate };
}

// ---------- mapping (field names to confirm on approval: MAPPING_CONFIRMED = false) ----------
const pick = (o, ...ks) => { for (const k of ks) { const v = k.split('.').reduce((a, x) => (a == null ? a : a[x]), o); if (v != null && v !== '') return v; } return null; };
const KIND = { ccq: 'store_championship', store_championship: 'store_championship', set_championship: 'set_championship', championship: 'set_championship', regional: 'regional', national: 'national', continental: 'continental', worlds: 'worlds', world_championship: 'worlds', online: 'online_organized', local: 'local' };
export function mapTournament(t) {
  const format = String(pick(t, 'format', 'format.name', 'game_format') || '').toLowerCase();
  const date = String(pick(t, 'date', 'start_date', 'started_at', 'starts_at') || '').slice(0, 10);
  const kindRaw = String(pick(t, 'kind', 'type', 'tier', 'category') || 'local').toLowerCase().replace(/[\s-]+/g, '_');
  return {
    event_id: `lh-${pick(t, 'id', 'uuid')}`, source_ref: String(pick(t, 'id', 'uuid')),
    name: pick(t, 'name', 'title'), date, format: /core/.test(format) ? 'core' : format || null,
    kind: KIND[kindRaw] || 'local', region: pick(t, 'region', 'country_code', 'country') ?? null,
    players: Number.isInteger(pick(t, 'players', 'player_count', 'players_count')) ? pick(t, 'players', 'player_count', 'players_count') : null,
    updated_at: pick(t, 'updated_at', 'modified_at') || date,
    source_id: SOURCE_ID, source_url: pick(t, 'url', 'public_url', 'links.html') || `https://lorcanahunter.com/tournaments/${encodeURIComponent(pick(t, 'id', 'uuid'))}`,
  };
}
// a decklist: placement and record, the cards (card id or name + count); player data is never read into the batch
export function mapDecklist(d, event) {
  const rec = pick(d, 'record', 'result');
  const w = pick(d, 'wins', 'record.wins', 'record.w'), l = pick(d, 'losses', 'record.losses', 'record.l'), dr = pick(d, 'draws', 'record.draws', 'record.d');
  const cards = (pick(d, 'cards', 'decklist.cards', 'list') || []).map((c) => ({ count: Number(pick(c, 'count', 'quantity', 'qty')), ...(pick(c, 'card_id', 'inkwell_id') ? { card_id: pick(c, 'card_id', 'inkwell_id') } : { name: pick(c, 'name', 'full_name', 'card.name') }) }));
  return {
    list_id: `lh-${pick(d, 'id', 'uuid')}`, source_ref: String(pick(d, 'id', 'uuid')), event_id: event.event_id,
    placement: pick(d, 'placement', 'rank', 'position', 'standing'), record: w != null ? `${w}-${l ?? 0}-${dr ?? 0}` : typeof rec === 'string' ? rec : null,
    archetype: null,   // the provider's archetype label is kept apart (see archetypes) until its rules are compared with ours
    provider_archetype: pick(d, 'archetype.slug', 'archetype.name', 'archetype') ?? null,
    cards, source_id: SOURCE_ID, source_url: pick(d, 'url', 'public_url') || event.source_url,
  };
}

// ---------- sync: Core tournaments → a batch for ingest.mjs, resumable and without duplicates ----------
// state (kept by the caller, JSON-serialisable, no secrets): { done: { tournamentId: updated_at }, cursor, last_run }
export async function sync({ client, registry, state = {}, since = null, maxTournaments = Infinity, log = () => {} }) {
  assertAuthorized(registry);
  const st = { done: { ...(state.done || {}) }, cursor: state.cursor || null, last_run: state.last_run || null };
  const batch = { events: [], decklists: [] }, report = { tournaments: 0, skipped_seen: 0, skipped_not_core: 0, incomplete: [], lists: 0 };
  let n = 0;
  for await (const { items, cursor } of client.paginate(ENDPOINTS.tournaments, { format: 'core', ...(since ? { updated_since: since } : {}) }, { cursor: st.cursor })) {
    for (const raw of items) {
      if (n >= maxTournaments) return { batch, state: st, report, complete: false };
      const ev = mapTournament(raw);
      if (ev.format !== 'core') { report.skipped_not_core++; continue; }
      if (st.done[ev.source_ref] && st.done[ev.source_ref] >= ev.updated_at) { report.skipped_seen++; continue; }
      if (!ev.name || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) { report.incomplete.push(`torneio ${ev.source_ref}: sem nome ou data`); continue; }
      const lists = [];
      for await (const page of client.paginate(ENDPOINTS.decklists(ev.source_ref))) for (const d of page.items) lists.push(mapDecklist(d, ev));
      const usable = lists.filter((d) => d.cards.length && (d.placement != null || d.record));
      if (usable.length < lists.length) report.incomplete.push(`torneio ${ev.source_ref}: ${lists.length - usable.length} lista(s) sem cartas ou sem colocação/campanha`);
      const { updated_at, ...event } = ev;
      batch.events.push(event); batch.decklists.push(...usable);
      st.done[ev.source_ref] = ev.updated_at; report.tournaments++; report.lists += usable.length; n++;
    }
    st.cursor = cursor;   // the page is done: a later run resumes after it
    log(`página concluída; cursor ${cursor ? 'salvo' : 'final'}`);
  }
  st.cursor = null; st.last_run = new Date().toISOString();
  return { batch, state: st, report, complete: true };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const registry = JSON.parse(fs.readFileSync(path.join(root, 'tools/meta-scout/sources.json'), 'utf8'));
  try { assertAuthorized(registry); } catch (e) { console.error(e.message); process.exit(3); }
  console.error('Lorcanahunter autorizado no registro, mas a execução real ainda não está ligada: confirme o mapeamento (MAPPING_CONFIRMED) e rode num job protegido com os segredos no ambiente.');
  process.exit(4);
}
