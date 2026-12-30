#!/usr/bin/env python3
"""Compare two scanner indexes card by card (by id, never by position). Read-only, stdlib only.

    git show <commit>:site/data/scan-index.json > /tmp/old/scan-index.json    (same for .bin)
    python3 tools/scan_index_compare.py /tmp/old site/data [--out report.json]

Exit 1 when a card was lost, a card appears twice, or a fingerprint that existed before is different: a rebuild that only
adds cards must leave every earlier fingerprint byte-identical. `new_near_existing` lists the added cards whose art is
(almost) the art of another printing: these are answered as "pick the printing", no longer as one sure card.
"""
from __future__ import annotations
import argparse, collections, hashlib, json, math
from array import array
from pathlib import Path


def load(folder: Path):
    meta = json.loads((folder / "scan-index.json").read_text())
    raw = (folder / "scan-index.bin").read_bytes()
    ids, dims = meta["ids"], meta["dims"]
    if len(raw) != len(ids) * dims:
        raise SystemExit(f"{folder}: {len(raw)} bytes for {len(ids)} cards of {dims}")
    return ids, {i: raw[k * dims:(k + 1) * dims] for k, i in enumerate(ids)}, hashlib.sha256(raw).hexdigest(), dims


def cosine(a: bytes, b: bytes) -> float:
    x, y = array("b", a), array("b", b)
    d = math.sqrt(sum(v * v for v in x) * sum(v * v for v in y))
    return sum(p * q for p, q in zip(x, y)) / d if d else 0.0


def compare(old: Path, new: Path, near: float = 0.85) -> dict:
    oi, om, oh, od = load(old)
    ni, nm, nh, nd = load(new)
    added = [i for i in ni if i not in om]
    dup = sorted(i for i, n in collections.Counter(ni).items() if n > 1)
    twins = {}
    for i in added:
        t = sorted(((round(cosine(nm[i], v), 3), k) for k, v in nm.items() if k != i), reverse=True)
        t = [{"id": k, "cosine": s} for s, k in t if s >= near]
        if t:
            twins[i] = t
    r = {"old": {"cards": len(oi), "dims": od, "sha256": oh}, "new": {"cards": len(ni), "dims": nd, "sha256": nh},
         "identical": sum(om[i] == nm.get(i) for i in oi), "changed": sorted(i for i in oi if i in nm and om[i] != nm[i]),
         "lost": sorted(i for i in oi if i not in nm), "duplicated": dup, "added": sorted(added),
         "order_preserved": [i for i in ni if i in om] == oi, "new_near_existing": twins}
    r["ok"] = not (r["changed"] or r["lost"] or dup) and od == nd
    return r


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("old", type=Path); p.add_argument("new", type=Path); p.add_argument("--out", type=Path)
    a = p.parse_args()
    rep = compare(a.old, a.new)
    text = json.dumps(rep, indent=1, ensure_ascii=False)
    if a.out:
        a.out.write_text(text + "\n")
    print(text)
    raise SystemExit(0 if rep["ok"] else 1)
