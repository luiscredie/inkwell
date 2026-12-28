#!/usr/bin/env python3
"""One read-only homepage request to identify the responding WAF/CDN.

No retries, cookies, login, browser emulation, proxy, or scraping.
A 403/429 is terminal. Printed headers are an allowlist (never Set-Cookie).
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


URL = "https://www.ligalorcana.com.br/"
ALLOW = ("server", "cf-ray", "cf-mitigated", "cf-cache-status",
         "x-cache", "location", "content-type", "retry-after")


class Title(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_title = False
        self.title = ""

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.in_title = True

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


def probe() -> dict:
    result = {
        "utc": datetime.now(timezone.utc).isoformat(),
        "url": URL,
        "scope": "single home-page GET from GitHub runner",
        "permission_to_collect": "not established",
    }
    # Explicit User-Agent identifying read-only diagnostics, not impersonation.
    request = Request(URL, headers={"User-Agent": "Inkwell-reachability-check/1.0"})
    try:
        with urlopen(request, timeout=15) as response:
            result["status"] = response.status
            result["final_url"] = response.url
            headers = response.headers
            body = response.read(16384)
    except HTTPError as error:
        result["status"] = error.code
        result["final_url"] = error.url
        headers = error.headers
        body = error.read(16384)
    except (URLError, TimeoutError, OSError) as error:
        result["error"] = f"{type(error).__name__}: {str(error)[:200]}"
        return result

    result["headers"] = {
        key: str(headers.get(key))[:180]
        for key in ALLOW if headers.get(key) is not None
    }
    title = Title()
    try:
        title.feed(body.decode("utf-8", "replace"))
        result["title"] = title.title[:120]
    except Exception:
        result["title"] = ""
    lower = body.lower()
    # Indicators only, never log body or cookies
    result["indicators"] = {
        "cloudflare_branding": b"cloudflare" in lower,
        "cloudflare_challenge_path": b"/cdn-cgi/challenge-platform" in lower,
        "turnstile": b"challenges.cloudflare.com" in lower,
        "html_document": b"<html" in lower,
    }
    return result


if __name__ == "__main__":
    print(json.dumps(probe(), ensure_ascii=False, indent=2))
