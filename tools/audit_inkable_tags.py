#!/usr/bin/env python3
"""Read-only audit (#293): printings whose `inkable` field and `tags` disagree.

The site and the Coach read `inkable`; the `tags` value "uninkable" is not used anywhere. Checked on 14/12/2026
against Lorcast (the official data the catalog comes from): of the 765 printings with inkable=1 and the tag
"uninkable", 662 were found by name and Lorcast agreed with the field every time; 103 (promo names) were not found.
So the tag follows the field, never the other way round.

    python3 tools/audit_inkable_tags.py                      # summary
    python3 tools/audit_inkable_tags.py --csv > audit.csv    # one row per printing
    python3 tools/audit_inkable_tags.py --fix                # the tag follows the field (writes cards.json)
"""
import argparse, collections, csv, json, re, sys
from pathlib import Path

CARDS = Path(__file__).resolve().parent.parent / "site" / "data" / "cards.json"
UNINK = re.compile(r"(^|;)\s*uninkable\s*(;|$)", re.I)
INK = re.compile(r"(^|;)\s*inkable\s*(;|$)", re.I)


def disagreements(cards):
    """(card, kind) for every printing whose field and tag say opposite things."""
    out = []
    for c in cards:
        tags = str(c.get("tags") or "")
        field = bool(c.get("inkable"))
        if field and UNINK.search(tags):
            out.append((c, "inkable=1, tag uninkable"))
        elif not field and INK.search(tags):
            out.append((c, "inkable=0, tag inkable"))
    return out


def ink_tag(tags, inkable):
    """The tags with "uninkable" present exactly when the card can't go into the inkwell; the rest untouched."""
    parts = [t.strip() for t in str(tags or "").split(";") if t.strip()]
    parts = [t for t in parts if t.lower() not in ("uninkable", "inkable")]
    if not inkable:
        parts.append("uninkable")
    return "; ".join(parts)


def fix(cards):
    """The tag follows the field on every printing that disagrees. Returns the ids changed."""
    changed = []
    for c, _ in disagreements(cards):
        c["tags"] = ink_tag(c.get("tags"), bool(c.get("inkable")))
        changed.append(c["card_id"])
    return changed


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--cards", type=Path, default=CARDS)
    ap.add_argument("--csv", action="store_true", help="one row per printing, to stdout")
    ap.add_argument("--fix", action="store_true", help="make the tag follow the field and write the file")
    a = ap.parse_args(argv)
    text = a.cards.read_text(encoding="utf-8")
    doc = json.loads(text)
    cards = doc["cards"]
    if a.fix:
        changed = fix(cards)
        if changed:
            indent = 2 if text.lstrip("{").startswith("\n") else None
            a.cards.write_text(json.dumps(doc, ensure_ascii=False, indent=indent) + ("\n" if text.endswith("\n") else ""), encoding="utf-8")
        print(f"{len(changed)} printings: the tag now follows the field")
        return 0
    bad = disagreements(cards)
    if a.csv:
        w = csv.writer(sys.stdout)
        w.writerow(["card_id", "name_en", "inkable", "tags", "kind"])
        for c, kind in bad:
            w.writerow([c["card_id"], c.get("name_en", ""), int(bool(c.get("inkable"))), c.get("tags", ""), kind])
        return 0
    kinds = collections.Counter(k for _, k in bad)
    sets = collections.Counter(c["card_id"].split("-")[0] for c, _ in bad)
    print(f"{len(cards)} printings; {len(bad)} disagree ({len({c.get('name_en') for c, _ in bad})} cards)")
    for k, n in kinds.items():
        print(f"  {k}: {n}")
    print("  by set: " + ", ".join(f"{s} {n}" for s, n in sets.most_common()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
