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
from zipfile import ZipFile, ZIP_DEFLATED, BadZipFile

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

class SourceUnavailable(Exception):
    pass

def private_destination(dest):
    dest.mkdir(parents=True, exist_ok=True, mode=0o700)
    if dest.is_symlink() or dest.stat().st_mode & 0o077:
        raise ValueError("Output must be a private directory")
def export(root, dest):
    gamelogs, observer = root/"gamelogs", root/"observer"
    if any(p.is_symlink() or not p.is_dir() for p in (root, gamelogs, observer)):
        raise SourceUnavailable("diretório Observer/Duels ausente, inacessível ou inválido")
    private_destination(dest)
    for internal in ("lock", "hashes.json"):
        if (dest/internal).is_symlink():
            raise ValueError("Unsafe export metadata")
    with (dest/"lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        ledger = dest/"hashes.json"
        prior = json.loads(ledger.read_bytes()) if ledger.exists() else {}
        covered = set()
        for path in dest.glob("*.zip"):
            manifest = read_manifest(path)
            covered.update(uid for uid, files in manifest.items() if prior.get(uid) == files)
        missing = set(prior) - covered
        prior = {uid: files for uid, files in prior.items() if uid in covered}
        with tempfile.NamedTemporaryFile(dir=dest, suffix=".tmp") as buffer:
            manifest = {}
            available = 0
            unmatched = 0
            with ZipFile(buffer,"w",ZIP_DEFLATED) as archive:
                for log in sorted(gamelogs.glob("*.logs.gz")):
                    uid = log.name[:-8]
                    if not re.fullmatch(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}",uid): continue
                    report = observer/(uid+".json")
                    if log.is_symlink() or report.is_symlink() or not log.is_file() or not report.is_file():
                        unmatched += 1
                        continue
                    available += 1
                    pair = {p.relative_to(root).as_posix():p.read_bytes() for p in (log,report)}
                    digests = {k:hashlib.sha256(v).hexdigest() for k,v in pair.items()}
                    if digests == prior.get(uid): continue
                    missing.discard(uid)
                    manifest[uid] = digests
                    for name,data in pair.items(): archive.writestr(name,data)
                if missing:
                    raise SourceUnavailable("arquivo e original indisponíveis para recuperação")
                if not available:
                    raise SourceUnavailable("nenhum par completo Observer/Duels")
                result = {"status": "updated" if manifest else "unchanged", "updated": len(manifest),
                          "available": available, "unmatched": unmatched}
                if not manifest: return result
                meta = json.dumps(manifest,sort_keys=True).encode()
                archive.writestr("manifest.json",meta)
            buffer.flush()
            os.fsync(buffer.fileno())
            final = dest/(hashlib.sha256(meta).hexdigest()+".zip")
            if not final.exists(): os.link(buffer.name,final)
            atomic(ledger,json.dumps({**prior,**manifest}).encode())
            return result

def read_manifest(path):
    if path.is_symlink() or path.stat().st_mode & 0o077:
        raise ValueError("Unsafe archive")
    with ZipFile(path) as archive:
        meta = archive.read("manifest.json")
        if hashlib.sha256(meta).hexdigest() != path.stem:
            raise ValueError("Manifest mismatch")
        manifest = json.loads(meta)
        expected = ["manifest.json"]
        for uid, files in manifest.items():
            if set(files) != {f"gamelogs/{uid}.logs.gz", f"observer/{uid}.json"}:
                raise ValueError("Unexpected pair")
            for name, digest in files.items():
                expected.append(name)
                with archive.open(name) as stream:
                    h = hashlib.sha256()
                    for chunk in iter(lambda: stream.read(1024*1024), b""):
                        h.update(chunk)
                if h.hexdigest() != digest:
                    raise ValueError("Content mismatch")
        if sorted(archive.namelist()) != sorted(expected):
            raise ValueError("Unexpected archive entry")
    return manifest

def verify_archives(dest):
    ledger = json.loads((dest/"hashes.json").read_bytes())
    found = set()
    archives = sorted(dest.glob("*.zip"))
    for path in archives:
        for uid, files in read_manifest(path).items():
            if ledger.get(uid) == files:
                found.add(uid)
    if not archives or found != set(ledger):
        raise ValueError("Incomplete archive coverage")
    return {"verified_archives": len(archives), "verified_pairs": len(found)}

def install_helpers(dest):
    # The daily replay fetch runs from the export directory, next to this script.
    here = Path(__file__).resolve().parent
    for name in ("daily_replays.py", "fetch_replays.py"):
        if (here/name).is_file(): atomic(dest/name,(here/name).read_bytes())

def install(entry, dest):
    # The existing scheduled entry names the daily archive. Never create a second task.
    entry = entry.resolve(strict=True)
    data = entry.read_bytes()
    marker = "# Inkwell private incremental export v2"
    old = "# Inkwell private incremental export v1"
    body = data.decode("utf-8")
    script = dest/"export_daily.py"
    old_block = (old+"\nif __name__ == '__main__':\n    import atexit, subprocess, sys\n"
                 +"    atexit.register(subprocess.run, [sys.executable, "+repr(str(script))+"])\n")
    block = (marker+"\nif __name__ == '__main__':\n    import atexit, subprocess, sys\n"
             +"    def _inkwell_p0_export():\n"
             +"        try:\n"
             +"            result = subprocess.run([sys.executable, "+repr(str(script))+"], check=False)\n"
             +"            if result.returncode:\n"
             +"                print('[Inkwell P0 export] FAILED:', result.returncode, file=sys.stderr, flush=True)\n"
             +"        except OSError:\n"
             +"            print('[Inkwell P0 export] FAILED TO START', file=sys.stderr, flush=True)\n"
             +"    atexit.register(_inkwell_p0_export)\n")
    if body.count(marker) > 1 or body.count(old) > 1 or (marker in body and old in body):
        raise ValueError("Different existing export hook")
    if marker in body:
        if block not in body: raise ValueError("Different existing export hook")
        atomic(script,Path(__file__).read_bytes())
        install_helpers(dest)
        return
    if old in body:
        if old_block not in body: raise ValueError("Different existing export hook")
        updated=body.replace(old_block,block,1)
    else:
        if "# BEGIN Inkwell Sparring daily" not in body:
            raise ValueError("Existing Sparring daily hook not found in this entry")
        pos=body.index("# BEGIN Inkwell Sparring daily")
        updated=body[:pos]+block+body[pos:]
    ast.parse(updated)
    backup=dest/("entry-"+hashlib.sha256(data).hexdigest()+".bak")
    if not backup.exists(): atomic(backup,data)
    if entry.read_bytes()!=data: raise ValueError("Entry changed")
    atomic(script,Path(__file__).read_bytes())
    install_helpers(dest)
    atomic(entry,updated.encode(),entry.stat().st_mode & 0o777)

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--connect-existing",type=Path)
    args=p.parse_args()
    base=Path.home()/".local/share/inkwell-ai-lab"
    dest=base/"p0-private-export"
    # New native replays first (best effort, own time budget; status in replay-fetch-status.json).
    fetcher = dest/"daily_replays.py"
    if fetcher.is_file() and not args.connect_existing:
        try:
            subprocess.run([sys.executable, str(fetcher)], check=False, timeout=1800)
        except (OSError, subprocess.TimeoutExpired):
            print("[Inkwell P0 replays] FAILED", file=sys.stderr, flush=True)
    try:
        private_destination(dest)
        result = export(base/"duels",dest)
        if args.connect_existing:
            result.update(verify_archives(dest))
            install(args.connect_existing,dest)
    except (SourceUnavailable, OSError, ValueError, SyntaxError, BadZipFile, KeyError) as exc:
        # Only curated messages or exception classes; never raw replay data.
        reason = str(exc) if isinstance(exc, SourceUnavailable) else type(exc).__name__
        try:
            private_destination(dest)
            atomic(dest/"last-status.json",json.dumps({"status":"failed","reason":reason}).encode())
        except (ValueError,OSError):
            pass
        print("[Inkwell P0 export] FAILED:",reason,file=sys.stderr,flush=True)
        raise SystemExit(1)
    atomic(dest/"last-status.json",json.dumps(result,sort_keys=True).encode())
    print("[Inkwell P0 export]",json.dumps(result,sort_keys=True),flush=True)
