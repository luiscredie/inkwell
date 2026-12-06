import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  // the page itself never opens another window to play (the site shell's own links are not the player)
  assert.doesNotMatch(read("src/site/sampler/sampler.template.html"), /target="_blank"/);
  assert.doesNotMatch(js, /_blank|window\.open/);
  assert.match(html, /frame-src [^;]*https:\/\/www\.youtube\.com/);
  assert.match(html, /script-src [^;]*https:\/\/www\.youtube\.com/);
  assert.match(html, /id="yt"/);
  assert.match(html, /id="stop"/);
  assert.match(decks, /data-testid="decks-song-sampler"/);
  assert.match(decks, /data-testid="deck-song-sampler"/);
  assert.doesNotMatch(js, /youtube-dl|yt-dlp|youtube\.com\/watch\?v=.*download/);
  const audio = json("site/sampler/audio-manifest.json");
  assert.equal(audio.schema_version, 1);
  assert.equal(audio.enabled, true);
  assert.deepEqual(audio.blocked, []);
  const clips = audio.clips || {};
  for (const [key, clip] of Object.entries(clips)) {
    assert.ok(clip.seconds >= 2 && clip.seconds <= 6, "Trecho hospedado fora do limite de 2 a 6 s");
    assert.match(clip.file, /^audio\/[a-z0-9-]+\.mp3$/);
    assert.ok(readFileSync(new URL("../site/sampler/" + clip.file, import.meta.url)).length > 1000, "Missing/empty MP3: " + key);
  }
  assert.match(js, /blocked\.has\(norm\(c\.name\)\)/);
  assert.match(js, /audio-manifest\.json/);
  assert.match(js, /cache: "no-store"/);
  assert.match(js, /audio\//);
  assert.match(js, /new Audio\(\)/);
  assert.match(js, /Number\(entry.seconds\) >= 2/);
  assert.match(js, /Number\(entry.seconds\) <= 6\)/);
  assert.match(js, /v\?\.duration/);
  assert.match(js, /onAutoplayBlocked/);
  assert.match(js, /monitorExcerpt/);
  assert.match(js, /const nativeMode =/);
  assert.match(js, /frame\.loading = requestedDeck/);
  assert.match(js, /youtube-nocookie\.com\/embed\//);
  assert.match(js, /if \(!nativeMode\) loadApi\(\)/);
  assert.match(html, /id="moreSongs"/);
  assert.doesNotMatch(js, /\.scrollIntoView\?\.\(/);
});

test("sampler: built with the site shell and listed like Decks > Canções", () => {
  const html = read("site/sampler/index.html");
  const js = read("site/sampler/sampler.js");
  assert.match(html, /window\.INKWELL_SHELL = \{"page": "decks"\}/);
  assert.match(html, /class="page sampler-main"/);
  assert.match(html, /<h3 id="resultsTitle">Canções<\/h3>/);
  assert.match(html, /frame-src [^;"]*https:\/\/www\.youtube-nocookie\.com/);
  assert.equal((html.match(/http-equiv="Content-Security-Policy"/g) || []).length, 1);
  assert.match(js, /el\("div", "dl-row song-row"\)/);
  for (const c of json("site/sampler/song-cards.json").cards) assert.equal(typeof c.cost, "number", c.id + " sem custo");
  // other pages keep the site-wide policy without YouTube
  assert.doesNotMatch(read("site/precos/index.html"), /youtube/);
});
