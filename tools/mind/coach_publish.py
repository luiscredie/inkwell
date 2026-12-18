#!/usr/bin/env python3
"""Publish Inkkeeper turn comments on the site's Coach page, signed in as the Inkkeeper coach account.

  coach_publish.py --save-password        ask for the account password and keep it on this PC (0600)
  coach_publish.py DRAFTS.json            dry run: only prints what would be sent, no network
  coach_publish.py DRAFTS.json --publish  post the comments that are not there yet

DRAFTS.json: {"since": ISO time, "notes": [{"game_id", "anchor": {"kind": "turn", "turn": n}, "body"}]}.
Only these fields leave the PC. The site's own rules decide what the account may read and write; only players
with the AI coach enabled (public.ai_coach_access, set by an admin) get notes, and the database enforces it too.
"""
import argparse, datetime, getpass, json, os, pathlib, re, sys, urllib.error, urllib.parse, urllib.request

URL = "https://sorefaetiaebmjploanp.supabase.co"
KEY = "sb_publishable_RkAWW-ENz70CXA6_QV7aHw_MpfD7Gn2"  # public key, the one the site itself serves
EMAIL = "inkkeeper@inkwell.com.br"
PASSWORD = pathlib.Path.home() / ".config/inkwell-ai-lab/inkkeeper-password"


def call(path, token=None, body=None, prefer=None):
    headers = {"apikey": KEY, "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if prefer:
        headers["Prefer"] = prefer
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(URL + path, data=data, headers=headers, method="GET" if body is None else "POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{path.split('?')[0]}: HTTP {e.code}")  # never echo the request: it may hold the password
    return json.loads(raw) if raw else None


def save_password():
    value = getpass.getpass("Inkkeeper password: ")
    if not value:
        raise SystemExit("empty password, nothing saved")
    PASSWORD.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(PASSWORD, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(value)
    os.chmod(PASSWORD, 0o600)
    print("saved")


def load(path):
    d = json.loads(pathlib.Path(path).read_text())
    since = datetime.datetime.fromisoformat(d["since"])
    if since.tzinfo is None:
        raise SystemExit("since needs a time zone")
    for n in d["notes"]:
        a = n["anchor"]
        if set(n) != {"game_id", "anchor", "body"} or a.get("kind") != "turn" or type(a.get("turn")) is not int or set(a) != {"kind", "turn"}:
            raise SystemExit("bad note: " + str(n.get("game_id")))
        if not 1 <= len(n["body"]) <= 4000:
            raise SystemExit("bad body length: " + n["game_id"])
    return since, d["notes"]


def sign_in():
    if not PASSWORD.exists():
        raise SystemExit("no password saved: run coach_publish.py --save-password")
    token = call("/auth/v1/token?grant_type=password", body={"email": EMAIL, "password": PASSWORD.read_text().rstrip("\r\n")})["access_token"]
    me = call("/auth/v1/user", token)["id"]
    linked = {r["owner_id"] for r in call("/rest/v1/coach_links?select=owner_id&coach_email=eq." + urllib.parse.quote(EMAIL), token)}
    allowed = {r["user_id"]: datetime.datetime.fromisoformat(r["since"]) for r in call("/rest/v1/ai_coach_access?select=user_id,since&enabled=eq.true", token)}
    return token, me, {o: s for o, s in allowed.items() if o in linked}  # added the coach, and an admin gave the AI coach: {player: since}


def site_games(owner, since, token=None):
    """The player's games on the site played from `since` on, as {game_id, played_at, log}, that the coach can read."""
    token = token or sign_in()[0]
    q = urllib.parse.quote(since.isoformat())
    return call(f"/rest/v1/game_logs?select=game_id,played_at,log&user_id=eq.{owner}&played_at=gte.{q}&order=played_at", token)


def fetch_replays(owner, dest, token=None):
    """Copy into `dest` the player's native replays the site keeps for the Inkkeeper (bucket coach-replays, filled by
    duels-sync with the player's own duels.ink token). Files already here are skipped. Returns the new file names."""
    token = token or sign_in()[0]
    if not re.fullmatch(r"[0-9a-f-]{36}", owner):
        raise ValueError("bad owner id")
    rows = call("/storage/v1/object/list/coach-replays", token, {"prefix": owner + "/", "limit": 1000}) or []
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    got = []
    for r in rows:
        name = str(r.get("name", ""))
        if not re.fullmatch(r"[0-9a-f-]{36}\.[0-9a-f-]{36}\.replay\.gz", name) or (dest / name).exists():
            continue
        req = urllib.request.Request(f"{URL}/storage/v1/object/authenticated/coach-replays/{owner}/{name}",
                                     headers={"apikey": KEY, "Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(req, timeout=60) as f:
                raw = f.read(2_000_000)
        except urllib.error.HTTPError as e:
            raise SystemExit(f"coach-replays: HTTP {e.code}")
        tmp = dest / (name + ".part")
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
            f.write(raw)
        tmp.replace(dest / name)
        got.append(name)
    return got


def thread(game_ids):
    """Every note on these games that the coach can read, oldest first: its own and the players' (the replies)."""
    token, me, owners = sign_in()
    ids = urllib.parse.quote("(" + ",".join(f'"{g}"' for g in sorted(game_ids)) + ")")
    rows = call(f"/rest/v1/game_notes?select=id,owner_id,game_id,author,anchor,body,created_at&game_id=in.{ids}&order=created_at", token)
    return [dict(r, by_coach=r["author"] == me) for r in rows if r["owner_id"] in owners and r["author"] in (me, r["owner_id"])]


def publish(since, notes):
    token, me, owners = sign_in()
    ids = urllib.parse.quote("(" + ",".join(f'"{g}"' for g in sorted({n["game_id"] for n in notes})) + ")")
    # the opponent may have the same game on the site: keep only players who added this coach
    games = {}
    for r in call(f"/rest/v1/game_logs?select=user_id,game_id,played_at,turns:log->turns&game_id=in.{ids}", token):
        if r["user_id"] in owners:
            games.setdefault(r["game_id"], []).append(r)
    mine = f"/rest/v1/game_notes?select=owner_id,game_id,anchor,body&author=eq.{me}&game_id=in.{ids}"
    key = lambda o, g, a, b: (o, g, a.get("kind"), a.get("turn"), b.strip())  # same text on the same turn = already there
    there = {key(r["owner_id"], r["game_id"], r["anchor"], r["body"]) for r in call(mine, token)}
    todo, skipped = [], 0
    for n in notes:  # check everything before the first write
        found = games.get(n["game_id"], [])
        if len(found) != 1:
            raise SystemExit(f"{n['game_id']}: {len(found)} readable games, nothing published")
        g = found[0]
        if datetime.datetime.fromisoformat(g["played_at"].replace("Z", "+00:00")) < max(since, owners[g["user_id"]]):
            raise SystemExit(f"{n['game_id']}: played before {since}, nothing published")
        if not any(t.get("number") == n["anchor"]["turn"] and t.get("player") == "p1" for t in g["turns"] or []):
            raise SystemExit(f"{n['game_id']}: turn {n['anchor']['turn']} is not the player's on the site, nothing published")
        if key(g["user_id"], n["game_id"], n["anchor"], n["body"]) in there:
            skipped += 1
        else:
            todo.append(dict(n, owner_id=g["user_id"], author_name="Inkkeeper"))
    if todo:
        call("/rest/v1/game_notes", token, todo, "return=minimal")  # one request: all or none
    there = {key(r["owner_id"], r["game_id"], r["anchor"], r["body"]) for r in call(mine, token)}
    missing = [n["game_id"] for n in todo if key(n["owner_id"], n["game_id"], n["anchor"], n["body"]) not in there]
    print(f"published {len(todo) - len(missing)}, already there {skipped}, missing {len(missing)}")
    return 1 if missing else 0


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("drafts", nargs="?")
    p.add_argument("--publish", action="store_true")
    p.add_argument("--save-password", action="store_true")
    a = p.parse_args()
    if a.save_password:
        return save_password()
    if not a.drafts:
        p.error("drafts file needed")
    since, notes = load(a.drafts)
    if a.publish:
        return publish(since, notes)
    for n in notes:
        print(f"{n['game_id']} turn {n['anchor']['turn']}\n  {n['body']}\n")
    print(f"dry run: {len(notes)} notes, nothing sent")


if __name__ == "__main__":
    sys.exit(main())
