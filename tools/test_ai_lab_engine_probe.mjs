import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const probe = resolve("tools/ai_lab_engine_probe.mjs");
test("rejects missing engine with structured error", () => {
  const run = spawnSync(process.execPath, [probe, "/missing/engine.mjs"], { encoding: "utf8" });
  assert.equal(run.status, 2);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ready, false);
  assert.equal(report.engine_imported, false);
});
test("accepts a compatible offline engine and catalog fixture", () => {
  const dir = mkdtempSync(join(tmpdir(), "ai-lab-probe-"));
  try {
    const engine = join(dir, "engine.mjs");
    writeFileSync(engine, `
export function getCard(name) { return { fullName: name }; }
export function parseDeckList(text) {
 const cards = text.split("\\n").filter(Boolean).map(line => {
   const match = /^(\\d+) (.+)$/.exec(line);
   return { count: Number(match[1]), fullName: match[2] };
 });
 return { cards, problems: [] };
}
export function validateDeck() { return { valid: true }; }
export function playGameAsync() {}
export function createBot() {}
`);
    const deck = join(dir, "deck.txt");
    writeFileSync(deck, "4 Ursula - Deceiver\n4 Mushu - Stealthy Dragon");
    const run = spawnSync(process.execPath, [probe, engine, deck], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const report = JSON.parse(run.stdout);
    assert.equal(report.ready, true);
    assert.equal(report.deck_files[0].valid, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
