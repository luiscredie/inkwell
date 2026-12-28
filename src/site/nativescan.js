/* Coleção › Escanear inside the iPhone app: the page's side of the native scanner (scanner-native/). EXPERIMENTAL.
   Off unless localStorage "inkwell-scan-native" is "1" AND the app carries the plugin AND it says it is available; in any
   other case open() answers false and the page goes on with the scanner it has always had. Turning it off is the rollback.

     const N = INKWELL_NATIVESCAN({ onCard, onState });      // onCard({ id, choose: [ids] | null, lang, ms })
     await N.offered()                                       // this app can do it: show the on/off button
     if (!(await N.open({ page }))) startWebCamera();                // the camera fills the screen under a transparent page
     N.place({ glass: [{ x, y, w, h, r }], guide: { x, y, w, h, turns }, idle });  N.pause(true | false);  N.torch(on);  await N.close();
     await N.readPage({ image, quad, cols, rows })            // a binder page photo: nine readings, or null (the page reads it itself)
*/
(function (root) {
  "use strict";
  const KEY = "inkwell-scan-native";
  // timeout: the first load prepares the model on the phone (3.2 s on a cold simulator, 27/12/2026)
  function create({ onCard, onState, known = () => true, capacitor = root.Capacitor, storage = root.localStorage, timeout = 15000 }) {
    let S = null, subs = [], isOpen = false, opening = false;      // opening: closed while iOS was still asking
    const flag = () => { try { return storage.getItem(KEY) === "1"; } catch { return false; } };
    const plugin = () => (S ||= capacitor?.isNativePlatform?.() && capacitor.getPlatform?.() === "ios" ? capacitor.Plugins?.InkwellScanner || capacitor.registerPlugin?.("InkwellScanner") || null : null);
    const within = (p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("timeout")), timeout); })]).finally(() => clearTimeout(t)); };
    const set = (on) => { try { if (on) storage.setItem(KEY, "1"); else storage.removeItem(KEY); } catch { /* not kept */ } };
    const offered = async () => { try { return !!(plugin() && (await within(S.available()))?.available); } catch { return false; } };
    async function close() {
      const was = isOpen; isOpen = opening = false;
      for (const s of subs.splice(0)) { try { await (await s).remove(); } catch { /* already gone */ } }
      if (was) { try { await S.stop(); } catch { /* the camera closes with the page anyway */ } }
    }
    async function open(place = {}) {
      if (isOpen) return true;
      if (!flag() || !plugin()) return false;
      try {
        if (!(await within(S.available()))?.available) return false;
        subs = [S.addListener("card", (c) => {
          if (!isOpen || !c || !known(c.id)) return;      // a card this page's catalog doesn't have (older page, newer app)
          const opts = (c.choose || []).filter(known);
          onCard({ id: c.id, choose: opts.length > 1 ? opts : null, lang: typeof c.lang === "string" ? c.lang : null, ms: Math.round(c.ms) || null });
        }), S.addListener("state", (s) => { if (isOpen) onState?.(s); })];
        opening = true; await S.start(place); if (!opening) { await S.stop(); return false; } opening = false; isOpen = true; return true;     // no time limit here: iOS may be asking for the camera
      } catch (e) { await close(); if (e?.code === "denied") throw e; return false; }
    }
    async function readPage(p) {
      if (!flag() || !plugin()?.readPage) return null;
      try {
        const r = await within(S.readPage(p)), n = p.cols * p.rows; if (!Array.isArray(r?.pockets) || r.pockets.length !== n) return null;
        return { ms: Math.round(r.ms) || 0, page: Array.isArray(r.page) && r.page.length === 4 ? r.page : null, pockets: r.pockets.map((k) => {
          const choose = (k.choose || []).filter(known), id = known(k.id) ? k.id : choose[0] || null, st = !id ? "unsure" : k.status === "sure" ? "ok" : k.status === "choose" ? (choose.length > 1 ? "choose" : "ok") : "unsure";
          return { status: st, id: st === "unsure" ? null : id, group: st === "choose" ? choose : id && st === "ok" ? [id] : [], lang: typeof k.lang === "string" ? k.lang : null, score: +k.score || 0, gap: +k.gap || 0, top: (k.top || []).filter(known) };
        }) };
      } catch { return null; }
    }
    const shoot = async () => { if (!isOpen || !S.shoot) return null; try { const r = await within(S.shoot()); return r?.image && Array.isArray(r.quad) && r.quad.length === 4 ? r : null; } catch { return null; } };
    return { shoot, readPage, open, close, offered, set, get on() { return flag(); }, place: (b) => (isOpen ? S.place(b) : undefined), pause: (paused) => (isOpen ? S.pause({ paused }) : undefined), torch: (on) => (isOpen ? S.torch({ on }) : undefined), get active() { return isOpen; } };
  }
  root.INKWELL_NATIVESCAN = create;
})(typeof window !== "undefined" ? window : globalThis);
