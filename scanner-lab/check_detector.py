#!/usr/bin/env python3
"""A detector on a photo set with known corners, by condition.   python3 scanner-lab/check_detector.py detector.onnx PHOTOS"""
import collections, json, sys
from pathlib import Path
import cv2, numpy as np
from detect import corner_error
from run import Own
d, root = Own(sys.argv[1]), Path(sys.argv[2]); R = collections.defaultdict(list)
for p in json.loads((root / "truth.json").read_text())["photos"]:
    im = cv2.imread(str(root / p["file"]))[:, :, ::-1]; h, w = im.shape[:2]; q, pr = d.s.run(None, {"image": cv2.resize(im, (192, 256), interpolation=cv2.INTER_AREA).transpose(2, 0, 1)[None].astype(np.float32)})
    v = (corner_error(q[0] * [w, h], p["corners"]), float(pr[0])); R[p["cond"] if p["id"] else "NEG " + p["cond"]].append(v)
    if p["id"]: R["ALL CARDS"].append(v)
for k, v in R.items(): v = np.array(v); print("%-18s n %3d | error median %.3f p95 %.3f | within 6%% %.2f | found %.3f" % (k, len(v), *np.percentile(v[:, 0], [50, 95]), (v[:, 0] < .06).mean(), (v[:, 1] > 0).mean()))
