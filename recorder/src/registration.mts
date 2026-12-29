import {differences,side,type Placement,type Position,type Step} from "./board.mts";
import {crossingCapture,sameRay} from "./drag.mts";
import type {Ply} from "./recorder.mts";
import type {Engine,Route} from "./search.mts";

type Leg=Readonly<{from:number;to:number;uci?:string}>;
type Alternative=Readonly<{from:number;steps:Route}>;

// A, B, A, B can be two continuous slides. Replay both rays
// from the original position. Only challenge a run where at least
// one handover was inferred and neither crossing was a capture.
export function twoSlides(plies:readonly Ply[],at:number,locked:number,solver:Engine):Route|undefined{
  const n=plies.length-4;
  if(n<locked)return;
  const a=plies[n]!,b=plies[n+1]!,c=plies[n+2]!,d=plies[n+3]!;
  if(d.at!==at||at-a.at>2000||a.step.capture||b.step.capture||
    a.step.to!==c.step.from||b.step.to!==d.step.from||
    !(c.origin==="gap"||b.origin==="gap"||b.origin==="disturbed")||
    !sameRay(a.step,c.step.to)||!sameRay(b.step,d.step.to)||
    ![a,b].every(p=>"rbq".includes(p.step.before.board[p.step.from]!.toLowerCase())))return;
  const first=solver.moves(a.step.before,a.step.from).find(m=>m.to===c.step.to);
  const reply=first&&solver.direct(first.after,d.step.after.board).find(m=>m.from===b.step.from&&m.to===d.step.to);
  if(first&&reply)return Object.freeze([first,reply]);
}

// A late sensor can change *which* move appears to have come first. Retain
// the onset of each uninterrupted vacancy, never across a connection cut.
export function registration(solver:Engine){
  const vacantSince=Array<number>(64).fill(Infinity);
  // Repeated reports of the vacancy must not reset the clock. Other
  // squares can change between this landing and the origin clearing.
  type Vacancy=Readonly<{lift:number;landing:number}>;
  const released=Array<Vacancy|undefined>(64);
  function briefStop(square:number,placed:number){
    const gap=released[square];
    return !!gap&&gap.lift>=placed&&gap.landing-gap.lift>=gap.lift-placed;
  }
  // The apparent endpoint of a slide can be the contact that froze.
  // Seeing the same piece further along its path, then seeing it lifted,
  // is also consistent with the other player capturing it there.
  type Contact=Readonly<{index:number;move:Step;at:number}>;
  let contact:Contact|undefined;
  function watch(plies:readonly Ply[],previous:Placement|null,frame:Placement,at:number){
    if(!previous){contact=undefined;return}
    const last=plies.at(-1);
    if(!last||previous===frame||at-last.at>=1000||contact?.move===last.step)return;
    const m=last.step,tag=previous[m.to]!;
    if(m.after.board!==previous||m.capture||!"rbqp".includes(tag.toLowerCase())||frame[m.to]!==tag)return;
    const delta=differences(previous,frame);
    if(delta.some(i=>frame[i]===tag&&previous[i]==="."&&sameRay(m,i)&&
        solver.moves(m.before,m.from).some(s=>s.to===i&&!s.capture)))
      contact=Object.freeze({move:m,index:plies.length-1,at});
  }
  function possiblePawnReturn(pawn:Ply,at:number){
    // A duplicate along the outward path is routine. Suspect a
    // return only if the crossing lit again or the full advance
    // disappeared as quickly as its preceding contact cleared.
    const move=pawn.step;
    return contact!==undefined&&at-contact.at<=1100&&contact.move.from===move.from&&
      contact.move.before.fen===move.before.fen&&
      (contact.move.to===move.to||vacantSince[move.to]!-pawn.at<=pawn.at-contact.at);
  }
  function unsettled(plies:readonly Ply[],at:number){
    let safe=Infinity;
    if(contact&&at-contact.at<1000){
      const m=plies[contact.index]?.step;
      if(m&&m.uci===contact.move.uci&&m.before.fen===contact.move.before.fen)safe=contact.index;
    }
    // A missing piece followed by an apparent capture can instead be
    // a still-unreported landing and a quiet reply on that square.
    // One more reply may still precede the missing tag. A further
    // turn or a second of settling lets the normal checks take over.
    for(let i=plies.length-2;i>=Math.max(0,plies.length-3);i--){
      const a=plies[i]!,b=plies[i+1]!;
      if(at-b.at>=1000)break;
      if(a.origin==="gap"&&a.at===b.at&&!a.step.capture&&b.step.capture&&a.step.to===b.step.to){
        const via=plies[i-1];
        const crossing=via?.origin==="disturbed"&&via.step.to===b.step.from&&
          sameRay(via.step,b.step.to)&&sameRay(via.step,a.step.from);
        safe=Math.min(safe,crossing?i-1:i);
      }
    }
    return safe;
  }
  function observe(previous:Placement|null,frame:Placement,at:number){
    if(!previous){
      vacantSince.fill(Infinity);
      released.fill(undefined);
    }else if(previous!==frame)for(const i of differences(previous,frame)){
      const lift=vacantSince[i]!;
      released[i]=Number.isFinite(lift)?Object.freeze({lift,landing:at}):undefined;
      vacantSince[i]=frame[i]==="."?at:Infinity;
    }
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
  return Object.freeze({observe,orders,lateTransfer,watch,unsettled,possiblePawnReturn,briefStop});
}
