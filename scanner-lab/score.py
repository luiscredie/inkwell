"""Turns what every engine saw into decisions and numbers. Thresholds: calibration split only."""
import collections, json, math, re, subprocess
from pathlib import Path
import numpy as np
import collector
from common import ROOT, catalog

NAMES = {"A": "A · produção (moldura-guia)", "B": "B · motor atual + detector + índice corrigido", "C": "C · CollectorVision (referência AGPL)", "D": "D · rede genérica (EfficientNet-Lite0)", "E": "E · híbrido especializado (2 impressões digitais)"}
CDE = "CDE"
_cat = {i: re.sub(r"\s*\(.*?\)", "", c["name_en"]).strip().lower() for i, c in catalog().items()}
SAME = lambda a, b: _cat.get(a) == _cat.get(b)      # another printing of the same card, by name


def load(d):
    s = json.loads((d / "seen.json").read_text()); s["ocr"] = json.loads((d / "ocr.json").read_text()); s["dir"] = d
    src = d / "pagescan-main.js"; src.write_bytes(subprocess.run(["git", "show", "bbb3494:src/site/pagescan.js"], cwd=ROOT, capture_output=True, check=True).stdout)
    jobs = [{"key": f"A:{r['file']}", "texts": s["ocr"][f"A:{r['file']}"]["texts"], "group": r["eng"]["A"]["group"]} for r in s["rows"] if f"A:{r['file']}" in s["ocr"]]
    (d / "pick.json").write_text(json.dumps(jobs)); subprocess.run(["node", str(ROOT / "scanner-lab/pick_main.mjs"), str(src), str(d / "pick.json"), str(d / "picked.json")], check=True)
    s["picked"] = json.loads((d / "picked.json").read_text()); s["T"] = {p["file"]: p for p in s["truth"]["photos"]}; return s


def fit(s, e):
    """tau: lead over the next art below which nothing is accepted. rho: lead inside a same-art group that lets the picture pick the printing: three times the worst mistake seen (at 1.25 x, two binder pockets were taken for the wrong reprint; at 2 x, one card in about 550 on each of two Mac runs)."""
    bad, inn = [0.], [0.]
    for r in s["rows"]:
        x, t = r["eng"].get(e), s["T"][r["file"]]
        if not x: continue
        if t["id"] is None or x["seen"]["top"][0] not in t["group"] and not SAME(t["id"], x["seen"]["top"][0]): bad.append(x["seen"]["gap"])
        elif not collector.twins(x["seen"]["group"]):
            v = list(x["seen"]["in"].values())
            if len(v) > 1 and x["seen"]["group"][0] != t["id"] and t["id"] in x["seen"]["in"]: inn.append(v[0] - v[1])
        if t["id"] and not SAME(t["id"], x["unseen"]["top"][0]): bad.append(x["unseen"]["gap"])
    return {"tau": round(max(bad) * 1.1, 4), "rho": round(max(inn) * 3, 4)}


def printing(y, txt, th):
    v = list(y["in"].values()); first = y["group"][0]
    if len(v) == 1: return None if collector.contradicts(txt, first) else first
    if collector.twins(y["group"]): return None
    rd = collector.decide(txt, y["group"]); clear = v[0] - v[1] >= th["rho"]
    if rd: return None if clear and rd != first else rd                       # the number and the picture disagree: the person decides
    return first if clear and not collector.contradicts(txt, first) else None


def decide(s, e, r, th):
    """{auto: id | None, best: ids in order, choose: same-art printings left to the person, ms}"""
    x = r["eng"].get(e); key = f"{e}:{r['file']}"; o = s["ocr"].get(key); txt = o["texts"] if o else []; det = 0 if e == "A" else r["det"]["cornelius" if e == "C" else "own"]["ms"]
    if not x: return {"auto": None, "best": [], "choose": [], "ms": det, "art": None, "conf": -1}
    t = det + x["ms"] + x.get("strip_ms", 0) + (o["ms"] / 3 if o else 0)
    if e in "AB":
        best = [v["id"] for v in x["top"]]; pick = None
        if x["confident"]: pick = x["id"] if len(x["group"]) == 1 else s["picked"].get(key) if e == "A" else collector.decide(txt, x["group"])
        return {"auto": pick, "best": ([pick] if pick else []) + [b for b in best if b != pick], "choose": x["group"] if x["confident"] and not pick else [], "ms": t, "art": x["id"], "conf": x["gap"], "unseen": bool(x.get("unseen") and x["unseen"]["confident"])}
    y = x["seen"]; sure = y["gap"] >= th["tau"]; pick = printing(y, txt, th)
    best = y["group"] + [i for i in y["top"] if i not in y["group"]]
    if pick: best = [pick] + [b for b in best if b != pick]
    return {"auto": pick if sure else None, "best": best[:5], "choose": y["group"] if sure and not pick else [], "ms": t, "art": y["top"][0], "conf": y["gap"], "unseen": bool(x.get("unseen") and x["unseen"]["gap"] >= th["tau"] and printing(x["unseen"], txt, th))}


def upper(k, n, c=.95):
    """One-sided upper limit of an error rate (Clopper-Pearson, bisection)."""
    if not n: return None
    lo, hi = k / n, 1.
    for _ in range(60):
        m = (lo + hi) / 2; q = sum(math.exp(math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * math.log(m) + (n - i) * math.log1p(-m)) for i in range(k + 1)) if 0 < m < 1 else 0
        lo, hi = (m, hi) if q > 1 - c else (lo, m)
    return hi


def measure(s, e, th, keep=lambda t: True):
    n = c = collections.Counter(); ms, conf = [], []; wrong = []
    for r in s["rows"]:
        t = s["T"][r["file"]]
        if not keep(t): continue
        d = decide(s, e, r, th)
        if t["id"] is None: c["neg"] += 1; c["neg_acc"] += bool(d["auto"] or d["choose"]); continue
        ok = d["art"] in t["group"]; c["n"] += 1; c["art"] += ok; c["top1"] += d["best"][:1] == [t["id"]]; c["top5"] += t["id"] in d["best"][:5]; c["unseen"] += d.get("unseen", False); c["none"] += not d["best"]
        ms.append(d["ms"]); conf.append((d["conf"], ok))
        if d["auto"]: c["auto"] += 1; c["auto_ok"] += d["auto"] == t["id"]; d["auto"] != t["id"] and wrong.append([r["file"], t["id"], d["auto"]])
        elif d["choose"]: c["choose"] += 1; c["choose_ok"] += t["id"] in d["choose"]
    N = max(1, c["n"]); bad = c["auto"] - c["auto_ok"]; conf.sort(key=lambda x: -x[0]); err = np.cumsum([not o for _, o in conf]) if conf else np.zeros(1); k = np.arange(1, len(conf) + 1)
    risk = {f"{q}%": round(float((err / k)[max(0, int(len(conf) * q / 100) - 1)]), 4) for q in (50, 80, 90, 95, 100)} if conf else {}
    return {"cards": c["n"], "art_top1": c["art"] / N, "exact_top1": c["top1"] / N, "exact_top5": c["top5"] / N, "auto_coverage": c["auto"] / N, "auto_precision": c["auto_ok"] / c["auto"] if c["auto"] else None, "auto_errors": bad, "auto_error_upper95": upper(bad, c["auto"]),
            "choose_printing": c["choose"] / N, "choose_contains_truth": c["choose_ok"] / c["choose"] if c["choose"] else None, "not_recognised": c["none"] / N, "negatives": c["neg"], "negatives_accepted": c["neg_acc"], "unseen_accepted": c["unseen"],
            "ms_p50": float(np.percentile(ms, 50)) if ms else None, "ms_p95": float(np.percentile(ms, 95)) if ms else None, "art_risk_at_coverage": risk, "wrong": wrong}


def detection(s):
    out = {}
    for n in s["rows"][0]["det"]:
        v = [(s["T"][r["file"]], r["det"][n]) for r in s["rows"]]; c = [d for t, d in v if t["id"]]; ng = [d for t, d in v if t["cond"] in ("playmat", "table", "dice")]; e = [d["err"] for d in c if d["found"]]
        out[n] = {"found": np.mean([d["found"] for d in c]), "within_3pct": np.mean([d["found"] and d["err"] < .03 for d in c]), "within_6pct": np.mean([d["found"] and d["err"] < .06 for d in c]), "err_median": np.median(e), "err_p95": np.percentile(e, 95), "false_on_empty_scenes": f"{sum(d['found'] for d in ng)}/{len(ng)}", "ms_p50": np.percentile([d["ms"] for _, d in v], 50), "ms_p95": np.percentile([d["ms"] for _, d in v], 95),
                  "by_cond_within_6pct": {k: float(np.mean([d["found"] and d["err"] < .06 for t, d in v if t["cond"] == k])) for k in dict.fromkeys(t["cond"] for t, _ in v if t["id"])}}
    return out


def main(calib, test, rep):
    C, S = load(calib), load(test); rep.mkdir(parents=True, exist_ok=True); E = [e for e in NAMES if any(r["eng"].get(e) for r in S["rows"])]; TH = {e: fit(C, e) if e in CDE else {} for e in E}
    R = {"warning": "Synthetic photos, desktop/cloud CPU, one thread. Not an iPhone measurement.", "test": {k: S["truth"][k] for k in ("seed", "split", "generator_sha256")}, "thresholds_from_calibration": TH, "detection": detection(S), "init_ms": S["init_ms"], "bytes": S["bytes"], "engines": {}}
    for e in E:
        R["engines"][e] = {"name": NAMES[e], "all": measure(S, e, TH[e]), "index_sample": measure(S, e, TH[e], lambda t: t["pool"] == "index"), "reprint_sample": measure(S, e, TH[e], lambda t: t["pool"] == "reprint"), "by_cond": {k: {q: v for q, v in measure(S, e, TH[e], lambda t, k=k: t["cond"] == k).items() if q in ("art_top1", "exact_top1", "auto_coverage", "auto_errors")} for k in dict.fromkeys(p["cond"] for p in S["truth"]["photos"] if p["id"])}}
    from run import PRESENCE; (rep / "limits.json").write_text(json.dumps({**TH["E"], "presence": PRESENCE}))
    (rep / "results.json").write_text(json.dumps(R, indent=1, default=float)); pc = lambda v: "—" if v is None else f"{v * 100:.1f}%"; L = ["| Motor | Arte certa (top-1) | Impressão exata (top-1) | Top-5 | Precisão automática | Erros automáticos | Cobertura automática | Escolher impressão | Negativos aceitos | Carta fora do índice aceita | p50 / p95 |", "|---|---|---|---|---|---|---|---|---|---|---|"]
    for e in E:
        m = R["engines"][e]["all"]; L.append(f"| {NAMES[e]} | {pc(m['art_top1'])} | {pc(m['exact_top1'])} | {pc(m['exact_top5'])} | {pc(m['auto_precision'])} | {m['auto_errors']} | {pc(m['auto_coverage'])} | {pc(m['choose_printing'])} | {m['negatives_accepted']}/{m['negatives']} | {m['unseen_accepted']}/{m['cards']} | {m['ms_p50']:.0f} / {m['ms_p95']:.0f} ms |")
    L += ["", "| Detector | Achou a carta | Cantos a até 3% | Cantos a até 6% | Erro mediano | Falso em cena vazia | p50 / p95 |", "|---|---|---|---|---|---|---|"] + [f"| {n} | {pc(d['found'])} | {pc(d['within_3pct'])} | {pc(d['within_6pct'])} | {pc(d['err_median'])} | {d['false_on_empty_scenes']} | {d['ms_p50']:.0f} / {d['ms_p95']:.0f} ms |" for n, d in R["detection"].items()]
    (rep / "results.md").write_text("\n".join(L) + "\n"); print("\n".join(L)); print(json.dumps(TH)); return R
