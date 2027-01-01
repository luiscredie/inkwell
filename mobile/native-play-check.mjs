// Driven by native-play-check.sh. Uses the WebView's DevTools port (debug build only) through adb.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
const sh = (c) => execSync(c, { encoding: 'utf8', timeout: 25000 });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const APP = 'br.com.inkwell.app';
const res = [];
const ok = (c, m, extra = '') => { res.push([!!c, m]); console.log(c ? 'ok  ' : 'FAIL', m, extra); };
const shot = (n) => { try { fs.writeFileSync(`evidence/${n}.png`, execSync('adb exec-out screencap -p', { maxBuffer: 3e7, timeout: 25000 })); if (process.env.SHOW) console.log(`IMG ${n} ` + execSync(`python3 thumb.py evidence/${n}.png`, { encoding: 'utf8' }).trim()); } catch (e) { console.log('no shot', n, e.message); } };
let ws, id = 0; const calls = new Map();
async function connect() {
  for (let t = 0; t < 40; t++) {
    try {
      const pid = sh(`adb shell pidof ${APP}`).trim().split(' ')[0];
      sh(`adb forward tcp:9333 localabstract:webview_devtools_remote_${pid}`);
      const l = await (await fetch('http://127.0.0.1:9333/json')).json(), p = l.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
      if (p) { ws?.close(); ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
        ws.onmessage = (m) => { const d = JSON.parse(m.data); calls.get(d.id)?.(d); calls.delete(d.id); }; return; }
    } catch { /* not up yet */ }
    await wait(1500);
  }
  throw new Error('no WebView');
}
const js = (expression) => new Promise((r) => { const n = ++id; calls.set(n, (d) => r(d.result?.result?.value ?? d.result?.exceptionDetails?.text)); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); setTimeout(() => { if (calls.delete(n)) r(undefined); }, 8000); });
const until = async (expr, s = 30) => { const end = Date.now() + s * 1000; while (Date.now() < end) { if (await js(expr) === true) return true; await wait(1000); } return false; };
const go = async (p) => { await js(`location.href="/${p}"; 1`); await wait(3500); await connect(); await until('document.readyState==="complete"'); await wait(2500); };
const front = () => { const w = sh('adb shell dumpsys activity activities'); return (w.match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[^\n]*/) || [''])[0].includes(APP); };

await connect();
ok(await until('document.body && document.body.innerText.length > 80', 40), 'opens with content', await js('location.href'));
console.log('WebView', await js('navigator.userAgent.match(/Chrome\\/[0-9.]+/)[0]'));
ok(await js('location.origin') === 'https://localhost', 'the app runs its own copy');
shot('1-abertura');
const edge = await js(`(() => { const b = document.querySelector('header, .topbar, [class*=bar]'); const r = b?.getBoundingClientRect(); return JSON.stringify({ top: r && Math.round(r.top), inner: innerHeight, vv: visualViewport.height, wide: document.documentElement.scrollWidth - innerWidth, pad: getComputedStyle(document.documentElement).paddingTop }); })()`);
console.log('edges', edge);
ok(JSON.parse(edge || '{}').wide <= 0, 'nothing wider than the screen');
if (process.env.PART !== 'counter') {
for (const [p, n] of [['decks/index.html', '2-decks'], ['precos/index.html', '3-precos'], ['colecao/index.html', '5-colecao'], ['eventos/index.html', '6-eventos'], ['privacidade/index.html', '7-privacidade']]) {
  await go(p); const t = await js('document.body.innerText.trim().length'); ok(t > 60, `${p} has content`, String(t)); ok((await js('document.documentElement.scrollWidth - innerWidth')) <= 0, `${p} fits the width`); shot(n);
}
await go('feed/index.html');
ok((await js("INKWELL_PUBLIC_URL ? INKWELL_PUBLIC_URL('../perfil/index.html?u=x') : ''")) === 'https://inkwell.com.br/perfil/?u=x', 'a link to share points at inkwell.com.br');
// a deck list, Coconut included
await go('decks/index.html');
ok(await until(`!!document.querySelector('[data-pf="coconut"]') || !!document.querySelector('[data-testid="public-text"]')`, 15), 'decks: list tester is there');
// an Inkwell link while the app is open
sh(`adb shell am start -a android.intent.action.VIEW -d "https://inkwell.com.br/precos/" ${APP}`); await wait(5000); await connect();
ok(/\/precos\/index\.html/.test(await js('location.href') || ''), 'an Inkwell link opens its page in the app', await js('location.href'));
// back: a window on top closes first, then the previous page, then the app goes to the background
await js(`const d = document.createElement('dialog'); d.id = 'probe'; d.textContent = 'x'; document.body.append(d); d.showModal(); 1`);
const at = await js('location.pathname'); sh('adb shell input keyevent 4'); await wait(1500);
ok(await js(`!document.getElementById('probe').open && location.pathname === ${JSON.stringify(at)}`), 'back closes the open window and stays on the page');
sh('adb shell input keyevent 4'); await wait(3500); await connect();
ok(await js('location.pathname') !== at, 'back returns to the previous page', await js('location.pathname'));
// camera: the page may ask, and gets a picture once allowed
sh(`adb shell pm grant ${APP} android.permission.CAMERA`);
const cam = await js(`navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } }).then((s) => { const v = s.getVideoTracks()[0], c = v.getSettings(); v.stop(); return 'video ' + c.width + 'x' + c.height; }, (e) => 'error ' + e.name)`);
ok(/^video/.test(cam || ''), 'the camera opens', cam);
// without a connection it still opens
sh('adb shell svc wifi disable'); sh('adb shell svc data disable'); await wait(2500); sh(`adb shell am force-stop ${APP}`); sh(`adb shell am start -W -n ${APP}/.MainActivity`); await wait(8000); await connect();
ok(await until('document.body && document.body.innerText.length > 80', 25), 'opens without a connection'); shot('8-sem-rede');
sh('adb shell svc wifi enable'); sh('adb shell svc data enable');
for (let i = 0; i < 12 && front(); i++) { sh('adb shell input keyevent 4'); await wait(1200); }
ok(!front(), 'back leaves the app at the end'); ok(!!sh(`adb shell pidof ${APP} || true`).trim(), 'and the app is still alive');
} else {
  await go('counter/index.html'); ok(await js('!!document.querySelector("canvas.magic")') === true, 'the counter opens'); shot('9-contador');
  { // the counter draws all the time: is it alive, and how fast?
    const fps = await js('new Promise((r) => { let n = 0; const t0 = performance.now(); (function k() { n++; performance.now() - t0 < 3000 ? requestAnimationFrame(k) : r(Math.round(n / 3)); })(); })');
    console.log('counter: frames per second', fps);
    try { console.log(sh('adb shell top -b -n 1 -m 6 | tail -8')); console.log(sh('adb logcat -d | grep -iE "ANR in|not responding|Capacitor/Console|chromium" | tail -25')); } catch { /* */ }
  }
  await wait(20000); ok(await js('1+1') === 2, 'the counter still answers after 20 seconds'); shot('9-contador-depois');
}
const bad = res.filter(([c]) => !c); console.log(`${res.length - bad.length}/${res.length} checks passed`);
fs.writeFileSync('evidence/result.txt', res.map(([c, m]) => `${c ? 'ok' : 'FAIL'} ${m}`).join('\n'));
process.exit(bad.length ? 1 : 0);
