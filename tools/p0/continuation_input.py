"""Extract decision-time inputs for the continuation runner from native Duels replays.

Only information the deciding seat had at that instant is exported:
own hand, both boards, discards, ink counts/exertion, lore, deck sizes, opponent hand SIZE,
the own decklist as a multiset. Never deckOrder, opponent hand identities, or later frames.
The observed choice and the replay result travel separately, under "label", for the report.

usage: python3 continuation_input.py OUT.json GAME_IDS_CSV REPLAY [REPLAY ...]
"""
from copy import deepcopy
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/"src"))
from strategic_v4_benchmark import strength_choice  # noqa: E402
from strategic_v4_replay import ReplayError, analyze, read_replays, replay_frames, undo_target  # noqa: E402
from strategic_v4_strength_trials import fingerprint, projection  # noqa: E402


def card(c):
    return {"instanceId": c.get("instanceId"), "fullName": c.get("fullName"), "damage": c.get("damage") or 0,
            "exerted": bool(c.get("exerted")), "drying": bool(c.get("justPlayed")),
            "underCount": len(c.get("cardsUnder") or []),
            "applied": json.dumps(c.get("appliedEffects") or [], sort_keys=True)}


def side(p, own, song=None):
    out = {"lore": p["lore"], "inkDrops": p.get("inkDrops") or 0,
           "inkwell": [bool(i.get("exerted")) for i in p.get("inkwell", [])],
           "play": [card(c) for z in ("field", "items") for c in p.get(z, [])],
           # The song being resolved is added back by the runner exactly once.
           "discard": [c.get("fullName") for c in p.get("discard", []) if not song or c.get("instanceId") != song],
           "deckCount": p.get("deckCount")}
    if own:
        out["hand"] = [c.get("fullName") for c in p.get("hand", [])]
    else:
        out["handCount"] = p["handCount"] if type(p.get("handCount")) is int else len(p.get("hand") or [])
    return out


CATALOG = json.loads((Path(__file__).resolve().parents[2]/"site/data/cards.json").read_text(encoding="utf-8"))["cards"]
BY_ID = {f'{c["set_code"][3:]}-{c["card_number"]}': c["name_en"] for c in CATALOG if c["set_code"].startswith("LOR")}
BY_NAME = {c["name_en"]: c for c in CATALOG}


def stats(name):
    """Printed facts used only to pick a declared engine proxy for cards the engine lacks."""
    c = BY_NAME.get(name)
    return c and {"type": "Action" if c["card_type"] == "Song" else c["card_type"].split(" ")[0], "cost": c.get("ink_cost"), "inkable": bool(c.get("inkable")),
                  "strength": c.get("strength"), "willpower": c.get("willpower"), "lore": c.get("lore")}


def names_by_id(game):
    """Duels id -> fullName for decklists given as ids: Inkwell catalog, then cards the perspective saw."""
    seen = dict(BY_ID)
    for _, state, _ in replay_frames(game):
        for s in ("myPlayer", "opponent"):
            for z in ("hand", "field", "items", "discard"):
                for c in state[s].get(z, []):
                    if isinstance(c, dict) and c.get("id") and c.get("fullName"):
                        seen[c["id"]] = c["fullName"]
    return seen


def decisions(game):
    analyze(game)
    invalid = set()
    for frame in game["frames"]:
        target = undo_target(frame["actionType"], frame["seq"])
        if target is not None:
            invalid.update(range(target, frame["seq"]))
    ids = names_by_id(game)
    # Whole-game opponent reveals: used only to label the archetype for calibration, never as input.
    revealed = sorted({c["fullName"] for _, st, _ in replay_frames(game) for z in ("field", "items", "discard")
                       for c in st["opponent"].get(z, []) if isinstance(c, dict) and c.get("fullName")})
    decklist = [ids.get(x, x) for x in game.get("decklist", [])]
    before, full = None, None
    for frame, state, entries in replay_frames(game):
        if (before and frame["seq"] not in invalid and frame.get("player") == before["seat"]
                and frame["actionType"] == "RESPOND_TO_PROMPT"):
            choice = strength_choice([e for e in entries if e.get("player") == before["seat"]])
            sel = choice.get("selectedInstanceIds", []) if choice else []
            if len(sel) == 1 and sel[0] in before["legal"]:
                yield {"game": game["gameId"], "frame": frame["seq"], "input": full,
                       "label": {"selected": sel[0], "winner": game.get("winner"),
                                 "perspective": game.get("perspective"), "opponent_revealed": revealed}}
        before = projection(state)
        full = None
        if before:
            full = {"seat": before["seat"], "turn": state["turnNumber"], "firstPlayer": state.get("firstPlayer"),
                    "hasInkedThisTurn": bool(state.get("hasInkedThisTurn")),
                    "source": deepcopy(state["promptSourceCard"].get("fullName")),
                    "legal": sorted(before["legal"]), "other_pending": before["other_pending"],
                    "me": side(state["myPlayer"], True, state["promptSourceCard"].get("instanceId")),
                    "opponent": side(state["opponent"], False),
                    "decklist": decklist}
            names = set(full["decklist"]) | set(full["me"]["hand"]) | {x for s in ("me", "opponent")
                     for x in full[s]["discard"] + [c["fullName"] for c in full[s]["play"]]}
            full["catalog"] = {n: stats(n) for n in sorted(names) if stats(n)}
            full["state_sha256"] = fingerprint(full)
            full["menu_sha256"] = fingerprint(full["legal"])


def main(out, games, *paths):
    wanted = None if games == "*" else set(games.split(","))
    rows = []
    for path in map(Path, paths):
        for game in read_replays(path):
            if wanted is None or game["gameId"] in wanted:
                try:
                    rows.extend(list(decisions(game)))
                except ReplayError as error:
                    print("rejected replay", game.get("gameId"), error)
    Path(out).write_text(json.dumps(rows))
    print(f"{len(rows)} decisions from {len({r['game'] for r in rows})} games")


if __name__ == "__main__":
    main(*sys.argv[1:])
