#!/usr/bin/env python3
"""Reads what inkscan (Swift: Core ML + Apple Vision) wrote.   python3 scanner-lab/score_native.py OUT_DIR [--md FILE]"""
import json, sys
from pathlib import Path
import numpy as np
from score import SAME, upper

if "--fit-tau2" in sys.argv:      # OUT_DIR is then the calibration run and the option names limits.json: the native second look gets its own limit
    R = json.loads(Path(sys.argv[1]).read_text())["rows"]; f = Path(sys.argv[sys.argv.index("--fit-tau2") + 1]); lim = json.loads(f.read_text())
    bad = [(r["unseenGap"], r["file"], "unseen") for r in R if r.get("unseenLooks") == 2] + [(r["gap"], r["file"], "wrong" if r.get("truth") else "negative") for r in R if r["looks"] == 2 and r.get("truth") not in r["printings"]]
    bad.sort(reverse=True); print("second look, largest false leads of", len(bad), bad[:8]); lim["tau2"] = max(lim["tau2"], round(bad[0][0] * 1.1, 4)) if bad else lim["tau2"]; f.write_text(json.dumps(lim)); print("limits", lim); sys.exit()
L = ["| Execução nativa | Impressão exata (1ª) | Precisão automática | Erros | Cobertura | Escolher impressão | Negativos aceitos | Fora do índice aceita | p50 / p95 por foto | Memória |", "|---|---|---|---|---|---|---|---|---|---|"]; D = {}
for f in sorted(Path(sys.argv[1]).glob("*.json")):
    if "truth" in f.name: continue
    o = json.loads(f.read_text()); R = o["rows"]; C = [r for r in R if r.get("truth")]; N = [r for r in R if not r.get("truth")]; n = len(C); auto = [r for r in C if r["outcome"] == "sure"]; bad = [r for r in auto if r["id"] != r["truth"]]; ch = [r for r in C if r["outcome"] == "choose"]
    first = sum((r.get("id") or (r["printings"] or r["top"] or [None])[0]) == r["truth"] for r in C); ms = [r["total"] for r in C]; st = {k: round(float(np.median([r["ms"][k] for r in R if k in r["ms"]])), 1) for k in ("detect", "rectify", "match", "ocr")}; un = [r for r in C if r.get("unseen") in ("sure", "choose")]
    err = [r["err"] for r in C if r.get("err") is not None]
    D[f.stem] = {"machine": o["machine"], "os": o["os"], "units": o["units"], "detector": o["detector"], "init_ms": o["init_ms"], "footprint_mb": o["footprint_mb"], "limits": o["limits"], "cards": n, "auto": len(auto), "auto_errors": len(bad), "auto_error_upper95": upper(len(bad), len(auto)), "auto_coverage": len(auto) / n, "first": first / n, "choose": len(ch) / n, "choose_contains_truth": sum(r["truth"] in r["printings"] for r in ch) / max(1, len(ch)),
        "negatives_accepted": sum(r["outcome"] in ("sure", "choose") for r in N), "negatives": len(N), "unseen_sure": sum(r.get("unseen") == "sure" for r in C), "unseen_sure_other_card": sum(r.get("unseen") == "sure" and not SAME(r["truth"], r["unseenId"]) for r in C), "found": len(err) / n, "within_6pct": sum(e < .06 for e in err) / n, "ms_p50": float(np.percentile(ms, 50)), "ms_p95": float(np.percentile(ms, 95)), "stage_ms_p50": st, "second_look": {"tried": sum(r.get("looks") == 2 for r in C), "auto": sum(r.get("looks") == 2 for r in auto), "auto_wrong": sum(r.get("looks") == 2 for r in bad), "choose": sum(r.get("looks") == 2 for r in ch), "negatives_accepted": sum(r.get("looks") == 2 and r["outcome"] in ("sure", "choose") for r in N), "unseen_sure_or_choose": sum(r.get("unseenLooks") == 2 for r in un), "ms_p50": (lambda v: float(np.median(v)) if v else None)([r["ms"]["second"] for r in R if "second" in r["ms"]])}, "accepted_negatives": [[r["file"], r["cond"], r["looks"], r["gap"], r["printings"][:1]] for r in N if r["outcome"] in ("sure", "choose")], "wrong": [[r["file"], r["truth"], r["id"], r["texts"][:3], r.get("lead")] for r in bad]}
    d = D[f.stem]; L.append(f"| {f.stem} | {first / n:.1%} | {len(auto) - len(bad)}/{len(auto)} | {len(bad)} | {len(auto) / n:.1%} | {len(ch) / n:.1%} | {d['negatives_accepted']}/{len(N)} | {d['unseen_sure']}/{n} | {d['ms_p50']:.0f} / {d['ms_p95']:.0f} ms | {d['footprint_mb']:.0f} MB |")
print("\n".join(L)); print(json.dumps(D, indent=1, ensure_ascii=False))
if "--md" in sys.argv: p = Path(sys.argv[sys.argv.index("--md") + 1]); p.write_text("\n".join(L) + "\n"); p.with_suffix(".json").write_text(json.dumps(D, indent=1, ensure_ascii=False))
