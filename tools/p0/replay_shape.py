"""Print only the key/type structure of replays at the first Strength target prompt (no values).

usage: python3 replay_shape.py REPLAY.replay.gz [...]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/"src"))
from strategic_v4_replay import read_replays, replay_frames  # noqa: E402
from strategic_v4_strength_trials import projection  # noqa: E402


def shape(x, depth=0):
    if isinstance(x, dict):
        return {k: shape(v, depth+1) for k, v in sorted(x.items())} if depth < 4 else "dict"
    if isinstance(x, list):
        return [len(x), shape(x[0], depth+1) if x else None]
    return type(x).__name__


for path in map(Path, sys.argv[1:]):
    for game in read_replays(path):
        print("REPLAY", shape({k: v for k, v in game.items() if k not in ("frames", "logs", "baseSnapshot")}))
        print("FRAME", shape(game["frames"][0]))
        for frame, state, _ in replay_frames(game):
            if projection(state):
                print("SEQ", frame["seq"], "STATE", shape(state))
                break
