"""Read-only offline readiness inspection. No network, installation or simulation.

python3 tools/ai_lab_offline_preflight.py --root . --json out/preflight.json
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone

REQUIRED = (
    "tools/strategic_v4_sparring_lab.mjs",
    "tools/strategic_v4_sparring_loss_batch.py",
    "tools/strategic_v4_sparring_policy.mjs",
    "tools/strategic_v4_sparring_defense.mjs",
    "tools/ai_lab_engine_probe.mjs",
)
ENGINE_CANDIDATES = (
    ".sparring-rules/dist/index.mjs",
    "simulator-for-lorcana/dist/index.mjs",
    "dist/simulator-for-lorcana.mjs",
)
def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

def inspect(root, engine=None, decks=()):
    root = Path(root).expanduser().resolve()
    files = {}
    for relative in REQUIRED:
        path = root / relative
        files[relative] = {"exists": path.is_file()}
        if path.is_file():
            files[relative].update(sha256=digest(path), bytes=path.stat().st_size)
    configured = Path(engine).expanduser() if engine else None
    if configured and not configured.is_absolute():
        configured = root / configured
    candidates = [configured] if configured else [root / p for p in ENGINE_CANDIDATES]
    if not configured:
        for directory in (root / ".sparring-rules", root / "simulator-for-lorcana",
                          root / "dist", root / "build"):
            if directory.is_dir():
                candidates.extend(sorted(directory.glob("**/*.mjs"))[:100])
    selected = next((p for p in candidates if p and p.is_file()
                     and (configured or "simulator" in p.name.lower() or
                          p.name == "index.mjs")), None)
    programs = {name: shutil.which(name) for name in ("node", "python3")}
    missing = [name for name, data in files.items() if not data["exists"]]
    if not selected:
        missing.append("engine_bundle")
    if not programs["node"]:
        missing.append("node")
    if not programs["python3"]:
        missing.append("python3")
    disk = shutil.disk_usage(root) if root.is_dir() else None
    if disk and disk.free < 1024 ** 3:
        missing.append("disk_space_under_1_gib")
    runtime = {"ready": False, "status": "not_run"}
    probe = root / "tools/ai_lab_engine_probe.mjs"
    if selected and programs["node"] and probe.is_file():
        command = [programs["node"], str(probe), str(selected)]
        command += [str(Path(deck).expanduser().resolve()) for deck in decks]
        try:
            completed = subprocess.run(command, capture_output=True, text=True,
                                       timeout=20, check=False, cwd=root)
            runtime = json.loads(completed.stdout)
            if not isinstance(runtime, dict):
                raise ValueError("probe output must be an object")
            runtime["status"] = ("passed" if completed.returncode == 0
                                 and runtime.get("ready") is True else "failed")
        except subprocess.TimeoutExpired:
            runtime = {"ready": False, "status": "timeout"}
        except (ValueError, OSError) as error:
            runtime = {"ready": False, "status": "error", "message": str(error)[:300]}
    if not runtime.get("ready"):
        missing.append("engine_runtime_or_card_catalog")
    report = {
        "schema": 1, "source": "local_preflight", "offline": True,
        "created_utc": datetime.now(timezone.utc).isoformat(),
        "root": str(root), "files": files,
        "engine": ({"path": str(selected), "sha256": digest(selected), "bytes": selected.stat().st_size}
                   if selected else None),
        "programs": programs, "missing": missing, "runtime": runtime,
        "disk": ({"free_bytes": disk.free, "total_bytes": disk.total} if disk else None),
        "engine_candidates_checked": len(candidates),
        "ready_for_review": not missing,
        "limitations": ["No game simulation was performed.",
                        "Readiness does not establish correctness or game-rule coverage.",
                        "No internet access or credentials are required."]
    }
    return report

def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                     prefix=".preflight-", delete=False) as stream:
        temp = Path(stream.name)
        try:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            temp.unlink(missing_ok=True)
            raise
    temp.replace(path)

def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=".")
    parser.add_argument("--engine", help="Optional local engine bundle path")
    parser.add_argument("--json", dest="output", help="Optional local JSON report")
    parser.add_argument("--deck", action="append", default=[], help="Optional deck list file")
    args = parser.parse_args(argv)
    report = inspect(args.root, args.engine or os.environ.get("INKWELL_SPAR_ENGINE"), args.deck)
    if args.output:
        atomic_json(args.output, report)
    print(json.dumps({"ready_for_review": report["ready_for_review"],
                      "missing": report["missing"], "engine": report["engine"]}, ensure_ascii=False))
    return 0 if report["ready_for_review"] else 2

if __name__ == "__main__":
    sys.exit(main())
