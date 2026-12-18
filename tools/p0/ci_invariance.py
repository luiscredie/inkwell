"""Compare full engine evaluations at actual action prompts after hidden-world perturbations."""
import concurrent.futures
import json
from pathlib import Path
import shutil
import os
import subprocess
import sys
import tempfile

source = Path(sys.argv[1]).resolve()
entry = Path(__file__).with_name("p0_complete.mts")
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    shutil.copytree(source/"src",root/"src")
    if (source/"tsconfig.json").exists(): shutil.copy(source/"tsconfig.json",root/"tsconfig.json")
    runner = root/"src/player/runner.ts"
    old = "        const live = startTurn(state, options.engine);"
    assert runner.read_text().count(old)==1
    runner.write_text(runner.read_text().replace(old,"""
        if(state.turn.number === Number(process.env.CASE_TURN)) {
            const variant=Number(process.env.CASE_WORLD);
            if(variant>=0) {
                state=structuredClone(state);
                const p=state.players[variant>=16?state.turn.player:(state.turn.player===1?2:1)];
                const zone=variant<16&&variant%2===0?p.hand:p.deck;
                // Preserve the mandatory draw before the action window.
                const slot=variant>=16?1:0;
                const first=zone[slot];
                const options=p.deck.map((card,i)=>({card,i})).filter(x=>x.card.fullName!==first.fullName && (variant<16 || (x.i>1 && x.i<p.deck.length-1)));
                if(!options.length) throw Error('no distinct hidden replacement');
                const pick=options[Math.floor(variant/2)%options.length].i;
                [zone[slot],p.deck[pick]]=[p.deck[pick],zone[slot]];
            }
        }
"""+old))
    s=entry.read_text()
    marker=' let answer:any=bot.decide(view,request);'
    assert s.count(marker)==1
    s=s.replace(marker,"""
 if(view.turn.number===Number(process.env.CASE_TURN)&&view.turn.player===player&&request.type==='Action'&&request.actions.length>1){
    const assessment=evaluate(player,view,request,histories[player],deck);
    if(assessment.options.length<2||assessment.options.some(o=>!Number.isFinite(o.score)))throw Error('unscored control');
    writeFileSync(output,JSON.stringify([player,sha(view),sha(request),sha(histories[player]),assessment]));
    process.exit(0);
 }
"""+marker)
    path=root/"src/scripts/test_p0.mts";path.write_text(s)
    subprocess.run([os.environ.get("ESBUILD", str(source/"node_modules/.bin/esbuild")),path,"--bundle","--platform=node","--format=esm","--outfile="+str(root/"probe.mjs")],check=True)
    import os
    def case(args):
        seed,turn,world=args
        output=root/f"{seed}-{turn}-{world}.json"
        subprocess.run(["node",root/"probe.mjs","--seed",str(seed),"--deck-a",source/"reference-decks/Amber-Steel-Steelsong.deck","--deck-b",source/"reference-decks/Amethyst-Ruby-Evasive.deck","--output",output],env={**os.environ,"CASE_TURN":str(turn),"CASE_WORLD":str(world)},check=True)
        data=json.loads(output.read_text());assert isinstance(data,list)
        return args,data
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        results=dict(pool.map(case,((s,t,w) for s in (1,2,3) for t in (3,4) for w in range(-1,24))))
    failures=[k for k,v in results.items() if v!=results[k[0],k[1],-1]]
    print(f"144 hidden variants, {len(failures)} violations",flush=True)
    if failures:raise SystemExit(str(failures))
