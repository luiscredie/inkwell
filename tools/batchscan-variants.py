"""Escanear lote (beta): robustness copies of the labelled training photos.

    python3 tools/batchscan-variants.py PHOTOS_DIR OUT_DIR
    node tools/batchscan-bench.mjs OUT_DIR --truth OUT_DIR/variants-truth.json

For each training photo in tools/batchscan-truth.json: turned 180°, reduced to 1200 px on the long side (a photo
sent through a messenger) and saved as a heavy JPEG (quality 40). The labels follow (regions mirrored for 180°).
They measure whether the scanner depends on how the photo was taken; they are training data, never a validation,
and nothing should be tuned on them alone. Photos and copies stay outside the repository.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    truth = json.loads((ROOT / "tools" / "batchscan-truth.json").read_text(encoding="utf-8"))
    photos = []
    for ph in truth["photos"]:
        if ph.get("split", "treino") != "treino" or not (src / ph["file"]).exists():
            continue
        im = ImageOps.exif_transpose(Image.open(src / ph["file"])).convert("RGB")
        base = ph["file"].rsplit(".", 1)[0]
        im.rotate(180).save(out / f"{base}_r180.jpg", quality=92)
        flip = lambda r: [round(1 - r[2], 3), round(1 - r[3], 3), round(1 - r[0], 3), round(1 - r[1], 3)]
        photos.append({**ph, "file": f"{base}_r180.jpg", "stacks": [{**s, "region": flip(s["region"])} for s in ph["stacks"]]})
        k = 1200 / max(im.size)
        im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS).save(out / f"{base}_1200.jpg", quality=85)
        photos.append({**ph, "file": f"{base}_1200.jpg"})
        im.save(out / f"{base}_q40.jpg", quality=40)
        photos.append({**ph, "file": f"{base}_q40.jpg"})
    (out / "variants-truth.json").write_text(json.dumps({"photos": photos}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(photos)} copies in {out}")


if __name__ == "__main__":
    main()
