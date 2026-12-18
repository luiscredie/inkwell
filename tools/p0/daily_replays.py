"""Daily step: fetch new native Duels replays on their own, from the existing daily hook.

The token is read from a private file that only your user can read; it is sent only to
duels.ink (see fetch_replays.py). Save it once with:  python3 daily_replays.py --save-token
Each run asks the history from two days before the last success, downloads what is missing
within a time budget, and records a status file. Failures are recorded, never raised.
"""
import fcntl
import getpass
import json
import os
from pathlib import Path
import stat
import sys
import time

BASE = Path.home()/".local/share/inkwell-ai-lab"
TOKEN_FILE = Path.home()/".config/inkwell-ai-lab/duels-token"
SYNC_TOKEN_FILE = TOKEN_FILE.with_name("duels.token")  # saved by duels_connect.py; same duels.ink token
OUT = BASE/"duels/replays"
STATUS = BASE/"replay-fetch-status.json"


def read_token():
    saved = [f for f in (TOKEN_FILE, SYNC_TOKEN_FILE) if f.exists()]
    if not saved:
        return None, "no token saved (run: python3 daily_replays.py --save-token)"
    path = max(saved, key=lambda f: f.lstat().st_mtime)  # the most recently saved one
    st = path.lstat()
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
        return None, "token file must be a regular file of yours with mode 600"
    token = path.read_text().strip()
    return (token, None) if token else (None, "token file is empty")


def save_token():
    token = getpass.getpass("Duels token: ").strip()
    if not token:
        raise SystemExit("nothing saved")
    TOKEN_FILE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(TOKEN_FILE.with_suffix(".tmp"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(token)
    TOKEN_FILE.with_suffix(".tmp").replace(TOKEN_FILE)
    print("saved to", TOKEN_FILE)


def run(minutes):
    prior = json.loads(STATUS.read_text()) if STATUS.exists() else {}
    status = {"started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "last_success": prior.get("last_success")}
    token, problem = read_token()
    if problem:
        status.update(result="skipped", reason=problem)
    else:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import fetch_replays
        fetch_replays.TOKEN = token
        fetch_replays.DEADLINE = time.monotonic() + 60 * minutes
        start = "2025-01-01T00:00:00Z"
        if prior.get("last_success"):
            start = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.mktime(time.strptime(prior["last_success"], "%Y-%m-%dT%H:%M:%SZ")) - 2 * 86400))
        before = len(list(OUT.glob("*.replay.gz"))) if OUT.exists() else 0
        try:
            fetch_replays.main("all", str(OUT), start)
            status.update(result="ok", last_success=status["started"])
        except SystemExit as exc:
            status.update(result="partial", reason=str(exc))
        except Exception as exc:  # network, API changes: recorded, retried next day
            status.update(result="failed", reason=f"{type(exc).__name__}: {exc}")
        status["new_replays"] = (len(list(OUT.glob("*.replay.gz"))) if OUT.exists() else 0) - before
    status["finished"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    BASE.mkdir(parents=True, exist_ok=True)
    STATUS.with_suffix(".tmp").write_text(json.dumps(status, indent=1))
    STATUS.with_suffix(".tmp").replace(STATUS)
    return status


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1:] == ["--save-token"]:
        save_token()
    else:
        BASE.mkdir(parents=True, exist_ok=True)
        with (BASE/".replay-fetch.lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise SystemExit("another fetch is running")
            print(json.dumps(run(float(os.environ.get("INKWELL_REPLAY_MINUTES", "20")))))
