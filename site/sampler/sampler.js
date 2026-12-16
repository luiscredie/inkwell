/* Inkwell Song Sampler — trechos com duração por carta (duels.ink);
   MP3 local autorizado quando presente, YouTube visível como fallback.
   Bloqueio centralizado por nome de música. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const AUTH = "https://sorefaetiaebmjploanp.supabase.co";
  const KEY = "sb_publishable_RkAWW-ENz70CXA6_QV7aHw_MpfD7Gn2";
  const SESSION_KEY = "inkwell-counter-auth";
  const CUES_KEY = "inkwell-song-sampler-cues-v2";
  const LEGACY_CUES_KEY = "inkwell-song-sampler-cues-v1";
  const byId = new Map(), byName = new Map(), videos = new Map(), clips = new Map(), blocked = new Set();
  let mp3Enabled = true;
  let profiles = [], current = null, songs = [], signedIn = false, loadError = "", cues = {}, oldCues = {};
  // Touch: only an actual tap inside the official YouTube iframe is reliable.
  // A cross-origin iframe may reject an external playVideo command on Safari.
  const nativeMode = ("ontouchstart" in window || navigator.maxTouchPoints > 0) &&
    (window.matchMedia("(pointer: coarse)").matches || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));
  const requestedDeck = new URLSearchParams(location.search).get("deck");
  const HANDOFF_KEY = "inkwell-sampler-deck-handoff-v1";
  const handoff = (() => {
    if (!requestedDeck) return null;
    try {
      const x = JSON.parse(sessionStorage.getItem(HANDOFF_KEY) || "null");
      if (!x || x.id !== requestedDeck || !x.cards || typeof x.cards !== "object" ||
          !Number.isFinite(x.at) || Math.abs(Date.now() - x.at) > 90000) return null;
      return { id: String(x.id), name: String(x.name || "Deck"), cards: x.cards,
        profile: "principal", key: "handoff:" + x.id };
    } catch { return null; }
  })();
  const PAGE_SIZE = nativeMode ? 8 : Number.POSITIVE_INFINITY;
  let shown = PAGE_SIZE;
  if (nativeMode) document.documentElement.classList.add("sampler-native");
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s*\([^)]*\)\s*$/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const sec = (n, min, max, fallback) => { n = Number(n); return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : fallback; };
  const session = () => { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch { return null; } };
  try { cues = JSON.parse(localStorage.getItem(CUES_KEY) || "{}") || {}; } catch { cues = {}; }
  try { oldCues = JSON.parse(localStorage.getItem(LEGACY_CUES_KEY) || "{}") || {}; } catch { oldCues = {}; }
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
  const source = (c) => blocked.has(norm(c.name)) ? null : videos.get(norm(c.name));
  const audioSource = (c) => !mp3Enabled || blocked.has(norm(c.name)) ? null : clips.get(norm(c.name));
  const playable = (c) => !!(audioSource(c) || source(c));
  // Preserve legacy start offsets but ignore the globally imposed 3-second length from v1.
  const cue = (c) => { const v = source(c); const k = norm(c.name); const saved = cues[k] || {}; const legacy = oldCues[k] || {};
    const num = (n, min, max, fb) => { n = Number(n); return Number.isFinite(n) && n >= min && n <= max ? n : fb; };
    const start = saved.start ?? legacy.start ?? v?.start ?? 0;
    return { start: num(start, 0, 7200, v?.start ?? 0), duration: num(saved.duration ?? v?.duration, 2, 20, v?.duration ?? 7) };
  };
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
    if (!profiles.length && !requestedDeck) {
      for (const key of new Set([...videos.keys(), ...clips.keys()])) {
        if (blocked.has(key)) continue;
        const card = byName.get(key);
        if (card) groups.set(key, { ...card, qty: 0, decks: new Set() });
      }
    }
    return [...groups.values()].sort((a,b) => Number(playable(b)) - Number(playable(a)) || a.name.localeCompare(b.name, "pt"));
  }
  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  }
  // One Song as a row of the deck list (the same look as Decks > Lista > Canções): 4× · cost · name · ink.
  // Touch: the official YouTube iframe sits under the row; a tap on its own ▶ is the one reliable gesture.
  const INK_KEYS = ["Amber", "Amethyst", "Emerald", "Ruby", "Sapphire", "Steel"];
  function tile(c, position = 0) {
    const has = playable(c);
    const item = el("div", "song-item"); item.dataset.ink = c.ink || "";
    const native = nativeMode && !!source(c) && !audioSource(c);
    if (native) item.classList.add("native-song");
    const row = el("div", "dl-row song-row");
    row.append(el("span", "q", c.qty ? c.qty + "×" : ""));
    const cost = el("span", "cost" + (c.inkable ? " ink" : ""), c.cost ?? "");
    if (c.cost != null) cost.title = "custo " + c.cost + (c.inkable ? " · tintável" : "");
    row.append(cost);
    const name = el(native ? "span" : "button", "t song-cover");
    if (!native) {
      name.type = "button"; name.setAttribute("aria-label", "Tocar " + c.name);
      name.disabled = !has;
      if (has) { name.dataset.song = norm(c.name); name.addEventListener("click", () => play(c)); }
    }
    const excerptSeconds = audioSource(c)?.seconds ?? source(c)?.duration;
    const sub = [c.qty ? [...c.decks].join(", ") : "", excerptSeconds ? Number(excerptSeconds).toLocaleString("pt-BR") + " s" : "",
      has ? "" : "sem fonte vinculada"].filter(Boolean).join(" · ");
    name.append(document.createTextNode(c.name), el("small", "", sub));
    row.append(name);
    const trail = el("span", "trail"), inks = el("span", "inks");
    for (const i of String(c.ink || "").split(/[,\/-]/).map(x => x.trim()).filter(x => INK_KEYS.includes(x)).slice(0, 2)) {
      const dot = el("i"); dot.dataset.ink = i.toLowerCase(); dot.title = i; inks.append(dot);
    }
    trail.append(inks);
    if (!native) {
      const btn = el("button", "btn small song-button", has ? "▶" : "—");
      btn.type = "button"; btn.disabled = !has; btn.setAttribute("aria-label", "Tocar " + c.name); if (has) btn.dataset.song = norm(c.name);
      if (has) btn.addEventListener("click", () => play(c));
      trail.append(btn);
    }
    row.append(trail); item.append(row);
    if (native) {
      const v = source(c), t = cue(c);
      const start = Math.max(0, Math.floor(t.start));
      const end = Math.max(start + 2, Math.ceil(t.start + t.duration));
      const media = el("div", "native-media");
      const img = el("img", "thumb"); img.loading = "lazy"; img.alt = "Carta " + c.name;
      img.src = "../lorcana-card-images/" + String(c.image || "").split("/").map(encodeURIComponent).join("/");
      img.onerror = () => { img.hidden = true; };
      const frame = el("iframe");
      // Preload the first 3 videos on a deck's Song page (usually a short playlist).
      // Other videos lazy-load to avoid flooding iPhone with many large YouTube embeds.
      frame.loading = requestedDeck && position < 3 ? "eager" : "lazy";
      frame.title = "Tocar " + c.name + " no player oficial do YouTube";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.allow = "autoplay; encrypted-media; picture-in-picture";
      frame.allowFullscreen = true;
      // the app: the same excerpt inside site/player/ on inkwell.com.br (native.js; YouTube error 153 otherwise)
      frame.src = window.INKWELL_YT_URL ? window.INKWELL_YT_URL(v.youtube_id, start, end)
        : "https://www.youtube-nocookie.com/embed/" + v.youtube_id + "?controls=1&playsinline=1&rel=0&start=" + start + "&end=" + end;
      const panel = el("div", "native-video"); panel.append(frame);
      media.append(img, panel); item.append(media);
    }
    return item;
  }
  function render() {
    const q = norm($("search").value);
    songs = selectedSongs();
    const visible = songs.filter(c => !q || norm(c.name).includes(q));
    const grid = $("cards"); grid.replaceChildren();
    if (!visible.length) {
      const empty = el("p", "small muted empty-songs", profiles.length
        ? "Este deck não tem cartas Song cadastradas ou o filtro não encontrou músicas."
        : "Não há exemplos de músicas disponíveis no momento.");
      grid.append(empty);
    } else {
      const fragment = document.createDocumentFragment();
      for (const [i, c] of visible.slice(0, shown).entries()) {
        fragment.append(tile(c, i));
      }
      grid.append(fragment);
    }
    const more = $("moreSongs");
    more.hidden = !nativeMode || visible.length <= shown;
    if (!more.hidden) more.textContent = "Mostrar mais músicas (" + (visible.length - shown) + ")";
    paintButtons();
    const count = songs.filter(c => playable(c)).length;
    $("count").textContent = (songs.some(c => c.qty) ? songs.reduce((n, c) => n + (c.qty || 0), 0) + " cópias · " : "") + visible.length + " músicas";
    $("status").textContent = loadError || (!signedIn
      ? "Prévia: " + songs.length + " músicas com trecho. Para ver as dos seus decks, entre em Decks."
      : !profiles.length ? "Nenhum deck salvo. Experimente as músicas de exemplo ou crie um deck."
      : "Seus decks: " + profiles.length + " · músicas tocáveis: " + count + "/" + songs.length + ".");
  }
  // MP3 clips: one HTMLAudioElement reused for all songs, started only by user interaction.
  // Filenames are validated against the same-origin audio/ folder: no remote MP3 URLs.
  let mp3 = null, mp3Key = "";
  function ensureAudio(c) {
    const entry = audioSource(c), key = norm(c.name);
    if (!entry) return null;
    if (!mp3) {
      mp3 = new Audio();
      mp3.preload = "auto";
      mp3.addEventListener("ended", ended);
      mp3.addEventListener("error", () => {
        if (!current || mp3Key !== norm(current.name)) return;
        const song = current, video = source(song);
        clips.delete(mp3Key);  // bad MP3: do not loop endlessly
        if (video) {
          $("yt").hidden = false;
          $("playerSection").querySelector("details").hidden = false;
          $("nowVideo").textContent = "MP3 indisponível · reproduzindo vídeo oficial";
          start(song);
        } else {
          $("nowVideo").textContent = "Trecho MP3 indisponível.";
          ended();
        }
      });
    }
    if (mp3Key !== key) {
      mp3.pause();
      mp3.src = new URL(entry.file, location.href).href;
      mp3Key = key;
      mp3.load();
    }
    return mp3;
  }
  // Keep one visible official player loaded ahead of time. Cross-origin iOS autoplay
  // can still require touching YouTube's own play control; report this rather than
  // claiming playback started. No download, audio extraction or hidden video.
  let yt = null, ytReady = false, stopTimer = 0, hintTimer = 0, loadedKey = "", ytPlaying = false, ytBlocked = false;
  function loadApi() {
    if (window.YT?.Player) return makePlayer();
    window.onYouTubeIframeAPIReady = makePlayer;
    const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.async = true; document.head.append(s);
  }
  function makePlayer() {
    const host = el("div"); host.id = "ytHost"; $("yt").replaceChildren(host);
    yt = new YT.Player("ytHost", { host: "https://www.youtube-nocookie.com", width: "100%", height: "100%",
      playerVars: { playsinline: 1, controls: 1, rel: 0, iv_load_policy: 3, fs: 0, origin: location.origin },
      events: {
        onReady: () => {
          ytReady = true;
          try { yt.getIframe()?.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture"); } catch {}
          paintButtons();
        },
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.PLAYING) {
            ytPlaying = true; ytBlocked = false; clearTimeout(hintTimer); $("playerAlert").hidden = true;
            paintButtons();
            monitorExcerpt();
          } else if (e.data === YT.PlayerState.ENDED) {
            ended();
          } else {
            clearTimeout(stopTimer);
            if (e.data === YT.PlayerState.PAUSED) ytPlaying = false;
          }
        },
        onAutoplayBlocked: () => {
          if (!current || audioSource(current)) return;
          ytBlocked = true; ytPlaying = false; clearTimeout(hintTimer);
          showYoutubeHint();
        },
        onError: () => { $("nowVideo").textContent = "Este vídeo não pode tocar aqui. Tente outra música."; ended(); }
      }
    });
  }
  const keyOf = (c) => { const v = source(c), t = cue(c); return v ? v.youtube_id + "@" + t.start + "+" + t.duration : ""; };
  function showYoutubeHint() {
    $("playerAlert").hidden = false;
    $("playerAlert").textContent = "O YouTube bloqueou a reprodução pelo botão da carta neste navegador. Toque em ▶ diretamente no vídeo abaixo.";
    paintButtons();
    // Do not scroll the page when the player rejects autoplay.
  }
  function monitorExcerpt() {
    clearTimeout(stopTimer);
    if (!current || !ytPlaying) return;
    const end = cue(current).start + cue(current).duration;
    let position = 0;
    try { position = Number(yt.getCurrentTime()) || 0; } catch {}
    if (position >= end - 0.12) {
      try { yt.pauseVideo(); } catch {}
      ended();
      return;
    }
    // Start the clock only after PLAYING. Buffering does not consume the song.
    stopTimer = setTimeout(monitorExcerpt, Math.min(350, Math.max(80, (end - position) * 1000)));
  }
  function start(c) {
    const v = source(c), t = cue(c), k = keyOf(c);
    if (!v || !/^[a-zA-Z0-9_-]{11}$/.test(v.youtube_id) || !ytReady) return;
    $("start").value = t.start; $("duration").value = t.duration;
    $("playerAlert").hidden = true; ytPlaying = false; ytBlocked = false;
    clearTimeout(stopTimer); clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      if (current && norm(current.name) === norm(c.name) && !ytPlaying) showYoutubeHint();
    }, 7500);
    try {
      // Avoid a separate unMute/setVolume postMessage before the first play:
      // the click should send the video's play request as directly as possible.
      if (k === loadedKey) { yt.seekTo(t.start, true); yt.playVideo(); }
      else {
        // One tap -> direct load, without an asynchronous cue on pointerdown.
        yt.loadVideoById({ videoId: v.youtube_id, startSeconds: t.start, endSeconds: t.start + t.duration });
        loadedKey = k;
      }
    } catch { clearTimeout(hintTimer); showYoutubeHint(); return; }
  }
  function ended() {
    clearTimeout(stopTimer); clearTimeout(hintTimer);
    ytPlaying = false; current = null; paintButtons();
  }
  function paintButtons() {
    for (const b of document.querySelectorAll(".song-button[data-song], .song-cover[data-song]")) {
      const k = b.dataset.song;
      const on = current && k === norm(current.name);
      const ready = !blocked.has(k) && ((mp3Enabled && clips.has(k)) || (ytReady && videos.has(k)));
      b.disabled = !ready;
      if (!b.classList.contains("song-cover")) { b.textContent = on ? (ytBlocked ? "↻" : "■") : ready ? "▶" : "…"; b.title = on ? (ytBlocked ? "Tentar novamente" : "Parar") : ready ? "Ouvir trecho" : "Preparando player…"; }
      b.closest(".song-item")?.classList.toggle("on", !!on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }
  function play(c) {
    if (!playable(c) || (!audioSource(c) && !ytReady)) return;
    if (current && norm(current.name) === norm(c.name)) {
      // A blocked first attempt must not turn the next tap into "Stop".
      if (ytBlocked) { start(c); paintButtons(); return; }
      stop(); return;
    }
    stop();
    current = c;
    const audio = audioSource(c), v = source(c);
    $("nowTitle").textContent = c.name;
    if (audio) {
      $("yt").hidden = true;
      $("playerSection").querySelector("details").hidden = true;
      $("nowVideo").textContent = "Trecho MP3 · " + Number(audio.seconds).toLocaleString("pt-BR") + " segundos · © respectivos titulares";
      const player = ensureAudio(c);
      if (player) {
        try { player.currentTime = 0; } catch {}
        player.play().catch(() => { $("nowVideo").textContent = "Não foi possível tocar. Toque novamente na carta."; ended(); });
      }
    } else if (v) {
      $("yt").hidden = false;
      $("playerSection").querySelector("details").hidden = false;
      $("nowVideo").textContent = [v.video, v.channel].filter(Boolean).join(" · ") + (v.source ? " · trecho: " + v.source : "") + " · © Disney / titulares da música e da gravação";
      // Keep the IFrame API call inside the original click before any scrolling.
      start(c);
      // Keep scroll position stable after the user taps a Song.
    }
    paintButtons();
  }
  function stop() {
    clearTimeout(stopTimer); clearTimeout(hintTimer);
    // Never send pauseVideo on the very first tap, before any video has played.
    if (current && !audioSource(current)) { try { yt?.pauseVideo(); } catch {} }
    if (mp3) { mp3.pause(); try { mp3.currentTime = 0; } catch {} }
    ytPlaying = false; ytBlocked = false;
    $("playerAlert").hidden = true;
    current = null; paintButtons();
  }
  async function init() {
    $("stop").addEventListener("click", stop);
    $("deck").addEventListener("change", render);
    $("search").addEventListener("input", () => { shown = PAGE_SIZE; render(); });
    $("moreSongs").addEventListener("click", () => {
      // Append only new players. Re-rendering would destroy the already preloaded iframes
      // and could stop a song that is currently playing.
      const q = norm($("search").value);
      const visible = songs.filter(c => !q || norm(c.name).includes(q));
      const next = Math.min(visible.length, shown + PAGE_SIZE);
      const fragment = document.createDocumentFragment();
      for (let i = shown; i < next; i++) fragment.append(tile(visible[i], i));
      $("cards").append(fragment);
      shown = next;
      const more = $("moreSongs");
      more.hidden = shown >= visible.length;
      if (!more.hidden) more.textContent = "Mostrar mais músicas (" + (visible.length - shown) + ")";
    });
    $("replay").addEventListener("click", () => {
      if (!current) return;
      if (audioSource(current)) {
        const a = ensureAudio(current);
        if (a) { a.currentTime = 0; a.play().catch(() => ended()); }
        return;
      }
      // Uses edited controls immediately, without persisting.
      const k = norm(current.name);
      cues[k] = { start: Math.max(0, +$("start").value || 0), duration: Math.min(20, Math.max(2, +$("duration").value || cue(current).duration)) };
      start(current);
    });
    $("save").addEventListener("click", () => {
      if (!current) return;
      const k = norm(current.name);
      cues[k] = { start: Math.max(0, +$("start").value || 0), duration: Math.min(20, Math.max(2, +$("duration").value || cue(current).duration)) };
      try { localStorage.setItem(CUES_KEY, JSON.stringify(cues)); $("save").textContent = "✓ Salvo"; }
      catch { $("save").textContent = "Não foi possível salvar"; }
      setTimeout(() => { $("save").textContent = "Salvar meu trecho"; }, 1700);
    });
    addEventListener("pagehide", () => { try { yt?.stopVideo(); } catch {} mp3?.pause(); });
    if (!nativeMode) loadApi();
    try {
      const deckTask = getDecks().catch(err => { loadError = err.message; return { signedIn:false, decks:[] }; });
      const [cardsResp, sourcesResp, audioManifest] = await Promise.all([
        fetch("./song-cards.json").then(r => { if (!r.ok) throw Error("cartas indisponíveis"); return r.json(); }),
        fetch("./song-sources.json").then(r => { if (!r.ok) throw Error("vídeos indisponíveis"); return r.json(); }),
        fetch("./audio-manifest.json", { cache: "no-store" }).then(r => { if (!r.ok) throw Error("configuração de áudio indisponível"); return r.json(); })
      ]);
      for (const c of cardsResp.cards || []) { byId.set(String(c.id), c); const k = norm(c.name); if (!byName.has(k) || /^LOR\d+/.test(c.set)) byName.set(k,c); }
      for (const v of sourcesResp.sources || []) if (/^[a-zA-Z0-9_-]{11}$/.test(v.youtube_id)) videos.set(norm(v.card), v);
      // A takedown suppresses both MP3 playback and the YouTube fallback.
      if (audioManifest.schema_version !== 1) throw Error("Manifesto de áudio inválido");
      mp3Enabled = audioManifest.enabled !== false;
      for (const key of audioManifest.blocked || []) blocked.add(norm(key));
      for (const [key, entry] of Object.entries(audioManifest.clips || {})) {
        if (entry && /^audio\/[a-z0-9-]+\.mp3$/.test(entry.file || "") && Number.isFinite(Number(entry.seconds)) && Number(entry.seconds) >= 2 && Number(entry.seconds) <= 6) clips.set(norm(key), entry);
      }
      // General catalogue should be interactive without waiting for Supabase.
      // Deck navigation can use a same-tab handoff from Decks so its first videos
      // are preloaded before the account query finishes.
      const select = $("deck");
      if (handoff) {
        profiles = [handoff]; signedIn = true;
        const quickOption = el("option", "", handoff.name + " · deck");
        quickOption.value = handoff.key; select.append(quickOption); select.value = handoff.key;
        render();
      } else if (!requestedDeck) render();
      const deckResult = await deckTask;
      const fresh = deckResult.decks || [];
      const sameDeck = !!handoff && !!deckResult.signedIn &&
        fresh.some(d => d.id === handoff.id && d.name === handoff.name &&
          JSON.stringify(d.cards) === JSON.stringify(handoff.cards));
      const unchangedCatalogue = !requestedDeck && !fresh.length;
      profiles = fresh; signedIn = deckResult.signedIn;
      select.replaceChildren();
      const all = el("option", "", "Todos os meus decks"); all.value = "all"; select.append(all);
      for (const d of profiles) {
        const option = el("option", "", (d.name || "Deck sem nome") + " · " + d.profile);
        option.value = d.key; select.append(option);
      }
      if (requestedDeck) {
        const wanted = profiles.find(d => d.id === requestedDeck || d.key === requestedDeck);
        if (wanted) select.value = wanted.key;
      }
      // Do not destroy iframes which are already buffering or playing.
      if (!sameDeck && !unchangedCatalogue) render();
      else $("status").textContent = requestedDeck
        ? "Músicas do deck pré-carregadas · " + songs.filter(c => playable(c)).length + " disponíveis"
        : "Prévia: " + songs.length + " músicas. Para filtrar pelos decks, entre em Decks.";
    } catch(e) { $("status").textContent = "Falha ao abrir sampler: " + (e?.message || e); }
  }
  init();
})();
