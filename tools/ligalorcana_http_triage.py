#!/usr/bin/env python3
"""Single-shot read-only HTTP reachability check from public monitoring nodes.

This NEVER collects prices. One probe/node, no retries to target, no cookies
or credentials, no evasion of HTTP 403/429. Designed for a manually reviewed PR.
"""
from __future__ import annotations

from datetime import datetime, timezone
import argparse
import json
import os
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API = "https://check-host.net"
HOST = "https://www.ligalorcana.com.br/"
LISTING_URL = "https://www.ligalorcana.com.br/?view=cards%2Fsearch&card=edid%3D9%20ed%3DLOR14"
# Independent public networks; these are NOT any VPS vendor's egress IPs.
NODES = (
    "br1.node.check-host.net",  # Sao Paulo
    "br2.node.check-host.net",  # Osasco
    "us4.node.check-host.net",  # Miami baseline
    "de1.node.check-host.net",  # Germany baseline
)


def api_get(url: str) -> dict:
    req = Request(url, headers={"Accept": "application/json",
                                "User-Agent": "Inkwell-readonly-reachability-probe/1.0"})
    with urlopen(req, timeout=25) as response:
        return json.load(response)


def check(host: str = HOST, nodes: tuple[str, ...] = NODES) -> dict:
    params = urlencode([("host", host), *(("node", n) for n in nodes)])
    data = api_get(f"{API}/check-http?{params}")
    if data.get("ok") != 1 or not data.get("request_id"):
        raise RuntimeError("CheckHost did not accept the probe")
    request_id = str(data["request_id"])
    allowed = set(nodes)
    nodes = data.get("nodes") or {}
    if not set(nodes).issubset(allowed):
        raise RuntimeError("Unexpected measurement node")
    findings = {}
    for idx in range(9):
        results = api_get(f"{API}/check-result/{request_id}")
        if all(results.get(n) is not None for n in nodes):
            break
        if idx != 8:
            time.sleep(3)
    for n in nodes:
        metadata = nodes.get(n)
        raw = results.get(n)
        observations = []
        if isinstance(raw, list):
            for result in raw:
                if isinstance(result, list) and len(result) > 3:
                    observations.append({
                        "status": str(result[3]) if result[3] is not None else None,
                        "reason": str(result[2])[:120],
                        "elapsed_s": result[1] if len(result) > 1 else None,
                    })
        findings[n] = {
            "location": metadata[:3] if isinstance(metadata, list) else None,
            "asn": metadata[4] if isinstance(metadata, list) and len(metadata) > 4 else None,
            "result": observations,
            "state": "complete" if observations else "unavailable",
        }
    return {
        "checked_utc": datetime.now(timezone.utc).isoformat(),
        "target": host,
        "purpose": "HTTP availability only, not scraping authorization",
        "provider_egress_confirmed": False,
        "report": data.get("permanent_link"),
        "findings": findings,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--listing", action="store_true", help="One listing-page HTTP check from Brazilian nodes only")
    args = parser.parse_args()
    url = LISTING_URL if args.listing else HOST
    nodes = NODES[:2] if args.listing else NODES
    try:
        report = check(url, nodes)
    except Exception as e:
        report = {"checked_utc": datetime.now(timezone.utc).isoformat(),
                  "target": url, "state": "measurement_unavailable",
                  "error": f"{type(e).__name__}: {str(e)[:250]}"}
    payload = json.dumps(report, ensure_ascii=False, indent=2)
    print(payload)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as fp:
            fp.write("### LigaLorcana — public-node HTTP triage\n\n")
            fp.write("This does not prove access from any VPS vendor, or permission to scrape.\n\n")
            fp.write("```json\n" + payload + "\n```\n")
    out = Path(os.environ.get("RUNNER_TEMP", ".")) / ("ligalorcana-listing-triage.json" if args.listing else "ligalorcana-http-triage.json")
    out.write_text(payload + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
