"""Generate an offline retrospective entrypoint for the archived complete simulator."""
import argparse
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('original',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
s=a.original.read_text().split('const candidates=')[0]
s=s.replace("if(player!==intervention.player||!option", "if(sha(request)!==base.decisions[index].requestSignature||sha(view)!==base.decisions[index].viewHash||player!==intervention.player||!option").replace("decisions.push({index,player,", "decisions.push({index,player,requestSignature:sha(request),")
s=s.replace("if(player===2&&request.type", "if(player===(intervention?3-intervention.player:2)&&request.type")
s += """
const reviews:any[]=[];
let changed=false;
const opening=base.decisions.find(c=>c.player===loser&&c.request.actions?.some((o:any)=>o.action.type==='Alter Hand'));
const ordered=[...(opening?[opening]:[]),...base.decisions.slice().reverse().filter(c=>c!==opening)];
const budget=Number(arg('--budget','150'));
if(!Number.isSafeInteger(budget)||budget<1)throw Error('budget must be a positive integer');
for(const c of ordered){
 if(!loser||c.player!==loser||c.request.type!=='Action')continue;
 const chosen=c.request.actions.find((o:any)=>o.option===c.answer.option);
 const tested=c===opening?c.request.actions.filter((o:any)=>o.option!==c.answer.option).slice(0,3):c.request.actions;
 for(const option of tested){
  if(reviews.length>=budget)break;
  if(option.option===c.answer.option)continue;
  const responses=['baseline','tempo','control'].map(response=>{
   const replay=(o:any)=>run({index:c.index,option:o.option,player:c.player,signature:sha(o.action)},response);
   const factual=replay(chosen),alternative=replay(option);
   if(!factual.applied||!alternative.applied)throw Error('missing prefix');
   return {response,observedTrace:factual.hash,alternativeTrace:alternative.hash,observed:factual.game.outcome??null,alternative:alternative.game.outcome??null};
  });
  const alt=run({index:c.index,option:option.option,player:c.player,signature:sha(option.action)},'baseline');
  if(!alt.applied)throw Error('intervention not reached');
  const winners=alt.game.outcome?.winners??[];
  const reversals=responses.filter(r=>r.observed?.winners?.length===1&&!r.observed.winners.includes(c.player)&&r.alternative?.winners?.includes(c.player)).map(r=>r.response);
  changed ||= reversals.length>0;
  reviews.push({responses,reversals,opening:c===opening,index:c.index,turn:c.turn,viewHash:c.viewHash,requestHash:c.requestSignature,actual:c.answer,
   alternative:option.action,winners,outcome:alt.game.outcome??null,traceHash:alt.hash});
  if(changed&&c!==opening)break;
 }
 if(changed||reviews.length>=budget)break;
}
mkdirSync(dirname(output),{recursive:true});
writeFileSync(output,JSON.stringify({seed,baseline:base.hash,loser,reviews,status:changed?'historical_world_win_found':'no_demonstrated_reversal',
scope:'retrospective only; fixed historical world and paired opponent policies; not a decision-time recommendation'}));
"""
with a.output.open("x") as f:f.write(s)
