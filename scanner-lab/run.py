#!/usr/bin/env python3
"""P1 benchmark. Same photos, same target catalog, same printing step; thresholds only ever come from the calibration split.

    python3 scanner-lab/run.py see   PHOTOS CACHE OUT --lite0 lite0.safetensors --detector detector.onnx [--cv COLLECTORVISION_WEIGHTS_DIR]
    node    scanner-lab/ocr.mjs      OUT/strips.json OUT/ocr.json DIR_WITH_TESSERACT_JS
    python3 scanner-lab/run.py score CALIB_OUT TEST_OUT REPORT_DIR

A  production, unchanged: guide frame -> scanengine.js identify() -> digits OCR -> pickByCollector (as on main, bbb3494)
B  the same engine with the corrected index, the detector instead of the guide, and collector.py for the printing
C  CollectorVision: Cornelius -> Milo (AGPL-3.0 reference, measured only)
D  generic network: own detector -> EfficientNet-Lite0 ImageNet embedding, 256 values
E  specialised hybrid: own detector -> whole-card colour print + local-contrast print
C, D and E share the printing step (collector.py). "unseen": the same photo with its art taken out of the index, as a card of
a set not indexed yet: anything accepted there is a false accept.
"""
import argparse, collections, json, resource, subprocess, sys, time
from pathlib import Path
import cv2, numpy as np
from common import CARD, H, ROOT, W, art_groups, index, rectify
from recog import CH, CW, GRID, M, Local, Net, Print, levels, lite0_embedder, print_groups, whiten
import collector, detect

MAIN = "bbb3494"; ms = lambda t: (time.perf_counter() - t) * 1e3


PRESENCE = -3.5      # logit; calibration photos only: every card passes, the recogniser turns away what is not one


class Own:
    def __init__(self, path, threads=1):
        import onnxruntime as ort
        o = ort.SessionOptions(); o.intra_op_num_threads = threads; self.s = ort.InferenceSession(path, o)
    def __call__(self, rgb):
        h, w = rgb.shape[:2]; a = cv2.resize(rgb, (192, 256), interpolation=cv2.INTER_AREA)
        q, p = self.s.run(None, {"image": a.transpose(2, 0, 1)[None].astype(np.float32)}); p = float(p[0]); return (np.float32(q[0] * [w, h]) if p >= PRESENCE else None), p


def strip(photo, quad, place):
    """The collector line cut from the full-resolution photo, enlarged, in the three contrasts the app tries."""
    s, dx, dy = place; ox, oy = CW / 2 - W / 2 * s + dx * W, CH / 2 - H / 2 * s + dy * H; x0, y0, x1, y1 = ox + .01 * W * s, oy + .945 * H * s, ox + .33 * W * s, oy + .996 * H * s
    m = M / (1 + 2 * M); T = cv2.getPerspectiveTransform(np.float32(np.float32([[m, m], [1 - m, m], [1 - m, 1 - m], [m, 1 - m]]) * [CW, CH]), np.float32(quad))
    q = cv2.perspectiveTransform(np.float32([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]), T)[0]; w = int(min(1200, max(300, 3 * np.linalg.norm(q[0] - q[1])))); h = max(40, int(w * np.linalg.norm(q[0] - q[3]) / np.linalg.norm(q[0] - q[1])))
    g = cv2.cvtColor(cv2.warpPerspective(photo, cv2.getPerspectiveTransform(q, np.float32(CARD * [w, h])), (w, h), flags=cv2.INTER_CUBIC), cv2.COLOR_RGB2GRAY)
    lo, hi = np.percentile(g, [5, 99]); g = cv2.LUT(g, ((np.arange(256) - lo) * 255 / max(1, hi - lo)).clip(0, 255).astype(np.uint8)); return [255 - g, np.where(g > g.mean(), 0, 255).astype(np.uint8), g]


def see(a):
    cv2.setNumThreads(1); out = a.out; (out / "strips").mkdir(parents=True, exist_ok=True); truth = json.loads((a.photos / "truth.json").read_text()); P = truth["photos"]
    ids, _ = index(); refs = np.load(a.cache / "refs250.npy", mmap_mode="r"); g = art_groups(); G = np.array([g[i] for i in ids]); assert ids == json.loads((a.cache / "ids.json").read_text())
    art = G; init = {}; t = time.perf_counter(); own = Own(str(a.detector)); init["own_detector"] = ms(t); eng = {}
    card, loc = Print(refs, "card"), Local(refs); G = print_groups(ids, card, loc); eng["E"] = (own, lambda c: (lambda x, y: ((x[0] + y[0]) / 2, GRID[y[1][np.argmax(x[0] + y[0])]]))(card.scores(c), loc.scores(c)))
    t = time.perf_counter(); emb = lite0_embedder(a.lite0); f = a.cache / "lite0lev.npy"
    if not f.exists(): np.save(f, np.concatenate([emb([levels(np.array(r)) for r in refs[k:k + 16]]) for k in range(0, len(refs), 16)]))
    X = np.load(f); mu, Pw = whiten(X); R = (X - mu) @ Pw.T; R = np.float32(R / np.linalg.norm(R, axis=1, keepdims=True)); init["lite0"] = ms(t); unit = lambda v: v / np.linalg.norm(v)
    eng["D"] = (own, lambda c: (R @ np.float32(unit((emb([levels(c[35:385, 25:275])])[0] - mu) @ Pw.T)), (1, 0, 0)))
    if a.cv:
        import onnxruntime as ort; from refs import milo_input
        o = ort.SessionOptions(); o.intra_op_num_threads = 1; t = time.perf_counter(); milo = ort.InferenceSession(f"{a.cv}/milo.onnx", o); corn = detect.Cornelius(f"{a.cv}/cornelius.onnx"); init["collectorvision"] = ms(t); MR = np.load(a.cache / "milo.npy")
        eng["C"] = (corn, None)
    rows, jobs, crops = [], [], {"A": [], "B": []}; dets = {"classic": detect.classic, "own": own, **({"cornelius": corn} if a.cv else {})}
    for p in P:
        img = cv2.cvtColor(cv2.imread(str(a.photos / p["file"])), cv2.COLOR_BGR2RGB); rec = {"file": p["file"], "det": {}, "eng": {}}; Q = {}
        for n, d in dets.items():
            t = time.perf_counter(); q, s = d(img); rec["det"][n] = {"ms": ms(t), "score": s, "err": detect.corner_error(q, p["corners"]), "found": q is not None}; Q[n] = q
        for n, (d, sc) in eng.items():
            q = Q["cornelius" if n == "C" else "own"]
            if q is None: rec["eng"][n] = None; continue
            t = time.perf_counter()
            if n == "C": x = rectify(img, q, 448, 448); e = milo.run(None, {"image": milo_input(x)})[0].ravel(); S, pl = MR @ unit(e), (1, 0, 0)
            else: S, pl = sc(rectify(img, q, CW, CH, M / (1 + 2 * M)))
            el = ms(t); r = {"ms": el}; hide = np.isin(ids, p["group"])
            for k, v in (("seen", S), ("unseen", np.where(hide, -1, S))):
                if k == "unseen" and not p["id"]: continue
                o_ = np.argsort(-v)[:40]; b = o_[0]; same = G == G[b]; other = v[~same].max()
                r[k] = {"top": [ids[j] for j in o_[:5]], "score": float(v[b]), "gap": float(v[b] - other), "group": sorted((ids[j] for j in np.where(same)[0]), key=lambda i: -v[ids.index(i)])}
                r[k]["in"] = {i: round(float(v[ids.index(i)]), 4) for i in r[k]["group"]}
            if p["id"] or len(r["seen"]["group"]) > 1:
                t = time.perf_counter(); fs = []
                for z, s in enumerate(strip(img, q, pl)): f = out / "strips" / f"{n}-{Path(p['file']).stem}-{z}.png"; cv2.imwrite(str(f), s); fs.append(str(f))
                r["strip_ms"] = ms(t); jobs.append({"key": f"{n}:{p['file']}", "files": fs, "list": "all"})
            rec["eng"][n] = r
        x, y, w, h = p["guide"]; box = np.float32([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); rec["guide"] = box.tolist(); rec["quad"] = None if Q["own"] is None else Q["own"].tolist()
        for n, q in (("A", box), ("B", Q["own"])):
            if q is not None: crops[n].append((p["file"], rectify(img, q, CW, CH, M / (1 + 2 * M)), q))
        rows.append(rec)
    old = out / "index-main"; old.mkdir(exist_ok=True)
    for f in ("scan-index.json", "scan-index.bin"): (old / f).write_bytes(subprocess.run(["git", "show", f"{MAIN}:site/data/{f}"], cwd=ROOT, capture_output=True, check=True).stdout)
    by = {r["file"]: r for r in rows}; photos = {}
    for n in ("A", "B"):
        d = out / f"crops-{n}"; d.mkdir(exist_ok=True); (d / "crops.bin").write_bytes(b"".join(cv2.cvtColor(c, cv2.COLOR_RGB2RGBA).tobytes() for _, c, _ in crops[n])); (d / "crops.json").write_text(json.dumps({"w": CW, "h": CH, "files": [f for f, *_ in crops[n]], "hide": [next(p["group"] for p in P if p["file"] == f) for f, *_ in crops[n]]}))
        import os
        subprocess.run(["node", str(ROOT / "scanner-lab/engine_js.mjs"), str(d), str(out / f"js-{n}.json"), "identify" if n == "A" else "pocket"], check=True, env={**os.environ, "SCAN_INDEX": str(old if n == "A" else ROOT / "site/data")}); (d / "crops.bin").unlink()
        J = json.loads((out / f"js-{n}.json").read_text()); init[n] = J["init_ms"]; init[n + "_rss_mb"] = J["rss_mb"]
        for r in J["rows"]:
            by[r["file"]]["eng"][n] = r
            if len(r["group"]) > 1 and r["confident"]:
                img = cv2.cvtColor(cv2.imread(str(a.photos / r["file"])), cv2.COLOR_BGR2RGB); q = next(q for f, _, q in crops[n] if f == r["file"]); b = r["box"]; s = b["w"] * CW / W; pl = (s, (b["x"] * CW - CW / 2 + W / 2 * s) / W, (b["y"] * CH - CH / 2 + H / 2 * s) / H); fs = []
                for z, im in enumerate(strip(img, q, pl)): f = out / "strips" / f"{n}-{Path(r['file']).stem}-{z}.png"; cv2.imwrite(str(f), im); fs.append(str(f))
                jobs.append({"key": f"{n}:{r['file']}", "files": fs, "list": "app" if n == "A" else "all"})
    (out / "strips.json").write_text(json.dumps(sorted(jobs, key=lambda j: j["list"])))
    (out / "seen.json").write_text(json.dumps({"truth": truth, "init_ms": init, "peak_rss_mb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, "bytes": {"card": card.bytes, "local": loc.bytes, "art": len(ids) * 576, "lite0_index": R.nbytes}, "rows": rows})); print(len(rows), "photos,", len(jobs), "strips")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); s = p.add_subparsers(dest="cmd", required=True)
    q = s.add_parser("see"); [q.add_argument(x, type=Path) for x in ("photos", "cache", "out")]; q.add_argument("--lite0", required=True); q.add_argument("--detector", type=Path, required=True); q.add_argument("--cv")
    q = s.add_parser("score"); [q.add_argument(x, type=Path) for x in ("calib", "test", "report")]
    a = p.parse_args()
    if a.cmd == "see": see(a)
    else:
        from score import main; main(a.calib, a.test, a.report)
