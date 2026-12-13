// Offline runtime probe: imports the exact engine bundle, checks its API and card data.
// No network requests, game simulation or installation.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [engineFile, ...deckFiles] = process.argv.slice(2);
const result = { schema: 1, engine_imported: false, api_valid: false,
  cards_valid: false, deck_files: [], errors: [], source: "local_runtime_probe" };
const fail = (code, message) => result.errors.push({ code, message: String(message).slice(0, 500) });
try {
  if (!engineFile) throw new Error("engine path is required");
  const engine = await import(pathToFileURL(resolve(engineFile)).href);
  result.engine_imported = true;
  const required = ["parseDeckList", "validateDeck", "getCard", "playGameAsync", "createBot"];
  const missing = required.filter(name => typeof engine[name] !== "function");
  if (missing.length) {
    fail("missing_api", missing.join(", "));
  } else {
    result.api_valid = true;
    const names = ["Ursula - Deceiver", "Mushu - Stealthy Dragon",
      "White Rabbit - Late Again", "Elinor - Renowned Diplomat"];
    const samples = names.map(name => {
      try {
        const card = engine.getCard(name);
        return { name, found: !!card && typeof card === "object" };
      } catch (error) {
        return { name, found: false, error: String(error.message).slice(0, 200) };
      }
    });
    result.card_samples = samples;
    const parsed = engine.parseDeckList("4 Ursula - Deceiver\n4 Mushu - Stealthy Dragon");
    result.parser_valid = Array.isArray(parsed?.cards) && parsed.cards.length === 2 &&
      Array.isArray(parsed.problems) && parsed.problems.length === 0;
    result.cards_valid = samples.every(item => item.found) && result.parser_valid;
    if (!result.cards_valid) fail("card_catalog", "sample cards missing or deck parser rejected sample");
    for (const file of deckFiles) {
      const item = { path: file, parsed: false, valid: false };
      try {
        const parsedDeck = engine.parseDeckList(readFileSync(file, "utf8"));
        item.parsed = Array.isArray(parsedDeck?.cards) &&
          Array.isArray(parsedDeck?.problems) && parsedDeck.problems.length === 0;
        if (item.parsed) {
          const cards = parsedDeck.cards.flatMap(row =>
            Array(row.count).fill(engine.getCard(row.fullName)));
          const verdict = engine.validateDeck(cards);
          item.valid = verdict?.valid === true;
          if (!item.valid) item.errors = (verdict?.errors ?? []).slice(0, 8);
        } else item.errors = parsedDeck?.problems?.slice(0, 8) ?? ["parser failure"];
      } catch (error) {
        item.errors = [String(error.message).slice(0, 300)];
      }
      result.deck_files.push(item);
    }
  }
} catch (error) {
  fail("engine_import", error.message);
}
result.ready = result.engine_imported && result.api_valid && result.cards_valid &&
  result.deck_files.every(item => item.valid);
process.stdout.write(JSON.stringify(result) + "\n");
if (!result.ready) process.exitCode = 2;
