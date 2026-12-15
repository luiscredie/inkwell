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


def matchup_candidate(report, events):
    seat = report.get("your_player")
    if seat not in (1, 2) or any("UNDO" in event["type"] for event in events):
        return None
    shown = {event["data"].get("cardName") for event in events
             if event["type"] == "CARD_PLAYED" and not event.get("undone")
             and str(event.get("player")) == str(3-seat) and isinstance(event.get("data"), dict)}
    if "Lilo & Stitch - Fun-Loving Friends" in shown and shown.intersection(
        {"Akood et Emuti", "Strength of a Raging Fire", "He Hurled His Thunderbolt"}):
        return "Lilo/Stitch Songs"
    if "Judy Hopps - Lead Detective" in shown and shown.intersection(
        {"Nick Wilde - Providing Backup", "Higgins - Undercover Officer", "Elisa Maza - Hardworking Detective"}):
        return "Detetives"
    return None


def review(base):
    dest = base / "p0-private-export"
    ledger = json.loads((dest / "hashes.json").read_bytes())
    totals = Counter()
    failures = {}
    candidates = {}
    for uid, files in ledger.items():
        try:
            for name, expected in files.items():
                path = base / "duels" / name
                if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
                    raise ValueError("original_changed")
            raw = json.loads((base / "duels/observer" / (uid+".json")).read_bytes())
            report = observer_summary(raw)
            if report["game_id"] != uid:
                raise ValueError("game_id_mismatch")
            with gzip.open(base / "duels/gamelogs" / (uid+".logs.gz"), "rt") as stream:
                events = json.load(stream)
                log = observer_summary(events)
            if log["source"] != "observer_event_log":
                raise ValueError("unexpected_log_format")
            if "events_in_source" in raw and raw["events_in_source"] != len(events):
                raise ValueError("event_count_mismatch")
            hand, sent, kept = (raw.get(key) for key in ("starting_hand","mulliganed","kept"))
            if all(isinstance(cards,list) for cards in (hand,sent,kept)):
                if len(hand)!=7 or Counter(hand)!=Counter(sent)+Counter(kept):
                    raise ValueError("opening_mismatch")
                totals["consistent_openings"] += 1
            candidate = matchup_candidate(raw, events)
            if candidate:
                candidates[uid] = candidate
            totals["paired_originals"] += 1
            totals["strength_choices"] += len(log["strength_choices"])
        except (OSError, ValueError, EOFError, KeyError, TypeError) as exc:
            failures[uid] = type(exc).__name__
    result = {"pairs_in_ledger":len(ledger), "verified":dict(totals), "failures":failures, "matchup_candidates":candidates,
              "competitive_validation":"pending_identified_matchup_and_decision_state"}
    atomic(dest / "local-review.json", json.dumps(result,sort_keys=True).encode())
    print(f'{totals["paired_originals"]}/{len(ledger)} paired originals verified; {len(failures)} failures')
    return bool(failures) or not ledger


if __name__ == "__main__":
    sys.exit(review(Path.home() / ".local/share/inkwell-ai-lab"))
