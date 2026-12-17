"""Append missing card definitions to a staged engine catalog (never the installed engine)."""
import json
import sys
from pathlib import Path

catalog, extra = Path(sys.argv[1]), Path(sys.argv[2])
data = json.loads(catalog.read_text(encoding="utf-8"))
have = {c["fullName"] for c in data["cards"]}
added = [c for c in json.loads(extra.read_text(encoding="utf-8"))["cards"] if c["fullName"] not in have]
data["cards"].extend(added)
catalog.write_text(json.dumps(data), encoding="utf-8")
print(json.dumps({"added_cards": [c["fullName"] for c in added]}))
