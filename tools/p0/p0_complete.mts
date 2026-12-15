/** Offline P0 acceptance harness: reproducibility, 3 distinct policies, legal counterfactuals, strategic state metrics. */
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {parseDeckList,playGame,createBot,getCard} from '../index.js';
const sha=(x:any)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const clone=(x:any)=>JSON.parse(JSON.stringify(x));
const args=process.argv.slice(2);const arg=(k:string,d:string)=>{let i=args.indexOf(k);return i<0?d:args[i+1]};
const seed=Number(arg('--seed','1')), policy=arg('--policy','baseline'), output=resolve(arg('--output','p0-result/result.json'));
const continuationPolicies=['baseline','tempo','control'] as const;
const swapSeats=arg('--swap-seats','false')==='true';const selection=arg('--selection','outcome-probe');const probeLimit=Number(arg('--probe-limit','6'));const maxTurns=Number(arg('--max-turns','50'));const trials=Number(arg('--trials','2'));
if(!['baseline','tempo','control'].includes(policy))throw Error('unknown policy');
const paths=[arg('--deck-a','decks/emerald-steel-current.deck'),arg('--deck-b','decks/meta-s14/detectives.deck')];
if(swapSeats)paths.reverse();const decks=paths.map(p=>{const d=parseDeckList(readFileSync(resolve(p),'utf8'));if(d.problems.length)throw Error(d.problems.join('; '));return d.cards});
const n=(x:any)=>typeof x==='number'?x:0;
function score(view:any,player:number){const own=view.players[player],opp=view.players[player===1?2:1];if(!own||!opp)return null;
 const stat=(p:any)=>{let ready=0,quest=0,strength=0,willpower=0,damage=0,threat=0;
 for(const x of p.play??[]){const card=getCard(x.card);if(!card)continue;
  const character=card.type==='Character';const q=n(character?(card as any).lore:0),s=n(character?(card as any).strength:0),w=n(character?(card as any).willpower:0);
  if(character){quest+=q;strength+=s;willpower+=w;damage+=n(x.damage);if(!x.exerted&&!x.drying){ready++;threat+=q;}}
 }
 return {lore:n(p.lore),hand:Array.isArray(p.hand)?p.hand.length:n(p.hand),ink:p.inkwell?.length??0,ready,quest,strength,willpower,damage,threat,board:p.play?.length??0};};
 const a=stat(own),b=stat(opp);
 const value=(v:any)=>v.lore*4+v.ready*2+v.threat*3+v.quest*1.5+v.strength*.35+v.willpower*.15+v.hand*.65+v.ink*.45+v.board*.6-v.damage*.4;
 return {own:a,opponent:b,heuristic:value(a)-value(b),loreDiff:a.lore-b.lore,opponentImmediateQuestThreat:b.threat,opponentPotentialWin:b.lore+b.threat>=20,ownPotentialWin:a.lore+a.threat>=20,method:'transparent-heuristic-not-win-probability'};
}
type Intervention={index:number;option:number;player:number;signature:string};
function run(intervention?:Intervention, continuationPolicy:string=policy){let index=0,applied=false;const decisions:any[]=[];
 const histories:any[][]=[[],[],[]]; const seats=decks.map((deck,i)=>{const player=(i+1) as 1|2;const bot=createBot({player,deck,settings:{seed:seed*31+(swapSeats?1-i:i),search:{nodes:0,samples:1}}});
 return {player,deck,controller:{observe:(u:any)=>{histories[player].push(u);return bot.observe(u)},decide:(view:any,request:any)=>{
 let answer:any=bot.decide(view,request);
 const activePolicy=intervention&&index>intervention.index?continuationPolicy:policy;
 if(player===2&&request.type==='Action'&&activePolicy!=='baseline'){
 const actions=request.actions;
 const priority=(a:any)=>{switch(a.action.type){case 'Quest':return activePolicy==='tempo'?100:10;case 'Challenge':return activePolicy==='control'?100:20;case 'Play':return 50;case 'Ink':return 60;case 'Sing':return 45;case 'Shift':return 48;case 'Activate':return 40;case 'End Turn':return -100;default:return 5;}};
 const best=actions.slice().sort((a:any,b:any)=>priority(b)-priority(a)||a.option-b.option)[0];if(best)answer={type:'Action',option:best.option};
 }
 if(intervention&&index===intervention.index){const option=request.type==='Action'?request.actions.find((x:any)=>x.option===intervention.option):null;
 if(player!==intervention.player||!option||sha(option.action)!==intervention.signature)throw Error('intervention invalid');answer={type:'Action',option:option.option};applied=true;}
 decisions.push({index,player,visible:clone(view),updates:histories[player].slice(),turn:clone(view.turn),request:clone(request),answer:clone(answer),viewHash:sha(view),evaluation:request.type==='Action'?score(view,player):null});index++;return answer;
 }}}});
 const record=playGame(seats as any,{seed,maxTurns,audit:true,retry:false});
 return {applied,decisions,game:{initial:record.initial,setup:record.setup,turns:record.turns,final:record.final,outcome:record.outcome},hash:sha({initial:record.initial,setup:record.setup,turns:record.turns,final:record.final,outcome:record.outcome})};
}
const base=run(),again=run();if(base.hash!==again.hash||sha(base.decisions)!==sha(again.decisions))throw Error('REPLAY MISMATCH');
const winners=base.game.outcome?.winners??[];const loser=winners.length===1?(winners[0]===1?2:1):null;
const candidates=base.decisions.filter(x=>x.player===loser&&x.request.type==='Action'&&x.request.actions.length>1).map(x=>{
 const kinds=new Set(x.request.actions.map((a:any)=>a.action.type));const e=x.evaluation;
 const priority=(e?.opponentPotentialWin?10:0)+(kinds.has('Challenge')?5:0)+(kinds.has('Quest')?4:0)+Math.min(x.request.actions.length,20)/10;
 return {...x,priority};}).sort((a,b)=>b.priority-a.priority||a.index-b.index).slice(0,3);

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
