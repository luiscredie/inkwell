#!/usr/bin/env python3
"""Binder pages, paired: production vs engine E on the very same pockets of the same synthetic pages (tools/pagescan_synth.py).
    python3 scanner-lab/pages.py CACHE CALIB_DIR TEST_DIR OUT.json      (each made with pagescan_synth.py DIR --pages N --seed S)
No OCR on either side: a reprint only the number can settle stays "pick the printing" for both. E's limits: calibration pages."""
import json, subprocess, sys, time
from pathlib import Path
import cv2, numpy as np
from common import ROOT, index
from recog import CH, CW, Local, Print, print_groups
from collector import twins
from score import upper

cache, calib, test, out = map(Path, sys.argv[1:5]); cv2.setNumThreads(1); ids, _ = index(); refs = np.load(cache / "refs250.npy", mmap_mode="r"); C, L = Print(refs, "card"), Local(refs); G = print_groups(ids, C, L)
GRID = [(s, dx, dy) for s in (.86, .90, .94, .98, 1.02, 1.06) for dx in (-.04, 0, .04) for dy in (-.03, 0, .03)]


def look(d):
    if (d / "rows.json").exists(): return json.loads((d / "rows.json").read_text())
    T = json.loads((d / "truth.json").read_text())["pages"]; P = []
    for p in T:
        a = cv2.imread(str(d / p["file"])); (d / f"{p['file']}.rgba").write_bytes(cv2.cvtColor(a, cv2.COLOR_BGR2RGBA).tobytes()); P.append({"file": p["file"], "w": a.shape[1], "h": a.shape[0], "quad": p["user"]})
    (d / "pages.json").write_text(json.dumps(P)); subprocess.run(["node", str(ROOT / "scanner-lab/page_js.mjs"), str(d)], check=True); [f.unlink() for f in d.glob("*.rgba")]
    J = json.loads((d / "js-pages.json").read_text()); X = np.fromfile(d / "pockets.bin", np.uint8).reshape(-1, CH, CW, 4); tr = {p["file"]: p for p in T}; R = []
    for j, x in zip(J, X):
        t = time.perf_counter(); s = (C.scores(np.ascontiguousarray(x[..., :3]), GRID)[0] + L.scores(np.ascontiguousarray(x[..., :3]), GRID)[0]) / 2; el = (time.perf_counter() - t) * 1e3; b = int(s.argmax()); m = np.where(G == G[b])[0]; m = m[np.argsort(-s[m])]; o = np.argsort(-s)[:5]
        R.append({**j, "cond": tr[j["file"]]["cond"], "truth": tr[j["file"]]["cards"][j["i"]], "E": {"gap": float(s[b] - s[G != G[b]].max()), "group": [ids[k] for k in m], "lead": float(s[m[0]] - s[m[1]]) if len(m) > 1 else 9., "top": [ids[k] for k in o], "ms": el}})
    (d / "pockets.bin").unlink(); (d / "rows.json").write_text(json.dumps(R)); return R


def limits(R):
    bad = [r["E"]["gap"] for r in R if not r["flat"] and (r["truth"] is None or r["truth"] not in r["E"]["group"])]; inn = [r["E"]["lead"] for r in R if r["truth"] in r["E"]["group"] and r["E"]["group"][0] != r["truth"]]
    single = json.loads((ROOT / "scanner-lab/models/limits.json").read_text())["tau"]      # never laxer than the one-card scanner: at 0.03 two empty pockets passed for cards
    return max([single, *[b * 1.1 for b in bad]]), max([.002, *[b * 2 for b in inn]])


def table(R, tau, rho):
    o = {}
    for e in "AE":
        c = dict(cards=0, auto=0, auto_right=0, first=0, reach=0, choose=0, card_as_empty=0, empty=0, empty_accepted=0)
        for r in R:
            E = r["E"]; t = r["truth"]
            if e == "A": st, i, near = r["status"], r["id"], [r["id"], *r["group"], *r["top"]]
            else:
                sure = E["gap"] >= tau; i = E["group"][0]; near = [*E["group"], *E["top"]]; st = "empty" if r["flat"] or (r["empty"] and not sure) else "ok" if sure and not twins(E["group"]) and (len(E["group"]) == 1 or E["lead"] >= rho) else "choose" if sure else "check"
            if t is None: c["empty"] += 1; c["empty_accepted"] += st in ("ok", "choose"); continue
            c["cards"] += 1; c["card_as_empty"] += st == "empty"; c["auto"] += st == "ok"; c["auto_right"] += st == "ok" and i == t; c["choose"] += st == "choose"; c["first"] += st != "empty" and i == t; c["reach"] += st != "empty" and t in near
        n = c["cards"]; o[e] = {**c, "auto_right_pct": round(100 * c["auto_right"] / n, 1), "first_right_pct": round(100 * c["first"] / n, 1), "reach_pct": round(100 * c["reach"] / n, 1), "auto_errors": c["auto"] - c["auto_right"], "auto_error_upper95": upper(c["auto"] - c["auto_right"], c["auto"])}
    return o


Rc, Rt = look(calib), look(test); tau, rho = limits(Rc); res = {"warning": "synthetic pages, cloud CPU; not iPhone", "tau": tau, "rho": rho, "all": table(Rt, tau, rho), "by_cond": {c: table([r for r in Rt if r["cond"] == c], tau, rho) for c in dict.fromkeys(r["cond"] for r in Rt)},
    "ms_per_page": {"A_p50": float(np.median([r["page_ms"] for r in Rt])), "A_max": float(max(r["page_ms"] for r in Rt)), "E_nine_pockets_p50_python": float(np.median([r["E"]["ms"] for r in Rt]) * 9)}}
out.write_text(json.dumps(res, indent=1)); print(json.dumps({k: res[k] for k in ("tau", "rho", "all", "ms_per_page")}, indent=1)); print({c: (v["A"]["auto_right_pct"], v["E"]["auto_right_pct"], v["A"]["first_right_pct"], v["E"]["first_right_pct"]) for c, v in res["by_cond"].items()})
