"""Append missing card definitions to a staged engine catalog (never the installed engine).

usage: add_cards.py STAGED_CARDS.json EXTRA.json [EXTRA.json ...]   (missing extra files are skipped)
"""
import json
import sys
from pathlib import Path

catalog = Path(sys.argv[1])
data = json.loads(catalog.read_text(encoding="utf-8"))
have = {c["fullName"] for c in data["cards"]}
added = []
for extra in map(Path, sys.argv[2:]):
    if not extra.is_file():
        continue
    for c in json.loads(extra.read_text(encoding="utf-8"))["cards"]:
        if c["fullName"] not in have:
            have.add(c["fullName"])
            added.append({k: v for k, v in c.items() if not k.startswith("_")})
data["cards"].extend(added)
catalog.write_text(json.dumps(data), encoding="utf-8")
print(json.dumps({"added_cards": [c["fullName"] for c in added]}))
