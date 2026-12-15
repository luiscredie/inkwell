"""Generate an offline retrospective entrypoint for the archived complete simulator."""
import argparse
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('original',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
s=a.original.read_text().split('const candidates=')[0]
s=s.replace("if(player!==intervention.player||!option", "if(sha(request)!==base.decisions[index].requestSignature||sha(view)!==base.decisions[index].viewHash||player!==intervention.player||!option").replace("decisions.push({index,player,", "decisions.push({index,player,requestSignature:sha(request),")
s += """
const reviews:any[]=[];
let changed=false;
for(const c of [...base.decisions].reverse()){
 if(!loser||c.player!==loser||c.request.type!=='Action')continue;
 for(const option of c.request.actions){
  if(option.option===c.answer.option)continue;
  const alt=run({index:c.index,option:option.option,player:c.player,signature:sha(option.action)},'baseline');
  if(!alt.applied)throw Error('intervention not reached');
  const winners=alt.game.outcome?.winners??[];
  changed=winners.includes(c.player);
  reviews.push({index:c.index,turn:c.turn,viewHash:c.viewHash,requestHash:c.requestSignature,actual:c.answer,
   alternative:option.action,winners,outcome:alt.game.outcome??null,traceHash:alt.hash});
  if(changed)break;
 }
 if(changed||reviews.length>=Number(arg('--budget','150')))break;
}
mkdirSync(dirname(output),{recursive:true});
writeFileSync(output,JSON.stringify({seed,baseline:base.hash,loser,reviews,status:changed?'historical_world_win_found':'no_demonstrated_reversal',
scope:'retrospective only; fixed historical world and baseline opponent; not a decision-time recommendation'}));
"""
with a.output.open("x") as f:f.write(s)
