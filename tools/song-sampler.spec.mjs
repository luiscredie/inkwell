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

test("one click on card starts the full mapped excerpt, not 3 seconds", async ({ page }) => {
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

test("longer excerpts are restored while old saved 3-second settings are ignored", async ({ page }) => {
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

test("autoplay rejection shows honest YouTube hint and second tap retries, not stops", async ({ page }) => {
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

test("no automatic stop while YouTube is buffering; timer only after PLAYING", async ({ page }) => {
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
