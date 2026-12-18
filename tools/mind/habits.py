#!/usr/bin/env python3
"""The player's habits across all their Duels replays: what leaks, how often, whether it is getting better.

  habits.py                 read new replays, print the report (also saved as habits/report.md)
  habits.py --json          the same numbers as JSON (for the Inkkeeper and coach_auto)
  habits.py --since DAYS    only games of the last DAYS days in the rates and examples

Only what the replay proves is counted, on the player's own turns, at the moment they ended the turn:
  missed_ink    in one of their first 4 turns, no card added to ink with 2+ cards in hand, one of them inkable
  idle_ink      2+ ink left unused while a card in hand cost no more than that (base cost; ink added this turn is
                counted as spent because the newest ink always shows ready)
  idle_safe     a ready character that could quest (dry, lore > 0, no "can't quest") did not, and the opponent had
                no character on the board at all: questing was free
  lethal_missed the player's lore plus the lore of the characters that could still quest reached 20 and they ended
                the turn anyway
A habit is a count of turns; the report also shows how games went with and without it (an association, not proof:
a player who is losing also leaves more ink unused). Data stay on this PC.
"""
import argparse, collections, datetime, gzip, json, math, os, pathlib, re, sys
from concurrent.futures import ProcessPoolExecutor

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1] / "src")]
from strategic_v4_replay import ReplayError, read_replays, replay_frames

LAB = pathlib.Path.home() / ".local/share/inkwell-ai-lab"
REPLAYS, OUT = LAB / "duels/replays", LAB / "habits"
CACHE = OUT / "games.jsonl.gz"
VERSION = 4  # bump when what a game row holds changes: rows of another version are read again
HABITS = {"missed_ink": "seus 4 primeiros turnos sem colocar tinta (com 2+ cartas na mão, alguma inkable)",
          "idle_ink": "turnos com 2+ de tinta parada podendo jogar uma carta da mão",
          "idle_safe": "turnos com personagem que podia dar quest de graça (oponente sem personagens) e ficou parado",
          "lethal_missed": "turnos que acabaram com lore para ganhar ainda na mesa"}
NO_QUEST = re.compile(r"can'?t quest|cannot quest|can'?t ready", re.I)
EARLY = {"missed_ink": 4}  # later, stopping at 4-5 ink can be a plan
MIN_COMPARE = 30
FOR_MODEL = {"missed_ink": "one of the player's first 4 turns ended WITHOUT adding a card to the inkwell, with 2+ cards in hand and one inkable",
             "idle_ink": "2+ ink left unspent while a card in hand cost no more than that",
             "idle_safe": "a character that could quest stayed ready while the opponent had no character at all",
             "lethal_missed": "the turn ended with enough questing lore on the board to win"}
SESSION_GAP = datetime.timedelta(minutes=40)


def played_at(gid):  # UUIDv7: the first 48 bits are the time
    return datetime.datetime.fromtimestamp(int(gid.replace("-", "")[:12], 16) / 1000, datetime.timezone.utc)


def can_quest(c):
    """A ready, dry character that has not quested and nothing visible stops from questing."""
    if c.get("type") != "character" or c.get("exerted") or c.get("justPlayed") or c.get("hasQuestedThisTurn"):
        return False
    if not c.get("lore") or any(a.get("ability") == "Reckless" for a in c.get("abilities") or []):
        return False
    effects = json.dumps(c.get("appliedEffects") or [])
    return not NO_QUEST.search(c.get("rulesText") or "") and not NO_QUEST.search(effects.replace("_", " "))


def ready_ink(m, inked):
    ready = sum(not c.get("exerted") for c in m["inkwell"])
    return max(0, ready - 1) if inked else ready  # the card inked this turn always shows ready


def turn_row(k, first, s, me_won_now):
    m, o = s["myPlayer"], s["opponent"]
    inked = bool(s.get("hasInkedThisTurn"))
    hand = [c for c in m["hand"] if isinstance(c, dict) and c.get("fullName")]
    spare = ready_ink(m, inked)
    cheapest = min((c.get("cost") or 99 for c in hand), default=99)
    questers = [c for c in m["field"] if can_quest(c)]
    idle_lore = sum(c.get("lore") or 0 for c in questers)
    opp_chars = [c for c in o["field"] if c.get("type") == "character"]
    win_at = 25 if re.search(r"25 lore", json.dumps([c.get("rulesText") for c in m["field"] + o["field"]])) else 20
    r = {"k": k, "site": 2 * k - 1 if first else 2 * k, "ink": len(m["inkwell"]), "inked": inked, "spare": spare, "hand": len(hand),
         "missed_ink": not inked and len(hand) >= 2 and any(c.get("inkable") for c in hand),  # judged only in the first 4 turns
         "idle_ink": spare >= 2 and cheapest <= spare,
         "idle_safe": bool(questers) and not opp_chars,
         "lethal_missed": not me_won_now and m["lore"] < win_at <= m["lore"] + idle_lore,
         "idle_lore": idle_lore, "lore": m["lore"], "opp_lore": o["lore"]}
    r["examples"] = {"idle_ink": [c["fullName"] for c in hand if (c.get("cost") or 99) <= spare][:3] if r["idle_ink"] else [],
                     "idle": [c["fullName"] for c in questers][:3]}
    return r


def colors(seen):
    n = collections.Counter(x for cs in seen.values() for x in cs)
    return "/".join(sorted(x.capitalize() for x, v in n.most_common(2) if v >= 2)) or "?"


def game_row(g):
    me = g["perspective"]
    first, turns, k, row, last, conceded, mull, hand_ids = None, [], 0, None, None, None, 0, set()
    mine, opp = {}, {}
    for f, s, _ in replay_frames(g):  # s is patched in place: keep only what is computed from it
        a, by_me = f["actionType"], f.get("player") == me
        m, o = s["myPlayer"], s["opponent"]
        if s.get("firstPlayer"):  # the base snapshot can name a default before the choice: keep the latest
            first = s["firstPlayer"] == me
        ids = {c.get("instanceId") for c in m["hand"] if isinstance(c, dict)}
        if a == "MULLIGAN" and by_me:
            mull = len(hand_ids - ids)
        hand_ids = ids
        if a == "CONCEDE":
            conceded = "me" if by_me else "opp"
        for c in m["field"] + m["hand"]:
            if isinstance(c, dict) and c.get("instanceId"):
                mine[c["instanceId"]] = c.get("colors") or []
        for c in o["field"]:
            if isinstance(c, dict) and c.get("instanceId"):
                opp[c["instanceId"]] = c.get("colors") or []
        if a == "END_TURN" and by_me:
            k += 1  # a turn with no action has no row but still counts
            if row is not None:
                row.update(k=k, site=2 * k - 1 if first else 2 * k)
                turns.append(row)
        if s.get("currentPlayer") == me and s.get("status", "playing") == "playing" and a not in ("BASE_SNAPSHOT", "MULLIGAN", "END_TURN"):
            row = turn_row(0, first, s, False)
        elif a == "END_TURN":
            row = None
        last = (m["lore"], o["lore"])
    result = "win" if g.get("winner") == me else "loss" if g.get("winner") else "other"
    return {"v": VERSION, "id": g["gameId"], "at": played_at(g["gameId"]).isoformat(), "result": result, "first": first,
            "reason": g.get("victoryReason"), "conceded": conceded, "me": colors(mine), "opp": colors(opp), "turns": turns,
            "final": list(last) if last else None, "mulligan": mull}


def read_file(p):
    rows = []
    try:
        for g in read_replays(p):
            try:
                rows.append(game_row(g))
            except (ReplayError, KeyError, TypeError, ValueError) as e:
                rows.append({"v": VERSION, "id": g.get("gameId"), "error": type(e).__name__})
    except (OSError, ValueError, EOFError) as e:
        rows.append({"v": VERSION, "id": None, "file": p.name, "error": type(e).__name__})
    return p.name, rows


def load():
    cache = {}
    if CACHE.exists():
        with gzip.open(CACHE, "rt") as f:
            for line in f:
                r = json.loads(line)
                if r.get("v") == VERSION:
                    cache[r.get("file") or r["id"]] = r
    uuid = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
    todo = [p for p in sorted(REPLAYS.glob("*.replay.gz")) if not ((m := uuid.search(p.name)) and m.group() in cache) and p.name not in cache]
    if todo:
        with ProcessPoolExecutor(max(1, min(8, (os.cpu_count() or 2) // 2))) as ex:
            for name, rows in ex.map(read_file, todo, chunksize=8):
                for r in rows:
                    cache[r["id"] or name] = r if r["id"] else {**r, "file": name}
        OUT.mkdir(mode=0o700, exist_ok=True)
        tmp = CACHE.with_suffix(".tmp")
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as raw, gzip.open(raw, "wt") as f:
            for r in cache.values():
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        tmp.replace(CACHE)
    return sorted((r for r in cache.values() if r.get("turns") is not None), key=lambda r: r["at"])


def sessions(games):
    """Index of each game in its sitting and the result of the game before it."""
    last = None
    for g in games:
        t = datetime.datetime.fromisoformat(g["at"])
        if last and t - datetime.datetime.fromisoformat(last["at"]) < SESSION_GAP:
            g["nth"], g["after"] = last["nth"] + 1, last["result"]
            g["streak"] = last["streak"] + 1 if last["result"] == "loss" else 0
        else:
            g["nth"], g["after"], g["streak"] = 1, None, 0
        last = g


def wr(gs):
    n = sum(g["result"] in ("win", "loss") for g in gs)
    return (sum(g["result"] == "win" for g in gs) / n if n else None), n


def mh_diff(games, flag):
    """Win-rate difference, games with the flag minus without, averaged within (deck, play/draw) groups
    (each group weighted by how many games it gives both sides)."""
    groups = collections.defaultdict(lambda: ([], []))
    for g in games:
        if g["result"] in ("win", "loss"):
            groups[(g["me"], g["first"])][0 if flag(g) else 1].append(g["result"] == "win")
    num = den = 0
    for a, b in groups.values():
        if a and b:
            w = len(a) * len(b) / (len(a) + len(b))
            num += w * (sum(a) / len(a) - sum(b) / len(b))
            den += w
    return (num / den if den else None), sum(len(a) for a, _ in groups.values())


def per_turn(games, h, early=None):
    early = EARLY.get(h, early)
    ts = [t for g in games for t in g["turns"] if early is None or t["k"] <= early]
    return (sum(t[h] for t in ts) / len(ts) if ts else None), len(ts)


def report(games, days):
    sessions(games)
    now = datetime.datetime.now(datetime.timezone.utc)
    recent = [g for g in games if now - datetime.datetime.fromisoformat(g["at"]) <= datetime.timedelta(days=days)]
    months = collections.defaultdict(list)
    for g in games:
        months[g["at"][:7]].append(g)
    out = {"games": len(games), "since_days": days, "recent_games": len(recent), "habits": {}, "months": {}, "sitting": {}, "starts": {}}
    for h, text in HABITS.items():
        rate, n = per_turn(recent, h)
        early = lambda g, h=h: any(t[h] for t in g["turns"] if t["k"] <= 4)
        counts = lambda t, h=h: t[h] and t["k"] <= EARLY.get(h, 99)
        diff, n2 = mh_diff(recent, early)
        diff = diff if n2 >= MIN_COMPARE else None  # too few games to say anything
        ex = [{"game": "duels-" + g["id"], "turn": t["site"], "cards": t["examples"]["idle_ink" if h == "idle_ink" else "idle"] if h != "missed_ink" else []}
              for g in reversed(recent) for t in g["turns"] if counts(t)][:5]
        games_with = sum(any(counts(t) for t in g["turns"]) for g in recent)
        out["habits"][h] = {"what": text, "turns_rate": rate, "turns": n, "games_with": games_with,
                            "win_diff_if_in_first_4_turns": diff, "games_compared": n2, "latest": ex}
    for mth, gs in sorted(months.items()):
        out["months"][mth] = {"games": len(gs), "win_rate": wr(gs)[0], **{h: per_turn(gs, h)[0] for h in HABITS}}
    for key, sel in {"1st-2nd game of a sitting": lambda g: g["nth"] <= 2, "3rd-5th": lambda g: 3 <= g["nth"] <= 5,
                     "6th or later": lambda g: g["nth"] >= 6, "right after a win": lambda g: g["after"] == "win",
                     "right after a loss": lambda g: g["after"] == "loss", "after 2+ losses in a row": lambda g: g["streak"] >= 2}.items():
        out["sitting"][key] = dict(zip(("win_rate", "games"), wr([g for g in recent if sel(g)])))
    for key, sel in {"on the play": lambda g: g["first"] is True, "on the draw": lambda g: g["first"] is False,
                     "kept 7": lambda g: g["mulligan"] == 0, "mulliganed 1-2": lambda g: 1 <= g["mulligan"] <= 2,
                     "mulliganed 3+": lambda g: g["mulligan"] >= 3}.items():
        out["starts"][key] = dict(zip(("win_rate", "games"), wr([g for g in recent if sel(g)])))
    early_quit = [g for g in recent if g["conceded"] == "me" and g["final"] and g["final"][1] - g["final"][0] <= 4 and g["final"][1] < 15]
    out["concessions"] = {"mine": sum(g["conceded"] == "me" for g in recent), "close_and_early": len(early_quit),
                          "what": "concedeu com o oponente a 4 de lore ou menos de distância e abaixo de 15"}
    by_deck = collections.defaultdict(list)
    for g in recent:
        by_deck[g["me"]].append(g)
    out["decks"] = {d: {"games": len(gs), "win_rate": wr(gs)[0], **{h: per_turn(gs, h)[0] for h in HABITS}}
                    for d, gs in sorted(by_deck.items(), key=lambda kv: -len(kv[1])) if len(gs) >= 20}
    return out


def pct(x):
    return "-" if x is None else f"{100 * x:.0f}%"


def markdown(r):
    L = [f"# Seus hábitos ({r['recent_games']} partidas dos últimos {r['since_days']} dias; {r['games']} no total)", "",
         "| hábito | % dos turnos | partidas com ele | vitória, quando aparece nos 4 primeiros turnos |", "|---|---|---|---|"]
    for h, x in r["habits"].items():
        d = x["win_diff_if_in_first_4_turns"]
        L.append(f"| {x['what']} | {pct(x['turns_rate'])} | {x['games_with']} | {'-' if d is None else f'{100 * d:+.0f} pontos'} |")
    L += ["", "Diferença de vitória: comparando partidas do mesmo deck e mesma ordem (play/draw). É associação, não prova.", "",
          "## Por mês", "", "| mês | partidas | vitória | " + " | ".join(HABITS) + " |", "|---" * (3 + len(HABITS)) + "|"]
    for m, x in r["months"].items():
        L.append(f"| {m} | {x['games']} | {pct(x['win_rate'])} | " + " | ".join(pct(x[h]) for h in HABITS) + " |")
    L += ["", "## Sessão e começo de partida", "", "| situação | vitória | partidas |", "|---|---|---|"]
    for k, x in {**r["sitting"], **r["starts"]}.items():
        L.append(f"| {k} | {pct(x['win_rate'])} | {x['games']} |")
    c = r["concessions"]
    L += ["", f"Concessões: {c['mine']}; {c['close_and_early']} delas com o jogo ainda perto ({c['what']}).", "", "## Por deck", "",
          "| deck | partidas | vitória | " + " | ".join(HABITS) + " |", "|---" * (3 + len(HABITS)) + "|"]
    for d, x in r["decks"].items():
        L.append(f"| {d} | {x['games']} | {pct(x['win_rate'])} | " + " | ".join(pct(x[h]) for h in HABITS) + " |")
    L += ["", "## Exemplos recentes (turno do site)", ""]
    for h, x in r["habits"].items():
        for e in x["latest"][:3]:
            L.append(f"- {h}: {e['game']} turno {e['turn']}" + (f" ({', '.join(e['cards'])})" if e["cards"] else ""))
    return "\n".join(L) + "\n"


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--json", action="store_true")
    p.add_argument("--since", type=int, default=60, metavar="DAYS")
    a = p.parse_args()
    r = report(load(), a.since)
    md = markdown(r)
    OUT.mkdir(mode=0o700, exist_ok=True)
    for name, text in (("report.md", md), ("report.json", json.dumps(r, ensure_ascii=False, indent=1))):
        with os.fdopen(os.open(OUT / name, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
            f.write(text)
    print(json.dumps(r, ensure_ascii=False, indent=1) if a.json else md)


if __name__ == "__main__":
    main()
