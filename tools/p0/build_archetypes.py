"""Empirical opponent decklists from your own game history (Observer + gamelogs).

For each game the opponent archetype is the meta-s14 list that best covers the cards the
opponent PLAYED (>=60%). For each requested game, a leave-one-out list is built from every
other game of that archetype: meta cards never seen in >=10 games are dropped, cards played in
>=30% of games are added (copies = most seen in one game, max 4), then trimmed/padded to 60.
Also records the opponent's mulligan count per game when the log has it.

usage: python3 build_archetypes.py DUELS_DIR META_DIR ENGINE_CARDS_JSON OUT_DIR GAME_IDS_CSV
"""
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path
import sys


def deck(path):
    out = Counter()
    for line in path.read_text().splitlines():
        if line.strip() and line[0].isdigit():
            n, name = line.split(" ", 1)
            out[name.strip()] += int(n)
    return out


def opponent_mulligan(events, opp):
    for e in events:
        if "MULLIGAN" in str(e.get("type", "")).upper() and str(e.get("player")) == str(opp):
            data = e.get("data") or {}
            for v in data.values():
                if isinstance(v, int) and 0 <= v <= 7:
                    return v
                if isinstance(v, list) and len(v) <= 7:
                    return len(v)
    return None


def main(duels, meta_dir, engine_cards, out, games):
    duels, out = Path(duels), Path(out)
    out.mkdir(parents=True, exist_ok=True)
    allowed = {c["fullName"] for c in json.loads(Path(engine_cards).read_text(encoding="utf-8"))["cards"]}
    meta = {f.stem: deck(f) for f in sorted(Path(meta_dir).glob("*.deck"))}
    played, archetype, mull, mull_types, result = {}, {}, {}, Counter(), {}
    for report in sorted((duels/"observer").glob("*.json")):
        uid = report.stem
        log = duels/"gamelogs"/(uid + ".logs.gz")
        try:
            raw = json.loads(report.read_bytes())
            seat = raw.get("your_player")
            with gzip.open(log, "rt") as f:
                events = json.load(f)
        except (OSError, ValueError):
            continue
        if seat not in (1, 2, "1", "2"):
            continue
        opp = 3 - int(seat)
        result[uid] = str(raw.get("result"))
        mull_types.update(e["type"] for e in events if "MULLIGAN" in str(e.get("type", "")).upper())
        mull[uid] = opponent_mulligan(events, opp)
        seen = Counter(e["data"]["cardName"] for e in events if e.get("type") == "CARD_PLAYED" and not e.get("undone")
                       and str(e.get("player")) == str(opp) and isinstance(e.get("data"), dict) and e["data"].get("cardName"))
        if not seen:
            continue
        cover = {k: len(set(seen) & set(v)) / len(seen) for k, v in meta.items()}
        best = max(cover, key=cover.get)
        if cover[best] >= 0.6:
            played[uid], archetype[uid] = seen, best
    summary = {"games_by_archetype": dict(Counter(archetype.values())), "mulligan_event_types": dict(mull_types),
               "opponent_mulligan_known": sum(v is not None for v in mull.values()), "lists": {},
               # Your real record per archetype, to set beside the guide's ladder numbers.
               "result_values": dict(Counter(result.values())),
               "record_by_archetype": {a: {"games": n, "wins": sum(1 for g in archetype if archetype[g] == a and "win" in result.get(g, "").lower())}
                                       for a, n in Counter(archetype.values()).items()}}
    for uid in [g for g in (archetype if games == "*" else games.split(",")) if g in archetype]:
        a = archetype[uid]
        others = [played[g] for g in played if archetype[g] == a and g != uid]
        freq = Counter(c for s in others for c in s)
        most = defaultdict(int)
        for s in others:
            for c, n in s.items():
                most[c] = max(most[c], min(n, 4))
        lst = Counter(meta[a])
        if len(others) >= 10:
            for c in list(lst):
                if not freq[c]:
                    del lst[c]
        for c, f in freq.items():
            if c in allowed and c not in lst and f >= 0.3 * len(others):
                lst[c] = most[c]
        rank = sorted(lst, key=lambda c: (freq[c], meta[a][c], c))
        while sum(lst.values()) > 60:
            c = next(x for x in rank if lst[x] > 0)
            lst[c] -= 1
            if not lst[c]:
                del lst[c]
                rank.remove(c)
        for c in reversed(rank):
            while sum(lst.values()) < 60 and lst[c] < 4:
                lst[c] += 1
        (out/(uid + ".deck")).write_text("".join(f"{n} {c}\n" for c, n in sorted(lst.items()) if n))
        summary["lists"][uid] = {"archetype": a, "games_used": len(others), "opponent_mulligan": mull.get(uid),
                                 "changed_from_meta": sorted(set(lst) ^ set(meta[a]))}
    (out/"summary.json").write_text(json.dumps(summary))
    print(json.dumps({k: v for k, v in summary.items() if k != "lists"}))


if __name__ == "__main__":
    main(*sys.argv[1:])
