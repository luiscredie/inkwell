#!/usr/bin/env python3
"""Build the new site's pages from the sources in src/site.

    python tools/build_site_pages.py            rebuild every page
    python tools/build_site_pages.py --check    fail if a published page differs from its sources
                                                (the embedded card index is left out of the comparison, so a
                                                catalog update alone never fails the check)

Each page template (src/site/<dir>/<dir>.template.html) holds the page's markup, styles and code.
Three markers are filled in at build time, so shared code lives in one place:
  /*@CLOUD_JS@*/    src/site/cloud.js   sign-in and REST calls (one session for the whole site)
  /*@SHELL_JS@*/    src/site/shell.js   top bar, tab bar, account menu, sign-in sheet
  /*@NATIVE_JS@*/   src/site/native.js  Inkwell Mobile only: the phone's own features (opens shell.js; also in the counter)
  /*@DECKVIEW_JS@*/ src/site/deckview.js  a deck as cards (Decks > Visão geral, a shared deck on Perfil)
  /*@PICKER_JS@*/   src/site/cardpicker.js   showcase card picker (search, filters, finish, zoom)
  /*@AIPROMPT_JS@*/ src/site/aiprompt.js     Jogos: a game as a prompt for the player's own AI
  /*@COLLIMPORT_JS@*/ src/site/collimport.js Coleção: import a collection exported by another app
  /*@PAGESCAN_JS@*/ src/site/pagescan.js Coleção: Escanear página (Scanner 2.0) geometry and pocket rules
  /*@SCANENGINE_JS@*/ src/site/scanengine.js Coleção: card-recognition engine (page and Worker)
  /*@STILLCAPTURE_JS@*/ src/site/stillcapture.js Coleção: Escanear página with a real photo (lines it up with the video frame)
  /*@NATIVESCAN_JS@*/ src/site/nativescan.js Coleção, iPhone app only: the native scanner, off by default
  /*@CARDLANG_JS@*/ src/site/cardlang.js     Coleção: the printing language of each copy (supabase/card_langs.sql)
  /*@CARD_INDEX@*/  compact card index from site/data/cards.json (re-run after a catalog update)
  /*@APP_STATIC:name@*/  a pure static method copied verbatim from the Inkwell app (legacy/site/index.html — the retired app, kept as source, not published), so both give the same answer
The Decks page has its own builder (tools/build_site_decks.py), which this script also runs.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src" / "site"
SITE = ROOT / "site"
SKIP_TYPES = {"Non-Playable Insert", "Quest Component"}
NOT_PLAYED = SKIP_TYPES | {"Counter"}   # a marker (Ink Drop) is in Coleção and Trocas, never in a game log

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_site_decks  # noqa: E402
import site_security  # noqa: E402
import site_html  # noqa: E402


def site_index(catalog: dict) -> dict:
    """Coleção and Trocas: [id, name, cost, type, ink, rarity, set, number, image] + set names."""
    cards = [[c["card_id"], c.get("name_en"), c.get("ink_cost"), c.get("card_type"), c.get("ink_color"),
              c.get("rarity"), c.get("set_code"), c.get("card_number"), c.get("image_file")]
             for c in catalog.get("cards", []) if c.get("card_type") not in SKIP_TYPES and c.get("card_id")]
    sets = [{"code": s.get("code"), "name_en": s.get("name_en"), "name_pt": s.get("name_pt")} for s in catalog.get("sets", []) if isinstance(s, dict)]
    return {"generated_at": catalog.get("generated_at"), "sets": sets, "cards": cards}


def profile_index(catalog: dict) -> dict:
    """Perfil: site_index plus [inkable, song] (a shared deck shows its numbers, src/site/deckview.js)."""
    idx = site_index(catalog)
    extra = {c["card_id"]: [1 if c.get("inkable") else 0, 1 if build_site_decks.song(c) else 0] for c in catalog.get("cards", []) if c.get("card_id")}
    idx["cards"] = [row + extra[row[0]] for row in idx["cards"]]
    return idx


def coach_index(catalog: dict) -> dict:
    """Jogos (Coach Review): [id, name, cost, type, ink, lore, inkable, rarity], sorted by id."""
    rows = sorted(([c["card_id"], c["name_en"], c.get("ink_cost"), c.get("card_type"), c.get("ink_color"), c.get("lore"), c.get("inkable"), c.get("rarity")]
                   for c in catalog["cards"] if c.get("card_type") not in NOT_PLAYED and c.get("name_en")), key=lambda r: r[0])
    return {"generated_at": catalog.get("generated_at"), "cards": rows}


def lote_index(catalog: dict) -> dict:
    """Escanear lote (beta): [id, name, rarity, type] for every card (names for the stacks, search to correct them)."""
    return {"cards": [[c["card_id"], c.get("name_en") or c["card_id"], c.get("rarity"), c.get("card_type")] for c in catalog["cards"]]}


PAGES = {   # site dir -> card index it embeds
    "feed": site_index,   # the public home shows example profiles with card art
    "colecao": site_index,
    "trades": site_index,
    "coach": coach_index,
    "precos": site_index,
    "perfil": profile_index,   # My Inkwell: profile editor and public profile
    "admin": None,
    "comunidades": site_index,
    "comecar": site_index,       # Começar meu Inkwell: guest profile editor (behind INKWELL_FLAGS.guestProfile)   # communities: stores, cities, interests
    "entrar": None,              # the sign-in e-mail link lands here and waits for a click (mail scanners)
    "privacidade": None,         # terms and privacy          # members, reports, example accounts (admins only)
    "amigos": site_index,   # Amigos: friends, their avatars (card art), what they share with me
    "eventos": None,   # Play Hub events near me + my community tables (rph-events edge function)
    "counter": None,   # the Lore Counter (offline app); its sw.js and manifest are plain files next to it
    "lote": lote_index,   # Escanear lote (beta): many copies of several cards in one photo; a preview, nothing is saved
    "meta": None,
    "loja": site_index,   # Estoque da loja: a partner store uploads its stock (supabase/partner_stock.sql); matches names, sets, numbers
    "sampler": None,   # Músicas: Song cards of my decks with the official YouTube player (sampler.js, sampler.css next to it)      # Meta Scout: Most Played Cards from authorized tournament data (site/data/meta-scout/), or "unavailable"
}

# Meta Scout modules the pages load as they are (pure JavaScript): the same files the Node tests and the publisher
# use, copied to site/meta-scout/, so the site never re-implements the contracts (docs/meta-scout-contrato.md)
SHARED_MODULES = ["contract.mjs", "deck-fit.mjs", "artifact.mjs"]


def shared_modules(check: bool) -> list[str]:
    stale = []
    for name in SHARED_MODULES:
        src, out = ROOT / "tools" / "meta-scout" / name, SITE / "meta-scout" / name
        text = src.read_text(encoding="utf-8")
        if check:
            if not out.exists() or out.read_text(encoding="utf-8") != text:
                stale.append(str(out.relative_to(ROOT)))
        else:
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(text, encoding="utf-8")
            print(out.relative_to(ROOT))
    return stale


def without_index(html: str) -> str:
    return "\n".join("const CARD_INDEX = …" if line.startswith("const CARD_INDEX = ") else line for line in html.split("\n"))


def app_static(name: str) -> str:
    """`static name(...) { ... }` from the Inkwell app, returned as `function name(...) { ... }`."""
    app = (ROOT / "legacy" / "site" / "index.html").read_text(encoding="utf-8")
    start = app.index(f"static {name}(")
    depth, j = 0, app.index("{", start)
    for j in range(j, len(app)):
        if app[j] == "{":
            depth += 1
        elif app[j] == "}":
            depth -= 1
            if depth == 0:
                break
    return "function " + app[start + len("static "):j + 1]


def render(name: str, catalog: dict) -> str:
    html = (SRC / name / f"{name}.template.html").read_text(encoding="utf-8")
    html = site_security.add_head(html, name)
    html = re.sub(r"/\*@APP_STATIC:(\w+)@\*/", lambda m: app_static(m.group(1)), html)
    html = html.replace("/*@CLOUD_JS@*/", (SRC / "cloud.js").read_text(encoding="utf-8"))
    html = html.replace("/*@SHELL_JS@*/", (SRC / "shell.js").read_text(encoding="utf-8"))
    html = html.replace("/*@NATIVE_JS@*/", (SRC / "native.js").read_text(encoding="utf-8"))   # after the shell: it opens with this marker
    html = html.replace("/*@PICKER_JS@*/", (SRC / "cardpicker.js").read_text(encoding="utf-8"))
    html = html.replace("/*@AIPROMPT_JS@*/", (SRC / "aiprompt.js").read_text(encoding="utf-8"))
    html = html.replace("/*@COLLIMPORT_JS@*/", (SRC / "collimport.js").read_text(encoding="utf-8"))
    html = html.replace("/*@PAGESCAN_JS@*/", (SRC / "pagescan.js").read_text(encoding="utf-8"))
    html = html.replace("/*@SCANENGINE_JS@*/", (SRC / "scanengine.js").read_text(encoding="utf-8"))
    html = html.replace("/*@STILLCAPTURE_JS@*/", (SRC / "stillcapture.js").read_text(encoding="utf-8"))
    html = html.replace("/*@NATIVESCAN_JS@*/", (SRC / "nativescan.js").read_text(encoding="utf-8"))
    html = html.replace("/*@CARDLANG_JS@*/", (SRC / "cardlang.js").read_text(encoding="utf-8"))
    html = html.replace("/*@DECKVIEW_JS@*/", (SRC / "deckview.js").read_text(encoding="utf-8"))
    html = html.replace("/*@HANDLAB_JS@*/", (SRC / "handlab.js").read_text(encoding="utf-8"))
    html = html.replace("/*@OPENING_JS@*/", (SRC / "openingreview.js").read_text(encoding="utf-8"))
    html = html.replace("/*@THREAT_JS@*/", (SRC / "threatreview.js").read_text(encoding="utf-8"))
    html = html.replace("/*@BATCHSCAN_JS@*/", (SRC / "batchscan.js").read_text(encoding="utf-8"))
    html = html.replace('version: "dev"', 'version: "beta"')   # Escanear lote: the footer says "Versão beta" on the site
    if PAGES[name]:
        html = html.replace("/*@CARD_INDEX@*/", json.dumps(PAGES[name](catalog), ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/"))
    for marker in ("/*@CLOUD_JS@*/", "/*@SHELL_JS@*/", "/*@NATIVE_JS@*/", "/*@PICKER_JS@*/", "/*@AIPROMPT_JS@*/", "/*@COLLIMPORT_JS@*/", "/*@PAGESCAN_JS@*/", "/*@SCANENGINE_JS@*/", "/*@STILLCAPTURE_JS@*/", "/*@NATIVESCAN_JS@*/", "/*@CARDLANG_JS@*/", "/*@DECKVIEW_JS@*/", "/*@HANDLAB_JS@*/", "/*@OPENING_JS@*/", "/*@THREAT_JS@*/", "/*@BATCHSCAN_JS@*/", "/*@CARD_INDEX@*/"):
        if marker in html:
            raise SystemExit(f"{name}: marker {marker} left unfilled")
    return site_html.hide_img_from_preloader(html)


# The simulator's rules engine (legacy/site/sim/game.js, bundled from its TypeScript sources), without its page code,
# for Jogos › revisão do jogo › ameaças de vitória (src/site/threatreview.js): the same rules, never a second copy.
ENGINE_SRC = ROOT / "legacy" / "site" / "sim" / "game.js"
ENGINE_OUT = SITE / "coach" / "rules-engine.js"
ENGINE_EXPORTS = ["Game", "newCardInstance", "newPlayerState", "legalActions", "applyAction", "loadInkwellCatalog",
                  "applyImplementations", "loreOf", "strengthOf", "willpowerOf", "canQuest", "isRestricted", "hasKeyword",
                  "keywordsOf", "otherPlayer", "IllegalActionError"]


def rules_engine() -> str:
    text = ENGINE_SRC.read_text(encoding="utf-8")
    cut = text.index("\n// web/inkwell.ts")   # page code from here on: DOM, the simulator's screens
    # Coach card lots (src/site/rules/*.js): more cards in the same ability language, added to the same registry
    lots = "".join(f"\n// {p.relative_to(ROOT).as_posix()}\n" + p.read_text(encoding="utf-8") for p in sorted((SRC / "rules").glob("*.js")))
    return ("// Generated by tools/build_site_pages.py from legacy/site/sim/game.js (engine and card implementations only).\n"
            "// Do not edit: change the simulator's sources and rebuild.\n"
            "(function (root) {\n\"use strict\";\n" + text[:cut] + "\n" + lots +
            "root.INKWELL_RULES = { " + ", ".join(ENGINE_EXPORTS) + " };\n"
            "})(typeof window !== \"undefined\" ? window : globalThis);\n")


def engine_module(check: bool) -> list[str]:
    text = rules_engine()
    if check:
        return [] if ENGINE_OUT.exists() and ENGINE_OUT.read_text(encoding="utf-8") == text else [str(ENGINE_OUT.relative_to(ROOT))]
    ENGINE_OUT.write_text(text, encoding="utf-8")
    print(ENGINE_OUT.relative_to(ROOT))
    return []


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="compare instead of writing")
    a = ap.parse_args()
    catalog = json.loads((SITE / "data" / "cards.json").read_text(encoding="utf-8-sig"))
    stale = []
    for name in PAGES:
        out = SITE / name / "index.html"
        html = render(name, catalog)
        if a.check:
            if not out.exists() or without_index(out.read_text(encoding="utf-8")) != without_index(html):
                stale.append(str(out.relative_to(ROOT)))
        else:
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(html, encoding="utf-8")
            print(out.relative_to(ROOT))
    stale += shared_modules(a.check)
    stale += engine_module(a.check)
    if a.check:
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            built = build_site_decks.build(Path(tmp) / "decks.html")
            if without_index(built.read_text(encoding="utf-8")) != without_index((SITE / "decks" / "index.html").read_text(encoding="utf-8")):
                stale.append("site/decks/index.html")
            text = build_site_decks.write_card_text(catalog, Path(tmp) / "card-text.json").read_text(encoding="utf-8")
            have = SITE / "data" / "card-text.json"
            if not have.exists() or have.read_text(encoding="utf-8") != text:
                stale.append("site/data/card-text.json")
        if stale:
            print("Out of date (run python tools/build_site_pages.py):\n  " + "\n  ".join(stale))
            return 1
        print(f"{len(PAGES) + 1} pages match their sources")
        return 0
    print(build_site_decks.build().relative_to(ROOT))
    print(build_site_decks.write_card_text(catalog).relative_to(ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
