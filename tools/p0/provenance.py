"""Verify the distribution and preserve the actual scheduled entry before hook migration."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot(root, dest, base):
    if (root/"candidate.json").is_file():
        manifest=json.loads((root/"candidate.json").read_text())
    else:
        import subprocess
        subprocess.run(["git","-C",root,"diff","--quiet","HEAD","--","tools","src"],check=True)
        manifest={"commit":subprocess.check_output(["git","-C",root,"rev-parse","HEAD"],text=True).strip(),"sha256":{}}
    for name, expected in manifest["sha256"].items():
        if digest(root/name)!=expected:
            raise ValueError("candidate checksum mismatch: "+name)
    config=base/"config.json"
    cfg=json.loads(config.read_bytes())
    sources={"config.json":config, "entry.py":Path(cfg["entry"]), "daily.pyz":base/"daily.pyz"}
    hashes={k:digest(v) for k,v in sources.items()}
    key=hashlib.sha256(json.dumps(hashes,sort_keys=True).encode()).hexdigest()
    dest.mkdir(mode=0o700,parents=True,exist_ok=True)
    backup=dest/("rollback-"+key)
    if not backup.exists():
        with tempfile.TemporaryDirectory(dir=dest) as tmp:
            staged=Path(tmp)/"backup"
            staged.mkdir()
            for k,v in sources.items():
                shutil.copy2(v,staged/k)
                if digest(staged/k)!=hashes[k]:
                    raise ValueError("daily changed during backup")
            (staged/"paths.json").write_text(json.dumps({k:str(v) for k,v in sources.items()}))
            staged.rename(backup)
    for k,v in hashes.items():
        if digest(backup/k)!=v:
            raise ValueError("rollback checksum mismatch")
    engine=Path(cfg["release"])/"engine.mjs"
    report=Path.home()/"inkwell-ai-lab/reports/strategic-v4/ultimo.json"
    last=json.loads(report.read_bytes()) if report.is_file() else {}
    return {"candidate":manifest["commit"],"scheduled_report_commit":last.get("pr_commit"),
            "started":last.get("started"),"engine_sha256":digest(engine),
            "configured_engine_sha256":cfg["engine_sha256"],"rollback":str(backup)}


if __name__=="__main__":
    import sys
    from export_daily import atomic, private_destination
    root,dest=map(Path,sys.argv[1:])
    private_destination(dest)
    atomic(dest/"provenance.json",json.dumps(snapshot(root,dest,dest.parent/"strategic-v4-daily")).encode())
