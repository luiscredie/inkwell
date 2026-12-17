#!/bin/sh
# Adds cards to the engine overlay and keeps only those that pass the engine's checks.
#   sh cardsmith.sh "Card Name" ...  |  sh cardsmith.sh --all-missing  |  sh cardsmith.sh --from deck.txt
set -eu
umask 077
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
engine=$(CDPATH= cd -- "${INKWELL_LAB_ROOT:-$HOME/lorcana-engine-evaluation/simulator-for-lorcana}" && pwd)
overlay="$HOME/.local/share/inkwell-ai-lab/engine-cards.json"
report=$(python3 "$here/cardsmith.py" "$engine/src/data/cards.json" "$@")
added=$(printf '%s' "$report" | python3 -c 'import json,sys;print(json.dumps(json.load(sys.stdin)["added"]))')
if [ "$added" != "[]" ]; then
  stage=$(mktemp -d); trap 'rm -rf -- "$stage"' EXIT
  cp -R "$engine/src" "$stage/src"; cp "$engine/tsconfig.json" "$stage/"
  python3 "$here/../p0/add_cards.py" "$stage/src/data/cards.json" "$here/../p0/extra_cards.json" "$overlay" >/dev/null
  cp "$here/validate_cards.mts" "$stage/src/scripts/validate_cards.mts"
  "${ESBUILD:-$engine/node_modules/.bin/esbuild}" "$stage/src/scripts/validate_cards.mts" --bundle --platform=node --format=esm --outfile="$stage/v.mjs" --log-level=warning
  deck=$(ls "$engine"/reference-decks/*.deck | head -1)
  checks=$(node "$stage/v.mjs" "$added" "$deck" 6)
  # Failing cards leave the overlay and join the queue with the reason.
  report=$(python3 - "$overlay" "$checks" "$report" <<'PY'
import json,sys
path,checks,report=sys.argv[1],json.loads(sys.argv[2]),json.loads(sys.argv[3])
o=json.load(open(path)); bad={n:r for n,r in checks.items() if r!="ok"}
o["cards"]=[c for c in o["cards"] if c["fullName"] not in bad]; json.dump(o,open(path,"w"),ensure_ascii=False,indent=1)
report["added"]=[n for n in report["added"] if n not in bad]; report["rejected_by_engine"]=bad
print(json.dumps(report,ensure_ascii=False,indent=1))
PY
)
fi
printf '%s\n' "$report"
