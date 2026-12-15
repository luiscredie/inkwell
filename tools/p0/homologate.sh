#!/bin/sh
# Run from an isolated checkout of the PR on WSL.
set -eu
umask 077
scripts=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
engine=$(CDPATH= cd -- "${INKWELL_LAB_ROOT:-$HOME/lorcana-engine-evaluation/simulator-for-lorcana}" && pwd)
dest="$HOME/.local/share/inkwell-ai-lab/p0-private-export"
sh "$scripts/connect_wsl.sh"
stage=$(mktemp -d "$dest/.engine.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cp -R "$engine/src" "$stage/src"
cp "$engine/tsconfig.json" "$stage/"
cp "$scripts/p0_complete.mts" "$stage/src/scripts/acceptance.mts"
python3 "$scripts/retrospective.py" "$scripts/p0_complete.mts" "$stage/src/scripts/review.mts"
cd "$engine"
build=${ESBUILD:-"$engine/node_modules/.bin/esbuild"}
"$build" "$stage/src/scripts/acceptance.mts" "$stage/src/scripts/review.mts" --bundle --platform=node --format=esm --outdir="$stage/build" --out-extension:.js=.mjs
"$build" "$stage/src/index.ts" --bundle --platform=node --format=esm --outfile="$stage/build/engine.mjs"
node "$stage/build/acceptance.mjs" --seed 2 --output "$stage/acceptance.json"
node "$stage/build/review.mjs" --seed 2 --budget 3 --output "$stage/review.json"
node "$stage/build/review.mjs" --seed 2 --budget 3 --output "$stage/repeat.json"
cmp "$stage/review.json" "$stage/repeat.json"
python3 - "$scripts" "$engine" "$stage" <<'PYTHON'
import json, os, pathlib, sys
scripts, engine, stage = map(pathlib.Path, sys.argv[1:])
sys.path.insert(0,str(scripts.parents[1]/"src"))
from strategic_v4_strength_trials import compare
root=pathlib.Path(os.environ.get("INKWELL_REPLAY_DIR",pathlib.Path.home()/".local/share/inkwell-ai-lab/duels"))
paths=sorted({p for pattern in ("*.replay.gz","*replay*.zip") for p in root.rglob(pattern)
              if p.is_file() and not p.is_symlink()})
result=compare(paths,stage/"build/engine.mjs",scripts.parent/"strategic_v4_strength_effect.mjs") if paths else {"games":0,"reviews":[]}
(stage/"real-strength.json").write_text(json.dumps(result))
PYTHON
python3 - "$stage" "$dest" <<'PY'
import hashlib, json, os, pathlib, sys
stage, dest = map(pathlib.Path,sys.argv[1:])
rows=json.loads((stage/"review.json").read_bytes())["reviews"]
if not rows or any(len(row["responses"])!=3 for row in rows):
    raise SystemExit("incomplete paired simulation")
report={"source":"WSL private originals and separate synthetic seed 2",
        "originals":json.loads((dest/"local-review.json").read_bytes()),
        "real_replay_games":json.loads((stage/"real-strength.json").read_bytes())["games"],
        "synthetic_pairs":sum(len(row["responses"]) for row in rows),
        "competitive_status":"pending_real_matchup_counterfactuals",
        "sha256":{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in
                  [stage/"acceptance.json",stage/"review.json",stage/"real-strength.json",*sorted((stage/"build").glob("*.mjs"))]}}
(stage/"report.json").write_text(json.dumps(report,indent=2))
release=stage.with_name(stage.name.replace(".engine.","run-"))
stage.rename(release)
link=release/"pointer"
link.symlink_to(release.name)
os.replace(link,dest/"latest-run")
print(dest/"latest-run/report.json")
PY
