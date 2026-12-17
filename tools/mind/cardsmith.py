"""Cardsmith: adds missing cards to the simulation engine without any AI.

A card from the Inkwell catalog becomes an engine definition when every one of its abilities
can be built deterministically:
  1. keywords (Evasive, Bodyguard, Ward, Rush, Reckless, Vanish, Alert, Support, Challenger +N,
     Resist +N, Singer N, Shift N, Boost N) map to the engine's keyword form;
  2. any other ability whose wording (name removed, symbols and punctuation ignored) equals an
     ability the engine already implements on another card is copied from that card;
  3. actions and songs whose whole text matches an engine action copy its effect and play rules.
Cards with an ability that matches nothing go to a queue with the unresolved text: never guessed.

  python3 cardsmith.py ENGINE_CARDS.json NAME [NAME ...]     or  --all-missing  or  --from FILE (one name per line or "N Name")
Writes accepted cards to ~/.local/share/inkwell-ai-lab/engine-cards.json (an overlay added when the
engine is staged; the installed engine is never edited) and prints a report.
"""
import json
import os
from pathlib import Path
import re
import unicodedata
import sys

REPO = Path(__file__).resolve().parent.parent.parent
OVERLAY = Path.home()/".local/share/inkwell-ai-lab/engine-cards.json"
SIMPLE = {"evasive", "bodyguard", "ward", "rush", "reckless", "vanish", "alert", "support"}
AMOUNT = {"challenger", "resist", "singer"}
COST = {"shift", "boost"}


def norm(text):
    text = re.sub(r"\([^)]*\)", " ", text or "")          # reminder text
    text = re.sub(r"\{[a-z]\}", " ", text.lower())          # {i} {s} {l} {w} symbols
    return " ".join(re.sub(r"[^a-z0-9+]+", " ", text).split())


def name_key(n):
    # Catalog and engine spell some names differently (unicode dashes, spacing, case).
    n = unicodedata.normalize("NFKD", n).encode("ascii", "ignore").decode()  # Te Kā == Te Ka
    return re.sub(r"[^a-z0-9]+", "", n.lower())


def engine_index(engine):
    """normalized ability text -> ability JSON; normalized action text -> (effect, playRules)."""
    by_ability, by_action = {}, {}
    for c in engine:
        full = c.get("fullText") or ""
        if c["type"] == "Action" and c.get("effect"):
            by_action.setdefault(norm(full), ({k: c[k] for k in ("effect", "playRules") if k in c}, c["fullName"]))
        named = [a for a in c.get("abilities", []) if a.get("type") != "Keyword" and a.get("name")]
        spots = sorted((full.find(a["name"]), a) for a in named if a["name"] in full)
        for i, (pos, a) in enumerate(spots):
            end = spots[i + 1][0] if i + 1 < len(spots) else len(full)
            seg = full[pos + len(a["name"]):end]
            key = norm(seg)
            if key:
                by_ability.setdefault(key, ({k: v for k, v in a.items() if k != "name"}, c["fullName"]))
    return by_ability, by_action


def keyword(ab):
    name = (ab.get("name") or "").strip()
    low, param = name.lower(), str(ab.get("parameter") or "")
    num = re.search(r"\d+", param or ab.get("text") or "")
    if low in SIMPLE:
        return {"type": "Keyword", "keyword": {"name": name.capitalize()}}
    if low in AMOUNT and num:
        return {"type": "Keyword", "keyword": {"name": name.capitalize(), "amount": int(num.group())}}
    if low in COST and num:
        return {"type": "Keyword", "keyword": {"name": name.capitalize(), "cost": [{"amount": int(num.group()), "type": "Ink"}]}}
    return None


def build(card, by_ability, by_action):
    name = card["name_en"]
    ctype = card.get("card_type") or ""
    subtypes = [s.strip() for s in (card.get("classification") or "").split(",") if s.strip()]
    if ctype == "Song" or "Song" in ctype:
        ctype, subtypes = "Action", sorted(set(subtypes) | {"Song"})
    out = {"fullName": name, "fullText": card.get("ability_text") or "",
           "names": [n.strip() for n in name.split(" - ")[0].split("&")],
           "colors": [x.strip() for x in str(card.get("ink_color")).replace(",", "/").split("/") if x.strip()],
           "cost": card.get("ink_cost"), "inkwell": bool(card.get("inkable")), "subtypes": subtypes, "type": ctype}
    if ctype == "Character":
        out.update(strength=card.get("strength") or 0, willpower=card.get("willpower") or 0, lore=card.get("lore") or 0)
    elif ctype == "Location":
        out.update(willpower=card.get("willpower") or 0, lore=card.get("lore") or 0)
    unresolved, source = [], []
    if ctype == "Action":
        hit = by_action.get(norm(card.get("ability_text")))
        if hit: out.update(hit[0]); source.append(hit[1])
        else: unresolved.append(card.get("ability_text"))
        return out, unresolved, source
    abilities = []
    for ab in card.get("abilities") or []:
        if ab.get("type") == "keyword":
            k = keyword(ab)
            if k: abilities.append(k); continue
            unresolved.append(ab.get("text")); continue
        text = ab.get("effect") or ab.get("text") or ""
        hit = by_ability.get(norm(text))
        if hit:
            abilities.append({**hit[0], **({"name": ab["name"]} if ab.get("name") else {})}); source.append(hit[1])
        else: unresolved.append(ab.get("text"))
    if abilities:
        out["abilities"] = abilities
    return out, unresolved, source


def to_lorcanajson(cards):
    """Inkwell catalog entries in the shape the engine's parser reads (LorcanaJSON)."""
    rows = []
    for i, c in enumerate(cards, 900000):
        n, t = c["name_en"], c.get("card_type") or ""
        sub = [x.strip() for x in (c.get("classification") or "").split(",") if x.strip()]
        if "Song" in t:
            t, sub = "Action", sub + ["Song"]
        name, _, ver = n.partition(" - ")
        abil, effects = [], []
        for a in c.get("abilities") or []:
            ty = a.get("type") or ""
            if t == "Action" and ty != "keyword":
                effects.append(a.get("effect") or a.get("text")); continue
            slot = {"type": ty, "fullText": a.get("text") or ""}
            if a.get("name"): slot["name"] = a["name"]
            eff = a.get("effect")
            if eff: slot["effect"] = eff
            if ty == "activated" and eff and " — " in (a.get("text") or ""):
                head = a["text"].split(" — ", 1)[0]
                slot["costsText"] = head[len(a.get("name") or ""):].strip() if a.get("name") and head.startswith(a["name"]) else head.strip()
            if ty == "keyword": slot["keyword"] = a.get("name")
            abil.append(slot)
        row = {"id": i, "setCode": str(c.get("set_code", "")).replace("LOR", ""), "fullName": n, "fullText": c.get("ability_text") or "",
               "name": name, "version": ver, "type": t, "color": "-".join(x.strip() for x in str(c.get("ink_color") or "").replace(",", "/").split("/") if x.strip()),
               "cost": c.get("ink_cost") or 0, "inkwell": bool(c.get("inkable")), "subtypes": sub, "abilities": abil,
               "names": [x.strip() for x in name.split("&")]}
        for k in ("strength", "willpower", "lore"):
            if c.get(k) is not None and t in ("Character", "Location"): row[k] = c[k]
        if t == "Action": row["effects"] = effects
        rows.append(row)
    return {"cards": rows}


def main(argv):
    engine = json.loads(Path(argv[0]).read_text(encoding="utf-8"))["cards"]
    overlay = json.loads(OVERLAY.read_text()) if OVERLAY.exists() else {"cards": []}
    have = {name_key(c["fullName"]) for c in engine} | {name_key(c["fullName"]) for c in overlay["cards"]}
    catalog = {}
    for c in json.loads((REPO/"site/data/cards.json").read_bytes())["cards"]:
        n = c.get("name_en") or ""
        # Constructed sets only (LOR*): quest and promo-only printings are skipped.
        # Counters (Ink Drop) are not cards.
        if n and "(" not in n and n not in catalog and c.get("card_type") != "Counter" and str(c.get("set_code", "")).startswith("LOR"):
            catalog[n] = c
    if argv[1:] == ["--all-missing"]:
        names = sorted(n for n in catalog if name_key(n) not in have)
    elif argv[1:2] == ["--from"]:
        names = [re.sub(r"^\d+\s+", "", l.strip()) for l in Path(argv[2]).read_text().splitlines() if l.strip()]
    else:
        names = argv[1:]
    if os.environ.get("CARDSMITH_EXPORT"):
        # Step 1 of cardsmith.sh: the wanted names and an Inkwell export for the engine parser.
        todo = [n for n in dict.fromkeys(names) if name_key(n) not in have]
        Path(os.environ["CARDSMITH_EXPORT"]).write_text(json.dumps({"wanted": todo,
            "inkwell": to_lorcanajson([catalog[n] for n in todo if n in catalog])}))
        return
    by_ability, by_action = engine_index(engine)
    report = {"added": [], "already_in_engine": [], "not_in_catalog": [], "queue": {}}
    for n in dict.fromkeys(names):
        if name_key(n) in have:
            report["already_in_engine"].append(n); continue
        if n not in catalog:
            report["not_in_catalog"].append(n); continue
        card, unresolved, source = build(catalog[n], by_ability, by_action)
        if source: card["_copied_from"] = source
        if unresolved:
            report["queue"][n] = unresolved
        else:
            overlay["cards"].append(card); have.add(name_key(n)); report["added"].append(n)
    if report["added"]:
        OVERLAY.parent.mkdir(parents=True, exist_ok=True)
        tmp = OVERLAY.with_suffix(".tmp")
        tmp.write_text(json.dumps(overlay, ensure_ascii=False, indent=1))
        tmp.replace(OVERLAY)
    report["overlay"] = str(OVERLAY)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main(sys.argv[1:])
