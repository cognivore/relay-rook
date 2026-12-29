import {continuations,side,type Placement,type Step} from "./board.mts";
import type {View} from "./recorder.mts";

type Line=View["lines"][number];
export type Fork=Readonly<{ply:number;steps:readonly Step[]}>;
export type Method="Stockfish 19 Lite"|"Rook search";
type Basis=Method|"length"|"fit"|"contact";
type Pick=Readonly<{selected:Step;basis:Basis}>;
type Choice=Readonly<{ply:number;other:readonly string[]}&(Pick|{selected:null;basis:null})>;
export type Ranking=Readonly<{view:View;line:Line;choices:readonly Choice[];method:Method|"Recorder"|null}>;

export function explanation(pick:Pick){
  const how=pick.basis==="length"?"The shorter history favours":
    pick.basis==="fit"?"The closer match to the readings favours":
    pick.basis==="contact"?"Earlier board contact favours":pick.basis+" chose";
  return how+" "+pick.selected.san;
}

// Ranking is a projection of one immutable solver snapshot. A tie-break
// never writes a move, a confirmation or a decision into the session.
const issued=new WeakSet<Ranking>();
export function applies(view:View,value:Ranking|undefined):value is Ranking{
  return !!value&&issued.has(value)&&value.view===view;
}
export function ambiguous(view:View){
  return view.lines.length>1&&!view.restore;
}

// Estimate only. A stronger chess move should not override a witnessed
// contact, nor add extra turns to a shorter explanation of the same gap.
// Compare complete histories, then offer one copy of each tied move.
function shortlist(pool:readonly Line[],ply:number,steps:readonly Step[]){
  const tests=[
    ["length",(l:Line)=>l.plies.length],
    ["fit",(l:Line)=>l.penalty],
    ["contact",(l:Line)=>{
      const via=l.plies[ply]!.origin;
      return via==="gap"||via==="disturbed"?1:0;
    }],
  ] as const;
  let lines=pool;
  for(const [basis,cost] of tests){
    const lowest=Math.min(...lines.map(cost));
    lines=lines.filter(l=>cost(l)===lowest);
    const ids=new Set(lines.map(l=>l.plies[ply]!.step.uci));
    if(ids.size===1)return Object.freeze({basis,selected:steps.find(s=>ids.has(s.uci))!});
  }
  const ids=new Set(lines.map(l=>l.plies[ply]!.step.uci));
  return Object.freeze({basis:null,steps:Object.freeze(steps.filter(s=>ids.has(s.uci)))});
}

// Each question is about the first difference among surviving histories.
// Do not evaluate the final board (it can be identical) or join independent
// per-ply favourites into a history that the recorder never proposed.
export function* compare(view:View,engine:Method):Generator<Fork,Ranking,Step>{
  const choices:Choice[]=[];
  let pool=view.lines;
  for(let ply=view.common;pool.length>1;ply++){
    const candidates=new Map<string,Step>();
    const end=pool.find(l=>l.plies.length===ply);
    for(const l of pool){
      const step=l.plies[ply]?.step;
      if(step)candidates.set(step.uci,step);
    }
    const steps=Object.freeze([...candidates.values()]);
    if(end){
      // An engine cannot compare a takeback or the end of play to a move.
      if(steps.length)choices.push(Object.freeze({ply,selected:null,basis:null,other:Object.freeze(steps.map(m=>m.san))}));
      pool=Object.freeze([end]);
      break;
    }
    if(steps.length===1)continue;
    if(!steps.length||steps.some(m=>m.before.fen!==steps[0]!.before.fen))
      throw new Error("The candidate histories have no shared position at ply "+(ply+1)+". Keep the confirmed score and replay the trace.");
    const offer=shortlist(pool,ply,steps);
    const selected=offer.basis===null?yield Object.freeze({ply,steps:offer.steps}):offer.selected;
    if(offer.basis===null&&!offer.steps.includes(selected))
      throw new Error("The comparison returned a move outside the "+offer.steps.length+" tied candidates at ply "+(ply+1)+". Keep the confirmed score.");
    choices.push(Object.freeze({ply,selected,basis:offer.basis??engine,other:Object.freeze(steps.filter(s=>s!==selected).map(m=>m.san))}));
    pool=Object.freeze(pool.filter(l=>l.plies[ply]!.step.uci===selected.uci));
  }
  const method=choices.some(c=>c.basis===engine)?engine:choices.some(c=>c.selected)?"Recorder":null;
  const result:Ranking=Object.freeze({view,line:pool[0]!,choices:Object.freeze(choices),method});
  issued.add(result);
  return result;
}

// Small offline alternative for the simulator, CLI and restricted WebViews.
// Search each offered move against the opponent's strongest legal reply.
// Values are comparison keys, never probabilities of what was played.
const value:Readonly<Record<string,number>>=Object.freeze({p:100,n:320,b:330,r:500,q:900,k:0});
function balance(board:Placement){
  let net=0;
  for(let i=0;i<64;i++){
    const man=board[i]!;
    if(man===".")continue;
    const sign=side(man)==="w"?1:-1,role=man.toLowerCase(),rank=i>>3;
    const centre=14-Math.abs(2*rank-7)-Math.abs(2*(i%8)-7);
    const positional=role==="p"?centre+(sign===1?6-rank:rank-1)*2:
      role==="n"?centre*3:role==="b"?centre:role==="k"?-centre:0;
    net+=sign*(value[role]!+positional);
  }
  return net;
}
function search(step:Step){
  if(step.san.endsWith("#"))return 100000;
  const replies=continuations(step.after);
  if(!replies.length)return 0;
  let score=Infinity;
  const sign=step.before.turn==="w"?1:-1;
  for(const reply of replies){
    if(reply.san.endsWith("#"))return -100000;
    score=Math.min(score,sign*balance(reply.after.board));
  }
  return score;
}
const cached=new WeakMap<View,Ranking>();
export function portable(view:View):Ranking{
  const saved=cached.get(view);
  if(saved)return saved;
  const moves=compare(view,"Rook search");
  let state=moves.next();
  while(!state.done){
    let best=state.value.steps[0]!,highest=-Infinity;
    for(const step of state.value.steps){
      const score=search(step);
      if(score>highest){best=step;highest=score}
    }
    state=moves.next(best);
  }
  cached.set(view,state.value);
  return state.value;
}
