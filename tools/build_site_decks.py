#!/usr/bin/env python3
"""Build site/decks/index.html (the Decks page of the new site).

Sources live in this repo, so the page can always be rebuilt:
  src/site/decks/decks.template.html   markup, styles and page code
  src/site/cloud.js                    sign-in + REST adapter shared by the site pages
  src/site/shell.js                    top bar / tab bar / account menu / sign-in sheet
  site/data/cards.json                 card catalog (a compact index is embedded)
  legacy/site/index.html               the retired Inkwell app (not published); its deck-portfolio optimizer is copied in

Run after a catalog update:  python tools/build_site_decks.py
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import site_security  # noqa: E402
import site_html  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src" / "site"
SITE = ROOT / "site"
SKIP_TYPES = {"Non-Playable Insert", "Quest Component", "Counter"}   # Counter: a marker (Ink Drop), collected but never in a deck
CLOUD = {"url": "https://sorefaetiaebmjploanp.supabase.co", "key": "sb_publishable_RkAWW-ENz70CXA6_QV7aHw_MpfD7Gn2"}


def song(card: dict) -> bool:
    return card.get("card_type") == "Song" or (card.get("card_type") == "Action" and "song" in str(card.get("classification") or "").lower())


def card_index(catalog: dict) -> dict:
    """[id, name, cost, type, ink, rarity, set, number, image, inkable, lore, song]"""
    cards = []
    for c in catalog.get("cards", []):
        if c.get("card_type") in SKIP_TYPES or not c.get("card_id"):
            continue
        cards.append([c["card_id"], c.get("name_en") or "", c.get("ink_cost"), c.get("card_type") or "", c.get("ink_color") or "",
                      c.get("rarity") or "", c.get("set_code") or "", str(c.get("card_number") or ""), c.get("image_file") or "",
                      1 if c.get("inkable") else 0, c.get("lore") or 0, 1 if song(c) else 0])
    sets = [{"code": s.get("code"), "name_en": s.get("name_en"), "name_pt": s.get("name_pt")} for s in catalog.get("sets", []) if isinstance(s, dict)]
    return {"generated_at": catalog.get("generated_at") or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "sets": sets, "cards": cards}


MECHANICS = ["Evasive", "Bodyguard", "Challenger", "Shift", "Singer", "Rush", "Resist", "Ward", "Support", "Reckless", "Boost", "Vanish"]


def _norm(text: str) -> str:
    """The page's norm(): no accents, lower case, letters and digits separated by one space."""
    import re
    import unicodedata
    s = unicodedata.normalize("NFD", str(text or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def _name_key(name: str) -> str:
    """The page's nameKey(): the card's name without a parenthetical, as norm()."""
    import re
    return _norm(re.sub(r"\s*\(.*?\)\s*", " ", str(name or "")))


def card_text(catalog: dict) -> dict:
    """site/data/card-text.json: abilities and keywords per card (one row per name, any printing's id), for the
    Montar grid's search by ability and its mechanics filter. Fetched only when used, so the page stays light.
    [id, text (as norm()), [mechanics]]"""
    import re
    rows, seen = [], set()
    for c in catalog.get("cards", []):
        if c.get("card_type") in SKIP_TYPES or not c.get("card_id"):
            continue
        key = _name_key(c.get("name_en"))
        text = str(c.get("ability_text") or "")
        if not key or key in seen or not (text or c.get("classification")):
            continue
        seen.add(key)
        mech = [m for m in MECHANICS if re.search(rf"\b{m}\b", text)]
        rows.append([c["card_id"], _norm(" ".join([text, str(c.get("classification") or "")])), mech])
    return {"generated_at": catalog.get("generated_at") or "", "cards": rows}


def write_card_text(catalog: dict, out: Path = SITE / "data" / "card-text.json") -> Path:
    out.write_text(json.dumps(card_text(catalog), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return out


def portfolio_function(app_html: str) -> str:
    """The Inkwell app's deck-portfolio optimizer (static computeDeckPortfolioPlan), copied verbatim
    so the Plano tab and the old Consultor always give the same answer. tools/deck-portfolio-v4.test.mjs tests it."""
    start = app_html.index("static computeDeckPortfolioPlan(")
    i = app_html.index("{", start)
    depth = 0
    for j in range(i, len(app_html)):
        if app_html[j] == "{":
            depth += 1
        elif app_html[j] == "}":
            depth -= 1
            if depth == 0:
                break
    return "function " + app_html[start + len("static "):j + 1]


def script_json(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def build(out: Path = SITE / "decks" / "index.html") -> Path:
    catalog = json.loads((SITE / "data" / "cards.json").read_text(encoding="utf-8-sig"))
    tpl = (SRC / "decks" / "decks.template.html").read_text(encoding="utf-8")
    cloud = (SRC / "cloud.js").read_text(encoding="utf-8")
    shell = (SRC / "shell.js").read_text(encoding="utf-8")
    shell = shell.replace("/*@NATIVE_JS@*/", (SRC / "native.js").read_text(encoding="utf-8"))   # Inkwell Mobile (src/site/native.js)
    plan_fn = portfolio_function((ROOT / "legacy" / "site" / "index.html").read_text(encoding="utf-8"))
    cfg = {**CLOUD, "redirect": "../decks/"}
    html = (tpl
            .replace("/*@CLOUD@*/", f"window.INKWELL_CLOUD_CONFIG = {json.dumps(cfg)};\n{cloud}")
            .replace("/*@CARD_INDEX@*/", f"const CARD_INDEX = {script_json(card_index(catalog))};")
            .replace("/*@PORTFOLIO@*/", plan_fn)
            .replace("/*@DECKVIEW_JS@*/", (SRC / "deckview.js").read_text(encoding="utf-8"))
            .replace("/*@HANDLAB_JS@*/", (SRC / "handlab.js").read_text(encoding="utf-8"))
            .replace("/*@SHELL@*/", f"window.INKWELL_SHELL = {json.dumps({'page': 'decks'})};\n{shell}"))
    html = site_security.add_head(html, "decks")
    html = site_html.hide_img_from_preloader(html)
    for marker in ("/*@CLOUD@*/", "/*@CARD_INDEX@*/", "/*@PORTFOLIO@*/", "/*@SHELL@*/", "/*@DECKVIEW_JS@*/"):
        assert marker not in html, marker
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    return out


if __name__ == "__main__":
    print(build())
