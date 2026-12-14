#!/usr/bin/env python3
"""Build Escanear lote (beta) as a self-contained folder: the page and everything it loads by relative path.

    python3 tools/build_lote_beta.py OUT_DIR [--ocr NODE_MODULES] [--artifact]

OUT_DIR gets:
  index.html            src/site/lote/lote.template.html with scanengine.js, pagescan.js and batchscan.js inlined
  data/lote-cards.json  [id, name, rarity, type] for every card (from site/data/cards.json)
  data/scan-index.*     the art engine's index (site/data/)
  ocr/                  Tesseract.js 5.1.1 (loader, worker, LSTM cores, English "best_int") when --ocr points at a
                        node_modules folder with tesseract.js and @tesseract.js-data/eng; without it the page reads no
                        code and identifies by the art only (it says so).

Not part of the published site (tools/build_site_pages.py does not build it): a beta to try on a phone, from a
private page or a local server. Nothing in it writes to anyone's collection.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src" / "site"


def version() -> str:
    try:
        return subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--short", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return "dev"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--ocr", help="node_modules folder with tesseract.js@5.1.1 and @tesseract.js-data/eng")
    ap.add_argument("--artifact", action="store_true", help="for a private Claude artifact: the index as base64 text (.bin is not served there) and no OCR (the page's CSP blocks the CDN)")
    a = ap.parse_args()
    out = Path(a.out)
    (out / "data").mkdir(parents=True, exist_ok=True)
    cfg = {"data": "data/", "ocr": {"script": "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js"}, "version": version()}
    if a.ocr:
        nm = Path(a.ocr)
        (out / "ocr").mkdir(exist_ok=True)
        for f in ["tesseract.js/dist/tesseract.min.js", "tesseract.js/dist/worker.min.js"]:
            shutil.copy(nm / f, out / "ocr" / Path(f).name)
        for f in ["tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"]:
            shutil.copy(nm / "tesseract.js-core" / f, out / "ocr" / f)
        shutil.copy(nm / "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", out / "ocr" / "eng.traineddata.gz")
        cfg["ocr"] = {"script": "ocr/tesseract.min.js", "workerPath": "ocr/worker.min.js", "corePath": "ocr/", "langPath": "ocr"}
    if a.artifact:
        cfg["indexB64"] = True
        if not a.ocr:
            cfg["ocr"] = None
    html = (SRC / "lote" / "lote.template.html").read_text(encoding="utf-8")
    html = html.replace("/*@CARD_INDEX@*/", "null")   # the standalone bundles load data/lote-cards.json
    for marker, name in [("/*@SCANENGINE_JS@*/", "scanengine.js"), ("/*@PAGESCAN_JS@*/", "pagescan.js"), ("/*@BATCHSCAN_JS@*/", "batchscan.js")]:
        html = html.replace(marker, (SRC / name).read_text(encoding="utf-8"))
    # the default object right after the marker is replaced by the bundle's
    start = html.index("/*@LOTE_CFG@*/")
    end = html.index("};", start) + 1
    html = html[:start] + json.dumps(cfg, ensure_ascii=False) + html[end:]
    (out / "index.html").write_text(html, encoding="utf-8")
    cat = json.loads((ROOT / "site" / "data" / "cards.json").read_text(encoding="utf-8-sig"))
    rows = [[c["card_id"], c.get("name_en") or c["card_id"], c.get("rarity"), c.get("card_type")] for c in cat["cards"]]
    (out / "data" / "lote-cards.json").write_text(json.dumps({"cards": rows}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    shutil.copy(ROOT / "site" / "data" / "scan-index.json", out / "data" / "scan-index.json")
    if a.artifact:
        import base64
        (out / "data" / "scan-index.b64.txt").write_text(base64.b64encode((ROOT / "site" / "data" / "scan-index.bin").read_bytes()).decode("ascii"), encoding="ascii")
    else:
        shutil.copy(ROOT / "site" / "data" / "scan-index.bin", out / "data" / "scan-index.bin")
    print(f"{out}: index.html, {len(rows)} cards, OCR {'bundled' if a.ocr else 'off' if cfg['ocr'] is None else 'from the CDN'}")


if __name__ == "__main__":
    main()
