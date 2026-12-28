#!/usr/bin/env python3
"""REAL photos -> frozen-format predictions of engine E (one card a photo). Never looks at any answer.

    python3 scanner-lab/photos.py CAPTURES.csv PHOTOS_DIR CACHE predictions.json --tesseract DIR_WITH_TESSERACT_JS

CAPTURES.csv: made by `tools/scanner_p0.py plan` and filled in by hand. Its "single" and "negative" rows are read (keep only those in the file to freeze: every row needs a prediction); then:
    python3 tools/scanner_p0.py freeze ... && python3 tools/scanner_p0.py score ...      (docs/scanner-ios-p0.md)
The photos stay where they are: nothing is uploaded. capture_ms is this computer's time, not the phone's."""
import argparse, csv, json, subprocess, tempfile, time
from pathlib import Path
import cv2, numpy as np
from PIL import Image, ImageOps
from common import index, rectify
from recog import CH, CW, GRID, M, Local, Print, print_groups
from run import Own, strip
from score import printing
from refine import look_again

p = argparse.ArgumentParser(); [p.add_argument(x, type=Path) for x in ("captures", "photos", "cache", "out")]; here = Path(__file__).parent
p.add_argument("--detector", default=str(here / "models/detector.onnx")); p.add_argument("--limits", type=Path, default=here / "models/limits.json"); p.add_argument("--tesseract", required=True); p.add_argument("--one-look", action="store_true", help="without the second look (refine.py)"); a = p.parse_args()
lim = json.loads(a.limits.read_text()); ids, _ = index(); refs = np.load(a.cache / "refs250.npy", mmap_mode="r"); C, L, det = Print(refs, "card"), Local(refs), Own(a.detector); G = print_groups(ids, C, L); out, jobs, hold = [], [], []
with tempfile.TemporaryDirectory() as tmp:
    for r in csv.DictReader(open(a.captures, encoding="utf-8-sig")):
        if r["mode"] not in ("single", "negative"): continue
        im = np.asarray(ImageOps.exif_transpose(Image.open(a.photos / r["file"])).convert("RGB")); t = time.perf_counter(); q, _ = det(im); row = {"capture_id": r["capture_id"], "position": "0", "status": "not_detected", "id": None, "candidates": [], "qty": None}; out.append(row)
        if q is not None:
            crop = rectify(im, q, CW, CH, M / (1 + 2 * M)); (c, _), (l, at) = C.scores(crop), L.scores(crop); s = (c + l) / 2; tau = lim["tau"]
            if not a.one_look and float(s.max() - s[G != G[s.argmax()]].max()) < tau: q, s, at, _ = look_again(im, q, C, L, G, at, s); tau = lim["tau2"]
            b = int(s.argmax()); m = np.where(G == G[b])[0]; m = m[np.argsort(-s[m])]; gap = float(s[b] - s[G != G[b]].max())
            row.update(status="review", id=ids[m[0]], candidates=[ids[k] for k in np.argsort(-s)[:5]], qty=1)
            if gap >= tau:
                fs = []
                for z, x in enumerate(strip(im, q, GRID[at[b]])): f = f"{tmp}/{len(jobs)}-{z}.png"; cv2.imwrite(f, x); fs.append(f)
                jobs.append({"key": r["capture_id"], "files": fs, "list": "all"}); hold.append((row, {"group": [ids[k] for k in m], "in": {ids[k]: float(s[k]) for k in m}}))
        row["capture_ms"] = (time.perf_counter() - t) * 1e3
    if jobs:
        Path(f"{tmp}/j.json").write_text(json.dumps(jobs)); subprocess.run(["node", str(here / "ocr.mjs"), f"{tmp}/j.json", f"{tmp}/o.json", a.tesseract], check=True, stderr=subprocess.DEVNULL); O = json.loads(Path(f"{tmp}/o.json").read_text())
        for row, y in hold:
            o = O[row["capture_id"]]; row["capture_ms"] += o["ms"]; pick = printing(y, o["texts"], lim)
            if pick: row.update(status="auto", id=pick)
a.out.write_text(json.dumps(out, indent=1)); print(len(out), "photos,", sum(r["status"] == "auto" for r in out), "automatic,", sum(r["status"] == "review" for r in out), "to review ->", a.out)
