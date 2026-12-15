"""Export local, private Observer/Duels pairs incrementally from the existing daily hook."""
import argparse
import ast
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

def atomic(path, data, mode=0o600):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    try:
        temp.chmod(mode)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)

def export(root, dest):
    dest.mkdir(parents=True, exist_ok=True, mode=0o700)
    if dest.stat().st_mode & 0o077:
        raise ValueError("Output must be a private directory")
    with (dest/"lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        ledger = dest/"hashes.json"
        prior = json.loads(ledger.read_bytes()) if ledger.exists() else {}
        with tempfile.NamedTemporaryFile(dir=dest, suffix=".tmp") as buffer:
            manifest = {}
            with ZipFile(buffer,"w",ZIP_DEFLATED) as archive:
                for log in sorted((root/"gamelogs").glob("*.logs.gz")):
                    uid = log.name[:-8]
                    if not re.fullmatch(r"[0-9a-fA-F-]{36}",uid): continue
                    report = root/"observer"/(uid+".json")
                    if log.is_symlink() or report.is_symlink() or not report.is_file(): continue
                    pair = {p.relative_to(root).as_posix():p.read_bytes() for p in (log,report)}
                    digests = {k:hashlib.sha256(v).hexdigest() for k,v in pair.items()}
                    if digests == prior.get(uid): continue
                    manifest[uid] = digests
                    for name,data in pair.items(): archive.writestr(name,data)
                if not manifest: return 0
                meta = json.dumps(manifest,sort_keys=True).encode()
                archive.writestr("manifest.json",meta)
            buffer.flush()
            os.fsync(buffer.fileno())
            final = dest/(hashlib.sha256(meta).hexdigest()+".zip")
            if not final.exists(): os.link(buffer.name,final)
            atomic(ledger,json.dumps({**prior,**manifest}).encode())
            return len(manifest)

def install(entry, dest):
    # The existing scheduled entry names the daily archive. Never create a second task.
    entry = entry.resolve(strict=True)
    data = entry.read_bytes()
    marker = "# Inkwell private incremental export v1"
    body = data.decode("utf-8")
    script = dest/"export_daily.py"
    block = (marker+"\nif __name__ == '__main__':\n    import atexit, subprocess, sys\n"
             +"    atexit.register(subprocess.run, [sys.executable, "+repr(str(script))+"])\n")
    if marker not in body and "BEGIN Inkwell Sparring daily" not in body:
        raise ValueError("Existing Sparring daily hook not found in this entry")
    if marker in body and block not in body: raise ValueError("Different existing export hook")
    atomic(script,Path(__file__).read_bytes())
    if block in body: return
    pos=body.index("# BEGIN Inkwell Sparring daily")
    updated=body[:pos]+block+body[pos:]
    ast.parse(updated)
    backup=dest/("entry-"+hashlib.sha256(data).hexdigest()+".bak")
    if not backup.exists(): atomic(backup,data)
    if entry.read_bytes()!=data: raise ValueError("Entry changed")
    atomic(entry,updated.encode(),entry.stat().st_mode & 0o777)

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--connect-existing",type=Path)
    args=p.parse_args()
    base=Path.home()/".local/share/inkwell-ai-lab"
    dest=base/"p0-private-export"
    print("Updated pairs:",export(base/"duels",dest))
    if args.connect_existing: install(args.connect_existing,dest)
