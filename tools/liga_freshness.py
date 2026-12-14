#!/usr/bin/env python3
"""Is the Liga Lorcana collection still arriving? (issue #434)

Reads site/data/prices.json and finds the newest Liga collection time (ligalorcana_last_valid_at). Older than
--max-hours (default 36): prints why and, on GitHub Actions, writes stale=true to $GITHUB_OUTPUT so the workflow can
warn on issue #434. Reads only; never touches the collector, its checkpoints or the prices.
"""
from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PRICES = ROOT / "site" / "data" / "prices.json"


def newest(ages: dict) -> datetime | None:
    best = None
    for finishes in (ages or {}).values():
        for t in (finishes or {}).values():
            try:
                d = datetime.fromisoformat(str(t).replace("Z", "+00:00"))
            except ValueError:
                continue
            if d.tzinfo is None:
                d = d.replace(tzinfo=timezone.utc)
            best = d if best is None or d > best else best
    return best


def check(doc: dict, now: datetime, max_hours: float) -> tuple[bool, str]:
    last = newest(doc.get("ligalorcana_last_valid_at") or {})
    if last is None:
        return True, "nenhuma data de coleta da Liga em prices.json"
    hours = (now - last).total_seconds() / 3600
    when = last.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    if hours > max_hours:
        return True, f"última coleta da Liga em {when}, há {hours:.0f} h (limite {max_hours:.0f} h)"
    return False, f"última coleta da Liga em {when}, há {hours:.0f} h"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-hours", type=float, default=36)
    ap.add_argument("--file", type=Path, default=PRICES)
    a = ap.parse_args()
    stale, msg = check(json.loads(a.file.read_text(encoding="utf-8")), datetime.now(timezone.utc), a.max_hours)
    print(("ATRASADA: " if stale else "ok: ") + msg)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"stale={'true' if stale else 'false'}\nmessage={msg}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
