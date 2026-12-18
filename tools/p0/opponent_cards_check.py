"""For one game: which gamelog event types carry card names for the opponent (counts only).

usage: python3 opponent_cards_check.py GAME_ID
"""
import collections
import gzip
import json
from pathlib import Path
import sys

base = Path.home()/".local/share/inkwell-ai-lab/duels"
uid = sys.argv[1]
me = json.loads((base/"observer"/(uid + ".json")).read_bytes()).get("your_player")
with gzip.open(base/"gamelogs"/(uid + ".logs.gz"), "rt") as f:
    events = json.load(f)
named = collections.Counter()
for e in events:
    data = e.get("data") or {}
    if data.get("cardName") and str(e.get("player")) != str(me):
        named[e["type"]] += 1
print("opponent events with card names:", dict(named))
print("distinct opponent cards named:", len({(e.get("data") or {}).get("cardName") for e in events
      if (e.get("data") or {}).get("cardName") and str(e.get("player")) != str(me)}))
