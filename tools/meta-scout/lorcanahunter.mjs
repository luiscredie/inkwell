// Meta Scout — Lorcanahunter API adapter (https://lorcanahunter.com/developers), READY BUT INACTIVE.
//
// Status (30/11/2026): developer access requested, pending approval. Nothing here may call the real API before
// tools/meta-scout/sources.json says authorization.status = "granted" (with storage permission and both scopes):
// assertAuthorized() runs before any request, token requests included, and the CLI refuses without it.
//
// What the owner confirmed from the official documentation (30/11/2026):
//   grant     client_credentials, POST /api/oauth/token with HTTP Basic (client id + secret)
//   lifetimes access token 86 400 s; refresh token 7 776 000 s; refresh tokens ROTATE and reusing an old one
//             revokes the application's tokens
//   limits    60 requests/minute, 10 000/day; 20/minute on the OAuth endpoint
//   paging    page + limit (limit at most 100)
//   filters   GET /api/v1/tournaments: page, limit, search, eventType, country, format, dateFrom, dateTo
//   endpoints /tournaments/{id}/decklists; /archetypes (periods of 15, 30, 60 and 90 days)
// NOT confirmed yet (the OpenAPI file did not download in this environment: the proxy refuses the host): the
// response field names of tournaments, standings, decklists and cards, the identifiers, the paging metadata and
// the value of the Core format filter. They live only in the mapping layer (MAPPING_CONFIRMED = false) and in the
// tolerant page reader; the tests use fixtures built on what was confirmed, not an invented schema.
//
// Security: secrets only from the environment of a protected job; the refresh token lives in a file store OUTSIDE
// the repository (0600, atomic write, cross-process lock); every log line and error goes through redact().
// No personal data: player fields are never read into a batch.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { authorizationProblem } from './contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SOURCE_ID = 'lorcanahunter';
export const MAPPING_CONFIRMED = false;
export const API_BASE = 'https://lorcanahunter.com/api/v1';
export const TOKEN_URL = 'https://lorcanahunter.com/api/oauth/token';
export const SCOPES = ['tournaments:read', 'decks:read'];
export const MAX_LIMIT = 100;
export const FORMAT_CORE = 'core';          // value of the "format" filter for Core: TO CONFIRM against the OpenAPI
// what must be checked against the official OpenAPI before MAPPING_CONFIRMED may become true (docs/meta-scout-ativacao.md)
export const TO_CONFIRM = ['valor do filtro format para Core', 'valores de eventType', 'campos do torneio (id, nome, datas, status, país, jogadores, listas anunciadas, url)',
  'standings (colocação, campanha) e onde ficam', 'campos da decklist (id, cartas, quantidade, identificador da carta, url)', 'identificadores das cartas e como casam com o catálogo',
  'metadata de paginação (total, páginas)', 'campo scope na resposta do token', 'formato de erro e cabeçalhos de limite (Retry-After, X-RateLimit-*)'];
export const ACCESS_TTL_S = 86_400, REFRESH_TTL_S = 7_776_000;
export const LIMITS = { perMinute: 60, perDay: 10_000, oauthPerMinute: 20 };
export const DAILY_BUDGET = 9_000;          // stop with the state saved before the daily quota, leaving a reserve
// renew early: when less than 10% of the access token's life is left (2 h 24 min of 24 h), never under 5 minutes
export const renewMarginMs = (lifetimeS) => Math.max(300, lifetimeS * 0.1) * 1000;
export const ENDPOINTS = {
  tournaments: '/tournaments', tournament: (id) => `/tournaments/${encodeURIComponent(id)}`,
  decklists: (id) => `/tournaments/${encodeURIComponent(id)}/decklists`, deck: (id) => `/decks/${encodeURIComponent(id)}`, archetypes: '/archetypes',
};

export class ApiError extends Error {
  constructor(message, { status = null, retryable = false, fatal = false } = {}) { super(message); this.name = 'ApiError'; this.status = status; this.retryable = retryable; this.fatal = fatal; }
}

// ---------- secrets never leave ----------
const SECRET_KEYS = /^(access_token|refresh_token|client_secret|id_token|authorization|password|token)$/i;
export function redact(value, secrets = []) {
  let s = typeof value === 'string' ? value : JSON.stringify(value, (k, v) => (SECRET_KEYS.test(k) ? '[redacted]' : v));
  s = String(s).replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [redacted]').replace(/(refresh_token=)[^&\s]+/g, '$1[redacted]');
  for (const x of secrets) if (x && String(x).length >= 4) s = s.split(String(x)).join('[redacted]');
  return s;
}

// ---------- authorization gate (before any request) ----------
export function assertAuthorized(registry) {
  const s = (registry?.sources || []).find((x) => x.id === SOURCE_ID);
  if (!s) throw new ApiError('Lorcanahunter não está registrado em sources.json', { fatal: true });
  const why = authorizationProblem(s);
  if (why) throw new ApiError(`Lorcanahunter: ${why}. Nenhuma requisição foi feita.`, { fatal: true });
  for (const scope of SCOPES) if (!(s.authorization.scopes || []).includes(scope)) throw new ApiError(`Lorcanahunter: escopo ${scope} não concedido. Nenhuma requisição foi feita.`, { fatal: true });
  return s;
}

// ---------- token stores ----------
// A store keeps { refresh_token, refresh_expires_at, in_flight_since, version }. save() is compare-and-swap on version; lock() serialises
// renewals between processes. memoryStore is for tests; fileTokenStore for a protected job.
export function memoryStore(initial = null) {
  let v = initial ? { version: 1, refresh_expires_at: Infinity, ...initial } : null, chain = Promise.resolve();
  return {
    load: () => (v ? { ...v } : null),
    save(next, expectedVersion) {
      if ((v?.version ?? 0) !== (expectedVersion ?? 0)) throw new ApiError('token alterado por outro processo durante a renovação', { fatal: true });
      v = { ...next, version: (v?.version ?? 0) + 1 };
    },
    lock(fn) { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; },
  };
}

export function fileTokenStore(dir, { staleMs = 120_000, waitMs = 50, timeoutMs = 30_000, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const abs = path.resolve(dir);
  if (abs === ROOT || abs.startsWith(ROOT + path.sep)) throw new ApiError(`o armazenamento do token não pode ficar dentro do repositório (${dir})`, { fatal: true });
  fs.mkdirSync(abs, { recursive: true, mode: 0o700 });
  const file = path.join(abs, 'lorcanahunter-token.json'), lockFile = file + '.lock';
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new ApiError('armazenamento do token ilegível', { fatal: true }); } };
  return {
    load,
    save(next, expectedVersion) {
      const cur = load();
      if ((cur?.version ?? 0) !== (expectedVersion ?? 0)) throw new ApiError('token alterado por outro processo durante a renovação', { fatal: true });
      const data = JSON.stringify({ ...next, version: (cur?.version ?? 0) + 1 });
      const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);                                    // atomic replace: never a half-written token
      try { const d = fs.openSync(abs, 'r'); fs.fsyncSync(d); fs.closeSync(d); } catch { /* directory fsync not everywhere */ }
    },
    async lock(fn) {
      const start = now();
      for (;;) {
        try { fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx', mode: 0o600 }); break; }
        catch (e) {
          if (e.code !== 'EEXIST') throw e;
          try { if (now() - fs.statSync(lockFile).mtimeMs > staleMs) { fs.unlinkSync(lockFile); continue; } } catch { continue; }
          if (now() - start > timeoutMs) throw new ApiError('outro processo está renovando o token há tempo demais', { fatal: true });
          await sleep(waitMs);
        }
      }
      try { return await fn(); } finally { try { fs.unlinkSync(lockFile); } catch { /* */ } }
    },
  };
}

// ---------- OAuth2 ----------
// client_credentials is the confirmed grant; a refresh token, when issued, is used while valid and is never sent
// twice. Write-ahead: before a refresh request the stored token is marked in_flight; only a successful answer, saved
// atomically with the rotated token, clears the mark. A marked, expired or missing refresh token is never sent:
// the provider falls back to client_credentials, which reuses nothing. Renewal is single-flight in the process and
// locked across processes (the stored token is read again under the lock). Token requests respect 20/minute.
export function oauthTokenProvider({ fetch, tokenUrl = TOKEN_URL, clientId, clientSecret, scopes = SCOPES, store = memoryStore(), now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  if (!tokenUrl || !clientId || !clientSecret) throw new ApiError('credenciais OAuth ausentes (LORCANAHUNTER_CLIENT_ID e LORCANAHUNTER_CLIENT_SECRET no ambiente protegido)', { fatal: true });
  let access = null, renewAt = 0, expiresAt = 0, inflight = null, blocked = null, lastTokenCall = -Infinity;
  const secrets = () => [clientSecret, access, store.load()?.refresh_token];
  const block = (msg) => { blocked = msg; return new ApiError(`${msg}. Este processo não renova mais o token; o refresh token não será reenviado.`, { fatal: true }); };
  const basic = 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  async function post(params) {
    const gap = 60_000 / LIMITS.oauthPerMinute - (now() - lastTokenCall);
    if (gap > 0) await sleep(gap);
    lastTokenCall = now();
    return fetch(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic }, body: new URLSearchParams(params).toString() });
  }
  // the scopes really granted: when the token answer lists them, both must be there (never assume what was asked)
  const checkScopes = (j) => {
    if (j.scope == null) return;
    const got = new Set(String(j.scope).split(/[\s,]+/).filter(Boolean)), miss = scopes.filter((x) => !got.has(x));
    if (miss.length) { blocked = `escopos não concedidos: ${miss.join(', ')}`; throw new ApiError(`token sem os escopos ${miss.join(', ')}; nada foi coletado`, { fatal: true }); }
  };
  const accept = (j) => {
    checkScopes(j);
    const life = Number(j.expires_in) || ACCESS_TTL_S;
    access = j.access_token; expiresAt = now() + life * 1000; renewAt = expiresAt - renewMarginMs(life);
    log(redact(`token obtido (expira em ${life}s; renovação a partir de ${new Date(renewAt).toISOString()})`, secrets()));
    return access;
  };
  const refreshFields = (j) => ({ refresh_token: j.refresh_token, refresh_expires_at: now() + (Number(j.refresh_expires_in) || REFRESH_TTL_S) * 1000, in_flight_since: null, rotated_at: new Date(now()).toISOString() });
  async function viaRefresh(cur) {
    try { store.save({ ...cur, in_flight_since: new Date(now()).toISOString() }, cur.version); }      // write-ahead
    catch (e) { throw block(`não foi possível marcar o refresh token antes de usá-lo (${e.message})`); }
    const marked = store.load();
    let res, j = null;
    try { res = await post({ grant_type: 'refresh_token', refresh_token: cur.refresh_token }); if (res.ok) j = await res.json(); }
    catch { res = null; }
    if (!res?.ok || !j?.access_token || !j?.refresh_token) {
      // uncertain or refused: the old token stays marked (never sent again); fall back to client_credentials
      const why = !res ? 'sem resposta' : !res.ok ? `HTTP ${res.status}` : !j?.access_token ? 'sem access_token' : 'sem novo refresh token';
      try { store.save({ ...marked, refresh_token: null, in_flight_since: null, discarded: { at: new Date(now()).toISOString(), reason: why } }, marked.version); } catch { /* the mark stays: still never resent */ }
      log(`renovação por refresh token falhou (${why}); token descartado, usando client_credentials`);
      return null;
    }
    try { store.save({ ...refreshFields(j) }, marked.version); }
    catch (e) { throw block(`o token rotacionado não pôde ser salvo (${e.message})`); }   // the mark stays for the next run
    return accept(j);
  }
  async function viaClientCredentials() {
    for (let attempt = 0; ; attempt++) {
      let res;
      try { res = await post({ grant_type: 'client_credentials', scope: scopes.join(' ') }); }
      catch { if (attempt < 3) { await sleep(2000 * 2 ** attempt); continue; } throw new ApiError('falha de rede ao obter o token', { fatal: true }); }
      if (res.status === 429 && attempt < 3) { const h = Number(res.headers?.get?.('retry-after')); await sleep(Number.isFinite(h) && h > 0 ? h * 1000 : 3000 * 2 ** attempt); continue; }
      if (!res.ok) throw new ApiError(`token OAuth recusado (HTTP ${res.status})`, { status: res.status, fatal: true });
      const j = await res.json();
      if (!j?.access_token) throw new ApiError('resposta de token sem access_token', { fatal: true });
      if (j.refresh_token) { const cur = store.load(); try { store.save(refreshFields(j), cur?.version ?? 0); } catch (e) { log(`refresh token novo não salvo (${e.message}); só o access token será usado`); } }
      return accept(j);
    }
  }
  async function renew() {
    if (blocked) throw new ApiError(`renovação bloqueada neste processo (${blocked})`, { fatal: true });
    return store.lock(async () => {
      const cur = store.load();
      const usable = cur?.refresh_token && !cur.in_flight_since && now() < (cur.refresh_expires_at ?? 0) - 60_000;
      if (cur?.refresh_token && !usable) log(cur.in_flight_since ? 'refresh token em estado incerto (marcado): não será enviado' : 'refresh token expirado: não será enviado');
      if (usable) { const t = await viaRefresh(cur); if (t) return t; }
      return viaClientCredentials();
    });
  }
  return {
    async get() {
      if (access && now() < renewAt) return access;
      if (!inflight) inflight = renew().catch((e) => { if (access && now() < expiresAt && !e.fatal) return access; throw e; }).finally(() => { inflight = null; });   // single-flight
      return inflight;
    },
    invalidate() { access = null; renewAt = 0; expiresAt = 0; },
    secrets,
    get state() { return { renewAt, expiresAt, blocked }; },
  };
}

// ---------- client: rate limit, retries, 429, page + limit ----------
export function createClient({ fetch, baseUrl = API_BASE, tokens, budget = null, minIntervalMs = 60_000 / LIMITS.perMinute, maxRetries = 4, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), log = () => {} }) {
  let last = 0;
  // daily quota: the caller keeps { date, used, limit } between runs (state.budget); a new UTC day starts at zero
  const B = budget || { date: null, used: 0, limit: DAILY_BUDGET };
  const spend = () => {
    const today = new Date(now()).toISOString().slice(0, 10);
    if (B.date !== today) { B.date = today; B.used = 0; }
    if (B.used >= (B.limit ?? DAILY_BUDGET)) throw new ApiError(`cota diária do Meta Scout atingida (${B.used}/${B.limit ?? DAILY_BUDGET}); retomar amanhã`, { fatal: true, status: 429 });
    B.used++;
  };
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
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, String(v));
    let renewed = false;
    for (let attempt = 0; ; attempt++) {
      await pace();
      const token = await tokens.get();
      spend();
      let res;
      try { res = await fetch(url.toString(), { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } }); }
      catch (e) { if (attempt < maxRetries) { await sleep(Math.min(60000, 1000 * 2 ** attempt)); continue; } throw new ApiError(redact(`falha de rede em ${url.pathname}: ${e.message}`, tokens.secrets?.()), { retryable: true }); }
      if (res.status === 401 && !renewed) { renewed = true; tokens.invalidate(); continue; }
      if (res.status === 401) throw new ApiError(`HTTP 401 em ${url.pathname} mesmo com token novo`, { status: 401, fatal: true });
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= maxRetries) throw new ApiError(`HTTP ${res.status} em ${url.pathname} após ${attempt + 1} tentativas`, { status: res.status, retryable: true });
        const ms = retryAfter(res, attempt); log(`HTTP ${res.status} em ${url.pathname}; nova tentativa em ${Math.round(ms / 1000)}s`); await sleep(ms); continue;
      }
      if (!res.ok) throw new ApiError(`HTTP ${res.status} em ${url.pathname}`, { status: res.status, fatal: res.status === 403 });
      const remaining = res.headers?.get?.('x-ratelimit-remaining');
      if (remaining != null && Number(remaining) <= 0) { const ms = retryAfter(res, 0); log(`limite de requisições atingido; pausa de ${Math.round(ms / 1000)}s`); await sleep(ms); }
      return res.json();
    }
  }
  // page + limit (official). Items in data | items | results | the array itself. The last page is a short page, or
  // the one the metadata names (totalPages | total_pages | last_page | pages, or total / limit), when present.
  async function* paginate(pathname, params = {}, { page = 1, limit = MAX_LIMIT, maxPages = 10_000 } = {}) {
    const lim = Math.max(1, Math.min(MAX_LIMIT, Number(limit) || MAX_LIMIT));
    for (let p = Math.max(1, page), n = 0; n < maxPages; p++, n++) {
      const body = await get(pathname, { ...params, page: p, limit: lim });
      const items = Array.isArray(body) ? body : body?.data || body?.items || body?.results || [];
      const m = body?.meta || body?.pagination || {};
      const pages = m.totalPages ?? m.total_pages ?? m.last_page ?? m.pages ?? (m.total != null ? Math.ceil(m.total / lim) : null);
      const last = items.length < lim || (pages != null && p >= pages);
      yield { items, page: p, next: last ? null : p + 1 };
      if (last) return;
    }
  }
  return { get, paginate, budget: B };
}

// ---------- mapping (field names TO CONFIRM on approval: MAPPING_CONFIRMED = false) ----------
const pick = (o, ...ks) => { for (const k of ks) { const v = k.split('.').reduce((a, x) => (a == null ? a : a[x]), o); if (v != null && v !== '') return v; } return null; };
const KIND = { ccq: 'store_championship', store_championship: 'store_championship', set_championship: 'set_championship', championship: 'set_championship', regional: 'regional', national: 'national', continental: 'continental', worlds: 'worlds', world_championship: 'worlds', online: 'online_organized', local: 'local' };
export function mapTournament(t) {
  const format = String(pick(t, 'format', 'format.name', 'gameFormat') || '').toLowerCase();
  const date = String(pick(t, 'date', 'startDate', 'start_date', 'startedAt') || '').slice(0, 10);
  const kindRaw = String(pick(t, 'eventType', 'event_type', 'type', 'kind') || 'local').toLowerCase().replace(/[\s-]+/g, '_');
  const id = pick(t, 'id', 'uuid');
  const expected = pick(t, 'decklistCount', 'decklists_count', 'decklistsCount');
  return {
    event_id: `lh-${id}`, source_ref: String(id), name: pick(t, 'name', 'title'), date,
    format: /core/.test(format) ? 'core' : format || null, kind: KIND[kindRaw] || 'local',
    region: pick(t, 'country', 'countryCode', 'country_code', 'region') ?? null,
    players: Number.isInteger(pick(t, 'players', 'playerCount', 'player_count', 'playersCount')) ? pick(t, 'players', 'playerCount', 'player_count', 'playersCount') : null,
    decklists_expected: Number.isInteger(expected) ? expected : null,
    status: pick(t, 'status', 'state') ? String(pick(t, 'status', 'state')).toLowerCase() : null,
    end_date: pick(t, 'endDate', 'end_date', 'endedAt') ? String(pick(t, 'endDate', 'end_date', 'endedAt')).slice(0, 10) : null,
    fingerprint: String(pick(t, 'updatedAt', 'updated_at') ?? `${date}|${expected ?? ''}`),
    source_id: SOURCE_ID, source_url: pick(t, 'url', 'publicUrl', 'public_url') || `https://lorcanahunter.com/tournaments/${encodeURIComponent(id)}`,
  };
}
// a decklist: placement and record, the cards (card id or name + count); player data is never read into the batch
export function mapDecklist(d, event) {
  const w = pick(d, 'wins', 'record.wins', 'record.w'), l = pick(d, 'losses', 'record.losses', 'record.l'), dr = pick(d, 'draws', 'record.draws', 'record.d');
  const rec = pick(d, 'record', 'result');
  const raw = pick(d, 'cards', 'decklist.cards', 'list') || [];
  const cards = raw.map((c) => ({ count: Number(pick(c, 'count', 'quantity', 'qty')), ...(pick(c, 'cardId', 'card_id', 'inkwell_id') ? { card_id: pick(c, 'cardId', 'card_id', 'inkwell_id') } : { name: pick(c, 'name', 'fullName', 'full_name', 'card.name') }) }));
  return {
    list_id: `lh-${pick(d, 'id', 'uuid')}`, source_ref: String(pick(d, 'id', 'uuid')), event_id: event.event_id,
    placement: pick(d, 'placement', 'rank', 'position', 'standing'), record: w != null ? `${w}-${l ?? 0}-${dr ?? 0}` : typeof rec === 'string' ? rec : null,
    archetype: null, provider_archetype: pick(d, 'archetype.slug', 'archetype.name', 'archetype') ?? null,
    cards, source_id: SOURCE_ID, source_url: pick(d, 'url', 'publicUrl', 'public_url') || event.source_url,
  };
}
// a list is verified when it has cards with valid counts (60 or more in total) and a placement or a record
export function listProblem(d) {
  if (!d.cards.length) return 'sem cartas';
  if (d.cards.some((c) => !Number.isInteger(c.count) || c.count < 1 || !(c.card_id || c.name))) return 'carta sem nome ou com contagem inválida';
  if (d.cards.reduce((a, c) => a + c.count, 0) < 60) return 'menos de 60 cartas';
  if (d.placement == null && !d.record) return 'sem colocação e sem campanha';
  return null;
}

// ---------- sync: Core tournaments → a batch for ingest.mjs ----------
// state (kept by the caller; JSON, no secrets):
//   done        { tournamentId: fingerprint }       complete, verified and COMMITTED (the batch was saved)
//   staged      { tournamentId: fingerprint }       emitted in this run's batch; becomes done only through
//               commitSync() after the caller saved the batch, so a crash between the two re-imports, never loses
//   pending     { tournamentId: { reason, attempts, first_seen, last_try } }   retried first, deduplicated by id
//   unresolved  { tournamentId: { reason, attempts } }  gave up after MAX_ATTEMPTS: never emitted, for a person
//   page        the tournaments page to resume from; last_run
export const MAX_ATTEMPTS = 5;
export const FINISHED = ['finished', 'completed', 'complete', 'ended', 'closed', 'final'];   // TO CONFIRM against the OpenAPI
export const LOOKBACK_DAYS = 14;   // decklists arrive late: each run re-reads a window, and done/fingerprint dedupe it
export async function sync({ client, registry, state = {}, dateFrom = null, dateTo = null, eventType = null, country = null, search = null, maxTournaments = Infinity, today = new Date().toISOString().slice(0, 10), log = () => {} }) {
  assertAuthorized(registry);
  // a previous run that was not committed: its staged tournaments are simply not done; they are fetched again
  const st = { done: { ...(state.done || {}) }, staged: {}, pending: { ...(state.pending || {}) }, unresolved: { ...(state.unresolved || {}) }, page: state.page || 1, last_run: state.last_run || null, budget: client.budget || state.budget || null };
  const batch = { events: [], decklists: [] }, report = { tournaments: 0, lists: 0, skipped_seen: 0, skipped_not_core: 0, pending: [], unresolved: [], retried: 0 };
  const from = dateFrom || (st.last_run ? new Date(Date.parse(st.last_run.slice(0, 10)) - LOOKBACK_DAYS * 864e5).toISOString().slice(0, 10) : null);
  let n = 0;
  const park = (ev, reason, { waiting = false } = {}) => {
    const id = ev.source_ref, prev = st.pending[id];
    if (waiting) { st.pending[id] = { reason, attempts: prev?.attempts || 0, waiting: true, first_seen: prev?.first_seen || today, last_try: today }; report.pending.push(`${id}: ${reason}`); return; }
    const attempts = (prev?.attempts || 0) + 1;
    if (attempts >= MAX_ATTEMPTS) { delete st.pending[id]; st.unresolved[id] = { reason, attempts }; report.unresolved.push(`${id}: ${reason}`); return; }
    st.pending[id] = { reason, attempts, first_seen: prev?.first_seen || today, last_try: today };
    report.pending.push(`${id}: ${reason}`);
  };
  async function take(ev) {
    if (ev.format !== 'core') { report.skipped_not_core++; delete st.pending[ev.source_ref]; return; }
    if (!ev.name || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) return park(ev, 'torneio sem nome ou data');
    // not over yet: waits (does not use up attempts) and is never emitted
    if (ev.status && !FINISHED.includes(ev.status)) return park(ev, `torneio em andamento (${ev.status})`, { waiting: true });
    if ((ev.end_date || ev.date) >= today) return park(ev, 'torneio ainda não terminou', { waiting: true });
    const lists = [];
    try { for await (const pg of client.paginate(ENDPOINTS.decklists(ev.source_ref))) for (const d of pg.items) lists.push(mapDecklist(d, ev)); }
    catch (e) { if (e.fatal) throw e; return park(ev, `listas não carregadas (${e.message})`); }
    const bad = lists.map(listProblem).filter(Boolean);
    if (bad.length) return park(ev, `${bad.length} lista(s) incompleta(s) ou não verificada(s): ${[...new Set(bad)].join(', ')}`);
    if (ev.decklists_expected != null && lists.length < ev.decklists_expected) return park(ev, `${lists.length} de ${ev.decklists_expected} listas anunciadas`);
    const { fingerprint, decklists_expected, status, end_date, ...event } = ev;
    batch.events.push(event); batch.decklists.push(...lists);
    st.staged[ev.source_ref] = fingerprint; delete st.pending[ev.source_ref];
    report.tournaments++; report.lists += lists.length; n++;
  }
  try {
    // 1. the pending queue first (one fetch per id: deduplicated by the object keys)
    for (const id of Object.keys(st.pending).sort((a, b) => (st.pending[a].last_try || '').localeCompare(st.pending[b].last_try || '') || a.localeCompare(b))) {
      if (n >= maxTournaments) return { batch, state: st, report, complete: false };
      report.retried++;
      let raw; try { raw = await client.get(ENDPOINTS.tournament(id)); } catch (e) { if (e.fatal) throw e; park({ source_ref: id }, `torneio não carregado (${e.message})`); continue; }
      await take(mapTournament(raw?.data && !Array.isArray(raw.data) ? raw.data : raw));
    }
    // 2. the window of tournaments, page by page (resumable)
    const params = { format: FORMAT_CORE, dateFrom: from, dateTo, eventType, country, search };   // only the documented filters
    for await (const pg of client.paginate(ENDPOINTS.tournaments, params, { page: st.page })) {
      for (const raw of pg.items) {
        if (n >= maxTournaments) return { batch, state: st, report, complete: false };
        const ev = mapTournament(raw);
        if (st.unresolved[ev.source_ref]) continue;
        if (st.pending[ev.source_ref]) continue;                       // already in the queue: handled above
        if (st.done[ev.source_ref] === ev.fingerprint || st.staged[ev.source_ref] === ev.fingerprint) { report.skipped_seen++; continue; }
        await take(ev);
      }
      st.page = pg.next || 1;                                          // the page is done
      log(`página ${pg.page} concluída`);
    }
  } catch (e) {
    if (!e.fatal) throw e;
    return { batch, state: st, report, complete: false, fatal: e.message };   // the caller saves the state as it is
  }
  st.page = 1; st.last_run = new Date(Date.parse(today + 'T00:00:00Z')).toISOString();
  return { batch, state: st, report, complete: true };
}
// after the batch is saved: staged → done (the only way a tournament becomes done)
export function commitSync(state) {
  return { ...state, done: { ...(state.done || {}), ...(state.staged || {}) }, staged: {} };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/meta-scout/sources.json'), 'utf8'));
  try { assertAuthorized(registry); } catch (e) { console.error(e.message); process.exit(3); }
  console.error('Lorcanahunter autorizado no registro, mas a execução real ainda não está ligada: confirme o mapeamento (MAPPING_CONFIRMED) e rode num job protegido com os segredos no ambiente.');
  process.exit(4);
}
