#!/bin/sh
# Run from an isolated checkout of the PR on WSL.
set -eu
umask 077
scripts=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
engine=$(CDPATH= cd -- "${INKWELL_LAB_ROOT:-$HOME/lorcana-engine-evaluation/simulator-for-lorcana}" && pwd)
dest="$HOME/.local/share/inkwell-ai-lab/p0-private-export"
candidate_root=$(CDPATH= cd -- "$scripts/../.." && pwd)
export P0_CANDIDATE_ROOT="$candidate_root"
python3 "$scripts/provenance.py" "$candidate_root" "$dest"
sh "$scripts/connect_wsl.sh"
stage=$(mktemp -d "$dest/.engine.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
cp -R "$engine/src" "$stage/src"
sh "$scripts/engine_patches/apply.sh" "$stage"
cp "$engine/tsconfig.json" "$stage/"
cp "$scripts/p0_complete.mts" "$stage/src/scripts/acceptance.mts"
cp "$scripts/continuation.mts" "$stage/src/scripts/continuation.mts"
python3 "$scripts/patch_runner.py" "$stage/src/player/runner.ts"
python3 "$scripts/add_cards.py" "$stage/src/data/cards.json" "$scripts/extra_cards.json" "$HOME/.local/share/inkwell-ai-lab/engine-cards.json" >"$stage/added-cards.json"
python3 "$scripts/retrospective.py" "$scripts/p0_complete.mts" "$stage/src/scripts/review.mts"
cd "$engine"
build=${ESBUILD:-"$engine/node_modules/.bin/esbuild"}
"$build" "$stage/src/scripts/acceptance.mts" "$stage/src/scripts/review.mts" --bundle --platform=node --format=esm --outdir="$stage/build" --out-extension:.js=.mjs
"$build" "$stage/src/index.ts" --bundle --platform=node --format=esm --outfile="$stage/build/engine.mjs"
"$build" "$stage/src/scripts/continuation.mts" --bundle --platform=node --format=esm --outfile="$stage/build/continuation.mjs"
node "$stage/build/acceptance.mjs" --seed 2 --output "$stage/acceptance.json"
node "$stage/build/review.mjs" --seed 2 --budget 3 --output "$stage/review.json"
node "$stage/build/review.mjs" --seed 2 --budget 3 --output "$stage/repeat.json"
cmp "$stage/review.json" "$stage/repeat.json"
node "$stage/build/review.mjs" --seed 3 --budget 3 --output "$stage/review-seed3.json"
# Hidden-information invariance (144 variants) measured on this machine, not carried from CI.
if [ "${P0_SKIP_INVARIANCE:-0}" = 1 ]; then echo SKIPPED >"$stage/invariance.status"
elif ESBUILD="$build" python3 "$scripts/ci_invariance.py" "$engine" >"$stage/invariance.log" 2>&1; then echo PASS >"$stage/invariance.status"
else echo FAIL >"$stage/invariance.status"; fi
python3 - "$scripts" "$engine" "$stage" <<'PYTHON'
import json, os, pathlib, sys
scripts, engine, stage = map(pathlib.Path, sys.argv[1:])
sys.path.insert(0,str(scripts.parents[1]/"src"))
from strategic_v4_strength_trials import compare
root=pathlib.Path(os.environ.get("INKWELL_REPLAY_DIR",pathlib.Path.home()/".local/share/inkwell-ai-lab/duels"))
roots=[root]
if os.environ.get("INKWELL_DOWNLOADS"): roots.append(pathlib.Path(os.environ["INKWELL_DOWNLOADS"]))
# Extra roots where native replays were found before (os.pathsep separated).
roots+=[pathlib.Path(x) for x in os.environ.get("INKWELL_REPLAY_ROOTS","").split(os.pathsep) if x]
missing=[str(r) for r in roots if not r.is_dir()]
if missing: raise SystemExit("replay root missing (a silent empty search hid this before): "+", ".join(missing))
patterns=("*.replay.gz","*replay*.zip")
search={"roots":{},"patterns":list(patterns)}
paths=set()
for location in roots:
    found={pattern:sorted(str(p) for p in location.rglob(pattern) if p.is_file() and not p.is_symlink()) for pattern in patterns}
    search["roots"][str(location)]={k:len(v) for k,v in found.items()}
    paths.update(p for v in found.values() for p in v)
paths=[pathlib.Path(p) for p in sorted(paths)]
result=compare(paths,stage/"build/engine.mjs",scripts.parent/"strategic_v4_strength_effect.mjs") if paths else {"games":0,"reviews":[]}
result["search"]=search
(stage/"real-strength.json").write_text(json.dumps(result))
PYTHON
python3 - "$stage" "$dest" "$scripts" <<'PY'
import hashlib, json, os, pathlib, sys, subprocess
stage, dest, scripts = map(pathlib.Path,sys.argv[1:])
rows=json.loads((stage/"review.json").read_bytes())["reviews"]
if not rows or any(len(row["responses"])!=3 for row in rows):
    raise SystemExit("incomplete paired simulation")
report={"source":"WSL private originals and separate synthetic seed 2",
        "originals":json.loads((dest/"local-review.json").read_bytes()),
        "real_replay_games":json.loads((stage/"real-strength.json").read_bytes())["games"],
        "synthetic_pairs":sum(len(row["responses"]) for row in rows),
        
        "sha256":{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in
                  [stage/"acceptance.json",stage/"review.json",stage/"real-strength.json",*sorted((stage/"build").glob("*.mjs"))]}}
sys.path.insert(0,str(scripts))
from decision_evidence import collect
root=pathlib.Path(os.environ["P0_CANDIDATE_ROOT"])
matchfile=pathlib.Path(os.environ.get("INKWELL_MATCHUPS",root/"inkwell-p0-matchups.json"))
matches=json.loads(matchfile.read_text(encoding="utf-8-sig")) if matchfile.is_file() else []
evidence=collect(dest.parent/"duels",report["originals"],{x["game_id"]:x for x in matches})
(stage/"observed-losses.json").write_text(json.dumps(evidence))
config=json.loads((dest.parent/"strategic-v4-daily/config.json").read_text())
report["daily_engine_sha256"]=config.get("engine_sha256")
report["node"]=subprocess.check_output(["node","--version"],text=True).strip()
report["python"]=sys.version.split()[0]
tactics=json.loads((stage/"real-strength.json").read_bytes())["reviews"]
checks={
 "originals":bool(report["originals"]["verified"].get("paired_originals")) and not report["originals"]["failures"],
 "matchup_extract":bool(matches) and len(matches)==len({x["game_id"] for x in matches}) and all(r["status"]=="observed_only" for r in evidence.values()) and bool(evidence),
 "paired_synthetic":bool(rows) and bool(json.loads((stage/"review-seed3.json").read_bytes())["reviews"]),
 # Scope limits stay recorded as inconclusive; a fidelity mismatch fails the gate.
 "native_strength":any(r.get("status")=="paired_public_board" for r in tactics) and not any(r.get("status")=="replay_mismatch" for r in tactics),
}
report["gates"]={k:"PASS" if v else "FAIL" for k,v in checks.items()}
# Observation and simulated seeds cannot attest to paired full-game outcomes.
required={"Detetives","Lilo/Stitch Songs"}
covered=set()
for trial in tactics:
    uid=trial.get("game")
    # A tactical board comparison can only certify the horizon actually executed.
    # Any matchup game counts: this gate checks engine fidelity on matchup boards, wins included.
    if trial.get("status")=="paired_public_board":
        covered.add(report["originals"]["matchup_candidates"].get(uid))
import collections
report["native_strength_summary"]={"status":dict(collections.Counter(r.get("status") for r in tactics)),
  "inconclusive_reasons":dict(collections.Counter(r.get("reason") for r in tactics if r.get("status")=="inconclusive"))}
report["gates"]["matchup_tactics"]="PASS" if required<=covered else "BLOCKED: missing native paired boards for "+", ".join(sorted(required-covered))
# Opponent lists learned from the rest of your history (leave-one-out), when available.
subprocess.run(["python3",str(scripts/"build_archetypes.py"),str(dest.parent/"duels"),str(pathlib.Path.cwd()/"decks/meta-s14"),
    str(stage/"src/data/cards.json"),str(stage/"archetype-lists"),"*"],check=True)
emp=json.loads((stage/"archetype-lists/summary.json").read_bytes())
report["empirical_archetypes"]={k:v for k,v in emp.items() if k!="lists"}
emp_files={"emp:"+g:str(stage/"archetype-lists"/(g+".deck")) for g in emp["lists"]}
# Continuation from the real decision positions of matchup losses (Frente 2).
losses=sorted(evidence)
replays=sorted({str(p) for r in json.loads((stage/"real-strength.json").read_bytes())["search"]["roots"] for p in pathlib.Path(r).rglob("*.replay.gz")})
subprocess.run(["python3",str(scripts/"continuation_input.py"),str(stage/"continuation-input.json"),",".join(losses) or "-",*replays],check=True)
(stage/"continuation-matchups.json").write_text(json.dumps({g:("emp:"+g if "emp:"+g in emp_files else m)
    for g,m in report["originals"]["matchup_candidates"].items()}))
engine_root=pathlib.Path.cwd()
archetypes=json.loads(os.environ.get("P0_ARCHETYPES") or json.dumps({
    "Lilo/Stitch Songs":str(engine_root/"decks/meta-s14/stitch.deck"),"Detetives":str(engine_root/"decks/meta-s14/detectives.deck")}))
archetypes.update(emp_files)
# Calibration: simulated win rate of the observed action from every native decision of every
# matchup game (wins and losses) against the real result; the best search level is then used.
# Every native replay is used; the opponent archetype is the meta-s14 list that best covers the
# opponent's revealed cards (>=60%), else the game is left out of calibration.
subprocess.run(["python3",str(scripts/"continuation_input.py"),str(stage/"calibration-input.json"),"*",*replays],check=True)
meta={f.stem:[l.split(" ",1)[1].strip() for l in f.read_text().splitlines() if l.strip() and l[0].isdigit()]
      for f in sorted((engine_root/"decks/meta-s14").glob("*.deck"))}
cal_map,cal_arch={},{**{k:str(engine_root/"decks/meta-s14"/(k+".deck")) for k in meta},**emp_files}
for row in json.loads((stage/"calibration-input.json").read_bytes()):
    seen=set(row["label"].get("opponent_revealed") or [])
    if row["game"] in cal_map or not seen: continue
    cover={k:len(seen&set(v))/len(seen) for k,v in meta.items()}
    best_deck=max(cover,key=cover.get)
    if "emp:"+row["game"] in emp_files: cal_map[row["game"]]="emp:"+row["game"]
    elif cover[best_deck]>=0.6: cal_map[row["game"]]=best_deck
(stage/"calibration-matchups.json").write_text(json.dumps(cal_map))
(stage/"calibration-archetypes.json").write_text(json.dumps(cal_arch))
common=["--matchups",str(stage/"continuation-matchups.json"),"--archetypes","@"+str(stage/"continuation-archetypes.json")]
(stage/"continuation-archetypes.json").write_text(json.dumps(archetypes))
subprocess.run(["node",str(stage/"build/continuation.mjs"),"--mode","calibrate","--input",str(stage/"calibration-input.json"),
    "--matchups",str(stage/"calibration-matchups.json"),"--archetypes","@"+str(stage/"calibration-archetypes.json"),
    "--search-levels",os.environ.get("P0_SEARCH_LEVELS","0:0,0:64"),"--worlds",os.environ.get("P0_CAL_WORLDS","2"),
    "--output",str(stage/"calibration.json")],check=True)
calibration=json.loads((stage/"calibration.json").read_bytes())
best=min((x for x in calibration["summary"] if x["decisions"]),key=lambda x:x["brier"],default=None)
me_n,opp_n=(best["search"] if best else "0:0").split(":")
subprocess.run(["node",str(stage/"build/continuation.mjs"),"--input",str(stage/"continuation-input.json"),*common,"--search",me_n,"--opp-search",opp_n,
    "--worlds",os.environ.get("P0_WORLDS","8" if me_n==opp_n=="0" else "4"),"--output",str(stage/"continuation.json")],check=True)
report["continuation_calibration"]={"summary":calibration["summary"],"chosen_search":f"{me_n}:{opp_n}",
    "archetype_assignment":dict(collections.Counter("empirical" if v.startswith("emp:") else v for v in cal_map.values()))}
# Logistic (Platt) correction of the simulated win rate, judged out of sample: each game is
# predicted by a fit on all other games, so no game calibrates itself.
import math
def _logit(p): p=min(max(p,0.02),0.98); return math.log(p/(1-p))
def _fit(rows):
    a,b=1.0,0.0
    for _ in range(3000):
        ga=gb=0.0
        for x in rows:
            e=1/(1+math.exp(-(a*_logit(x["predicted_win"])+b)))-x["actual_win"]; ga+=e*_logit(x["predicted_win"]); gb+=e
        a-=0.05*ga/len(rows); b-=0.05*gb/len(rows)
    return a,b
chosen=[x for x in calibration["rows"] if best and x["level"]==best["search"]]
held=[]
for g in sorted({x["game"] for x in chosen}):
    a,b=_fit([x for x in chosen if x["game"]!=g])
    held+=[(1/(1+math.exp(-(a*_logit(x["predicted_win"])+b))),x["actual_win"]) for x in chosen if x["game"]==g]
cv={"decisions":len(held),"games":len({x["game"] for x in chosen})}
if held:
    cv.update(brier=sum((p-y)**2 for p,y in held)/len(held),mean_predicted=sum(p for p,_ in held)/len(held),
              actual_rate=sum(y for _,y in held)/len(held))
    cv["platt"]=dict(zip(("slope","intercept"),_fit(chosen)))
report["continuation_calibration"]["recalibrated_leave_one_game_out"]=cv
ok=cv.get("decisions",0)>=50 and cv["brier"]<0.25 and abs(cv["mean_predicted"]-cv["actual_rate"])<=0.15
report["gates"]["continuation_calibration"]=("PASS" if ok else "FAIL: simulator not calibrated to real outcomes"+
    (f' (out-of-sample brier {cv["brier"]:.3f}, predicted {cv["mean_predicted"]:.2f} vs actual {cv["actual_rate"]:.2f}, n={cv["decisions"]})' if held else ""))
report["sha256"]["calibration.json"]=hashlib.sha256((stage/"calibration.json").read_bytes()).hexdigest()
cont=json.loads((stage/"continuation.json").read_bytes())["decisions"]
paired={(r["game"],r["frame"]) for r in tactics if r.get("status")=="paired_public_board"}
def verified(d):
    # Same position the engine already reproduced, complete paired arms, identical repetition.
    return (d.get("status")=="evaluated" and d["repeat_identical"] and (d["game"],d["frame"]) in paired
            and d["arms_total"] and d["arms_complete"]>=0.8*d["arms_total"]
            and all(c["pairs"]>0 for c in d["comparisons"]) and len(d["comparisons"])==len(d["alternatives"]))
# d["matchup"] is "emp:<game>" when an empirical list was used; the gate needs the matchup itself.
done={report["originals"]["matchup_candidates"].get(d["game"]) for d in cont if verified(d)}
report["competitive_review"]=[{"game":d["game"][:8],"frame":d["frame"],"matchup":d.get("matchup"),"status":d.get("status"),
    "verified":verified(d),"reason":d.get("reason"),"arms":f'{d.get("arms_complete")}/{d.get("arms_total")}',
    "repeat_identical":d.get("repeat_identical"),"substitutions":d.get("substitutions"),
    "arm_failures":dict(collections.Counter(a.get("reason","")[:80] for v in (d.get("arms") or {}).values() for a in v if a["status"]!="complete")),
    "comparisons":d.get("comparisons")} for d in cont]
report["sha256"]["continuation.json"]=hashlib.sha256((stage/"continuation.json").read_bytes()).hexdigest()
# Mulligan review of the same losses (Observer opening + native replay decklist), same bot strength.
subprocess.run(["python3",str(scripts/"mulligan_input.py"),str(stage/"mulligan-input.json"),str(dest.parent/"duels/observer"),
    str(stage/"archetype-lists/summary.json"),
    ",".join(losses) or "-",*replays],check=True)
subprocess.run(["node",str(stage/"build/continuation.mjs"),"--mode","mulligan","--plans",str(scripts/"mulligan_plans.json"),"--input",str(stage/"mulligan-input.json"),*common,
    "--search",me_n,"--opp-search",opp_n,"--worlds",os.environ.get("P0_MUL_WORLDS","8" if me_n==opp_n=="0" else "4"),
    "--output",str(stage/"mulligan.json")],check=True)
report["mulligan_review"]=[{k:d.get(k) for k in ("game","matchup","status","reason","observed","observed_win_rate","replay_winner",
    "repeat_identical","arms_complete","arms_total","substitutions","comparisons","opp_archetype","observed_guide_conflicts","guide_sources")} for d in json.loads((stage/"mulligan.json").read_bytes())["decisions"]]
report["sha256"]["mulligan.json"]=hashlib.sha256((stage/"mulligan.json").read_bytes()).hexdigest()
report["gates"]["competitive_reversals"]="PASS" if required<=done else "BLOCKED: no verified continuation for "+", ".join(sorted(required-done))
report["historical_evidence"]={"hidden_world_violations":0,"hidden_world_cases":144,"candidate":"ffeacd9","scope":"prior CI"}
report["replay_search"]=json.loads((stage/"real-strength.json").read_bytes())["search"]
report["rejected_replays"]=json.loads((stage/"real-strength.json").read_bytes()).get("rejected_replays",[])
inv=(stage/"invariance.status").read_text().strip()
log=stage/"invariance.log"
report["hidden_world_invariance"]={"status":inv,"output":log.read_text()[-2000:] if log.is_file() else ""}
report["gates"]["hidden_world_invariance"]=inv
provenance=json.loads((dest/"provenance.json").read_bytes())
from rollback import rehearse
report["rollback_rehearsal"]=rehearse(provenance["rollback"])
report["gates"]["rollback_rehearsal"]=report["rollback_rehearsal"]["status"]
report["provenance"]=provenance
report["gates"]["installed_engine_integrity"]="PASS" if provenance["engine_sha256"]==provenance["configured_engine_sha256"] else "FAIL"
report["daily_matches_candidate"]=provenance["scheduled_report_commit"]==provenance["candidate"]
report["competitive_status"]="APPROVED" if all(v=="PASS" for v in report["gates"].values()) else "BLOCKED"
for name in ("observed-losses.json","review-seed3.json"):
    report["sha256"][name]=hashlib.sha256((stage/name).read_bytes()).hexdigest()
(stage/"report.json").write_text(json.dumps(report,indent=2))
release=stage.with_name(stage.name.replace(".engine.","run-"))
stage.rename(release)
link=release/"pointer"
link.symlink_to(release.name)
os.replace(link,dest/"latest-run")
print(dest/"latest-run/report.json")
PY
