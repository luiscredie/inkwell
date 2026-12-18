"""Apply to the archived p0_complete.mts (or its G4-instrumented copy). Writes a separate entrypoint."""
from pathlib import Path
import argparse

def upgrade(text):
    def replace(source, old, new):
        if source.count(old) != 1:
            raise ValueError("incompatible investigator source: " + old[:50])
        return source.replace(old, new)
    text = replace(text, 'const seats=decks.map', 'const histories:any[][]=[[],[],[]]; const seats=decks.map')
    for old in ('observe:(u:any)=>bot.observe(u)', 'observe:(u:any)=>{observed[player].push(sha(u));return bot.observe(u);}'):
        if old in text:
            text = replace(text, old, old.replace('=>bot.observe(u)', '=>{histories[player].push(u);return bot.observe(u)}').replace('{observed[player]', '{histories[player].push(u);observed[player]'))
            break
    else: raise ValueError("unknown observation boundary")
    text = replace(text,'decisions.push({index,player,','decisions.push({index,player,visible:clone(view),updates:histories[player].slice(),')
    text = text[:text.index('// Paired counterfactual evaluation')]
    return text + """
// Selection is retrospective. Scoring receives only the acting seat's pre-decision information.
function evaluate(player:1|2, visible:any, request:any, updates:any[], ownDeck:any) {
 const reviewer=createBot({player,deck:ownDeck,settings:{seed:917,search:{nodes:64,samples:3}}});
 for(const update of updates) reviewer.observe(update);
 let options:any[]=[];
 reviewer.explain=rows=>{options=rows.map(row=>({action:row.action,score:row.score}));};
 reviewer.decide(visible,request);
 return {options,status:options.length>1?'sampled_heuristic':'inconclusive'};
}
const investigations=candidates.map(c=>({index:c.index,turn:c.turn,player:c.player,
 viewHash:c.viewHash,requestHash:sha(c.request),historyHash:sha(c.updates.map(sha)),
 assessment:evaluate(c.player,c.visible,c.request,c.updates,decks[c.player-1])}));
mkdirSync(dirname(output),{recursive:true});
writeFileSync(output,JSON.stringify({schema:'p0-visible-search-v1',investigations}));
"""
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('original',type=Path);p.add_argument('output',type=Path)
    args=p.parse_args()
    with args.output.open('x') as f:f.write(upgrade(args.original.read_text()))
