"""Private observed histories for identified losses. Preserve event offsets and undo ambiguity."""
import gzip
import json
from pathlib import Path

PUBLIC = {"CARD_PLAYED","CARD_QUEST","CARD_ATTACK","CARD_CHALLENGE","CARD_DESTROYED","DAMAGE_DEALT","TURN_START","TURN_END","CHOICE_UNDO","CARD_PUT_INTO_INKWELL","CARD_INKED"}
FIELDS = ("cardName","cardId","targetCardName","damage","cost","loreGained")


def collect(base, originals, matchups):
    rows = {}
    for uid in dict.fromkeys([*originals["matchup_candidates"], *matchups]):
        if uid not in matchups:
            continue
        # Never use a path supplied by the matchup file.
        from uuid import UUID
        if str(UUID(uid)) != uid:
            raise ValueError("invalid game ID")
        path = base/"observer"/(uid+".json")
        if not path.is_file():
            rows[uid]={"status":"missing_original"}
            continue
        raw=json.loads(path.read_bytes())
        if raw.get("game_id")!=uid or any(raw.get(k)!=matchups[uid].get(k) for k in
              ("your_player","result","starting_hand","mulliganed","kept","your_deck_colors","opp_deck_colors")):
            raise ValueError("matchup extract differs from original: "+uid)
        if raw.get("result")!="loss" or raw.get("your_deck_colors")!="Emerald/Steel":
            continue
        with gzip.open(base/"gamelogs"/(uid+".logs.gz"),"rt") as f:
            events=json.load(f)
        history=[]
        for index,event in enumerate(events):
            kind=event["type"]
            if kind not in PUBLIC or event.get("undone"):
                continue
            data=event.get("data") or {}
            fields={k:data[k] for k in FIELDS if k in data} if kind not in {"CARD_INKED","CARD_PUT_INTO_INKWELL"} else {}
            history.append(dict(index=index,turn=event.get("turnNumber"),player=event.get("player"),type=kind,**fields))
        rows[uid]={"status":"observed_only","perspective":raw.get("your_player"),
                   "undo_present":any("UNDO" in e["type"] for e in events),"events":history}
    return rows
