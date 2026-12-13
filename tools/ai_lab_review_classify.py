"""Classify synthetic review evidence without claiming competitive improvements.

python3 tools/ai_lab_review_classify.py input-review.json output-classified.json
"""
import json
from pathlib import Path
import sys

def classify(review):
    if not isinstance(review, dict):
        raise ValueError("review must be a JSON object")
    status = review.get("status")
    reproduced = review.get("reproduced") is True
    if status == "replay_mismatch" or not reproduced:
        category = "reproduction_failure"
    elif status in ("own_win", "survived_reply"):
        category = "candidate_found_synthetic"
    elif status == "inconclusive":
        cutoff = review.get("cutoff")
        if cutoff == "time":
            category = "inconclusive_time_budget"
        elif cutoff == "branches":
            category = "inconclusive_branch_budget"
        elif cutoff:
            category = "inconclusive_other_cutoff"
        elif not review.get("branches"):
            category = "inconclusive_no_branches_explored"
        else:
            category = "inconclusive_explored_no_survival"
    else:
        category = "invalid_or_unexpected_status"
    return {
        "checkpoint": review.get("checkpoint"), "status": status,
        "category": category, "reproduced": reproduced,
        "branches_explored": len(review.get("branches") or []),
        "cutoff": review.get("cutoff"),
        "evidence_type": "synthetic_two_turn_quest_first",
        "competitive_improvement_confirmed": False,
    }

def main():
    if len(sys.argv) != 3:
        raise SystemExit("usage: ai_lab_review_classify.py INPUT.json OUTPUT.json")
    report = classify(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
    Path(sys.argv[2]).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))

if __name__ == "__main__":
    main()
