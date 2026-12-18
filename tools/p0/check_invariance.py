"""Run the G4 instrumented investigator against the original 12 decision indices."""
import argparse, concurrent.futures, json, subprocess, tempfile
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument("engine",type=Path);p.add_argument("fixtures",type=Path);a=p.parse_args()
files=list(a.fixtures.glob("*.json"))
assert len(files)==84
def run(path):
    seed,index,mode,variant=path.stem.split("_")
    old=json.loads(path.read_text())["investigations"][0]
    with tempfile.TemporaryDirectory() as temp:
        out=Path(temp)/'record.json'
        subprocess.run(['node','temp/visible-test.mjs','--seed',seed,'--focus',index,'--focus-turn',str(old['turn']['number']),'--mode',mode,'--world',variant,'--output',str(out)],cwd=a.engine,check=True)
        row=json.loads(out.read_text())['investigations'][0]
    assert row['viewHash']==old['fixture']['viewHash'] and row['requestHash']==old['fixture']['requestHash'] and row['historyHash']==old['fixture']['observationHistoryHash']
    assert row['assessment']['options'], 'empty score vector'
    return path.stem,row
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool: rows=dict(pool.map(run,files))
variants=[k for k in rows if not k.endswith('_-1')]
bad=[k for k in variants if rows[k]!=rows['_'.join(k.split('_')[:2])+'_hand_-1']]
print(json.dumps({'variants':len(variants),'violations':bad,'scored_controls':len(rows)-len(variants)}))
assert len(variants)==72 and not bad
