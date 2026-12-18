"""Audit sheet for cards in the engine overlay: printed text beside the built definition.

  python3 cardsmith_audit.py [--only NAME ...] > audit.md
Each card shows how it was built (engine parser / identical wording, copied from which card)
and its abilities in compact JSON, for a reviewer to check every clause against the text.
Mark a card wrong with:  python3 cardsmith_audit.py --reject NAME "reason"  (moves it to rejected.json)
"""
import json
from pathlib import Path
import sys

OVERLAY = Path.home()/".local/share/inkwell-ai-lab/engine-cards.json"
REJECTED = OVERLAY.with_name("engine-cards-rejected.json")


def main(argv):
    o = json.loads(OVERLAY.read_text()) if OVERLAY.exists() else {"cards": []}
    if argv[:1] == ["--reject"]:
        name, reason = argv[1], argv[2]
        bad = [c for c in o["cards"] if c["fullName"] == name]
        o["cards"] = [c for c in o["cards"] if c["fullName"] != name]
        r = json.loads(REJECTED.read_text()) if REJECTED.exists() else {}
        r[name] = {"reason": reason, "definition": bad[0] if bad else None}
        REJECTED.write_text(json.dumps(r, ensure_ascii=False, indent=1))
        OVERLAY.write_text(json.dumps(o, ensure_ascii=False, indent=1))
        print("rejected", name)
        return
    only = set(argv[1:]) if argv[:1] == ["--only"] else None
    for c in o["cards"]:
        if only and c["fullName"] not in only:
            continue
        stats = "/".join(str(c.get(k, "-")) for k in ("strength", "willpower", "lore"))
        how = c.get("_built_by") or ("identical wording from " + ", ".join(c.get("_copied_from", [])) if c.get("_copied_from") else "manual/vanilla")
        rules = {k: c[k] for k in ("abilities", "effect", "playRules") if k in c}
        print(f"### {c['fullName']}\n{c['type']} {'/'.join(c['colors'])} cost {c['cost']} {stats} ink={c['inkwell']} · {how}\n"
              f"TEXT: {c.get('fullText') or '(vanilla)'}\nRULES: {json.dumps(rules, ensure_ascii=False, separators=(',', ':'))}\n")


if __name__ == "__main__":
    main(sys.argv[1:])
