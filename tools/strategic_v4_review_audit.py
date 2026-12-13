"""Reevaluate cached inconclusive synthetic checkpoints without overwriting evidence.

Run from repository root (PR #309 code required):
 python3 tools/strategic_v4_review_audit.py --checkpoints PATH --cache PATH \
   --reviewer tools/strategic_v4_sparring_lab.mjs --output /tmp/review-audit.json

Requires INKWELL_SPAR_ENGINE to point to the local engine module.
"""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import shutil
import tempfile
from datetime import datetime, timezone
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from strategic_v4_sparring_loss_batch import review_batch
from ai_lab_review_classify import classify


def audit(checkpoints, cache, node, reviewer, output, batch_size):
    checkpoints = Path(checkpoints)
    cache = Path(cache)
    if not checkpoints.is_dir():
        raise ValueError("checkpoint directory not found")
    if not Path(reviewer).is_file():
        raise ValueError("reviewer file not found")
    if not os.environ.get("INKWELL_SPAR_ENGINE"):
        raise ValueError("INKWELL_SPAR_ENGINE is required")
    selected = []
    for path in sorted(checkpoints.glob("*.json")):
        cached = cache / path.name
        try:
            prior = json.loads(cached.read_text()) if cached.exists() else None
        except (ValueError, OSError):
            prior = None
        if isinstance(prior, dict) and prior.get("reproduced") is True and prior.get("status") == "inconclusive":
            selected.append(path)
    records = []
    # Fresh isolated cache prevents the original inconclusive results from being reused.
    with tempfile.TemporaryDirectory(prefix="inkwell-review-audit-") as scratch:
        root = Path(scratch)
        for start in range(0, len(selected), batch_size):
            folder = root / f"batch-{start // batch_size:04d}"
            folder.mkdir()
            for path in selected[start:start + batch_size]:
                shutil.copy2(path, folder / path.name)
            fresh_cache = root / f"cache-{start // batch_size:04d}"
            batch_records = review_batch(folder, fresh_cache, node, Path(reviewer), os.environ.copy())
            for record in batch_records:
                evidence_path = fresh_cache / record['checkpoint']
                if evidence_path.is_file():
                    try:
                        evidence = json.loads(evidence_path.read_text(encoding='utf-8'))
                        record['classification'] = classify(evidence)
                        record['evidence'] = evidence
                    except (ValueError, OSError, KeyError) as error:
                        record['classification_error'] = str(error)[:300]
                elif record.get('status') in ('inconclusive', 'survived_reply', 'own_win'):
                    record['classification_error'] = 'review returned no persisted evidence'
            records.extend(batch_records)
    report = {
        "schema": 1, "created_utc": datetime.now(timezone.utc).isoformat(),
        "kind": "fresh_review_of_cached_inconclusive", "source": "synthetic-benchmark",
        "checkpoint_count": len(list(checkpoints.glob("*.json"))),
        "cached_inconclusive_selected": len(selected),
        "fresh_executed": sum(x.get("origem") == "executada" for x in records),
        "classified": sum("classification" in x for x in records),
        "category_counts": dict(Counter(x["classification"]["category"] for x in records if "classification" in x)),
        "status_counts": dict(Counter(x.get("status", "unknown") for x in records)),
        "records": records,
        "limitations": [
            "Synthetic two-turn quest-first opponent, not real player win-rate.",
            "Fresh review is still subject to the reviewer branch and time limits.",
            "Original cache is not changed."
        ]
    }
    report["complete"] = len(selected) == len(records) and all(r.get("origem") == "executada" and "classification" in r for r in records)
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_suffix(output.suffix + ".tmp")
    temp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    temp.replace(output)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoints", required=True)
    parser.add_argument("--cache", required=True)
    parser.add_argument("--reviewer", default="tools/strategic_v4_sparring_lab.mjs")
    parser.add_argument("--node", default="node")
    parser.add_argument("--output", default="review-audit.json")
    parser.add_argument("--batch-size", type=int, default=4)
    args = parser.parse_args()
    if not 1 <= args.batch_size <= 8:
        parser.error("--batch-size must be 1..8")
    result = audit(args.checkpoints, args.cache, args.node, args.reviewer, args.output, args.batch_size)
    print(json.dumps({key: result[key] for key in
                      ("cached_inconclusive_selected", "fresh_executed", "status_counts")}, ensure_ascii=False))
