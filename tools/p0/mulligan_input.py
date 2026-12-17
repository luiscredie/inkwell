"""Mulligan decisions for the continuation runner: Observer opening (hand, sent back, kept)
joined with the native replay (own decklist, who went first).

Only what the player knew when choosing is input: the 7-card hand, own decklist, play/draw.
The observed choice and result go under "label".

usage: python3 mulligan_input.py OUT.json OBSERVER_DIR ARCHETYPE_SUMMARY GAME_IDS_CSV REPLAY [REPLAY ...]
"""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/"src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from continuation_input import BY_ID, stats  # noqa: E402
from strategic_v4_replay import read_replays  # noqa: E402
from strategic_v4_strength_trials import fingerprint  # noqa: E402


def resolve(name, decklist):
    """Observer may use full or short names; resolve against the player's own decklist only."""
    if name in decklist:
        return name
    hits = sorted({d for d in decklist if d.split(" - ")[0] == name})
    return hits[0] if len(hits) == 1 else None


def main(out, observer, archetypes, games, *paths):
    lists = json.loads(Path(archetypes).read_text()).get("lists", {}) if Path(archetypes).is_file() else {}
    wanted = set(games.split(","))
    rows, problems = [], {}
    for path in map(Path, paths):
        for game in read_replays(path):
            uid = game.get("gameId")
            if uid not in wanted:
                continue
            raw_path = Path(observer)/(uid + ".json")
            if not raw_path.is_file():
                problems[uid] = "missing observer report"
                continue
            raw = json.loads(raw_path.read_bytes())
            seat = game.get("perspective")
            if raw.get("your_player") not in (seat, str(seat)):
                problems[uid] = "observer perspective differs from replay"
                continue
            decklist = [BY_ID.get(x, x) for x in game.get("decklist", [])]
            hand = [resolve(n, decklist) for n in raw.get("starting_hand") or []]
            sent = [resolve(n, decklist) for n in raw.get("mulliganed") or []]
            if len(hand) != 7 or None in hand or None in sent:
                problems[uid] = "opening not resolvable against own decklist"
                continue
            first = game["baseSnapshot"].get("firstPlayer")
            # Opponent mulligan count is public in the log; used to simulate their opening.
            d = {"seat": seat, "first": first, "hand": hand, "decklist": decklist,
                 "opp_mulligan": (lists.get(uid) or {}).get("opponent_mulligan"),
                 "opp_archetype": (lists.get(uid) or {}).get("archetype"),
                 "catalog": {n: stats(n) for n in sorted(set(decklist)) if stats(n)}}
            d["state_sha256"] = fingerprint({k: d[k] for k in ("seat", "first", "hand", "decklist")})
            rows.append({"game": uid, "frame": 0, "input": d,
                         "label": {"sent": sent, "winner": game.get("winner"), "perspective": seat}})
    Path(out).write_text(json.dumps(rows))
    print(f"{len(rows)} mulligan decisions; problems {problems}")


if __name__ == "__main__":
    main(*sys.argv[1:])
