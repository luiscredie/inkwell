#!/usr/bin/env bash
# One command, WSL Ubuntu 24.04 (or any Linux): bash scanner-lab/pc/run.sh [bench|train|photos CAPTURES.csv PHOTOS_DIR]
# Keeps everything in ~/inkwell-scanner (own Python environment): the AI Lab is never touched, nothing is deleted.
# Out comes one .zip with the report (no pictures in it).
set -euo pipefail
REPO=${INKWELL_REPO:-$(cd "$(dirname "$0")/../.." && pwd)}
LAB=$REPO/scanner-lab; BASE=${INKWELL_SCANNER_HOME:-$HOME/inkwell-scanner}; MODE=${1:-bench}
mkdir -p "$BASE"; cd "$BASE"
for c in python3 node npm unzip; do command -v $c >/dev/null || { echo "Falta $c. Rode: sudo apt install -y python3-venv nodejs npm unzip"; exit 1; }; done
[ -d venv ] || python3 -m venv venv
PY=$BASE/venv/bin/python
if [ ! -f .deps ]; then
  $PY -m pip -q install -U pip
  $PY -m pip -q install "torch==2.7.0" "torchvision==0.22.0" timm safetensors onnx onnxruntime opencv-python-headless pillow pillow-avif-plugin scikit-image "numpy<2.3" "coremltools==9.0"
  mkdir -p node; (cd node && npm init -y >/dev/null && npm --silent install tesseract.js@5.1.1); touch .deps
fi
if [ ! -f lite0.safetensors ]; then
  $PY -m pip -q download --no-deps -d w efficientnet_lite0_pytorch_model==0.1.0; unzip -oq w/*.whl -d w
  $PY "$LAB/backbone.py" "$(find w -name '*.pth')" lite0.safetensors
fi
if [ ! -f cache/ids.json ] || [ "$REPO/site/data/scan-index.json" -nt cache/ids.json ]; then $PY "$LAB/refs.py" cache; fi
DEV=$($PY -c "import torch;print('cuda' if torch.cuda.is_available() else 'cpu')"); echo "Dispositivo de treino: $DEV"
R=report-$(date +%Y%m%d-%H%M); mkdir -p "$R"
{ uname -a; nvidia-smi 2>/dev/null || true; $PY -m pip freeze; git -C "$REPO" rev-parse HEAD; git -C "$REPO" status --short; } > "$R/environment.txt" 2>&1
DET=$LAB/models/detector.onnx
case $MODE in
  train)
    $PY "$LAB/train_detector.py" lite0.safetensors detector --steps "${STEPS:-12000}" --batch "${BATCH:-64}" --device "$DEV" --workers "${WORKERS:-8}" --resume | tee "$R/train.log"
    $PY "$LAB/convert_coreml.py" detector/last.pt "$R/coreml"; cp detector/detector.onnx detector/detector.json "$R/"; DET=$BASE/detector/detector.onnx ;;
  photos)
    $PY "$LAB/photos.py" "$2" "$3" cache "$R/predictions.json" --tesseract node
    echo "Congele ANTES de abrir o gabarito: python3 tools/scanner_p0.py freeze $2 $BASE/$R/predictions.json $BASE/$R/frozen.json --model motor-e --captures-root $3" ;;
  bench) ;;
  *) echo "bench | train | photos"; exit 2 ;;
esac
if [ "$MODE" != photos ]; then
  for s in "calib 30 105" "test 50 140"; do
    read -r split per neg <<< "$s"
    [ -f "photos-$split/truth.json" ] || $PY "$LAB/synth.py" "photos-$split" --per "$per" --neg "$neg" --split "$split"
    $PY "$LAB/run.py" see "photos-$split" cache "$R/$split" --lite0 lite0.safetensors --detector "$DET"
    node "$LAB/ocr.mjs" "$R/$split/strips.json" "$R/$split/ocr.json" node 2>/dev/null
  done
  $PY "$LAB/run.py" score "$R/calib" "$R/test" "$R"
fi
$PY - "$R" <<'P'
import pathlib, sys, zipfile
r = pathlib.Path(sys.argv[1])
with zipfile.ZipFile(f"{r}.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for f in r.rglob("*"):
        if f.is_file() and f.suffix not in (".png", ".bin"): z.write(f)
P
echo; echo "Relatório: $BASE/$R.zip"; if command -v wslpath >/dev/null; then echo "No Windows: $(wslpath -w "$BASE/$R.zip")"; fi
