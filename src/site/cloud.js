/* Inkwell Lore Counter: cloud adapter for the offline app.
 *
 * Talks to the Inkwell Supabase project with plain fetch (no library to cache):
 *   sign-in   email one-time code (or the magic link, when opened in the same browser)
 *   storage   public.game_logs, one row per game, upserted on (user_id, game_id),
 *             so a retry after a dropped connection never creates a duplicate
 * The counter keeps every match locally until send() resolves true.
 * Only the public URL and publishable key are here; row-level security limits each user to their own rows.
 */
// Feature flags. The guest experience (Começar meu Inkwell, new Início) is on for everyone since 26/10/2026.
// ?preview=off shows the previous experience in this tab (sessionStorage); ?preview=visitante turns it back on.
// Rollback: set GUEST_DEFAULT to false (nothing in the database changes).
window.INKWELL_FLAGS = (() => {
  const GUEST_DEFAULT = true;
  const f = { guestProfile: GUEST_DEFAULT };
  try {
    const q = new URLSearchParams(location.search).get("preview");
    if (q === "visitante") sessionStorage.setItem("inkwell-preview", "visitante");
    if (q === "off") sessionStorage.setItem("inkwell-preview", "off");
    const v = sessionStorage.getItem("inkwell-preview");
    if (v === "visitante") f.guestProfile = true;
    if (v === "off") f.guestProfile = false;
  } catch { /* storage off: the default stays */ }
  return f;
})();
// MYP Cards prices (data/prices-br.json): off since 01/11/2026 — the store blocks automated access, so they can't be
// kept up to date; prices are TCGplayer only. Turn back on with true once there is an allowed way to refresh them.
if (window.INKWELL_PRICES_BR === undefined) window.INKWELL_PRICES_BR = false;
// The partner store (sponsor) that goes first in every "buy" row (Decks: Faltando, Fada Madrinha). None yet.
// Set it like this: { name: "Loja X", search: "https://lojax.com.br/busca?q={q}" } — {q} becomes the card's name.
if (window.INKWELL_PARTNER_STORE === undefined) window.INKWELL_PARTNER_STORE = null;
// Partner store stock (supabase/partner_stock.sql), the first one is Tuzzy: how many copies the store has of a card,
// no price. Loaded once per tab (kept 30 min), only when a page asks. A page calls INKWELL_STOCK.load().then(redraw)
// and puts INKWELL_STOCK.html(card) first in its buy row: nothing while loading, nothing when no store has the card.
window.INKWELL_STOCK = (() => {
  const KEY = "inkwell-partner-stock", by = new Map(); let p = null, stores = [];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pt = () => { try { return localStorage.getItem("inkwell-lang") !== "en"; } catch { return true; } };
  function build(list) {
    stores = Array.isArray(list) ? list : []; by.clear();
    for (const st of stores) for (const [id, foil, qty, url] of st.items || []) {
      const k = by.get(id) || by.set(id, new Map()).get(id), e = k.get(st.slug) || { st, n: 0, f: 0, url: null };
      e[foil ? "f" : "n"] += qty; if (url && (!e.url || !foil)) e.url = url; k.set(st.slug, e);
    }
    return api;
  }
  function load() {
    if (p) return p;
    p = (async () => {
      try { const c = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (c && Date.now() - c.at < 30 * 60e3) return build(c.v); } catch { /* storage off */ }
      let v = [];
      try { v = await window.INKWELL_CLOUD.api("rpc/partner_stock", { method: "POST", body: {}, anon: true, read: true }) || []; } catch { p = null; return build([]); }
      try { sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), v })); } catch { /* storage off */ }
      return build(v);
    })();
    return p;
  }
  // where the button goes: the row's own link, else the store's card link pattern, else the store's site
  const linkOf = (e, c) => { if (e.url) return e.url; const i = String(c.id).indexOf("-"), set = c.set ?? String(c.id).slice(0, i), num = c.num ?? String(c.id).slice(i + 1);
    const t = e.st.card_url; if (t) return t.replace(/\{(name|set|num|id)\}/g, (_, k) => encodeURIComponent({ name: String(c.name || "").replace(/\s+·\s+/, " - ").replace(/\s*\(alternate art\)\s*$/i, ""), set, num, id: c.id }[k]));
    return e.st.site_url || null; };
  const get = (id) => [...(by.get(id)?.values() || [])].filter((e) => e.n + e.f > 0);
  // c: { id, name } (set and num optional). One button per store that has it, ready for a buy row.
  function html(c) {
    return get(c.id).map((e) => {
      const href = linkOf(e, c); if (!href || !/^https:\/\//.test(href)) return "";
      const q = [e.n ? (pt() ? `${e.n} em estoque` : `${e.n} in stock`) : "", e.f ? `${e.f} foil` : ""].filter(Boolean).join(" + ");
      return `<a class="btn primary stock-btn" href="${esc(href)}" target="_blank" rel="noopener noreferrer" data-testid="stock-btn" data-store="${esc(e.st.slug)}"><span><b>${esc(pt() ? `Tem na ${e.st.name}` : `In stock at ${e.st.name}`)}</b> <span class="stock-q">· ${esc(q)}</span></span><i class="ic i-external"></i></a>`;
    }).join("");
  }
  const api = { load, get, html, stores: () => stores, has: (id) => get(id).length > 0 };
  return api;
})();
// A link someone will open elsewhere (invite, profile, deck, shared collection, community, table): on the site it is the
// page's own address; inside the app the page lives at capacitor://localhost (iPhone) or https://localhost (Android), which opens nowhere
// else, so the
// link points at the same page on inkwell.com.br.
window.INKWELL_PUBLIC_URL = (u) => {
  const a = new URL(u, location.href);
  const app = !/^https?:$/.test(location.protocol)
    || (location.origin === "https://localhost" && !!window.Capacitor?.isNativePlatform?.());
  if (!app) return a.href;
  return `https://inkwell.com.br${a.pathname.replace(/index\.html$/, "")}${a.search}${a.hash}`;
};
window.INKWELL_CLOUD = (() => {
  const cfg = window.INKWELL_CLOUD_CONFIG || {};
  if (!cfg.url || !cfg.key) return null;
  // One sign-in for the whole site: the counter, Coach Review, Início, Trocas and the Inkwell app itself
  // (its supabase-js client uses this same storage key), so signing in or out on one page does it on all.
  const KEY = "inkwell-counter-auth";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };
  let sess = load();
  const recent = new Map();   // shared reads (see shared() below)
  // POST calls that only read (STABLE functions in the database, which cannot write) or only add page statistics
  // (track): they keep the shared reads. Any other POST, PATCH or DELETE is a write and clears them; a function not
  // listed here is taken as a write, so a missing name costs a repeated request, never an old answer.
  const READ_RPC = /^rpc\/(my_[a-z_]+|feed_posts|search_all|communities_list|example_profiles|friend_decks|find_player_decks|shared_collections|friend_collection|friends_lending|share_invite_info|achievements_by_ids|achievements_of|public_profile|track)(\?|$)/;
  const store = (x) => { sess = x; recent.clear(); try { if (x) localStorage.setItem(KEY, JSON.stringify(x)); else localStorage.removeItem(KEY); } catch { /* private mode */ } };
  const headers = (tok) => ({ apikey: cfg.key, "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) });
  const claims = (jwt) => { try { return JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return {}; } };
  const session = (r) => {   // the same shape supabase-js keeps, so both read each other's session
    const c = claims(r.access_token);
    const expires_at = r.expires_at || c.exp || Math.floor(Date.now() / 1000) + (r.expires_in || 3600);
    return { access_token: r.access_token, refresh_token: r.refresh_token, token_type: "bearer",
      expires_in: r.expires_in || Math.max(0, expires_at - Math.floor(Date.now() / 1000)), expires_at,
      user: { ...(r.user || {}), id: r.user?.id || c.sub, email: r.user?.email || c.email } };
  };

  // Magic link opened in this same browser: tokens arrive in the URL fragment.
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("access_token") && h.get("refresh_token")) {
    store(session({ access_token: h.get("access_token"), refresh_token: h.get("refresh_token"), expires_in: +h.get("expires_in") || 3600 }));
    history.replaceState(null, "", location.pathname + location.search);
    window.INKWELL_FROM_LINK = true;   // this tab was opened by the e-mail link (the guest editor tells the original tab apart)
  } else if (h.get("error_code") || h.get("error")) {
    // The e-mail link didn't work (already used or expired): Supabase sends back #error=…&error_code=otp_expired.
    // Some mail services (Outlook/Hotmail) open links by themselves to scan them, which uses the link up.
    history.replaceState(null, "", location.pathname + location.search);
    window.INKWELL_LINK_FAILED = h.get("error_code") || h.get("error");
  }

  // One refresh at a time. A page fires ~15 calls at once when it opens; with an expired token (a phone waking up
  // after an hour) each one used to refresh on its own with the same refresh token — 16 refreshes in one second,
  // Supabase answering 500 to some, and a page that could end up signed out. Now the calls of this page share one
  // refresh, and pages of other tabs wait their turn (Web Locks) and pick up the tokens the first one saved.
  let refreshing = null;
  async function token() {
    sess = load();   // another page (or the Inkwell app) may have signed in, out, or refreshed the tokens meanwhile
    if (!sess) return null;
    if (sess.expires_at - 60 > Date.now() / 1000) return sess.access_token;
    if (!refreshing) {
      const run = () => refresh();
      refreshing = (navigator.locks?.request ? navigator.locks.request("inkwell-auth-refresh", run) : run())
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }
  // a 401: refresh on the next call — unless that token was already replaced (a call that left before a refresh)
  function expire(tok) { const now = load(); if (now && now.access_token === tok) store({ ...now, expires_at: 0 }); }
  async function refresh() {
    sess = load();   // inside the lock: another tab may have just refreshed
    if (!sess) return null;
    if (sess.expires_at - 60 > Date.now() / 1000) return sess.access_token;
    const used = sess.refresh_token;
    const r = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: headers(), body: JSON.stringify({ refresh_token: used }) });
    if (r.status === 400 || r.status === 401) {
      const now = load();   // a page that refreshed at the same moment already saved newer tokens: keep them
      if (now && now.refresh_token !== used && now.expires_at - 60 > Date.now() / 1000) { sess = now; return sess.access_token; }
      store(null); return null;   // signed out elsewhere
    }
    if (!r.ok) throw new Error(`refresh ${r.status}`);
    store(session(await r.json()));
    return sess.access_token;
  }

  // Supabase Auth endpoints used by the passkeys (same requests supabase-js makes)
  async function auth(path, { method = "POST", body, tok } = {}) {
    const r = await fetch(`${cfg.url}/auth/v1/${path}`, { method, headers: { ...headers(tok), "X-Supabase-Api-Version": "2024-01-01" }, body: body === undefined ? undefined : JSON.stringify(body) });
    let j = null; try { j = r.status === 204 ? null : await r.json(); } catch { /* no body */ }
    if (!r.ok) throw Object.assign(new Error(`auth ${path} ${r.status}`), { status: r.status, why: String(j?.msg || j?.message || j?.error_description || "").slice(0, 200), code: j?.error_code || j?.code });
    return j;
  }
  const b64u = { dec: (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0)).buffer,
    enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") };
  const ids = (list) => (list || []).map((c) => ({ ...c, id: b64u.dec(c.id), type: c.type || "public-key" }));
  const pkRequest = (o) => (typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function" ? PublicKeyCredential.parseRequestOptionsFromJSON(o)
    : { ...o, challenge: b64u.dec(o.challenge), ...(o.allowCredentials?.length ? { allowCredentials: ids(o.allowCredentials) } : {}) });
  const pkCreate = (o) => (typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function" ? PublicKeyCredential.parseCreationOptionsFromJSON(o)
    : { ...o, challenge: b64u.dec(o.challenge), user: { ...o.user, id: b64u.dec(o.user.id) }, ...(o.excludeCredentials?.length ? { excludeCredentials: ids(o.excludeCredentials) } : {}) });
  // Inside the iPhone app (Inkwell Mobile) the page is not served from inkwell.com.br, so the WebView cannot make a
  // passkey for it. The app's own plugin (mobile/ios/App/App/SceneDelegate.swift, InkwellPasskey) asks iOS directly:
  // the app is tied to inkwell.com.br (Associated Domains + site/.well-known/apple-app-site-association), so the passkey
  // is the same one the site uses. It takes and returns the WebAuthn JSON (base64url), as Supabase sends and expects.
  // The pages load no @capacitor/core, so window.Capacitor is only the native bridge: Capacitor.registerPlugin may not be
  // there (16/12: the app fell back to the WebView's WebAuthn and iOS answered "origin not authorized", error 18). The
  // plugin is reached like native.js reaches the others (Capacitor.Plugins), or straight through nativePromise.
  const nativeIOS = () => {
    const C = window.Capacitor;
    if (!C || typeof C.isNativePlatform !== "function" || !C.isNativePlatform()) return false;
    const pf = typeof C.getPlatform === "function" ? C.getPlatform() : C.platform;
    return pf ? pf === "ios" : /iP(hone|ad|od)/.test(navigator.userAgent);
  };
  const nativePk = () => {
    if (!nativeIOS()) return null;
    if (nativePk.p) return nativePk.p;
    const C = window.Capacitor, P = C.Plugins && C.Plugins.InkwellPasskey;
    if (P && typeof P.create === "function") nativePk.p = P;
    else if (typeof C.nativePromise === "function") nativePk.p = { create: (o) => C.nativePromise("InkwellPasskey", "create", o), get: (o) => C.nativePromise("InkwellPasskey", "get", o) };
    else if (typeof C.registerPlugin === "function") nativePk.p = C.registerPlugin("InkwellPasskey");
    // in the iPhone app the WebView's own WebAuthn can never work (the page is not on inkwell.com.br): say so plainly
    else nativePk.p = { create: () => Promise.reject(Object.assign(new Error("native passkey bridge missing"), { code: "no_bridge" })), get: () => Promise.reject(Object.assign(new Error("native passkey bridge missing"), { code: "no_bridge" })) };
    return nativePk.p;
  };
  const nativeCancel = (e) => /cancel/i.test(String(e?.code || "") + String(e?.message || ""));
  function pkJSON(c) {   // the credential as JSON (WebAuthn level 3 toJSON, or by hand for older browsers)
    if (typeof c.toJSON === "function") return c.toJSON();
    const r = c.response, out = { id: c.id, rawId: c.id, type: "public-key", clientExtensionResults: c.getClientExtensionResults?.() || {}, authenticatorAttachment: c.authenticatorAttachment || undefined, response: { clientDataJSON: b64u.enc(r.clientDataJSON) } };
    if (r.attestationObject) out.response.attestationObject = b64u.enc(r.attestationObject);
    if (r.authenticatorData) Object.assign(out.response, { authenticatorData: b64u.enc(r.authenticatorData), signature: b64u.enc(r.signature), userHandle: r.userHandle ? b64u.enc(r.userHandle) : undefined });
    return out;
  }

  // Authenticated call to the database's REST API (used by Coach Review). Errors carry a short code.
  // anon: true also works signed out (the publishable key), for the few functions open to visitors
  async function api(path, { method = "GET", body, prefer, anon = false, keepalive = false, read = false } = {}) {
    if (method !== "GET" && !read && !READ_RPC.test(path)) recent.clear();   // a write (profile saved, friend added…): no shared answer from before it
    const tok = await token();
    if (!tok && !anon) throw Object.assign(new Error("signed out"), { code: "auth" });
    const r = await fetch(`${cfg.url}/rest/v1/${path}`, {
      method, keepalive, headers: { ...headers(tok), ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 401) expire(tok);
    if (!r.ok) {
      const code = r.status === 401 || r.status === 403 ? "permission" : r.status === 400 || r.status === 409 || r.status === 413 ? "invalid_argument" : "unavailable";
      // the database's own reason (e.g. "adults_only", "event_full", "too_many_friend_requests") goes in the message,
      // so a page can tell the person what happened
      let why = ""; try { why = String((await r.json())?.message || "").slice(0, 200); } catch { /* no body */ }
      throw Object.assign(new Error(`${method} ${path.split("?")[0]} ${r.status}${why ? `: ${why}` : ""}`), { code, status: r.status, why });
    }
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }

  // The same read asked twice as a page opens (the top bar and the page both want rpc/my_profile and rpc/my_home):
  // whoever asks first sends it, whoever asks within 5 s gets the same answer. Only for reads with no arguments.
  // Forgotten on any write and on any change of session (sign in, sign out, another account, token refresh).
  function shared(path) {
    const k = (load()?.user?.id || "") + " " + path, hit = recent.get(k);
    if (hit && Date.now() - hit.at < 5000) return hit.p;
    const p = api(path, { method: "POST", body: {}, read: true });
    recent.set(k, { at: Date.now(), p });
    p.catch(() => recent.delete(k));   // a failure is not shared: the next caller tries again
    return p;
  }

  // The player's collections (public.inkwell_profiles). A new account has none yet, and every collection, deck
  // and wishlist save needs one, so the first visit creates an empty "principal" collection, then reads again.
  async function collections(select) {
    const q = `inkwell_profiles?select=${select}&order=updated_at.desc`;
    const r = await api(q);
    if (Array.isArray(r) && r.length) return r;
    const id = load()?.user?.id;
    if (!id) return r;
    await api("inkwell_profiles?on_conflict=user_id,profile", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal",
      body: { user_id: id, profile: "principal", schema: 2, data: { _schema: 2, collection: {}, decks: [], wishlist: {} } } });
    return api(q);
  }

  // Storage (supabase/achievements.sql): upload one file to a private bucket, signed links to see files, remove files.
  async function storage(path, { method = "POST", body, type = "application/json" } = {}) {
    if (!path.startsWith("object/sign/")) recent.clear();   // an upload or a removal is a write too
    const tok = await token();
    const r = await fetch(`${cfg.url}/storage/v1/${path}`, { method, headers: { ...headers(tok), "Content-Type": type }, body: type === "application/json" && body !== undefined ? JSON.stringify(body) : body });
    if (!r.ok) { let why = ""; try { why = String((await r.json())?.message || "").slice(0, 200); } catch { /* */ } throw Object.assign(new Error(`storage ${r.status}${why ? `: ${why}` : ""}`), { status: r.status, why }); }
    const t = await r.text(); return t ? JSON.parse(t) : null;
  }
  const upload = (bucket, name, blob) => storage(`object/${bucket}/${name.split("/").map(encodeURIComponent).join("/")}`, { body: blob, type: blob.type || "application/octet-stream" });
  async function signed(bucket, names, seconds = 3600) {
    if (!names.length) return {};
    const r = await storage(`object/sign/${bucket}`, { body: { expiresIn: seconds, paths: names } }).catch(() => []);
    const out = {}; for (const x of r || []) if (x?.signedURL && !x.error) out[x.path] = `${cfg.url}/storage/v1${x.signedURL}`; return out;
  }
  const removeFiles = (bucket, names) => (names.length ? storage(`object/${bucket}`, { method: "DELETE", body: { prefixes: names } }) : Promise.resolve(null));

  // an Edge Function by GET (signed in or not: the publishable key is enough for public ones)
  async function fn(name, params = {}) {
    const tok = sess ? await token().catch(() => null) : null;
    const r = await fetch(`${cfg.url}/functions/v1/${name}?${new URLSearchParams(params)}`, { headers: headers(tok) });
    if (!r.ok) throw Object.assign(new Error(`${name} ${r.status}`), { status: r.status });
    return r.json();
  }

  // Why a call failed, in words a page can show (and a phone log can tell apart): no internet, a connection that
  // dropped, a session that is no longer valid, the server, or something else.
  function why(e) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
    if (e?.code === "auth" || e?.status === 401 || e?.status === 403 || e?.code === "permission") return "session";
    if (e?.status >= 500) return "server";
    if (e instanceof TypeError || (e && e.status == null && /fetch|network|load failed/i.test(String(e.message || e)))) return "network";
    return "other";
  }
  // A read that may meet a phone's network still waking up (an app just opened, a WebView before the radio is ready):
  // up to two more tries, 1 s and 3 s later, only for a dropped connection — never for a session or server answer.
  async function retrying(fnc, waits = [1000, 3000]) {
    for (let k = 0; ; k++) {
      try { return await fnc(); } catch (e) {
        if (k >= waits.length || why(e) !== "network") throw e;
        await new Promise((ok) => setTimeout(ok, waits[k]));
      }
    }
  }

  return {
    api, shared, collections, fn, upload, signed, removeFiles, why, retrying,
    user: () => { sess = load(); return sess ? { id: sess.user?.id, email: sess.user?.email } : null; },
    status: () => { sess = load(); return sess ? { signedIn: true, email: sess.user?.email || "" } : { signedIn: false }; },
    async requestCode(email) {
      const redirect = cfg.redirect ? new URL(cfg.redirect, location.href).href : location.href.split("#")[0];
      // where to come back after the confirmation page (/entrar/), same site only
      try { localStorage.setItem("inkwell-return", JSON.stringify({ path: location.pathname + location.search, at: Date.now() })); } catch { /* private mode */ }
      const r = await fetch(`${cfg.url}/auth/v1/otp?redirect_to=${encodeURIComponent(redirect)}`, { method: "POST", headers: headers(), body: JSON.stringify({ email, create_user: true }) });
      if (!r.ok) throw Object.assign(new Error(`otp ${r.status}`), { status: r.status });
    },
    async verify(email, code) {
      const r = await fetch(`${cfg.url}/auth/v1/verify`, { method: "POST", headers: headers(), body: JSON.stringify({ type: "email", email, token: String(code).replace(/\s/g, "") }) });
      if (!r.ok) throw Object.assign(new Error(`verify ${r.status}`), { status: r.status });
      store(session(await r.json()));
    },
    // App Store review only. Apple's reviewer can't read an inbox, so this one account (an alias of the project's
    // own e-mail) signs in with a password; the shell asks for it only when this address is typed. Every other address
    // keeps the e-mail code. The password is set by Luis in Supabase, never in the code.
    reviewEmail: "inkwell.lorcana+revisao@gmail.com",
    // Also the Inkkeeper (17/12), the project's own coach account that comments on Luis's games: no inbox either.
    passwordEmails: ["inkwell.lorcana+revisao@gmail.com", "inkkeeper@inkwell.com.br"],
    async signInPassword(email, password) {
      const r = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: headers(), body: JSON.stringify({ email, password }) });
      if (!r.ok) throw Object.assign(new Error(`password ${r.status}`), { status: r.status });
      store(session(await r.json()));
    },
    // The e-mail's own link to /entrar/?h=<token hash>: signs in only when the person presses the button there,
    // so a mail scanner that just opens the link doesn't use it up.
    async verifyHash(tokenHash, type = "email") {
      const r = await fetch(`${cfg.url}/auth/v1/verify`, { method: "POST", headers: headers(), body: JSON.stringify({ type, token_hash: String(tokenHash) }) });
      if (!r.ok) throw Object.assign(new Error(`verify ${r.status}`), { status: r.status });
      store(session(await r.json()));
    },
    // ---------- passkeys (Face ID / digital / chave do aparelho) — Supabase Auth, experimental (Authentication → Passkeys;
    // relying party inkwell.com.br). The e-mail code stays: a passkey is created only after signing in with it once.
    passkeySupported: () => !!nativePk() || (typeof window.PublicKeyCredential === "function" && !!navigator.credentials?.get && (location.protocol === "https:" || location.hostname === "localhost")),
    async passkeySignIn() {
      const o = await auth("passkeys/authentication/options", { body: {} });
      let credential;
      if (nativePk()) {
        try { credential = await nativePk().get({ options: o.options || o }); }
        catch (e) { if (nativeCancel(e)) throw Object.assign(new Error("passkey cancelled"), { code: "cancelled" }); throw e; }
      } else {
        const cred = await navigator.credentials.get({ publicKey: pkRequest(o.options || o) });
        if (!cred) throw Object.assign(new Error("passkey cancelled"), { code: "cancelled" });
        credential = pkJSON(cred);
      }
      const r = await auth("passkeys/authentication/verify", { body: { challenge_id: o.challenge_id, credential } });
      const s = r?.access_token ? r : r?.session;
      if (!s?.access_token) throw new Error("passkey: no session");
      store(session(s));
    },
    async passkeyRegister() {
      const tok = await token(); if (!tok) throw Object.assign(new Error("signed out"), { code: "auth" });
      const o = await auth("passkeys/registration/options", { body: {}, tok });
      // this device already holds a passkey for the account (it was in excludeCredentials): browsers say InvalidStateError, the iOS app AuthorizationError 1006
      const exists = (e) => e?.name === "InvalidStateError" || /\b1006\b|matchedexcludedcredential/i.test(String(e?.message || e?.code || e));
      const already = () => Object.assign(new Error("passkey already on this device"), { name: "InvalidStateError", code: "exists" });
      let credential;
      if (nativePk()) {
        try { credential = await nativePk().create({ options: o.options || o }); }
        catch (e) { if (nativeCancel(e)) throw Object.assign(new Error("passkey cancelled"), { code: "cancelled" }); if (exists(e)) throw already(); throw e; }
      } else {
        let cred;
        try { cred = await navigator.credentials.create({ publicKey: pkCreate(o.options || o) }); }
        catch (e) { if (exists(e)) throw already(); throw e; }
        if (!cred) throw Object.assign(new Error("passkey cancelled"), { code: "cancelled" });
        credential = pkJSON(cred);
      }
      return auth("passkeys/registration/verify", { body: { challenge_id: o.challenge_id, credential }, tok });
    },
    async passkeys() { const tok = await token(); return tok ? auth("passkeys", { method: "GET", tok }) : []; },
    async passkeyDelete(id) { const tok = await token(); if (tok) await auth(`passkeys/${encodeURIComponent(id)}`, { method: "DELETE", tok }); },
    signOut() {
      const old = sess; store(null);
      // the iPhone app's notices belong to the person signed in: the device stops getting them on sign-out (push_apns.sql)
      let apns = null; try { apns = localStorage.getItem("inkwell-apns-token"); } catch { /* */ }
      if (old && apns) fetch(`${cfg.url}/rest/v1/rpc/delete_push_device`, { method: "POST", headers: headers(old.access_token), body: JSON.stringify({ p_token: apns }), keepalive: true }).catch(() => {});
      if (old) fetch(`${cfg.url}/auth/v1/logout`, { method: "POST", headers: headers(old.access_token) }).catch(() => {});
    },
    async send(logs) {
      const tok = await token();   // also reloads sess
      if (!tok) return false;
      const rows = logs.map((l) => ({ user_id: sess.user.id, game_id: l.game_id, source: l.source, played_at: l.played_at, log: l }));
      const r = await fetch(`${cfg.url}/rest/v1/game_logs?on_conflict=user_id,game_id`, {
        method: "POST", headers: { ...headers(tok), Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
      if (r.status === 401) expire(tok);   // force a refresh on the next try
      return r.ok;
    },
  };
})();
