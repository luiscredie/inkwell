"""Download native Duels replays for the matchup games.

usage: DUELS_TOKEN=... python3 fetch_replays.py MATCHUPS.json OUT_DIR [FROM_ISO]

match-history gives the replay_id of each game_id; bulk-replays turns replay_ids into
download URLs. The token is sent only to duels.ink, never to the download hosts.
"""
import json
import os
from pathlib import Path
import sys
import time
import urllib.parse
import urllib.error
import urllib.request

API = "https://duels.ink"
TOKEN = os.environ.get("DUELS_TOKEN", "")
DEADLINE = None  # time.monotonic() limit set by the daily step; downloads stop there and resume next run


def call(path, body=None):
    time.sleep(3.2)  # 20 requests/minute
    req = urllib.request.Request(API + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + TOKEN, "User-Agent": "inkwell-p0",
                                          "Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def dicts(node):
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from dicts(v)
    elif isinstance(node, list):
        for v in node:
            yield from dicts(v)


def history(start):
    end = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    query = {"format": "json", "from": start, "to": end}
    rows, cursor = [], None
    for _ in range(200):
        if cursor:
            query["cursor"] = cursor
        page = call("/api/me/match-history?" + urllib.parse.urlencode(query))
        rows += [d for d in dicts(page) if any("game" in k.lower() for k in d)]
        cursor = page.get("next_cursor") if isinstance(page, dict) else None
        if not cursor:
            return rows
    raise SystemExit("too many pages")


def kind(path):
    head = path.read_bytes()[:2]
    return ".replay.gz" if head == b"\x1f\x8b" else ".match-replay.zip" if head == b"PK" else ".unknown"


def main(matchups, out, start="2025-01-01T00:00:00Z"):
    # "all": every game in the history that has a replay (calibration set).
    wanted = None if matchups == "all" else {x["game_id"] for x in json.loads(Path(matchups).read_text(encoding="utf-8-sig"))}
    out = Path(out)
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    rows = history(start)
    (out/"match-history.json").write_text(json.dumps(rows))
    replay_of = {}
    for row in rows:
        game = (next((v for k, v in row.items() if "game" in k.lower() and "id" in k.lower() and isinstance(v, str)), None)
                if wanted is None else
                next((v for v in row.values() if isinstance(v, str) and v in wanted), None))
        rid = next((v for k, v in row.items() if "replay" in k.lower() and isinstance(v, str) and v), None)
        if game and rid:
            replay_of[rid] = game
    print(f"history rows {len(rows)}; keys {sorted(rows[0]) if rows else []}")
    print(f"wanted games {"all" if wanted is None else len(wanted)}; with replay_id {len(set(replay_of.values()))}")
    if not replay_of:
        return
    have = {p.name.split(".")[1] for p in out.glob("*.replay.gz")}
    todo = sorted(set(replay_of) - have)
    print(f"already downloaded {len(replay_of) - len(todo)}; to fetch {len(todo)}")
    manifest = [call("/api/me/bulk-replays", {"ids": todo[i:i + 500]}) for i in range(0, len(todo), 500)]
    (out/"bulk-replays.json").write_text(json.dumps(manifest))
    got = 0
    for item in dicts(manifest):
        if DEADLINE and time.monotonic() > DEADLINE:
            print(f"time budget reached after {got} new files; next run resumes")
            break
        url = next((v for v in item.values() if isinstance(v, str) and v.startswith("http")), None)
        rid = next((v for v in item.values() if isinstance(v, str) and v in replay_of), None)
        if not url or not rid:
            continue
        headers = {"User-Agent": "inkwell-p0"}
        if urllib.parse.urlparse(url).hostname == "duels.ink":
            headers["Authorization"] = "Bearer " + TOKEN
        tmp = out/(rid + ".part")
        for attempt in range(6):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
                    tmp.write_bytes(r.read())
                break
            except urllib.error.HTTPError as e:
                if e.code != 429 or attempt == 5:
                    # Expired links or other errors: what is on disk stays; rerun to resume.
                    raise SystemExit(f"stopped at {got} new files: HTTP {e.code}; rerun to resume")
                time.sleep(float(e.headers.get("Retry-After") or 30))
        time.sleep(3.1)  # stay under 20 requests/minute
        final = out/(replay_of[rid] + "." + rid + kind(tmp))
        tmp.replace(final)
        got += 1
        print("OK", final.name)
    print(f"downloaded {got}")


if __name__ == "__main__":
    if not TOKEN:
        raise SystemExit("DUELS_TOKEN is not set")
    main(*sys.argv[1:])
