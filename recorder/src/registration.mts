import {differences,side,type Placement,type Step} from "./board.mts";
import type {Ply} from "./recorder.mts";
import type {Engine,Route} from "./search.mts";

type Leg=Readonly<{from:number;to:number;uci?:string}>;
type Alternative=Readonly<{from:number;steps:Route}>;

// A late sensor can change *which* move appears to have come first. Retain
// the onset of each uninterrupted vacancy, never across a connection cut.
export function registration(solver:Engine){
  const vacantSince=Array<number>(64).fill(Infinity);
  function observe(previous:Placement|null,frame:Placement,at:number){
    if(!previous)vacantSince.fill(Infinity);
    else if(previous!==frame)for(const i of differences(previous,frame))
      vacantSince[i]=frame[i]==="."?at:Infinity;
  }
  function orders(plies:readonly Ply[],at:number,earliest:number,split:boolean,budget:number){
    let visits=0,limited=false;
    const alternatives:Alternative[]=[];
    // Regenerate every step, including the suffix. Even two routes with
    // the same pieces on all 64 squares can have different legal replies.
    function tryOrder(from:number,legs:readonly Leg[]){
      const steps:Step[]=[];
      let position=plies[from]!.step.before;
      for(const leg of legs){
        if(side(position.board[leg.from]!)!==position.turn)return;
        if(visits>=budget){limited=true;return}
        visits++;
        const step=solver.moves(position,leg.from).find(m=>m.to===leg.to&&(!leg.uci||m.uci===leg.uci));
        if(!step)return;
        position=step.after;steps.push(step);
      }
      if(position.board===plies.at(-1)!.step.after.board)
        alternatives.push(Object.freeze({from,steps:Object.freeze(steps)}));
    }
    // Two moves by the same colour can register in reverse order. Only
    // reopen a disturbed sequence when the late piece was already absent
    // before the first landing. An ordinary final move after two distinct
    // landings is consistent with moving an already missing piece.
    for(let i=Math.max(earliest,plies.length-5);i+2<plies.length;i++){
      const a=plies[i]!,b=plies[i+1]!,c=plies[i+2]!;
      if(c.at!==at||a.at===at||!(a.origin==="gap"||a.origin==="disturbed")||
        vacantSince[c.step.from]!>=a.at||a.step.from===c.step.from||c.origin==="seen"&&a.at!==b.at)continue;
      tryOrder(i,[c.step,b.step,a.step,...plies.slice(i+3).map(p=>p.step)]);
    }
    // If four apparent moves include a disputed double push, that pawn
    // may have moved twice. Replay only the observed pieces and the
    // intermediate pawn square. No invisible out-and-back is needed.
    if(split&&plies.length>=4){
      const from=plies.length-4,a=plies[from]!.step,b=plies[from+1]!.step;
      const c=plies[from+2]!.step,d=plies[from+3]!.step;
      const mid=(a.from+a.to)/2;
      const first={from:a.from,to:mid},second={from:mid,to:a.to};
      tryOrder(from,[first,b,second,d,c]);
      tryOrder(from,[first,d,second,b,c]);
    }
    return Object.freeze({visits,limited,alternatives:Object.freeze(alternatives)});
  }
  return Object.freeze({observe,orders});
}
