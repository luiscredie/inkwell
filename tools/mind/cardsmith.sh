#!/bin/sh
# Adds missing cards to the engine overlay, no AI, in this order:
#   1. the engine's own parser on LorcanaJSON (the engine's native source; downloaded if reachable),
#      else on the Inkwell catalog converted to that shape;
#   2. for what the parser rejects: abilities copied from engine cards with identical wording;
#   3. every card is then checked by the engine (rules + smoke games); failures leave the overlay.
#   sh cardsmith.sh "Card Name" ...  |  sh cardsmith.sh --all-missing  |  sh cardsmith.sh --from deck.txt
set -eu
umask 077
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
engine=$(CDPATH= cd -- "${INKWELL_LAB_ROOT:-$HOME/lorcana-engine-evaluation/simulator-for-lorcana}" && pwd)
overlay="$HOME/.local/share/inkwell-ai-lab/engine-cards.json"
mkdir -p "$(dirname "$overlay")"
stage=$(mktemp -d); trap 'rm -rf -- "$stage"' EXIT
cp -R "$engine/src" "$stage/src"; cp "$engine/tsconfig.json" "$stage/"
sh "$here/../p0/engine_patches/apply.sh" "$stage"
python3 "$here/../p0/add_cards.py" "$stage/src/data/cards.json" "$here/../p0/extra_cards.json" "$overlay" >/dev/null
build() { "${ESBUILD:-$engine/node_modules/.bin/esbuild}" "$1" --bundle --platform=node --format=esm --outfile="$2" --log-level=warning; }
CARDSMITH_EXPORT="$stage/export.json" python3 "$here/cardsmith.py" "$stage/src/data/cards.json" "$@"
lj="$engine/temp/allCards.json"
[ -n "${CARDSMITH_NO_DOWNLOAD:-}" ] || (cd "$engine" && timeout 120 npm run -s download:cards >/dev/null 2>&1) \
  || { mkdir -p "$engine/temp" && curl -sfL --max-time 120 -o "$lj.tmp" https://lorcanajson.org/files/current/en/allCards.json && mv "$lj.tmp" "$lj"; } || true
python3 - "$stage" "$lj" <<'PY'
import json,sys,pathlib
stage=pathlib.Path(sys.argv[1]); e=json.loads((stage/"export.json").read_text())
import re,unicodedata
key=lambda n: re.sub(r"[^a-z0-9]+","",unicodedata.normalize("NFKD",n).encode("ascii","ignore").decode().lower())
wanted=set(e["wanted"]); wk={key(n) for n in wanted}; cards=[]
try: cards=[c for c in json.load(open(sys.argv[2]))["cards"] if key(c.get("fullName","")) in wk]
except (OSError,ValueError,KeyError): pass
have={key(c["fullName"]) for c in cards}
cards+= [c for c in e["inkwell"]["cards"] if key(c["fullName"]) not in have]
(stage/"source.json").write_text(json.dumps({"cards":cards})); (stage/"wanted.json").write_text(json.dumps(sorted(wanted)))
(stage/"origin.json").write_text(json.dumps({c["fullName"]:("lorcanajson" if key(c["fullName"]) in have else "inkwell") for c in cards}))
PY
cp "$here/cardsmith_engine.mts" "$stage/src/scripts/cardsmith_engine.mts"
build "$stage/src/scripts/cardsmith_engine.mts" "$stage/ce.mjs"
node "$stage/ce.mjs" "$stage/source.json" "$stage/wanted.json" >"$stage/parsed.json"
python3 - "$stage" "$overlay" <<'PY'
import json,sys,pathlib
stage,overlay=pathlib.Path(sys.argv[1]),pathlib.Path(sys.argv[2])
p=json.loads((stage/"parsed.json").read_text()); origin=json.loads((stage/"origin.json").read_text())
o=json.loads(overlay.read_text()) if overlay.exists() else {"cards":[]}
have={c["fullName"] for c in o["cards"]}
p["added"]=list({c["fullName"]:c for c in reversed(p["added"])}.values())[::-1]  # reprints: first printing only
for c in p["added"]:
    if c["fullName"] not in have: o["cards"].append({**c,"_built_by":"engine parser ("+origin.get(c["fullName"],"?")+")"})
overlay.write_text(json.dumps(o,ensure_ascii=False,indent=1))
(stage/"failed.txt").write_text("\n".join(p["failed"])); (stage/"failed.json").write_text(json.dumps(p["failed"]))
(stage/"parser_added.json").write_text(json.dumps([c["fullName"] for c in p["added"]]))
PY
# Fallback for parser rejects: identical-wording copy (writes to the overlay itself).
fallback='{"added":[],"queue":{}}'
[ -s "$stage/failed.txt" ] && fallback=$(python3 "$here/cardsmith.py" "$stage/src/data/cards.json" --from "$stage/failed.txt")
# Engine check of everything added in this run.
added=$(python3 -c 'import json,sys;print(json.dumps(json.load(open(sys.argv[1]))+json.loads(sys.argv[2])["added"]))' "$stage/parser_added.json" "$fallback")
checks='{}'
if [ "$added" != "[]" ]; then
  rm -rf "$stage/src"; cp -R "$engine/src" "$stage/src"; sh "$here/../p0/engine_patches/apply.sh" "$stage" 2>/dev/null
  python3 "$here/../p0/add_cards.py" "$stage/src/data/cards.json" "$here/../p0/extra_cards.json" "$overlay" >/dev/null
  cp "$here/validate_cards.mts" "$stage/src/scripts/validate_cards.mts"
  build "$stage/src/scripts/validate_cards.mts" "$stage/v.mjs"
  checks=$(node "$stage/v.mjs" "$added" "$(ls "$engine"/reference-decks/*.deck | head -1)" 6)
fi
python3 - "$overlay" "$checks" "$fallback" "$stage" <<'PY'
import json,sys,pathlib
path,checks,fb,stage=pathlib.Path(sys.argv[1]),json.loads(sys.argv[2]),json.loads(sys.argv[3]),pathlib.Path(sys.argv[4])
bad={n:r for n,r in checks.items() if r!="ok"}
o=json.loads(path.read_text()) if path.exists() else {"cards":[]}
o["cards"]=[c for c in o["cards"] if c["fullName"] not in bad]; path.write_text(json.dumps(o,ensure_ascii=False,indent=1))
parser=json.loads((stage/"parser_added.json").read_text()); failed=json.loads((stage/"failed.json").read_text())
queue={n:{"parser":failed.get(n),"unmatched_text":fb["queue"].get(n)} for n in fb["queue"]}
print(json.dumps({"added_by_engine_parser":[n for n in parser if n not in bad],
  "added_by_identical_wording":[n for n in fb["added"] if n not in bad],
  "rejected_by_engine_checks":bad,"queue":queue,"overlay":str(path)},ensure_ascii=False,indent=1))
PY
