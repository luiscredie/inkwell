"""Rehearse (default) or perform the restore of the daily entry backed up by provenance.py.

rehearse: restores every file into a scratch directory, checks hashes against the backup,
          checks each original destination is writable and reports which live files differ.
restore --confirm: atomically replaces the live files with the backup copies.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

FILES = ("config.json", "entry.py", "daily.pyz")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rehearse(backup):
    backup = Path(backup)
    paths = json.loads((backup/"paths.json").read_text())
    if set(paths) != set(FILES):
        raise ValueError("paths.json does not list exactly " + ", ".join(FILES))
    result = {"backup": str(backup), "files": {}}
    with tempfile.TemporaryDirectory() as tmp:
        for name in FILES:
            src, live = backup/name, Path(paths[name])
            restored = Path(tmp)/name
            shutil.copy2(src, restored)
            row = {"destination": str(live), "backup_sha256": digest(src),
                   "restored_matches": digest(restored) == digest(src),
                   "destination_writable": os.access(live.parent, os.W_OK),
                   "live_sha256": digest(live) if live.is_file() else None}
            row["live_matches_backup"] = row["live_sha256"] == row["backup_sha256"]
            result["files"][name] = row
    result["status"] = "PASS" if all(r["restored_matches"] and r["destination_writable"]
                                     for r in result["files"].values()) else "FAIL"
    return result


def restore(backup):
    check = rehearse(backup)
    if check["status"] != "PASS":
        raise SystemExit("rehearsal failed: " + json.dumps(check))
    for name, row in check["files"].items():
        live = Path(row["destination"])
        fd, tmp = tempfile.mkstemp(dir=live.parent, prefix="." + live.name + ".")
        os.close(fd)
        shutil.copy2(Path(backup)/name, tmp)
        if digest(Path(tmp)) != row["backup_sha256"]:
            os.unlink(tmp)
            raise SystemExit("copy mismatch: " + name)
        os.replace(tmp, live)
    return rehearse(backup)


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) == 1:
        print(json.dumps(rehearse(args[0]), indent=2))
    elif len(args) == 3 and args[0] == "restore" and args[2] == "--confirm":
        print(json.dumps(restore(args[1]), indent=2))
    else:
        raise SystemExit("usage: rollback.py BACKUP | rollback.py restore BACKUP --confirm")
