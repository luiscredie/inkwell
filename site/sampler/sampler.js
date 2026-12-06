/* Inkwell Song Sampler — trechos curtos próprios (song-clips.json, cortados de faixas adquiridas, art. 46 VIII
   da Lei 9.610/98) e, sem trecho próprio, o player oficial do YouTube. Cues editados pelo usuário usam o YouTube. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const AUTH = "https://sorefaetiaebmjploanp.supabase.co";
  const KEY = "sb_publishable_RkAWW-ENz70CXA6_QV7aHw_MpfD7Gn2";
  const SESSION_KEY = "inkwell-counter-auth";
  const CUES_KEY = "inkwell-song-sampler-cues-v1";
  const byId = new Map(), byName = new Map(), videos = new Map(), clips = new Map();
  let profiles = [], current = null, songs = [], signedIn = false, loadError = "", cues = {};
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s*\([^)]*\)\s*$/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const sec = (n, min, max, fallback) => { n = Number(n); return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : fallback; };
  const session = () => { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { return null; } };
  try { cues = JSON.parse(localStorage.getItem(CUES_KEY) || "{}") || {}; } catch { cues = {}; }
  async function token() {
    let s = session();
    if (!s?.access_token) return null;
    if ((+s.expires_at || 0) > Date.now() / 1000 + 60) return s.access_token;
    const refresh = async () => {
      s = session();
      if (!s?.refresh_token) return null;
      if ((+s.expires_at || 0) > Date.now() / 1000 + 60) return s.access_token;
      const r = await fetch(AUTH + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: { apikey: KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: s.refresh_token })
      });
      if (!r.ok) throw new Error("Sessão expirada. Entre novamente em Decks.");
      const d = await r.json();
      const updated = { ...s, access_token: d.access_token, refresh_token: d.refresh_token || s.refresh_token,
        expires_at: d.expires_at || Math.floor(Date.now()/1000) + (d.expires_in || 3600),
        expires_in: d.expires_in || 3600, user: d.user || s.user };
      localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
      return updated.access_token;
    };
    return navigator.locks?.request ? navigator.locks.request("inkwell-auth-refresh", refresh) : refresh();
  }
  async function getDecks() {
    const tok = await token();
    if (!tok) return { signedIn: false, decks: [] };
    const url = AUTH + "/rest/v1/inkwell_profiles?select=profile,updated_at,decks:data->decks&order=updated_at.desc";
    const r = await fetch(url, { headers: { apikey: KEY, Authorization: "Bearer " + tok, Accept: "application/json" } });
    if (!r.ok) throw new Error("Não consegui carregar seus decks (" + r.status + ").");
    const rows = await r.json();
    const decks = [];
    for (const p of Array.isArray(rows) ? rows : []) {
      for (const d of Array.isArray(p.decks) ? p.decks : []) {
        if (d?.id && d?.cards) decks.push({ ...d, profile: p.profile || "principal", key: (p.profile || "principal") + ":" + d.id });
      }
    }
    return { signedIn: true, decks };
  }
  const source = (c) => videos.get(norm(c.name));
  // Own short clip, unless the visitor edited this song's excerpt (then the YouTube player plays their cue).
  const clipOf = (c) => { const k = norm(c.name); return cues[k] ? null : clips.get(k) || null; };
  const cue = (c) => { const v = source(c); const k = norm(c.name); const saved = cues[k] || {}; const num = (n, min, max, fb) => { n = Number(n); return Number.isFinite(n) && n >= min && n <= max ? n : fb; };
    return { start: num(saved.start, 0, 7200, v?.start || 0), duration: num(saved.duration, 1, 120, v?.duration || 10) }; };   // tenths of a second kept: the excerpts are a few seconds
  function deckCards(deck) {
    const raw = deck?.cards;
    const out = [];
    if (Array.isArray(raw)) {
      for (const x of raw) out.push([String(x.card_id || x.id || ""), +(x.count || x.qty || x.n || 0)]);
    } else if (raw && typeof raw === "object") {
      for (const [id, qty] of Object.entries(raw)) out.push([id, +(typeof qty === "object" ? (qty.count || qty.n || qty.qty || 0) : qty)]);
    }
    return out.filter(([,n]) => n > 0);
  }
  function selectedSongs() {
    const chosen = $("deck").value;
    const groups = new Map();
    const eligible = chosen === "all" ? profiles : profiles.filter(p => p.key === chosen);
    for (const deck of eligible) {
      for (const [id, qty] of deckCards(deck)) {
        const card = byId.get(id);
        if (!card) continue;
        const key = norm(card.name);
        const g = groups.get(key) || { ...card, qty: 0, decks: new Set() };
        g.qty += qty;
        g.decks.add(deck.name || "Deck");
        groups.set(key, g);
      }
    }
    // Sem conta ou sem decks: demonstração das fontes existentes, não se faz passar por deck salvo.
    if (!profiles.length) {
      for (const key of videos.keys()) {
        const card = byName.get(key);
        if (card) groups.set(key, { ...card, qty: 0, decks: new Set() });
      }
    }
    return [...groups.values()].sort((a,b) => Number(!!source(b)) - Number(!!source(a)) || a.name.localeCompare(b.name, "pt"));
  }
  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function tile(c) {
    const has = !!source(c);
    const article = el("article", "song-tile"); article.dataset.ink = c.ink || "";
    const ink = el("div", "ink-line"); article.append(ink);
    const art = el("div", "art"), img = el("img");
    img.loading = "lazy"; img.alt = "Carta " + c.name;
    img.src = "../lorcana-card-images/" + String(c.image || "").split("/").map(encodeURIComponent).join("/");
    img.onerror = () => { img.hidden = true; };
    art.append(img, el("div", "art-fallback", c.name));
    art.append(el("span", "chip", c.ink || "Song"));
    article.append(art);
    const meta = el("div", "song-meta"), title = el("h3", "", c.name);
    const tags = el("p", "", c.qty ? c.qty + (c.qty === 1 ? " cópia" : " cópias") + " · " + [...c.decks].join(", ") : "Exemplo para experimentar");
    meta.append(title, tags); article.append(meta);
    const btn = el("button", "song-button", has ? "▶ Ouvir trecho" : "♪ Sem áudio cadastrado");
    btn.type = "button"; btn.disabled = !has; btn.setAttribute("aria-label", "Tocar " + c.name); if (has) btn.dataset.song = norm(c.name);
    if (has) { btn.addEventListener("click", () => play(c)); btn.addEventListener("pointerenter", () => prime(c)); btn.addEventListener("pointerdown", () => prime(c)); btn.addEventListener("focus", () => prime(c)); }
    article.append(btn);
    if (!has) article.append(el("span", "missing", "Fonte oficial ainda não vinculada"));
    return article;
  }
  function render() {
    const q = norm($("search").value);
    songs = selectedSongs();
    const visible = songs.filter(c => !q || norm(c.name).includes(q));
    const grid = $("cards"); grid.replaceChildren();
    if (!visible.length) {
      const empty = el("div", "empty", profiles.length
        ? "Este deck não tem cartas Song cadastradas ou o filtro não encontrou músicas."
        : "Não há exemplos de músicas disponíveis no momento.");
      grid.append(empty);
    } else {
      const fragment = document.createDocumentFragment();
      for (const c of visible) fragment.append(tile(c));
      grid.append(fragment);
    }
    paintButtons();
    const playable = songs.filter(c => source(c)).length;
    $("count").textContent = visible.length + " músicas · " + playable + " com áudio";
    $("status").textContent = loadError || (!signedIn
      ? "Prévia: " + songs.length + " músicas com trecho. Para ver as dos seus decks, entre em Decks."
      : !profiles.length ? "Nenhum deck salvo. Experimente as músicas de exemplo ou crie um deck."
      : "Seus decks: " + profiles.length + " · músicas tocáveis: " + playable + "/" + songs.length + ".");
  }
  // One YouTube player for the page, made as soon as the page opens (the official IFrame API, no download or copy of
  // the audio). A tap on a song loads its video at the excerpt's start and stops at its end, inside the tap itself, so
  // the browser lets it play with sound (a player made after the tap, as before, was blocked on phones). No new window.
  let yt = null, ytReady = false, pending = null, stopTimer = 0, loadedKey = "", cuedKey = "";
  function loadApi() {
    if (window.YT?.Player) return makePlayer();
    window.onYouTubeIframeAPIReady = makePlayer;
    const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.async = true; document.head.append(s);
  }
  function makePlayer() {
    const host = el("div"); host.id = "ytHost"; $("yt").replaceChildren(host);
    yt = new YT.Player("ytHost", { host: "https://www.youtube-nocookie.com", width: "100%", height: "100%",
      playerVars: { playsinline: 1, controls: 1, rel: 0, iv_load_policy: 3, fs: 0, origin: location.origin },
      events: { onReady: () => { ytReady = true; if (pending) { const p = pending; pending = null; start(p); } },
        onStateChange: (e) => { if (e.data === YT.PlayerState.ENDED) ended(); },
        onError: () => { $("nowVideo").textContent = "Este vídeo não pode tocar aqui. Tente outra música."; ended(); } } });
  }
  // Ready before the tap: when the pointer comes onto a song (hover, or the finger touching down), its video is
  // cued at the excerpt, so the tap only has to press play. The same excerpt again just jumps back to its start.
  const keyOf = (c) => { const v = source(c), t = cue(c); return v ? v.youtube_id + "@" + t.start + "+" + t.duration : ""; };
  const au = new Audio(); au.preload = "auto";
  au.addEventListener("ended", () => { if (current && clipOf(current)) ended(); });
  au.addEventListener("error", () => { if (current && clipOf(current)) { clips.delete(norm(current.name)); start(current); } });
  function prime(c) {
    const clip = clipOf(c);
    if (clip) { if (!current && !au.src.endsWith(clip.file)) { au.src = clip.file; au.load(); } return; }
    const v = source(c), t = cue(c), k = keyOf(c);
    if (!v || !ytReady || current || k === cuedKey || k === loadedKey) return;
    try { yt.cueVideoById({ videoId: v.youtube_id, startSeconds: t.start, endSeconds: t.start + t.duration }); cuedKey = k; } catch {}
  }
  function start(c) {
    const v = source(c), t = cue(c), k = keyOf(c);
    $("start").value = t.start; $("duration").value = t.duration;
    const clip = clipOf(c);
    if (clip) {
      try { yt?.pauseVideo(); } catch {}
      if (!au.src.endsWith(clip.file)) au.src = clip.file;
      au.currentTime = 0; au.play().catch(() => { clips.delete(norm(c.name)); start(c); });
      clearTimeout(stopTimer); stopTimer = setTimeout(ended, (clip.duration + 1.5) * 1000);
      return;
    }
    au.pause();
    if (!v || !/^[a-zA-Z0-9_-]{11}$/.test(v.youtube_id)) return;
    if (!ytReady) { pending = c; return; }
    yt.unMute(); yt.setVolume(100);
    if (k === loadedKey) { yt.seekTo(t.start, true); yt.playVideo(); }
    else if (k === cuedKey) { yt.playVideo(); loadedKey = k; cuedKey = ""; }
    else { yt.loadVideoById({ videoId: v.youtube_id, startSeconds: t.start, endSeconds: t.start + t.duration }); loadedKey = k; cuedKey = ""; }
    clearTimeout(stopTimer); stopTimer = setTimeout(() => { try { yt.pauseVideo(); } catch {} ended(); }, (t.duration + 1.5) * 1000);
  }
  function ended() { clearTimeout(stopTimer); current = null; paintButtons(); }
  function paintButtons() {
    for (const b of document.querySelectorAll(".song-button[data-song]")) {
      const on = current && b.dataset.song === norm(current.name);
      b.textContent = on ? "■ Parar" : "▶ Ouvir trecho"; b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }
  function play(c) {
    if (!source(c)) return;
    if (current && norm(current.name) === norm(c.name)) { stop(); return; }   // the same button again: stop
    current = c;
    const v = source(c);
    $("nowTitle").textContent = c.name;
    $("nowVideo").textContent = (clipOf(c) ? "Trecho curto para identificar a carta" : [v.video, v.channel].filter(Boolean).join(" · ") + (v.source ? " · trecho: " + v.source : "")) + " · © Disney / titulares da música e da gravação";
    start(c); paintButtons();
  }
  function stop() {
    clearTimeout(stopTimer);
    try { yt?.pauseVideo(); } catch {}
    au.pause();
    current = null; paintButtons();
  }
  async function init() {
    $("stop").addEventListener("click", stop);
    $("deck").addEventListener("change", render);
    $("search").addEventListener("input", render);
    $("replay").addEventListener("click", () => {
      if (!current) return;
      // Uses edited controls immediately, without persisting.
      const k = norm(current.name);
      cues[k] = { start: Math.max(0, +$("start").value || 0), duration: Math.min(120, Math.max(1, +$("duration").value || 10)) };
      start(current);
    });
    $("save").addEventListener("click", () => {
      if (!current) return;
      const k = norm(current.name);
      cues[k] = { start: Math.max(0, +$("start").value || 0), duration: Math.min(120, Math.max(1, +$("duration").value || 10)) };
      try { localStorage.setItem(CUES_KEY, JSON.stringify(cues)); $("save").textContent = "✓ Salvo"; }
      catch { $("save").textContent = "Não foi possível salvar"; }
      setTimeout(() => { $("save").textContent = "Salvar meu trecho"; }, 1700);
    });
    addEventListener("pagehide", () => { try { yt?.stopVideo(); } catch {} });
    loadApi();
    try {
      const [cardsResp, sourcesResp, deckResult, clipsResp] = await Promise.all([
        fetch("./song-cards.json").then(r => { if (!r.ok) throw Error("cartas indisponíveis"); return r.json(); }),
        fetch("./song-sources.json").then(r => { if (!r.ok) throw Error("vídeos indisponíveis"); return r.json(); }),
        getDecks().catch(err => { loadError = err.message; return { signedIn:false, decks:[] }; }),
        fetch("./song-clips.json").then(r => r.ok ? r.json() : null).catch(() => null)
      ]);
      for (const c of cardsResp.cards || []) { byId.set(String(c.id), c); const k = norm(c.name); if (!byName.has(k) || /^LOR\d+/.test(c.set)) byName.set(k,c); }
      for (const v of sourcesResp.sources || []) if (/^[a-zA-Z0-9_-]{11}$/.test(v.youtube_id)) videos.set(norm(v.card), v);
      if (clipsResp?.enabled) for (const [k, c] of Object.entries(clipsResp.clips || {}))
        if (videos.has(k) && /^clips\/[a-z0-9-]+\.m4a$/.test(c.file) && c.duration > 0 && c.duration <= 6) clips.set(k, c);
      profiles = deckResult.decks || []; signedIn = deckResult.signedIn;
      const select = $("deck");
      for (const d of profiles) {
        const option = el("option", "", (d.name || "Deck sem nome") + " · " + d.profile);
        option.value = d.key; select.append(option);
      }
      const requested = new URLSearchParams(location.search).get("deck");
      if (requested) {
        const wanted = profiles.find(d => d.id === requested || d.key === requested);
        if (wanted) select.value = wanted.key;
      }
      render();
    } catch(e) { $("status").textContent = "Falha ao abrir sampler: " + (e?.message || e); }
  }
  init();
})();
