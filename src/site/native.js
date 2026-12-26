// Inkwell Mobile (the Capacitor app, PR #325) opens these same pages. Where the app's WebView lacks a browser feature,
// this hands it to the phone's own (Conselho B1, approved by Luis 15/12/2026): keep the screen on, files to save or
// share, vibration, and the session and unsaved work kept where the system doesn't clear them. On the web (no
// Capacitor) nothing here runs: the site behaves exactly as before. Built into every page that has shell.js and into
// the counter (marker NATIVE_JS, tools/build_site_pages.py).
(() => {
  const CAP = window.Capacitor;
  const NATIVE = !!(CAP && typeof CAP.isNativePlatform === "function" && CAP.isNativePlatform());
  window.INKWELL_NATIVE = NATIVE;
  if (!NATIVE || window.__inkwellNative) return;
  window.__inkwellNative = true;
  const plug = (n) => (CAP.Plugins && CAP.Plugins[n]) || null;
  const quiet = () => {};

  // 1. Screen kept on: the browser's Wake Lock, answered by the phone (KeepAwake). The counter keeps its own logic.
  const KA = plug("KeepAwake");
  if (KA) {
    let held = 0;
    const lock = { request: async (type) => {
      if (type && type !== "screen") throw new DOMException("Only screen", "NotSupportedError");
      await KA.keepAwake(); held++;
      const ls = new Set(), s = { type: "screen", released: false, onrelease: null,
        addEventListener: (e, f) => { if (e === "release") ls.add(f); }, removeEventListener: (e, f) => ls.delete(f),
        release: async () => { if (s.released) return; s.released = true; if (--held <= 0) { held = 0; await KA.allowSleep().catch(quiet); }
          for (const f of ls) try { f.call(s, new Event("release")); } catch { /* */ }
          try { s.onrelease?.(new Event("release")); } catch { /* */ } } };
      return s;
    } };
    try { Object.defineProperty(navigator, "wakeLock", { value: lock, configurable: true }); } catch { /* read-only: the browser's own stays */ }
  }

  // 2. Vibration: the phone's (Haptics). The iPhone vibrates too, which the site alone never could.
  const HA = plug("Haptics");
  if (HA) {
    const vibrate = (p) => {
      const parts = Array.isArray(p) ? p : [p];
      const on = parts.filter((_, i) => i % 2 === 0).map((x) => Math.max(0, +x || 0));
      if (!on.some((x) => x > 0)) return true;
      let t = 0;
      parts.forEach((x, i) => { const ms = Math.max(0, +x || 0); if (i % 2 === 0 && ms > 0) setTimeout(() => (ms <= 50 ? HA.impact({ style: "LIGHT" }) : HA.vibrate({ duration: ms })).catch(quiet), t); t += ms; });
      return true;
    };
    try { Object.defineProperty(navigator, "vibrate", { value: vibrate, configurable: true }); } catch { /* */ }
  }

  // 3. Files: a download (<a download>, any page) is written to the app's cache and handed to the share sheet, where
  //    the person saves it to Files, Drive or sends it. navigator.share goes to the phone's share sheet too.
  const FS = plug("Filesystem"), SH = plug("Share");
  const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  async function cacheFile(name, blob) {
    const safe = String(name || "inkwell").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 120) || "inkwell";
    const r = await FS.writeFile({ path: `inkwell-share/${Date.now()}/${safe}`, data: await b64(blob), directory: "CACHE", recursive: true });
    return r.uri;
  }
  const canceled = (e) => /cancel/i.test(String(e?.message || e || ""));
  if (FS && SH) {
    // the pages make their files as blob: links; the policy (CSP connect-src) doesn't let fetch read them back, so the
    // app keeps each blob as it is made
    const blobs = new Map(), make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (o) => { const u = make(o); if (o instanceof Blob) blobs.set(u, o); return u; };
    URL.revokeObjectURL = (u) => { setTimeout(() => blobs.delete(u), 60000); drop(u); };   // a download already asked for still finds it
    window.INKWELL_SAVE_FILE = async (name, blob) => {
      try { await SH.share({ title: name, files: [await cacheFile(name, blob)], dialogTitle: name }); }
      catch (e) { if (!canceled(e)) throw e; }
    };
    document.addEventListener("click", (e) => {
      const a = e.target && e.target.closest ? e.target.closest("a[download]") : null;
      if (!a || !a.href) return;
      e.preventDefault();
      const name = a.getAttribute("download") || decodeURIComponent((a.pathname || "").split("/").pop() || "") || "inkwell";
      const known = blobs.get(a.href);
      (known ? Promise.resolve(known) : fetch(a.href).then((r) => r.blob())).then((blob) => window.INKWELL_SAVE_FILE(name, blob)).catch(quiet);
    }, true);
  }
  if (SH) {
    const share = async (d = {}) => {
      try {
        if (d.files && d.files.length) {
          if (!FS) throw new DOMException("No files", "NotSupportedError");
          const files = []; for (const f of d.files) files.push(await cacheFile(f.name, f));
          await SH.share({ title: d.title, text: d.text, files });
        } else await SH.share({ title: d.title, text: d.text, url: d.url });
      } catch (e) { if (canceled(e)) throw new DOMException("Share canceled", "AbortError"); throw e; }
    };
    try { Object.defineProperty(navigator, "share", { value: share, configurable: true }); Object.defineProperty(navigator, "canShare", { value: (d) => !(d?.files?.length && !FS), configurable: true }); } catch { /* */ }
  }

  // 4. The session, the counter's game and work not yet saved stay in localStorage as on the web, and a copy goes to
  //    the phone's own storage (Preferences): iOS may clear a WebView's data when space runs short. When it did, the
  //    copy comes back and the page loads once more with it.
  const PR = plug("Preferences");
  if (PR) {
    const keep = (k) => k === "inkwell-counter-auth" || k === "inkwell-lorecounter-v3" || k === "inkwell-guest-draft-v1" || k.startsWith("inkwell-deck-unsaved:");
    const LS = window.localStorage, proto = Storage.prototype, set = proto.setItem, rem = proto.removeItem;
    proto.setItem = function (k, v) { set.call(this, k, v); if (this === LS && keep(String(k))) PR.set({ key: String(k), value: String(v) }).catch(quiet); };
    proto.removeItem = function (k) { rem.call(this, k); if (this === LS && keep(String(k))) PR.remove({ key: String(k) }).catch(quiet); };
    PR.keys().then(async ({ keys = [] } = {}) => {
      const saved = new Set(keys); let back = 0;
      for (const k of keys) {
        if (!keep(k) || LS.getItem(k) != null) continue;
        const { value } = await PR.get({ key: k });
        if (value != null) { set.call(LS, k, value); back++; }
      }
      for (let i = 0; i < LS.length; i++) { const k = LS.key(i); if (k && keep(k) && !saved.has(k)) PR.set({ key: k, value: LS.getItem(k) }).catch(quiet); }   // first run of this version
      if (!back) return;
      let once = false; try { once = sessionStorage.getItem("inkwell-native-restored") === "1"; sessionStorage.setItem("inkwell-native-restored", "1"); } catch { /* */ }
      if (!once) location.reload();   // at most once per session: never a loop
    }).catch(quiet);
  }

  // Notices on the phone (sininho, Luis 22/12/2026): the app has no web push, so it asks Apple for a device token and
  // keeps it in push_devices (supabase/push_apns.sql); push-send sends the bell's notices there. Tapping one opens its
  // page. iPhone only: Android would need Firebase, which the app doesn't have. shell.js shows the switch in the bell.
  // Guarded twice: native.js and shell.js run in the same script, so anything thrown here would take the bar and the
  // menu with it (build 24, 25/12: a listener handle without .catch did exactly that on the iPhone).
  const PN = plug("PushNotifications");
  if (PN && typeof CAP.getPlatform === "function" && CAP.getPlatform() === "ios") try {
    const listen = (ev, f) => { try { const h = PN.addListener(ev, f); if (h && typeof h.catch === "function") h.catch(quiet); } catch { /* */ } };
    const TOK = "inkwell-apns-token", SAW = "inkwell-apns-seen";
    const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* */ } } };
    const cloud = () => window.INKWELL_CLOUD;
    let waiting = null;
    const save = (tok) => cloud()?.api("rpc/save_push_device", { method: "POST", body: { p_token: tok } });
    listen("registration", async (r) => {
      const tok = String(r?.value || "").toLowerCase();
      if (!/^[0-9a-f]{64,200}$/.test(tok)) { waiting?.no(new Error("bad token")); waiting = null; return; }
      store.set(TOK, tok);
      try { await save(tok); waiting?.ok(tok); } catch (e) { waiting?.no(e); }
      waiting = null;
    });
    listen("registrationError", (e) => { waiting?.no(new Error(e?.error || "registration failed")); waiting = null; });
    // a tapped notice: its page inside the app (push-send sends the site's address; the app has its own copy)
    listen("pushNotificationActionPerformed", (a) => {
      const u = a?.notification?.data?.url; if (!u) return;
      try { const x = new URL(u); location.href = new URL(x.pathname.replace(/^\/inkwell\//, "/") + x.search + x.hash, location.origin).href; } catch { /* */ }
    });
    const register = () => new Promise((ok, no) => { waiting = { ok, no }; Promise.resolve().then(() => PN.register()).catch(no); setTimeout(() => no(new Error("timeout")), 20000); });
    const perm = async () => (await PN.checkPermissions())?.receive;   // "granted" | "denied" | "prompt" | "prompt-with-rationale"
    window.INKWELL_APNS = {
      async state() { const p = await perm().catch(() => "prompt"); return p === "denied" ? "denied" : p === "granted" && store.get(TOK) && store.get(SAW) !== "off" ? "on" : "off"; },
      async on() {
        let p = await perm(); if (p !== "granted" && p !== "denied") p = (await PN.requestPermissions()).receive;
        if (p !== "granted") return false;
        await register(); store.set(SAW, "on"); return true;
      },
      async off() {
        const tok = store.get(TOK); store.set(SAW, "off");
        if (tok) await cloud()?.api("rpc/delete_push_device", { method: "POST", body: { p_token: tok } }).catch(quiet);
        await Promise.resolve().then(() => PN.unregister()).catch(quiet); store.set(TOK, null);
      },
    };
    // already on: refresh the token once per app launch (Apple can change it; it also follows the person signed in)
    try {
      if (!sessionStorage.getItem("inkwell-apns-refreshed") && store.get(SAW) !== "off") {
        sessionStorage.setItem("inkwell-apns-refreshed", "1");
        setTimeout(() => perm().then((p) => { if (p === "granted" && cloud()?.status?.().signedIn) return register(); }).catch(quiet), 1500);
      }
    } catch { /* */ }
  } catch (e) { delete window.INKWELL_APNS; console.error("push setup failed", e); }

  // 5. YouTube (Músicas, the counter's song pads): YouTube refuses to play inside a page that isn't on http(s)
  //    ("error 153", seen on the iPhone 16/12). In the app the video plays inside site/player/ on inkwell.com.br:
  //    a plain embed for Músicas, or a player driven by messages for the pads (same calls as YT.Player).
  const YT_PAGE = "https://inkwell.com.br/player/", YT_ORIGIN = "https://inkwell.com.br";
  window.INKWELL_YT_URL = (id, start, end) => `${YT_PAGE}?v=${encodeURIComponent(id)}&start=${Math.floor(+start || 0)}${end ? `&end=${Math.ceil(+end)}` : ""}`;
  window.INKWELL_YT_BRIDGE = (hostId, opts = {}) => {
    const host = document.getElementById(hostId); if (!host) return null;
    const f = document.createElement("iframe");
    f.id = hostId; f.title = "YouTube"; f.src = `${YT_PAGE}?bridge=1`; f.allow = "autoplay; encrypted-media; picture-in-picture";
    f.referrerPolicy = "strict-origin-when-cross-origin"; f.style.cssText = "width:100%;height:100%;border:0;display:block";
    host.replaceWith(f);
    let ready = false, state = -1, time = 0; const queue = [];
    const send = (cmd, args) => { const m = { inkwell: "yt", cmd, args }; if (ready) f.contentWindow?.postMessage(m, YT_ORIGIN); else queue.push(m); };
    const api = {
      loadVideoById: (o) => send("loadVideoById", o), cueVideoById: (o) => send("cueVideoById", o), seekTo: (sec, ahead) => send("seekTo", [sec, ahead]),
      playVideo: () => send("playVideo"), pauseVideo: () => send("pauseVideo"), stopVideo: () => send("stopVideo"),
      mute: () => send("mute"), unMute: () => send("unMute"), setVolume: (v) => send("setVolume", v),
      getPlayerState: () => state, getCurrentTime: () => time,
      destroy: () => { removeEventListener("message", onMsg); f.remove(); },
    };
    const onMsg = (e) => {
      if (e.origin !== YT_ORIGIN || e.source !== f.contentWindow || e.data?.inkwell !== "yt") return;
      const d = e.data;
      if (d.event === "ready") { ready = true; for (const m of queue.splice(0)) f.contentWindow.postMessage(m, YT_ORIGIN); opts.events?.onReady?.({ target: api }); }
      else if (d.event === "state") { state = d.state; time = +d.time || time; opts.events?.onStateChange?.({ data: d.state, target: api }); }
      else if (d.event === "time") time = +d.time || time;
    };
    addEventListener("message", onMsg);
    return api;
  };
})();
