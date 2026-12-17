"""Inkwell mind: tools and memory for a Lorcana sparring partner, independent of any chat runtime.

Every command prints JSON (or plain text for journal/identity), so any agent runtime can use
it: Claude Code today, an API app later. Private data stays on this machine:
  games:   ~/.local/share/inkwell-ai-lab/duels/{observer,gamelogs,replays}
  memory:  $INKWELL_MIND (default ~/inkwell-mind): IDENTITY.md, beliefs.json, journal.md

  python3 mind.py status
  python3 mind.py record [--days N]                   wins/losses by opponent deck
  python3 mind.py games [--last N] [--result loss|win] [--opp TEXT]
  python3 mind.py game GAME_ID                        opening, mulligan, cards played turn by turn
  python3 mind.py card TEXT                           card text and stats
  python3 mind.py findings                            latest lab results (gates, mulligan, swaps)
  python3 mind.py swap "Out>In" ["Out>In" ...]        run the swap lab on chosen swaps (slow)
  python3 mind.py beliefs [--all]
  python3 mind.py believe "claim" --evidence "..." --confidence 0.6 [--topic T]
  python3 mind.py revise ID [--confidence X] [--evidence "..."] [--status open|confirmed|refuted|dropped]
  python3 mind.py journal "text"
"""
import argparse
from collections import Counter, defaultdict
import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
LAB = Path.home()/".local/share/inkwell-ai-lab"
DUELS = LAB/"duels"
MIND = Path(os.environ.get("INKWELL_MIND", Path.home()/"inkwell-mind"))
ENGINE = Path(os.environ.get("INKWELL_LAB_ROOT", Path.home()/"lorcana-engine-evaluation/simulator-for-lorcana"))
GUIDE_NAMES = {"aggro": "Princess aggro", "items": "Amethyst/Ruby", "shere-khan": "Amethyst/Steel (Shere Khan)",
               "retro": "Retro Device", "circle": "Circle of Life", "detectives": "Detectives", "mirror": "Mirror",
               "stitch": "Stitch / Amber-Steel", "amber-amethyst": "Amber/Amethyst", "midrange": "midrange"}


def out(x):
    print(json.dumps(x, ensure_ascii=False, indent=1))


def reports():
    rows = []
    for p in sorted((DUELS/"observer").glob("*.json")):
        try:
            r = json.loads(p.read_bytes())
        except ValueError:
            continue
        r["_id"], r["_date"] = p.stem, time.strftime("%Y-%m-%d", time.localtime(p.stat().st_mtime))
        rows.append(r)
    return sorted(rows, key=lambda r: r["_date"])


def events(uid):
    try:
        with gzip.open(DUELS/"gamelogs"/(uid + ".logs.gz"), "rt") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def played(evts, player):
    return [e["data"]["cardName"] for e in evts if e.get("type") == "CARD_PLAYED" and not e.get("undone")
            and str(e.get("player")) == str(player) and isinstance(e.get("data"), dict) and e["data"].get("cardName")]


_meta = None
def archetype(r):
    """Opponent deck by the meta-s14 list that covers >=60% of the cards it played."""
    global _meta
    if _meta is None:
        _meta = {}
        for f in sorted((ENGINE/"decks/meta-s14").glob("*.deck")):
            _meta[f.stem] = {l.split(" ", 1)[1].strip() for l in f.read_text().splitlines() if l.strip()[:1].isdigit()}
    seat = r.get("your_player")
    if seat not in (1, 2, "1", "2") or not _meta:
        return None
    seen = set(played(events(r["_id"]), 3 - int(seat)))
    if not seen:
        return None
    cover = {k: len(seen & v) / len(seen) for k, v in _meta.items()}
    best = max(cover, key=cover.get)
    return GUIDE_NAMES.get(best, best) if cover[best] >= 0.6 else None


def cmd_record(a):
    since = time.strftime("%Y-%m-%d", time.localtime(time.time() - 86400 * a.days)) if a.days else ""
    rows = [r for r in reports() if r["_date"] >= since]
    by = defaultdict(Counter)
    for r in rows:
        key = archetype(r) or ("colors: " + str(r.get("opp_deck_colors")))
        by[key][r.get("result")] += 1
    table = {k: {"games": sum(c.values()), "wins": c["win"], "win_rate": round(c["win"] / max(1, sum(c.values())), 3)}
             for k, c in sorted(by.items(), key=lambda kv: -sum(kv[1].values()))}
    total = Counter(r.get("result") for r in rows)
    out({"since": since or "all", "games": len(rows), "wins": total["win"], "by_opponent": table,
         "note": "opponent deck from the cards it played (meta-s14 lists); else its colors"})


def cmd_games(a):
    rows = [r for r in reports() if (not a.result or r.get("result") == a.result)
            and (not a.opp or a.opp.lower() in str(r.get("opp_deck_colors")).lower())]
    out([{"id": r["_id"], "date": r["_date"], "result": r.get("result"), "me": r.get("your_deck_colors"),
          "opp": r.get("opp_deck_colors"), "mulliganed": len(r.get("mulliganed") or [])} for r in rows[-a.last:]])


def cmd_game(a):
    p = DUELS/"observer"/(a.id + ".json")
    if not p.is_file():
        return out({"error": "game not found"})
    r = json.loads(p.read_bytes())
    seat = r.get("your_player")
    turns = defaultdict(lambda: {"me": [], "opp": []})
    for e in events(a.id):
        d = e.get("data") if isinstance(e.get("data"), dict) else {}
        if e.get("undone") or not d.get("cardName") or e.get("type") not in ("CARD_PLAYED", "CARD_INKED", "CARD_QUESTED", "CHALLENGE", "CARD_BANISHED"):
            continue
        who = "me" if str(e.get("player")) == str(seat) else "opp"
        turns[e.get("turnNumber")][who].append(e["type"].replace("CARD_", "").lower() + ": " + d["cardName"])
    out({"id": a.id, "result": r.get("result"), "me": r.get("your_deck_colors"), "opp": r.get("opp_deck_colors"),
         "seat": seat, "starting_hand": r.get("starting_hand"), "mulliganed": r.get("mulliganed"), "kept": r.get("kept"),
         "opponent_deck_guess": archetype({**r, "_id": a.id}),
         "turns": {str(k): v for k, v in sorted(turns.items(), key=lambda kv: (kv[0] is None, kv[0] or 0))}})


def cmd_card(a):
    cards = json.loads((REPO/"site/data/cards.json").read_bytes())["cards"]
    hits, seen = [], set()
    for c in cards:
        n = c.get("name_en") or ""
        if a.text.lower() in n.lower() and "(" not in n and n not in seen:
            seen.add(n)
            hits.append({k: c.get(k) for k in ("name_en", "ink_color", "card_type", "ink_cost", "inkable", "strength",
                                               "willpower", "lore", "classification", "ability_text", "set_code")})
    out(hits[:10])


def latest(path):
    try:
        return json.loads(path.read_bytes())
    except (OSError, ValueError):
        return None


def cmd_findings(a):
    run = LAB/"p0-private-export/latest-run"
    rep = latest(run/"report.json") or {}
    swaps = {k: latest(LAB/"swap-lab"/(k + ".json")) for k in ("screen", "confirm")}
    out({"gates": rep.get("gates"), "calibration": rep.get("continuation_calibration") or rep.get("calibration"),
         "mulligan_review": [{k: m.get(k) for k in ("game", "opp_archetype", "observed", "observed_win_rate", "observed_guide_conflicts", "comparisons")}
                             for m in rep.get("mulligan_review") or []][:10],
         "swap_lab": {k: v and {"suggestions": [s["text"] for s in v.get("suggestions", [])[:10]],
                                "tradeoffs": v.get("tradeoffs", [])[:10], "complete": v.get("complete"),
                                "base_win_rates": v.get("base_win_rates")} for k, v in swaps.items()},
         "replay_fetch": latest(LAB/"replay-fetch-status.json"),
         "caveat": "simulated games are bot vs bot: a reason to test, not proof"})


def cmd_swap(a):
    env = dict(os.environ, SWAP_SWAPS=";".join(a.swaps), SWAP_TAG="ask-" + time.strftime("%Y%m%d%H%M%S"))
    p = subprocess.run(["sh", str(REPO/"tools/p0/swap_lab.sh")], env=env, capture_output=True, text=True)
    res = latest(LAB/"swap-lab"/(env["SWAP_TAG"] + ".json"))
    out({"exit": p.returncode, "log_tail": p.stderr[-800:] if p.returncode else "",
         "result": res and {"base_win_rates": res["base_win_rates"], "variants": res["variants"], "suggestions": res["suggestions"]}})


def load_beliefs():
    p = MIND/"beliefs.json"
    return json.loads(p.read_bytes()) if p.exists() else []


def save_beliefs(b):
    MIND.mkdir(parents=True, exist_ok=True)
    tmp = MIND/"beliefs.json.tmp"
    tmp.write_text(json.dumps(b, ensure_ascii=False, indent=1))
    tmp.replace(MIND/"beliefs.json")


def cmd_beliefs(a):
    b = load_beliefs()
    out([x for x in b if a.all or x["status"] == "open" or x["status"] == "confirmed"])


def cmd_believe(a):
    b = load_beliefs()
    today = time.strftime("%Y-%m-%d")
    x = {"id": max([y["id"] for y in b] or [0]) + 1, "claim": a.claim, "topic": a.topic, "confidence": a.confidence,
         "status": "open", "evidence": [{"date": today, "text": a.evidence}], "created": today, "updated": today}
    b.append(x)
    save_beliefs(b)
    out(x)


def cmd_revise(a):
    b = load_beliefs()
    x = next((y for y in b if y["id"] == a.id), None)
    if not x:
        return out({"error": "no such belief"})
    today = time.strftime("%Y-%m-%d")
    if a.evidence:
        x["evidence"].append({"date": today, "text": a.evidence, "confidence_before": x["confidence"]})
    if a.confidence is not None:
        x["confidence"] = a.confidence
    if a.status:
        x["status"] = a.status
    x["updated"] = today
    save_beliefs(b)
    out(x)


def cmd_journal(a):
    MIND.mkdir(parents=True, exist_ok=True)
    with (MIND/"journal.md").open("a") as f:
        f.write(f"\n## {time.strftime('%Y-%m-%d %H:%M')}\n{a.text}\n")
    print("ok")


def cmd_status(a):
    rows = reports()
    out({"games": len(rows), "last_game": rows[-1]["_date"] if rows else None,
         "replays": len(list((DUELS/"replays").glob("*.replay.gz"))) if (DUELS/"replays").exists() else 0,
         "beliefs_open": sum(1 for x in load_beliefs() if x["status"] == "open"),
         "mind_dir": str(MIND), "meta_lists": (ENGINE/"decks/meta-s14").is_dir(),
         "replay_fetch": (latest(LAB/"replay-fetch-status.json") or {}).get("result")})


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest="cmd", required=True)
    s.add_parser("status")
    x = s.add_parser("record"); x.add_argument("--days", type=int, default=0)
    x = s.add_parser("games"); x.add_argument("--last", type=int, default=20); x.add_argument("--result"); x.add_argument("--opp")
    x = s.add_parser("game"); x.add_argument("id")
    x = s.add_parser("card"); x.add_argument("text")
    s.add_parser("findings")
    x = s.add_parser("swap"); x.add_argument("swaps", nargs="+")
    x = s.add_parser("beliefs"); x.add_argument("--all", action="store_true")
    x = s.add_parser("believe"); x.add_argument("claim"); x.add_argument("--evidence", required=True)
    x.add_argument("--confidence", type=float, required=True); x.add_argument("--topic", default="")
    x = s.add_parser("revise"); x.add_argument("id", type=int); x.add_argument("--confidence", type=float)
    x.add_argument("--evidence"); x.add_argument("--status", choices=["open", "confirmed", "refuted", "dropped"])
    x = s.add_parser("journal"); x.add_argument("text")
    a = p.parse_args()
    globals()["cmd_" + a.cmd](a)


if __name__ == "__main__":
    main()
