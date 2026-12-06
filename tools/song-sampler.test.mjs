import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import vm from "node:vm";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const json = (p) => JSON.parse(read(p));
const name = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s*\([^)]*\)\s*$/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

test("sampler: catalogue reproduces only Song cards from the canonical data", () => {
  const canonical = json("site/data/cards.json").cards;
  const expected = canonical.filter(c => c.card_type === "Song" || String(c.classification || "").split(/[,\s]+/).includes("Song"));
  const actual = json("site/sampler/song-cards.json").cards;
  assert.equal(actual.length, expected.length);
  const map = new Map(expected.map(c => [c.card_id, c]));
  assert.equal(new Set(actual.map(c => c.id)).size, actual.length);
  for (const c of actual) {
    const source = map.get(c.id);
    assert.ok(source, "Unknown song ID: " + c.id);
    assert.equal(c.name, source.name_en);
    assert.equal(c.image, source.image_file);
  }
});
test("sampler: curated clips have real card matches and valid embedded video IDs", () => {
  const catalog = json("site/sampler/song-cards.json").cards;
  const sources = json("site/sampler/song-sources.json").sources;
  const available = new Set(catalog.map(c => name(c.name)));
  assert.ok(sources.length >= 6);
  for (const s of sources) {
    assert.ok(available.has(name(s.card)), "Unmatched card: " + s.card);
    assert.match(s.youtube_id, /^[a-zA-Z0-9_-]{11}$/);
    assert.ok(s.duration >= 1 && s.duration <= 120);
    assert.ok(s.start >= 0);
  }
});
test("sampler: JavaScript parses, player follows visible official embed, deck links exist", () => {
  const js = read("site/sampler/sampler.js");
  const html = read("site/sampler/index.html");
  const decks = read("site/decks/index.html");
  assert.doesNotThrow(() => new vm.Script(js));
  assert.match(js, /inkwell_profiles\?select=profile,updated_at,decks:data->decks/);
  assert.match(js, /card\.name/);
  assert.match(js, /youtube\.com\/iframe_api/);
  assert.match(js, /loadVideoById\(\{ videoId: v\.youtube_id, startSeconds: t\.start, endSeconds: t\.start \+ t\.duration \}\)/);
  assert.doesNotMatch(html, /target="_blank"/);
  assert.match(html, /frame-src https:\/\/www\.youtube\.com/);
  assert.match(html, /script-src [^;]*https:\/\/www\.youtube\.com/);
  assert.match(html, /id="yt"/);
  assert.match(html, /id="stop"/);
  assert.match(decks, /data-testid="decks-song-sampler"/);
  assert.match(decks, /data-testid="deck-song-sampler"/);
  assert.doesNotMatch(js, /youtube-dl|yt-dlp|googlevideo/);
  assert.match(html, /art\. 46, VIII/);
  assert.match(html, /mailto:inkwell\.lorcana@gmail\.com/);
});
test("sampler: own clips are short, local, credited and can be switched off", async () => {
  const m = json("site/sampler/song-clips.json");
  const sources = new Set(json("site/sampler/song-sources.json").sources.map(s => name(s.card)));
  assert.equal(typeof m.enabled, "boolean");
  assert.match(m.note, /Disney/);
  for (const [k, c] of Object.entries(m.clips)) {
    assert.ok(sources.has(k), "clip without a song source: " + k);
    assert.match(c.file, /^clips\/[a-z0-9-]+\.m4a$/);
    assert.ok(c.duration > 0 && c.duration <= 6, k + " longer than 6 s");
    assert.ok(statSync(new URL("../site/sampler/" + c.file, import.meta.url)).size < 80000, k + " too big");
  }
  const { fileKey, matchFiles, MAX_SECONDS } = await import("./song-clips.mjs");
  assert.equal(MAX_SECONDS, 6);
  assert.equal(fileKey("07 - How Far I'll Go (From \"Moana\").m4a"), "how far i ll go");
  const found = matchFiles([{ card: "A Pirate's Life", video: "x" }], ["/m/03 A Pirate's Life.mp3", "/m/other.mp3"]);
  assert.equal(found.get("a pirate s life"), "/m/03 A Pirate's Life.mp3");
  const js = read("site/sampler/sampler.js");
  assert.match(js, /if \(clipsResp\?\.enabled\)/);
  assert.match(js, /c\.duration <= 6/);
});
