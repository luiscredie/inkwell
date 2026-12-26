#!/usr/bin/env python3
"""Read-only Inkwell scanner baseline and blind-validation helpers (stdlib only)."""
from __future__ import annotations
import argparse
import collections
import csv
import hashlib
import json
import math
import re
import subprocess
from pathlib import Path

IMAGE = re.compile(r"__([A-Z0-9]+-[0-9A-Za-z-]+)\.(jpg|jpeg|png|webp|avif)$", re.I)
MODES = ("single", "page", "batch", "negative")
STATUSES = {"auto", "review", "unknown", "empty", "not_detected"}


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_new(path, data):
    with Path(path).open("x", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")


def ratio(a, b):
    return round(a / b, 6) if b else None


def coverage(catalog, index, image_paths, size):
    ids = [c["card_id"] for c in catalog["cards"]]
    cat, ix = set(ids), set(index["ids"])
    imgs = {m.group(1) for p in image_paths if (m := IMAGE.search(str(p)))} & cat
    missing = sorted(imgs - ix)
    no_image = sorted(cat - imgs)
    problems = []
    if len(ids) != len(cat):
        problems.append("duplicate catalog ids")
    if len(ix) != len(index["ids"]):
        problems.append("duplicate index ids")
    if ix - cat:
        problems.append("orphan index ids")
    if ix - imgs:
        problems.append("indexed ids without reference file")
    if missing:
        problems.append("reference files missing from index")
    if size is None:
        problems.append("binary unavailable")
    elif size != len(index["ids"]) * index["dims"]:
        problems.append("wrong index byte length")
    return {
        "catalog": len(cat), "with_image": len(imgs), "indexed": len(ix),
        "catalog_coverage": ratio(len(ix & cat), len(cat)),
        "available_image_coverage": ratio(len(ix & imgs), len(imgs)),
        "missing_with_image": missing, "without_reference_image": no_image,
        "orphan_ids": sorted(ix - cat), "index_without_reference": sorted(ix - imgs),
        "index_bytes": size, "expected_bytes": len(index["ids"]) * index["dims"],
        "dimensions": index["dims"], "problems": problems,
    }


def historical(page, continuous, stacks):
    counts = collections.Counter(x["v"] for x in page["verdicts"])
    cards = sum(bool(x.get("truth")) for x in page["verdicts"])
    if cards != page["all"]["cards"] or len(page["verdicts"]) != page["all"]["cards"] + page["all"]["empty_pockets"]:
        raise ValueError("inconsistent historical page evidence")
    return {
        "page": {"source": "historical_synthetic_desktop", "cards": cards,
                 "pages": page["all"]["pages"], "verdict_counts": dict(counts),
                 "automatic_correct": ratio(counts["auto-right"], cards),
                 "first_choice_correct_including_auto": ratio(counts["auto-right"] + counts["first-right"], cards),
                 "within_suggestions": ratio(counts["auto-right"] + counts["first-right"] + counts["alt-right"], cards),
                 "median_ms_reported": page["all"]["ms_median"], "max_ms_reported": page["all"]["ms_max"],
                 "foil": page["by_cond"]["foil"], "hard": page["by_cond"]["hard"]},
        "single": {"source": "historical_fake_camera_no_ocr", "passes": continuous["passes"],
                   "right_including_pending": continuous["right"], "pending_printing": continuous["pending_printing"],
                   "wrong": continuous["wrong"], "missed": continuous["missed"], "extra": continuous["extra"],
                   "foil_marked": continuous["foil_marked"], "median_ms_reported": continuous["latency_ms_median"],
                   "max_ms_reported": continuous["latency_ms_max"]},
        "batch": {"source": "labels_only_not_predictions", "photos": len(stacks["photos"]),
                  "by_split": dict(collections.Counter(p.get("split", "unspecified") for p in stacks["photos"])),
                  "stacks_by_split": {s: sum(len(p["stacks"]) for p in stacks["photos"] if p.get("split") == s)
                                      for s in ("treino", "validação")}},
    }


def audit(root):
    root = Path(root)
    data = root / "site/data"
    binpath = data / "scan-index.bin"
    idx = load(data / "scan-index.json")
    image_paths = list((root / "site/lorcana-card-images/images").glob("*"))
    cov = coverage(load(data / "cards.json"), idx, image_paths, binpath.stat().st_size if binpath.is_file() else None)
    evidence = root / "docs/evidencias"
    hist = historical(load(evidence / "scanner-2.0/medicao-sintetica-2026-11-24-rodada2.json"),
                      load(evidence / "scanner-continuo/medicao-sessao-20-sem-ocr-rodada2.json"),
                      load(root / "tools/batchscan-truth.json"))
    tracked = ["src/site/scanengine.js", "src/site/pagescan.js", "src/site/batchscan.js",
               "site/data/cards.json", "site/data/scan-index.json", "site/data/scan-index.bin",
               "tools/build_scan_index.py", "tools/batchscan-bench.mjs", "tools/batchscan-truth.json"]
    try:
        commit = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True,
                                         stderr=subprocess.DEVNULL).strip()
        dirty = bool(subprocess.check_output(["git", "-C", str(root), "status", "--porcelain", "--", *tracked],
                                             text=True, stderr=subprocess.DEVNULL).strip())
    except (OSError, subprocess.CalledProcessError):
        commit, dirty = None, None
    return {"commit": commit, "tracked_inputs_dirty": dirty, "fingerprints_sha256": {
        f: sha(root / f) for f in tracked if (root / f).is_file()}, "coverage": cov,
        "historical": hist, "physical_ios_validation": "NOT_MEASURED"}


def capture_plan():
    conditions = ("clean", "glare", "low_light", "tilted", "foil", "sleeve", "reprint", "duplicate")
    rows = []
    for d in range(1, 4):
        for mode, count in (("single", 40), ("page", 10), ("batch", 6), ("negative", 5)):
            for i in range(count):
                cond = (("clean",)*4 + ("glare",)*2 + ("low_light",)*2 + ("tilted",)*2)[i] if mode == "page" else conditions[i % len(conditions)]
                if mode == "negative":
                    cond = ("empty_mat", "logo", "sleeve_only", "other_object", "card_back")[i]
                rows.append({"capture_id": f"D{d}-{mode}-{i+1:02d}", "device_slot": f"D{d}", "mode": mode,
                             "condition": cond, "device_model": "", "ios_version": "", "session_id": "",
                             "physical_group": "", "file": "", "sha256": "", "real": ""})
    return rows


def read_csv(path):
    with Path(path).open(newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def freeze(manifest_path, predictions_path, output, model, root):
    manifest = read_csv(manifest_path)
    predictions = load(predictions_path)
    if not manifest or not predictions or not isinstance(predictions, list):
        raise ValueError("empty manifest or predictions")
    ids = [m["capture_id"] for m in manifest]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate capture_id")
    if len({m["sha256"] for m in manifest}) != len(manifest):
        raise ValueError("duplicate capture bytes; repeated frames are not independent captures")
    for m in manifest:
        if not re.fullmatch("[0-9a-f]{64}", m["sha256"]) or m["real"].lower() not in {"true", "false"}:
            raise ValueError("each capture requires a SHA256 and real=true/false")
        if m.get("mode") not in MODES or not all(m.get(k) for k in ("device_model", "ios_version", "session_id", "physical_group", "file")):
            raise ValueError("incomplete capture metadata")
        actual = Path(root) / m["file"]
        if sha(actual) != m["sha256"]:
            raise ValueError(f"capture hash mismatch: {m['capture_id']}")
    keys = set()
    pred_ids = set()
    for p in predictions:
        k = (p["capture_id"], str(p["position"]))
        if k in keys or k[0] not in ids or p["status"] not in STATUSES:
            raise ValueError("invalid/duplicate prediction or capture")
        if p["status"] == "auto" and not p.get("id"):
            raise ValueError("automatic prediction requires exact printing ID")
        keys.add(k)
        pred_ids.add(k[0])
    if pred_ids != set(ids):
        raise ValueError("every capture needs a prediction (including explicit not_detected/empty)")
    write_new(output, {"model": model, "manifest_sha256": sha(manifest_path),
                       "predictions_sha256": sha(predictions_path), "captures": len(ids),
                       "positions": len(keys)})


def percentile(values, q):
    return sorted(values)[max(0, math.ceil(q * len(values)) - 1)] if values else None


def score(manifest_path, predictions_path, truth_path, freeze_path):
    frozen = load(freeze_path)
    if frozen["manifest_sha256"] != sha(manifest_path) or frozen["predictions_sha256"] != sha(predictions_path):
        raise ValueError("frozen input changed")
    manifest = {m["capture_id"]: m for m in read_csv(manifest_path)}
    def by_key(rows):
        result = {}
        for row in rows:
            k = (row["capture_id"], str(row["position"]))
            if k in result or k[0] not in manifest:
                raise ValueError("duplicate/unknown capture in results")
            result[k] = row
        return result
    pred, truth = by_key(load(predictions_path)), by_key(load(truth_path))
    if not truth or {k[0] for k in truth} != set(manifest):
        raise ValueError("truth must cover every capture, including empty/negative")
    def agg(mode, device=None, condition=None):
        cnt = collections.Counter()
        lat = {}
        keys = {k for k in pred.keys() | truth.keys()
                if (mode == "all" or manifest[k[0]]["mode"] == mode)
                and (device is None or manifest[k[0]]["device_model"] == device)
                and (condition is None or manifest[k[0]].get("condition", "") == condition)}
        for k in keys:
            t, p = truth.get(k, {}), pred.get(k, {})
            ref, got = t.get("id"), p.get("id")
            auto = p.get("status") == "auto"
            cnt["truth_cards"] += bool(ref)
            cnt["automatic"] += auto
            cnt["automatic_correct"] += bool(auto and ref and got == ref)
            cnt["automatic_wrong"] += bool(auto and (not ref or got != ref))
            cnt["first_correct"] += bool(ref and got == ref)
            cnt["top5_correct"] += bool(ref and (got == ref or ref in (p.get("candidates") or [])[:5]))
            cnt["quantity_evaluable"] += bool(ref and type(t.get("qty")) is int)
            cnt["quantity_exact"] += bool(ref and type(t.get("qty")) is int and type(p.get("qty")) is int and t["qty"] == p["qty"])
            cnt["detected"] += bool(ref and p and p.get("status") not in {"empty", "not_detected"})
            cnt["false_detection"] += bool(not ref and p and p.get("status") not in {"empty", "not_detected"})
            cnt["not_detected"] += bool(ref and (not p or p.get("status") in {"empty", "not_detected"}))
            if isinstance(p.get("capture_ms"), (int,float)) and math.isfinite(p["capture_ms"]) and p["capture_ms"] >= 0:
                # total capture latency: once per capture, not weighted by pocket count.
                lat[k[0]] = max(lat.get(k[0], 0), p["capture_ms"])
        return {**cnt, "automatic_precision": ratio(cnt["automatic_correct"], cnt["automatic"]),
                "automatic_coverage": ratio(cnt["automatic_correct"], cnt["truth_cards"]),
                "top1": ratio(cnt["first_correct"], cnt["truth_cards"]),
                "top5": ratio(cnt["top5_correct"], cnt["truth_cards"]),
                "quantity_accuracy": ratio(cnt["quantity_exact"], cnt["quantity_evaluable"]),
                "latency_captures": len(lat), "capture_ms_p50": percentile(list(lat.values()), .5),
                "capture_ms_p95": percentile(list(lat.values()), .95),
                "zero_error_95pct_upper_bound": (round(1 - .05 ** (1/cnt["automatic"]), 6)
                  if cnt["automatic"] and not cnt["automatic_wrong"] else None)}
    # Deliberately never infer readiness from a small set or a synthetic fixture.
    return {"model": frozen["model"], "captures": len(manifest),
            "all_real_declared": all(m["real"].lower() == "true" for m in manifest.values()),
            "devices": sorted({m["device_model"] for m in manifest.values()}),
            "metrics": {m: agg(m) for m in ("all", *MODES)},
            "by_device": {d: {m: agg(m, device=d) for m in ("all", *MODES)}
                          for d in sorted({v["device_model"] for v in manifest.values()})},
            "by_condition": {c: agg("all", condition=c) for c in sorted({v.get("condition", "") for v in manifest.values()})},
            "qualification": "MEASURED_SAMPLE_ONLY; protocol and independent real holdout require manual review"}


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    sp=ap.add_subparsers(dest="cmd",required=True)
    a=sp.add_parser("audit");a.add_argument("--root",default=str(Path(__file__).resolve().parents[1]));a.add_argument("--strict",action="store_true");a.add_argument("--out")
    p=sp.add_parser("plan");p.add_argument("out")
    f=sp.add_parser("freeze");f.add_argument("manifest");f.add_argument("predictions");f.add_argument("out");f.add_argument("--model",required=True);f.add_argument("--captures-root",required=True)
    s=sp.add_parser("score");s.add_argument("manifest");s.add_argument("predictions");s.add_argument("truth");s.add_argument("freeze");s.add_argument("--out")
    opt=ap.parse_args()
    if opt.cmd=="plan":
        rows=capture_plan()
        with Path(opt.out).open("x",newline="",encoding="utf-8") as fh:
            w=csv.DictWriter(fh,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
        return
    if opt.cmd=="freeze":
        freeze(opt.manifest,opt.predictions,opt.out,opt.model,opt.captures_root);return
    result=audit(opt.root) if opt.cmd=="audit" else score(opt.manifest,opt.predictions,opt.truth,opt.freeze)
    if opt.out:
        write_new(opt.out,result)
    else:
        print(json.dumps(result,indent=2,ensure_ascii=False))
    if opt.cmd=="audit" and opt.strict and result["coverage"]["problems"]:
        raise SystemExit(1)

if __name__=="__main__":
    main()
