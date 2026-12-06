// Regressions for Song Sampler on desktop and iPhone WebKit.
// A fake YT iframe boundary asserts that ONE user click sends the start command.
// Actual YouTube autoplay permission cannot be asserted by a mock player.
import { test, expect } from "@playwright/test";

const ROOT = new URL("./", process.env.INKWELL_URL || "http://localhost:8080/index.html").href;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.YT = {
      PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, UNSTARTED: -1 },
      Player: class FakeYouTubePlayer {
        constructor(id, config) {
          this.config = config;
          this.calls = [];
          this.currentTime = 0;
          this.playing = false;
          this.iframe = document.createElement("iframe");
          window.__samplerYT = this;
          setTimeout(() => config.events.onReady({ target: this }), 0);
        }
        getIframe() { return this.iframe; }
        getCurrentTime() { return this.currentTime; }
        getPlayerState() { return this.playing ? 1 : 2; }
        unMute() { this.calls.push({ op: "unMute" }); }
        setVolume(value) { this.calls.push({ op: "setVolume", value }); }
        loadVideoById(options) {
          this.calls.push({ op: "load", ...options });
          this.currentTime = options.startSeconds;
          this.playing = true;
          this.config.events.onStateChange({ data: window.YT.PlayerState.PLAYING });
        }
        seekTo(value) { this.calls.push({ op: "seek", value }); this.currentTime = value; }
        playVideo() {
          this.calls.push({ op: "play" }); this.playing = true;
          this.config.events.onStateChange({ data: window.YT.PlayerState.PLAYING });
        }
        pauseVideo() {
          this.calls.push({ op: "pause" }); this.playing = false;
          this.config.events.onStateChange({ data: window.YT.PlayerState.PAUSED });
        }
        stopVideo() { this.pauseVideo(); }
      }
    };
  });
  await page.route("**/fonts.googleapis.com/**", route => route.abort());
  await page.route("**/fonts.gstatic.com/**", route => route.abort());
});

test("one click on card starts the full mapped excerpt, not 3 seconds", async ({ page, isMobile }) => {
  test.skip(isMobile, "iPhone usa botão nativo do iframe, não a API externa");
  const errors = []; page.on("pageerror", err => errors.push(String(err)));
  await page.goto(ROOT + "sampler/");
  const cover = page.locator(".song-cover[data-song='circle of life']");
  await expect(cover).toBeEnabled();
  await cover.click();
  const result = await page.evaluate(() => ({
    calls: window.__samplerYT.calls.filter(c => c.op === "load"),
    allCalls: window.__samplerYT.calls.map(c => c.op),
    duration: Number(document.querySelector("#duration").value),
    alertHidden: document.querySelector("#playerAlert").hidden
  }));
  expect(result.calls).toHaveLength(1);
  expect(result.allCalls).toEqual(["load"]); // no preliminary pause/unmute/setVolume command
  expect(result.calls[0].videoId).toBe("GibiNy4d4gc");
  expect(result.calls[0].startSeconds).toBe(187.2);
  expect(result.calls[0].endSeconds).toBeCloseTo(193.3, 2);
  expect(result.duration).toBeCloseTo(6.1, 2);
  expect(result.alertHidden).toBe(true);
  expect(errors).toEqual([]);
});

test("longer excerpts are restored while old saved 3-second settings are ignored", async ({ page, isMobile }) => {
  test.skip(isMobile, "iPhone usa botão nativo do iframe, não a API externa");
  await page.addInitScript(() => {
    localStorage.setItem("inkwell-song-sampler-cues-v1",
      JSON.stringify({ "let it go": { start: 65.2, duration: 3 } }));
  });
  await page.goto(ROOT + "sampler/");
  const button = page.locator(".song-button[data-song='let it go']");
  await expect(button).toBeEnabled();
  await button.click();
  const result = await page.evaluate(() => ({
    calls: window.__samplerYT.calls.filter(c => c.op === "load"),
    duration: Number(document.querySelector("#duration").value)
  }));
  expect(result.calls).toHaveLength(1);
  expect(result.calls[0].startSeconds).toBe(65.2);
  expect(result.calls[0].endSeconds).toBeCloseTo(75.5, 2);
  expect(result.duration).toBeCloseTo(10.3, 2);
});

test("autoplay rejection shows honest YouTube hint and second tap retries, not stops", async ({ page, isMobile }) => {
  test.skip(isMobile, "iPhone usa botão nativo do iframe, não a API externa");
  await page.goto(ROOT + "sampler/");
  const button = page.locator(".song-button[data-song='be prepared']");
  await expect(button).toBeEnabled();
  await button.click();
  await page.evaluate(() => window.__samplerYT.config.events.onAutoplayBlocked());
  await expect(page.locator("#playerAlert")).toBeVisible();
  await expect(page.locator("#playerAlert")).toContainText("YouTube bloqueou");
  await button.click();
  const calls = await page.evaluate(() => window.__samplerYT.calls.map(c => c.op));
  expect(calls).toContain("seek");
  expect(calls).toContain("play");
});

test("no automatic stop while YouTube is buffering; timer only after PLAYING", async ({ page, isMobile }) => {
  test.skip(isMobile, "iPhone usa botão nativo do iframe, não a API externa");
  await page.goto(ROOT + "sampler/");
  const button = page.locator(".song-button[data-song='be prepared']");
  await expect(button).toBeEnabled();
  await button.click();
  await page.evaluate(() => {
    window.__samplerYT.config.events.onStateChange({ data: window.YT.PlayerState.BUFFERING });
  });
  // A 4-second excerpt should not be consumed by buffering.
  await page.waitForTimeout(4900);
  const result = await page.evaluate(() => ({
    paused: window.__samplerYT.calls.some(c => c.op === "pause" && c.afterStart),
    title: document.querySelector("#nowTitle").textContent,
    pressed: document.querySelector(".song-button[data-song='be prepared']").getAttribute("aria-pressed")
  }));
  expect(result.title).toBe("Be Prepared");
  expect(result.pressed).toBe("true");
});


test("iPhone: deck preloads three official players and does not scroll automatically", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Player nativo exclusivo de touch");
  await page.addInitScript(() => {
    localStorage.setItem("inkwell-counter-auth", JSON.stringify({
      access_token: "fixture", expires_at: Math.floor(Date.now() / 1000) + 3600
    }));
  });
  await page.route("**/*.supabase.co/**", route => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify([{
      profile: "principal", decks: [{
        id: "deck-native", name: "Meu deck Song",
        cards: { "LOR9-26": 4, "LOR1-128": 4, "LOR1-163": 4, "LOR1-195": 4 }
      }]
    }])
  }));
  await page.route("https://www.youtube-nocookie.com/embed/**", route => route.fulfill({
    status: 200, contentType: "text/html",
    body: '<html><body style="background:#000"><button id="play" onclick="this.textContent=\'Reproduzindo\'">▶</button></body></html>'
  }));
  const requests = [];
  page.on("request", req => { if (req.url().includes("iframe_api")) requests.push(req.url()); });
  await page.goto(ROOT + "sampler/?deck=deck-native");
  const frames = page.locator(".native-song .native-video iframe");
  await expect(frames).toHaveCount(4);
  expect(await frames.evaluateAll(nodes => nodes.map(x => x.loading))).toEqual(["eager","eager","eager","lazy"]);
  const urls = await frames.evaluateAll(nodes => nodes.map(x => x.src));
  expect(urls.every(u => u.includes("youtube-nocookie.com/embed/") && u.includes("playsinline=1"))).toBe(true);
  expect(urls.some(u => /start=187&end=194/.test(u))).toBe(true);
  await expect(page.locator("#playerSection")).toBeHidden();
  await expect(page.locator("#moreSongs")).toBeHidden();
  await page.evaluate(() => {
    window.__manualScrollRequests = 0;
    Element.prototype.scrollIntoView = function () { window.__manualScrollRequests++; };
  });
  await frames.first().scrollIntoViewIfNeeded();
  await page.frameLocator(".native-video iframe").first().locator("#play").click();
  await expect(page.frameLocator(".native-video iframe").first().locator("#play")).toHaveText("Reproduzindo");
  expect(await page.evaluate(() => window.__manualScrollRequests)).toBe(0);
  expect(requests).toEqual([]);
});

test("iPhone: catalogue limits embeds; Show More preserves loaded players", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Player nativo exclusivo de touch");
  await page.route("https://www.youtube-nocookie.com/embed/**", route => route.fulfill({
    status: 200, contentType: "text/html", body: "<html><body>Player</body></html>"
  }));
  await page.goto(ROOT + "sampler/");
  const frames = page.locator(".native-song .native-video iframe");
  await expect(frames).toHaveCount(8);
  expect((await frames.evaluateAll(nodes => nodes.map(x => x.loading))).every(x => x === "lazy")).toBe(true);
  await expect(page.locator("#moreSongs")).toBeVisible();
  await page.evaluate(() => { window.__firstSamplerFrame = document.querySelector(".native-video iframe"); });
  await page.locator("#moreSongs").click();
  await expect(frames).toHaveCount(16);
  expect(await page.evaluate(() => window.__firstSamplerFrame === document.querySelector(".native-video iframe"))).toBe(true);
});

test("iPhone: songs appear while Supabase account data is pending", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Carregamento progressivo prioritário no iPhone");
  await page.addInitScript(() => {
    localStorage.setItem("inkwell-counter-auth", JSON.stringify({
      access_token: "fixture", expires_at: Math.floor(Date.now() / 1000) + 3600
    }));
  });
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route("**/*.supabase.co/**", async route => {
    await hold;
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" }).catch(() => {});
  });
  try {
    await page.goto(ROOT + "sampler/");
    await expect(page.locator(".native-video iframe").first()).toBeAttached();
    await expect(page.locator("#status")).toContainText("Prévia:");
  } finally {
    release();
  }
});


test("iPhone: deck handoff displays preloaded Song videos before the account query responds", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Fluxo mobile do deck");
  await page.addInitScript(() => {
    localStorage.setItem("inkwell-counter-auth", JSON.stringify({
      access_token: "fixture", expires_at: Math.floor(Date.now() / 1000) + 3600
    }));
    sessionStorage.setItem("inkwell-sampler-deck-handoff-v1", JSON.stringify({
      id: "deck-handoff", name: "Deck rápido", at: Date.now(),
      cards: { "LOR9-26": 4, "LOR1-163": 4, "LOR1-128": 4 }
    }));
  });
  await page.route("https://www.youtube-nocookie.com/embed/**", route => route.fulfill({
    status: 200, contentType: "text/html", body: "<html><body>Player</body></html>"
  }));
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route("**/*.supabase.co/**", async route => {
    await hold;
    await route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify([{ profile: "principal", decks: [{
        id: "deck-handoff", name: "Deck rápido",
        cards: { "LOR9-26": 4, "LOR1-163": 4, "LOR1-128": 4 }
      }] }])
    }).catch(() => {});
  });
  try {
    await page.goto(ROOT + "sampler/?deck=deck-handoff");
    const frames = page.locator(".native-song .native-video iframe");
    await expect(frames).toHaveCount(3);
    expect(await frames.evaluateAll(nodes => nodes.map(x => x.loading))).toEqual(["eager", "eager", "eager"]);
    await page.evaluate(() => { window.__firstHandoff = document.querySelector(".native-video iframe"); });
    release();
    await expect(page.locator("#status")).toContainText("pré-carregadas");
    expect(await page.evaluate(() => window.__firstHandoff === document.querySelector(".native-video iframe"))).toBe(true);
  } finally {
    release();
  }
});
