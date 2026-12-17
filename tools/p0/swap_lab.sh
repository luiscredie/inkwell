#!/bin/sh
# Swap lab, run on WSL: which one-card swaps in your list gain or lose win rate per matchup.
# Stage 1 screens every 1-for-1 swap with a fast bot; stage 2 re-checks the best ones with a
# searching bot. State persists between runs, so each run adds games where they matter.
# Opponents: decks/meta-s14; matchup weights: how often you met each archetype in your history.
set -eu
umask 077
scripts=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
engine=$(CDPATH= cd -- "${INKWELL_LAB_ROOT:-$HOME/lorcana-engine-evaluation/simulator-for-lorcana}" && pwd)
out="$HOME/.local/share/inkwell-ai-lab/swap-lab"
duels="$HOME/.local/share/inkwell-ai-lab/duels"
base=${SWAP_BASE:-"$engine/decks/emerald-steel-current.deck"}
mkdir -p "$out"; chmod 700 "$out"
stage=$(mktemp -d "$out/.engine.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cp -R "$engine/src" "$stage/src"; cp "$engine/tsconfig.json" "$stage/"
sh "$scripts/engine_patches/apply.sh" "$stage"
cp "$scripts/swap_lab.mts" "$stage/src/scripts/swap_lab.mts"
python3 "$scripts/add_cards.py" "$stage/src/data/cards.json" "$scripts/extra_cards.json" "$HOME/.local/share/inkwell-ai-lab/engine-cards.json" >/dev/null
"${ESBUILD:-$engine/node_modules/.bin/esbuild}" "$stage/src/scripts/swap_lab.mts" --bundle --platform=node --format=esm --outfile="$stage/swap_lab.mjs" --log-level=warning
opps=$(python3 -c 'import json,pathlib,sys;print(json.dumps({f.stem:str(f) for f in sorted(pathlib.Path(sys.argv[1]).glob("*.deck"))}))' "$engine/decks/meta-s14")
weights='{}'
if [ -d "$duels/observer" ]; then
  python3 "$scripts/build_archetypes.py" "$duels" "$engine/decks/meta-s14" "$stage/src/data/cards.json" "$stage/arch" "-" >/dev/null
  weights=$(python3 -c 'import json,sys;print(json.dumps(json.load(open(sys.argv[1]))["games_by_archetype"]))' "$stage/arch/summary.json")
fi
workers=${SWAP_WORKERS:-$(python3 -c 'import os;print(max(1,(os.cpu_count() or 2)//2))')}
decks_json=${SWAP_DECKS:-}; [ -n "$decks_json" ] || decks_json="{}"
if [ -n "${SWAP_SWAPS:-}" ] || [ "$decks_json" != "{}" ]; then
  tag=${SWAP_TAG:-asked}
  node "$stage/swap_lab.mjs" --base "$base" --opponents "$opps" --weights "$weights" --nodes "${SWAP_NODES:-200}" --swaps "${SWAP_SWAPS:-}" --decks "$decks_json" \
    --screen "${SWAP_SCREEN:-20}" --confirm "${SWAP_CONFIRM:-40}" --minutes "${SWAP_MINUTES:-30}" --workers "$workers" \
    --state "$out/$tag-state.json" --output "$out/$tag.json"
  exit 0
fi
node "$stage/swap_lab.mjs" --base "$base" --opponents "$opps" --weights "$weights" ${SWAP_POOL:+--pool "$SWAP_POOL"} --nodes 0 --screen "${SWAP_SCREEN:-10}" \
  --confirm "${SWAP_CONFIRM:-60}" --minutes "${SWAP_MINUTES:-60}" --workers "$workers" --state "$out/screen-state.json" --output "$out/screen.json"
# Stage 2: the 10 best swaps by screened overall change, with a searching bot.
top=$(python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));v=[r for r in d["variants"] if r["min_pairs"]>=d["screen"]];print(";".join(r["swap"][3:].replace(" +1 ",">") for r in v[:10]))' "$out/screen.json")
if [ -n "$top" ]; then
  node "$stage/swap_lab.mjs" --base "$base" --opponents "$opps" --weights "$weights" --nodes "${SWAP_NODES:-200}" --swaps "$top" --screen 10 \
    --confirm "${SWAP_CONFIRM2:-40}" --minutes "${SWAP_MINUTES2:-60}" --workers "$workers" --state "$out/confirm-state.json" --output "$out/confirm.json"
fi
python3 - "$out" <<'PY'
import json,sys,pathlib
o=pathlib.Path(sys.argv[1])
for name in ("screen","confirm"):
    p=o/(name+".json")
    if not p.exists(): continue
    d=json.loads(p.read_text())
    print(f"[{name}] jogos nesta execução {d['games_this_run']}, ainda planejados {d['games_still_planned']}")
    for s in d["suggestions"][:10]: print("  sugestão:",s["text"])
PY
