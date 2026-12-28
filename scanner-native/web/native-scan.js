/* The page's side of the native scanner. EXPERIMENTAL: no page loads this file yet (docs/scanner-ng.md, "Ligar no app").
   Off unless localStorage "inkwell-scan-native" is "1" AND the app carries the plugin AND it says it is available; in any
   other case open() answers false and the page goes on with the scanner it has always had. Turning the flag off is the rollback.

     const N = INKWELL_NATIVESCAN({ onCard, onState });      // onCard({ id, choose: [ids] | null })  -> the page's addScanned(id, choose)
     if (!(await N.open({ top, height }))) startWebCamera();
     N.pause(true | false);  N.torch(on);  await N.close();
*/
(function (root) {
  "use strict";
  const KEY = "inkwell-scan-native";
  function create({ onCard, onState, known = () => true, capacitor = root.Capacitor, storage = root.localStorage, timeout = 4000 }) {
    let S = null, subs = [], isOpen = false;
    const flag = () => { try { return storage.getItem(KEY) === "1"; } catch { return false; } };
    const plugin = () => (S ||= capacitor?.isNativePlatform?.() && capacitor.getPlatform?.() === "ios" ? capacitor.Plugins?.InkwellScanner || capacitor.registerPlugin?.("InkwellScanner") || null : null);
    const within = (p) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("timeout")), timeout); })]).finally(() => clearTimeout(t)); };
    async function close() {
      const was = isOpen; isOpen = false;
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
          onCard({ id: c.id, choose: opts.length > 1 ? opts : null });
        }), S.addListener("state", (s) => { if (isOpen) onState?.(s); })];
        await S.start(place); isOpen = true; return true;     // no time limit here: iOS may be asking for the camera
      } catch (e) { await close(); if (e?.code === "denied") throw e; return false; }
    }
    return { open, close, pause: (paused) => (isOpen ? S.pause({ paused }) : undefined), torch: (on) => (isOpen ? S.torch({ on }) : undefined), get active() { return isOpen; } };
  }
  root.INKWELL_NATIVESCAN = create;
})(typeof window !== "undefined" ? window : globalThis);
