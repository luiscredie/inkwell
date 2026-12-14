#!/usr/bin/env python3
"""Add promo printings that the Lorcast API does not list yet (tools/promos_2026.json) to site/data/cards.json.

Each promo plays exactly like its normal printing, so cost, ink, type, stats, rules text and tags are copied from the
newest LOR printing of the same name already in the catalog. Only set, number and name come from the list. The id
follows the catalog's promo ids: DLPC1-<number>-<set>. No picture: image_file stays empty until an official source or
Lorcast publishes it (tools/add_lorcast_cards.py --fill-images can then fill it). Existing cards are never changed.

    python tools/add_promo_printings.py            add what is missing
    python tools/add_promo_printings.py --check    exit 1 if something on the list is missing
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CARDS = ROOT / "site" / "data" / "cards.json"
LIST = ROOT / "tools" / "promos_2026.json"
GAMEPLAY = ("color", "ink_cost", "ink_color", "card_type", "inkable", "classification", "strength", "willpower", "lore",
            "ability_text", "tags", "ability_text_raw", "abilities")


def lor_key(cid: str) -> tuple[int, int]:
    s, n = cid[3:].split("-", 1)
    return int(s), int("".join(ch for ch in n if ch.isdigit()) or 0)


def plan(data: dict, wanted: list) -> tuple[list[dict], list[str]]:
    ids = {c["card_id"] for c in data["cards"]}
    by_name: dict[str, list[dict]] = {}
    for c in data["cards"]:
        if c["card_id"].startswith("LOR") and c["card_id"][3:4].isdigit():
            by_name.setdefault(c["name_en"], []).append(c)
    add, problems = [], []
    for set_code, number, name in wanted:
        cid = f"DLPC1-{number}-{set_code}"
        if cid in ids:
            continue
        base = sorted(by_name.get(name, []), key=lambda c: lor_key(c["card_id"]))
        if not base:
            problems.append(f"{cid} {name}: sem impressão normal no catálogo")
            continue
        b = base[-1]
        card = {"card_id": cid, "set_code": "DLPC1", "card_number": f"{number}-{set_code}", "name_en": name, "rarity": "P",
                "image_file": "", "image_url": "", "image_source": "", "printing_source": "lorcanaplayer_card_list"}
        card.update({k: b[k] for k in GAMEPLAY if k in b})
        add.append(card)
    return add, problems


def main(argv: list[str]) -> int:
    data = json.loads(CARDS.read_text(encoding="utf-8-sig"))
    wanted = json.loads(LIST.read_text(encoding="utf-8"))["cards"]
    add, problems = plan(data, wanted)
    for p in problems:
        print("aviso:", p)
    if "--check" in argv:
        print(f"faltam {len(add)}")
        return 1 if add else 0
    data["cards"].extend(add)
    CARDS.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"adicionadas {len(add)}: " + ", ".join(c["card_id"] for c in add))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
