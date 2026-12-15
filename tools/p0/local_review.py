"""Check private originals from the same manifest used by the incremental export."""
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path
import sys

from export_daily import atomic

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from strategic_v4_observer import observer_summary


def review(base):
    dest = base / "p0-private-export"
    ledger = json.loads((dest / "hashes.json").read_bytes())
    totals = Counter()
    failures = {}
    for uid, files in ledger.items():
        try:
            for name, expected in files.items():
                path = base / "duels" / name
                if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
                    raise ValueError("original_changed")
            report = observer_summary(json.loads((base / "duels/observer" / (uid+".json")).read_bytes()))
            if report["game_id"] != uid:
                raise ValueError("game_id_mismatch")
            with gzip.open(base / "duels/gamelogs" / (uid+".logs.gz"), "rt") as stream:
                log = observer_summary(json.load(stream))
            if log["source"] != "observer_event_log":
                raise ValueError("unexpected_log_format")
            totals["paired_originals"] += 1
            totals["strength_choices"] += len(log["strength_choices"])
        except (OSError, ValueError, EOFError, KeyError, TypeError) as exc:
            failures[uid] = type(exc).__name__
    result = {"pairs_in_ledger":len(ledger), "verified":dict(totals), "failures":failures,
              "competitive_validation":"pending_identified_matchup_and_decision_state"}
    atomic(dest / "local-review.json", json.dumps(result,sort_keys=True).encode())
    print(f'{totals["paired_originals"]}/{len(ledger)} paired originals verified; {len(failures)} failures')
    return bool(failures) or not ledger


if __name__ == "__main__":
    sys.exit(review(Path.home() / ".local/share/inkwell-ai-lab"))
