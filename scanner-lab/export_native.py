#!/usr/bin/env python3
"""What the native scanner carries, from the Inkwell's own images: card-index.bin, limits.json; with --golden, the test vectors.
    python3 scanner-lab/export_native.py CACHE OUT [--limits results.json] [--golden scanner-native/Tests/InkwellScanCoreTests/Fixtures]"""
import argparse, base64, hashlib, json, struct
from pathlib import Path
import cv2, numpy as np
from common import index
from recog import CH, CW, GRID, Local, Print, cells, local, print_groups, standard

p = argparse.ArgumentParser(); p.add_argument("cache", type=Path); p.add_argument("out", type=Path); p.add_argument("--limits", type=Path); p.add_argument("--golden", type=Path); a = p.parse_args()
a.out.mkdir(parents=True, exist_ok=True); ids, _ = index(); refs = np.load(a.cache / "refs250.npy", mmap_mode="r"); assert len(refs) == len(ids); C, L = Print(refs, "card"), Local(refs); G = print_groups(ids, C, L)
blob = b"INKS" + struct.pack("<4I", 1, len(ids), C.q.shape[1], L.q.shape[1]) + C.q.tobytes() + L.q.tobytes() + json.dumps({"ids": ids, "groups": [int(g) for g in G]}, separators=(",", ":")).encode()
(a.out / "card-index.bin").write_bytes(blob); print("card-index.bin", len(blob), hashlib.sha256(blob).hexdigest())
if a.limits: t = json.loads(a.limits.read_text())["thresholds_from_calibration"]["E"]; (a.out / "limits.json").write_text(json.dumps(t))
if a.golden:      # an invented picture, not a card: what both implementations must agree on
    r = np.random.default_rng(3); im = cv2.resize(r.integers(0, 256, (14, 10, 3), np.uint8), (CW, CH), interpolation=cv2.INTER_CUBIC); im = cv2.add(im, r.integers(0, 30, im.shape, np.uint8)); k = [0, 7, 22, 35]
    P = [GRID[i] for i in k]; c = standard(cells(im, C.box, C.gx, C.gy, P)); l = local(cells(im, L.box, L.gx, L.gy, P)); f = lambda v: base64.b64encode(np.float32(v).tobytes()).decode()
    (a.golden / "golden.json").write_text(json.dumps({"rgb": base64.b64encode(cv2.imencode(".png", im)[1].tobytes()).decode() if False else base64.b64encode(im.tobytes()).decode(), "placements": k, "grid": GRID, "colour": [f(v) for v in c], "local": [f(v) for v in l]}))
