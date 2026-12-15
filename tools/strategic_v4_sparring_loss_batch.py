"""Audit synthetic loss checkpoints in fresh, time-limited engine processes."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


def store(path, value):
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False)
    name = Path(tmp.name)
    try:
        with tmp:
            json.dump(value, tmp, ensure_ascii=False, allow_nan=False)
            tmp.flush()
            os.fsync(tmp.fileno())
        name.replace(path)
    finally:
        name.unlink(missing_ok=True)


def fingerprint(reviewer, env):
    tools = Path(reviewer).parent
    return {
        "engine": hashlib.sha256(Path(env["INKWELL_SPAR_ENGINE"]).read_bytes()).hexdigest(),
        "modules": [hashlib.sha256(path.read_bytes()).hexdigest() for path in (
            Path(reviewer), tools / "strategic_v4_sparring_policy.mjs",
            tools / "strategic_v4_sparring_defense.mjs")],
    }


def validate(review, key):
    if not isinstance(review, dict) or review.get("checkpoint") != key:
        raise ValueError("Resposta associada a outro checkpoint")
    status = review.get("status")
    branches = review.get("branches")
    if not isinstance(branches, list):
        raise ValueError("Ramos ausentes")
    if status == "replay_mismatch" and review.get("reproduced") is False and not branches:
        return
    if review.get("reproduced") is not True:
        raise ValueError("Reprodução divergente")
    for branch in branches:
        result = branch.get("result", {})
        if not (branch.get("prefix") and result.get("executed") and "winner" in result):
            raise ValueError("Ramo sem evidência")
    if status == "inconclusive" and all(b["result"]["winner"] == 1 for b in branches):
        return
    expected = {"own_win": 2, "survived_reply": None}
    if status in expected and branches and branches[-1]["result"]["winner"] == expected[status]:
        return
    raise ValueError("Veredicto sem ramo compatível")


def review_batch(folder, cache, node, reviewer, env):
    checkpoints = sorted(folder.glob("*.json"))
    if not checkpoints:
        return []
    try:
        versions = fingerprint(reviewer, env)
    except (OSError, KeyError) as error:
        return [{"checkpoint": path.name, "origem": "pendente", "status": "revisor_indisponivel",
                 "erro": str(error)} for path in checkpoints]
    namespace = hashlib.sha256(json.dumps(versions, sort_keys=True).encode()).hexdigest()
    memory = cache / ("v2-" + namespace)
    memory.mkdir(parents=True, exist_ok=True)
    evidence = Path(tempfile.mkdtemp(prefix="revisoes-", dir=folder))
    records = []
    deadline = time.monotonic() + 90

    def previous_attempt(checkpoint):
        try:
            return (memory / checkpoint.name).stat().st_mtime_ns, checkpoint.name
        except FileNotFoundError:
            return 0, checkpoint.name

    # When the batch time limit binds, unseen cases and the oldest attempts
    # go first on the next run. An inconclusive result never closes a case.
    for checkpoint in sorted(checkpoints, key=previous_attempt):
        key = checkpoint.name
        item = {"checkpoint": key, "origem": "pendente"}
        records.append(item)
        if hashlib.sha256(checkpoint.read_bytes()).hexdigest() + ".json" != key:
            item["status"] = "checkpoint_invalido"
            continue
        target = memory / key
        try:
            saved = json.loads(target.read_bytes())
            validate(saved, key)
            if saved.get("versions") == versions and saved["status"] in ("survived_reply", "own_win"):
                store(evidence / key, saved)
                item.update(origem="memoria", status=saved["status"], ramos=len(saved["branches"]),
                            reproduzida=True, evidencia=f"{evidence.name}/{key}")
                continue
        except (FileNotFoundError, ValueError, TypeError, AttributeError):
            pass
        available = deadline - time.monotonic()
        if available <= 0:
            item["status"] = "orcamento_do_lote"
            continue
        item["origem"] = "tentada"
        try:
            child = subprocess.run([node, str(reviewer), str(checkpoint)], env=env,
                                   capture_output=True, text=True, check=True, timeout=min(available, 18))
            review = json.loads(child.stdout)
            validate(review, key)
            item.update(ramos=len(review["branches"]), reproduzida=review["reproduced"])
            if review["reproduced"] and review["branches"]:
                item["origem"] = "executada"
        except subprocess.TimeoutExpired:
            review = {"status": "tempo_esgotado"}
        except (ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.CalledProcessError) as error:
            review = {"status": "erro_revisao", "erro": (getattr(error, "stderr", "") or str(error))[-1000:]}
        review.update(checkpoint=key, versions=versions)
        item.update(status=review["status"], evidencia=f"{evidence.name}/{key}")
        if "erro" in review:
            item["erro"] = review["erro"]
        store(evidence / key, review)
        store(target, review)
    return records


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkpoints", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("index", type=Path, help="Output index, outside the checkpoint folder")
    args = parser.parse_args()
    if args.index.parent.resolve() == args.checkpoints.resolve():
        parser.error("Place the index outside the checkpoint folder")
    if not args.checkpoints.is_dir() or not args.index.parent.is_dir():
        parser.error("Provide existing checkpoint and output directories")
    records = review_batch(args.checkpoints, args.cache, "node",
                           Path(__file__).with_name("strategic_v4_sparring_lab.mjs"), os.environ)
    store(args.index, records)
    if not records or any(r["status"] not in ("inconclusive", "survived_reply", "own_win")
                          for r in records):
        raise SystemExit(1)
