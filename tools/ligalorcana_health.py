#!/usr/bin/env python3
"""Read-only freshness check of immutable LigaLorcana Chrome snapshots.

This checks that an upload arrived, not that prices changed: a card with no
new offers should not be treated as an upload failure. It never edits prices.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path


def evaluate(source: Path, now: datetime, max_age_hours: float = 24) -> dict:
    if now.tzinfo is None:
        raise ValueError("now must have a timezone")
    if max_age_hours <= 0:
        raise ValueError("max_age_hours must be positive")
    files = sorted(source.glob("coleta_*.json"))
    result = {"status": "missing", "max_age_hours": max_age_hours,
              "snapshot": None, "exported_at": None, "age_hours": None,
              "total": None, "completed_editions": 0}
    if not files:
        return result
    latest = files[-1]
    result["snapshot"] = latest.name
    try:
        data = json.loads(latest.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or data.get("schema") != "inkwell-ligalorcana-local-v1":
            raise ValueError("Unexpected snapshot schema")
        records = data.get("records")
        if not isinstance(records, list) or not records:
            raise ValueError("Missing or empty records")
        if type(data.get("total")) is not int or data["total"] != len(records):
            raise ValueError("Snapshot total differs from record count")
        audit = data.get("editionAudit")
        if not isinstance(audit, dict):
            raise ValueError("Missing edition audit")
        stamp = data.get("exported_at")
        if not isinstance(stamp, str):
            raise ValueError("Missing export timestamp")
        exported_at = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        if exported_at.tzinfo is None:
            raise ValueError("Timestamp has no timezone")
        age = (now.astimezone(timezone.utc) - exported_at.astimezone(timezone.utc)).total_seconds() / 3600
        if age < -5 / 60:
            raise ValueError("Snapshot timestamp lies in the future")
        result.update({"exported_at": exported_at.astimezone(timezone.utc).isoformat(),
                       "age_hours": round(max(0.0, age), 2),
                       "total": len(records),
                       "completed_editions": sum(
                           type(v.get("queued_urls")) is int and v.get("queued_urls") > 0
                           and v.get("queued_urls") == v.get("captured_urls")
                           and v.get("failed_urls", 0) == 0
                           and v.get("skipped_urls", 0) == 0
                           for v in audit.values() if isinstance(v, dict)
                       ),
                       "status": "stale" if age > max_age_hours else "fresh"})
    except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
        result.update({"status": "invalid", "error": str(exc)[:200]})
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--max-age-hours", type=float, default=24)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = evaluate(args.source, datetime.now(timezone.utc), args.max_age_hours)
    payload = json.dumps(result, ensure_ascii=False, sort_keys=True)
    print(payload)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(payload + "\n", encoding="utf-8")
    if os.getenv("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            out.write(f"state={result['status']}\n")
    return 0  # Health state is reported in JSON; workflows handle alerting.


if __name__ == "__main__":
    raise SystemExit(main())
