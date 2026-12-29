import {differences,side,type Placement,type Position,type Step} from "./board.mts";
import {crossingCapture} from "./drag.mts";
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
  // The source can still be occupied when a tag arrives. If the opponent
  // has already begun a sliding capture, do not rewrite earlier play to
  // make an intermediate square the capture destination.
  function lateTransfer(p:Position,frame:Placement,evidence:readonly Placement[]){
    if(!evidence.length)return;
    const diff=differences(p.board,frame);
    if(diff.length<3||diff.length>5)return;
    for(const from of diff){
      if(frame[from]!=="."||side(p.board[from]!)!==p.turn)continue;
      for(const move of solver.moves(p,from)){
        const tag=move.after.board[move.to];
        // A scan can register the reply one rank beyond a single pawn
        // advance. The intervening square must have been seen as well.
        if(diff.length===4&&frame[move.to]===tag){
          const pawn=diff.find(i=>frame[i]==="."&&p.board[i]!.toLowerCase()==="p"&&side(p.board[i]!)!==p.turn);
          if(pawn!==undefined){
            const unit=p.turn==="w"?8:-8,mid=pawn+unit,end=mid+unit;
            if(frame[end]===p.board[pawn]&&p.board[mid]==="."&&p.board[end]==="."&&
              evidence.some(b=>b[mid]===p.board[pawn]&&b[move.to]===tag)){
              const push=solver.moves(move.after,pawn);
              if(!push.some(m=>m.to===end)&&push.some(m=>m.to===mid))return move;
            }
          }
        }
        if(!evidence.some(b=>b[move.to]===tag&&b[from]===p.board[from]))continue;
        const reply=crossingCapture(move.after,frame,solver);
        if(reply)return reply;
      }
    }
  }
  return Object.freeze({observe,orders,lateTransfer});
}
