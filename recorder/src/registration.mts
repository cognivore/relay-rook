import {differences,side,type Placement,type Position,type Step} from "./board.mts";
import {crossingCapture,sameRay} from "./drag.mts";
import type {Ply,View} from "./recorder.mts";
import {shorterRoute} from "./witnessed.mts";
import type {Engine,Route,SearchLimits} from "./search.mts";

type Leg=Readonly<{from:number;to:number;uci?:string}>;
type Alternative=Readonly<{from:number;steps:Route}>;

// A removed victim and the capturer crossing an intermediate square
// can look like a meeting there. The other player's delayed landing
// can be their only move. Replay it first, then the direct capture,
// and require any subsequent reply to reach its exact observed board.
function liftedVictim(plies:readonly Ply[],at:number,locked:number,solver:Engine):Alternative|undefined{
  if(plies.at(-1)?.at!==at)return;
  for(const depth of [4,5]){
    const from=plies.length-depth;
    if(from<locked)return;
    const a=plies[from]!,b=plies[from+1]!,c=plies[from+2]!.step,d=plies[from+3]!.step;
    if(a.origin!=="gap"||a.at!==b.at||at-a.at>2000||a.step.capture||!b.step.capture||
      a.step.to!==b.step.to||b.step.to!==d.from||d.to!==a.step.from||
      !"rbq".includes(b.step.after.board[d.from]!.toLowerCase())||!sameRay(b.step,d.to))continue;
    const first=solver.moves(a.step.before,c.from).find(m=>m.uci===c.uci);
    const take=first&&solver.direct(first.after,d.after.board)
      .find(m=>m.from===b.step.from&&m.to===d.to&&m.capture);
    if(!first||!take)continue;
    if(depth===4)return Object.freeze({from,steps:Object.freeze([first,take])});
    const reply=plies.at(-1)!.step;
    const final=solver.direct(take.after,reply.after.board).find(m=>m.uci===reply.uci);
    if(final)return Object.freeze({from,steps:Object.freeze([first,take,final])});
  }
}

// A moving rook can cross d8, take on e8 and be reported at
// exactly the same time as a reply. The crossing is not proof that
// the capture came *after* that reply. Check the whole position.
function crossingAndReply(plies:readonly Ply[],at:number,locked:number,solver:Engine):Alternative|undefined{
  const last=plies.at(-1);
  if(last?.origin!=="gap"||at-last.at>1000)return;
  for(const depth of [3,5]){
    const from=plies.length-depth;
    if(from<locked)continue;
    const a=plies[from]!,b=plies.at(-2)!;
    const first=a.step,final=last.step;
    if(at-a.at>1900||first.capture||b.at!==last.at||
       !sameRay(first,final.to)||!"rbq".includes(first.after.board[first.to]!.toLowerCase()))continue;
    if(depth===3){
      if(a.at!==last.at||first.to!==final.from||!final.capture)continue;
    }else{
      const via=plies[from+1]!,take=plies[from+2]!;
      if(take.at!==via.at||!take.step.capture||take.step.from!==first.to||
        take.step.to!==via.step.to||via.step.from!==final.to||final.from!==take.step.to)continue;
    }
    const move=solver.moves(first.before,first.from).find(m=>m.to===final.to&&m.capture);
    const reply=move&&solver.direct(move.after,final.after.board).find(m=>m.uci===b.step.uci);
    if(move&&reply)return Object.freeze({from,steps:Object.freeze([move,reply])});
  }
}

export function directCapture(plies:readonly Ply[],at:number,locked:number,solver:Engine){
  return crossingAndReply(plies,at,locked,solver)??liftedVictim(plies,at,locked,solver);
}

// A, B, A, B can be two continuous slides. Replay both rays
// from the original position. Only challenge a run where at least
// one handover was inferred and neither crossing was a capture.
export function twoSlides(plies:readonly Ply[],at:number,locked:number,solver:Engine):Alternative|undefined{
  // The recapturing piece can carry the same tag as the victim.
  // Its landing may first be visible alongside the following move.
  for(const depth of [4,5]){
    const n=plies.length-depth;
    if(n<locked)return;
    const a=plies[n]!,b=plies[n+1]!,c=plies[n+2]!,d=plies[n+3]!;
    // A recapture can take a full board traversal. Test how quickly
    // the second piece started, independently of the drag duration.
    const meeting=c.origin==="gap"&&c.at===d.at&&c.step.to===d.step.to&&d.step.capture;
    if(plies.at(-1)!.at!==at||(meeting?b.at-a.at:at-a.at)>2000||a.step.capture||b.step.capture||
      a.step.to!==c.step.from||b.step.to!==d.step.from||
      !(c.origin==="gap"||b.origin==="gap"||b.origin==="disturbed")||
      !sameRay(a.step,c.step.to)||!sameRay(b.step,d.step.to)||
      !"rbq".includes(a.step.before.board[a.step.from]!.toLowerCase())||
      !"rbqp".includes(b.step.before.board[b.step.from]!.toLowerCase()))continue;
    const first=solver.moves(a.step.before,a.step.from).find(m=>m.to===c.step.to);
    const reply=first&&solver.direct(first.after,d.step.after.board).find(m=>m.from===b.step.from&&m.to===d.step.to);
    if(!first||!reply)continue;
    if(depth===4)return Object.freeze({from:n,steps:Object.freeze([first,reply])});
    const next=plies[n+4]!;
    if((!first.capture&&!meeting)||!reply.capture||reply.to!==first.to)continue;
    const final=solver.direct(reply.after,next.step.after.board).find(m=>m.uci===next.step.uci);
    if(final)return Object.freeze({from:n,steps:Object.freeze([first,reply,final])});
  }
}

// A knight may trigger an adjacent square on its second jump. That
// crossing can itself complete a legal three-ply route through the
// wrong first landing. Recheck both jumps and the intervening reply
// from their original position once the destination registers.
function inferredJumps(plies:readonly Ply[],at:number){
  const a=plies.at(-3),b=plies.at(-2),c=plies.at(-1);
  return a&&b&&c&&at-c.at<1000&&a.step.to===c.step.from&&
    a.step.before.board[a.step.from]!.toLowerCase()==="n"&&
    !a.step.capture&&!c.step.capture&&(a.origin==="gap"||a.origin==="corrected")&&
    (c.origin==="gap"||c.origin==="corrected")?Object.freeze({a,b,c}):undefined;
}
export function corner(plies:readonly Ply[],frame:Placement,at:number,solver:Engine){
  const pair=inferredJumps(plies,at);
  if(!pair)return;
  const {a,b,c}=pair;
  const via=c.step.to,prior=c.step.after.board;
  if(frame[via]!==".")return;
  const delta=differences(prior,frame);
  if(delta.length!==2)return;
  const to=delta.find(i=>i!==via)!;
  if(prior[to]!=="."||frame[to]!==prior[via]||Math.abs(to%8-via%8)>1||Math.abs((to>>3)-(via>>3))>1)return;
  const paths:Route[]=[];
  for(const first of solver.moves(a.step.before,a.step.from)){
    if(first.capture||first.to===via||Math.abs(first.to%8-via%8)>1||Math.abs((first.to>>3)-(via>>3))>1)continue;
    const middle=solver.moves(first.after,b.step.from).find(m=>m.uci===b.step.uci);
    const last=middle&&solver.direct(middle.after,frame).find(m=>m.from===first.to&&m.to===to);
    if(middle&&last)paths.push(Object.freeze([first,middle,last]));
  }
  return Object.freeze(paths);
}

// A late sensor can change *which* move appears to have come first. Retain
// the onset of each uninterrupted vacancy, never across a connection cut.
export function registration(solver:Engine){
  // Keep a short, distinct history through internal replay. A previous
  // session or an old handover must not supply a landing witness.
  const points:Readonly<{board:Placement;at:number}>[]=[];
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
  function pawnContact(pawn:Ply,reply:Step,at:number,square:number){
    const m=pawn.step,tag=m.before.board[m.from];
    if(m.before.board[square]===tag)return false;
    for(let j=points.length-1;j>=0;j--){
      const p=points[j]!,prior=points[j-1]?.board;
      if(at-p.at>1100||p.board[m.from]===tag)return false;
      if(p.board[square]===tag&&p.board[reply.from]===reply.before.board[reply.from])return true;
      // A fresh arrival at the nearer stop after the far square
      // clears explains the overshoot. A continuously lit tag does not.
      if(p.board[m.to]===tag&&prior?.[m.to]==="."&&prior[m.from]===".")return false;
    }
    return false;
  }
  function possiblePawnReturn(pawn:Ply,response:Ply,at:number){
    const {step:reply,at:replyAt}=response;
    // A duplicate along the outward path is routine. Suspect a
    // return only if the crossing lit again or the full advance
    // disappeared as quickly as its preceding contact cleared.
    const move=pawn.step;
    // Non-overlapping reports can show the same overshoot. If the
    // far tag clears faster than the pawn traversed the crossing, a
    // missed return is consistent with an ordinary diagonal capture.
    // Allow time for the return before the capture itself registered.
    const cleared=vacantSince[move.to]!;
    if(pawn.origin==="corrected"&&cleared>=pawn.at&&cleared<replyAt&&replyAt-cleared>cleared-pawn.at){
      const near=(move.from+move.to)/2,tag=move.before.board[move.from];
      const j=points.findIndex(p=>p.at===pawn.at&&p.board[move.to]===tag);
      // The two tags can be separated by one empty scan.
      const prior=points[j-1];
      const crossing=prior?.board[near]==="."&&prior.board[move.from]==="."?points[j-2]:prior;
      if(crossing&&crossing.board[near]===tag&&crossing.board[move.from]==="."&&
        cleared-pawn.at<pawn.at-crossing.at&&
        points.some(p=>p.at===cleared&&p.board[reply.from]===reply.before.board[reply.from]))return true;
    }
    if(pawn.origin==="disturbed"&&pawnContact(pawn,reply,at,(move.from+move.to)/2))return true;
    return contact!==undefined&&at-contact.at<=1100&&contact.move.from===move.from&&
      contact.move.before.fen===move.before.fen&&
      (contact.move.to===move.to||vacantSince[move.to]!-pawn.at<=pawn.at-contact.at);
  }
  function unsettled(plies:readonly Ply[],at:number){
    let safe=inferredJumps(plies,at)?plies.length-3:Infinity;
    if(contact&&at-contact.at<1000){
      const m=plies[contact.index]?.step;
      if(m&&m.uci===contact.move.uci&&m.before.fen===contact.move.before.fen)safe=Math.min(safe,contact.index);
    }
    // A missing piece followed by an apparent capture can instead be
    // a still-unreported landing and a quiet reply on that square.
    // One more reply may still precede the missing tag. A further
    // turn or a second of settling lets the normal checks take over.
    for(let i=plies.length-2;i>=Math.max(0,plies.length-3);i--){
      const a=plies[i]!,b=plies[i+1]!;
      if(at-b.at>=1000)break;
      // A reply can arrive before the missing knight. The next
      // landing can still swap the identities of two legal knights.
      if(a.origin==="gap"&&a.at===b.at&&a.step.before.board[a.step.from]!.toLowerCase()==="n"&&
        points.some(({board,at:t})=>t<a.at&&t>=a.at-1000&&board[a.step.from]==="."&&
          board[a.step.to]!==a.step.after.board[a.step.to]&&board[b.step.to]===b.step.after.board[b.step.to]))
        safe=Math.min(safe,i);
      if(a.origin==="gap"&&b.at===a.at&&b.step.san.endsWith("+")&&
         "rbq".includes(a.step.after.board[a.step.to]!.toLowerCase()))safe=Math.min(safe,i);
      // A slider reappearing on a crossing can be on its next
      // turn. Do not confirm an apparent repair during that lift.
      if(a.origin==="seen"&&b.origin==="disturbed"&&"rbq".includes(a.step.before.board[a.step.from]!.toLowerCase())&&
        points.some(({board,at:t})=>t>=a.at&&t<=b.at&&board[a.step.to]==="."&&
          board[b.step.to]===b.step.after.board[b.step.to]))safe=Math.min(safe,i);
      if(a.origin==="gap"&&a.at===b.at&&!a.step.capture&&b.step.capture&&a.step.to===b.step.to){
        const via=plies[i-1];
        const crossing=via?.origin==="disturbed"&&via.step.to===b.step.from&&
          sameRay(via.step,b.step.to)&&sameRay(via.step,a.step.from);
        safe=Math.min(safe,crossing?i-1:i);
      }
    }
    return safe;
  }
  // Recompute every move against the actual predecessor, even when
  // the remaining pieces look identical. En passant and castling
  // rights can differ between two legal routes to the same board.
  function replay(plies:readonly Ply[],from:number,legs:readonly Leg[],admit?:()=>boolean):Alternative|undefined{
    const steps:Step[]=[];
    let position=plies[from]!.step.before;
    for(const leg of legs){
      if(side(position.board[leg.from]!)!==position.turn||admit&&!admit())return;
      const step=solver.moves(position,leg.from).find(m=>m.to===leg.to&&(!leg.uci||m.uci===leg.uci));
      if(!step)return;
      position=step.after;steps.push(step);
    }
    if(position.board===plies.at(-1)!.step.after.board)
      return Object.freeze({from,steps:Object.freeze(steps)});
  }
  // The earlier lift can get labelled as the third turn when a
  // disturbed handover is replayed. A witnessed landing before the
  // other piece left, or two indistinguishable recaptures on the same
  // square, justifies reopening that order even after internal replay.
  function earlierLift(plies:readonly Ply[],at:number,locked:number):Alternative|undefined{
    const latest=plies.at(-1);
    if(!latest||at-latest.at>=1000)return;
    for(const depth of [3,4]){
      const from=plies.length-depth;
      if(from<locked)return;
      const a=plies[from]!,b=plies[from+1]!.step,c=plies[from+2]!;
      const early=vacantSince[c.step.from]!,late=vacantSince[a.step.from]!;
      // A later overshoot can touch the original source square.
      // That new vacancy cannot reorder an already finished exchange.
      if(!(early<late&&late<=c.at&&at-early<=1800)||
        points.some(p=>p.at<early&&p.board===a.step.after.board))continue;
      const exchange=a.step.to===b.to&&b.to===c.step.to&&b.capture&&c.step.capture&&
        a.step.before.board[a.step.from]===a.step.before.board[c.step.from];
      if(!exchange&&!(a.origin==="overlap"&&c.origin==="gap"))continue;
      const order=replay(plies,from,[c.step,b,a.step,...plies.slice(from+3).map(p=>p.step)]);
      if(order&&(exchange||points.some(p=>p.at>=early&&p.at<late&&p.board===order.steps[0]!.after.board)))return order;
    }
  }
  // Two knights can each reach both observed squares. A late
  // registration may reverse their landings, even across a capture.
  function knights(plies:readonly Ply[],at:number,locked:number):Route|undefined{
    if(plies.length<locked+3)return;
    const a=plies.at(-3)!,b=plies.at(-2)!.step,c=plies.at(-1)!;
    if(c.at!==at||at-a.at>1250||!(a.origin==="gap"||a.origin==="disturbed")||
      a.step.from===c.step.from||a.step.before.board[a.step.from]!.toLowerCase()!=="n"||
      a.step.before.board[c.step.from]!==a.step.before.board[a.step.from])return;
    const missing=vacantSince[c.step.from]!<vacantSince[a.step.from]!;
    if(!missing&&a.step.to===c.step.to)return;
    const first=solver.moves(a.step.before,missing?c.step.from:a.step.from)
      .find(m=>m.to===(missing?a.step.to:c.step.to));
    const mid=first&&solver.moves(first.after,b.from).find(m=>m.uci===b.uci);
    const last=mid&&solver.direct(mid.after,c.step.after.board).find(m=>m.from===(missing?a.step.from:c.step.from));
    if(first&&mid&&last)return Object.freeze([first,mid,last]);
  }
  // The intervening move can arrive late. If a different landing of
  // the first slider was still visible during that handover, reconstruct
  // the reply and a fresh move by the slider from the earlier square.
  function secondTurn(plies:readonly Ply[],at:number,locked:number):readonly Alternative[]|undefined{
    for(let i=Math.max(locked,plies.length-4);i+1<plies.length;i++){
      const first=plies[i]!,second=plies[i+1]!,a=first.step,b=second.step,c=plies[i+2]?.step;
      if(at-first.at>2000||a.capture||a.castle||!"rbq".includes(a.after.board[a.to]!.toLowerCase())||
        c&&c.from!==a.to||!c&&b.from===a.to||
        !(first.origin==="corrected"||first.origin==="gap"||second.origin==="gap"||second.origin==="overlap"))continue;
      const tag=a.after.board[a.to]!,end=c?.to??a.to;
      if(c&&first.origin==="corrected"){
        // A delayed reply can move the apparent first stop onto the
        // second trip, even around a corner. Test the exact earlier
        // position and a one-square overshoot along its incoming ray.
        const possible=solver.moves(a.before,a.from).filter(m=>!m.capture&&m.to!==a.to);
        const alternatives:Alternative[]=[];
        for(const stop of possible){
          let arrived=points.length-1;
          while(arrived>=0&&points[arrived]!.board!==stop.after.board)arrived--;
          if(arrived<0||at-points[arrived]!.at>2000)continue;
          const later=points.slice(arrived+1);
          const handover=later.findIndex(p=>p.board[b.from]==="."||p.board[b.to]===b.after.board[b.to]);
          const crossing=later.findIndex(p=>p.board[a.to]===tag);
          if(handover<0||crossing<handover||later.some(p=>p.board===a.after.board))continue;
          for(const via of possible){
            if(via!==stop&&(!sameRay(via,stop.to)||Math.abs(via.to-via.from)>=Math.abs(stop.to-stop.from)||
               Math.abs(via.to%8-stop.to%8)>1||Math.abs((via.to>>3)-(stop.to>>3))>1))continue;
            const order=replay(plies,i,[via,b,{from:via.to,to:end},...plies.slice(i+3).map(p=>p.step)]);
            if(order&&sameRay(order.steps[2]!,a.to)&&!alternatives.some(x=>x.steps[0]!.to===via.to))
              alternatives.push(order);
          }
        }
        if(alternatives.length)return Object.freeze(alternatives);
      }
      let j=points.length-2;
      while(j>=0&&(points[j]!.board[a.from]!==tag||points[j]!.board[b.from]!==b.before.board[b.from]))j--;
      if(j<0||points.length-j<3||at-points[j+1]!.at>2000)continue;
      const base=points[j]!.board;
      const reports=points.slice(j+1,-1).map(p=>p.board);
      const handover=reports.findIndex(p=>p[b.to]===b.after.board[b.to]||
        c?.capture&&b.to===c.to&&p[b.from]==="."&&second.origin==="gap"||
        "rbq".includes(b.before.board[b.from]!.toLowerCase())&&
        Math.abs(b.to-b.from)>1&&differences(base,p).some(sq=>p[sq]===b.before.board[b.from]&&
          sameRay(b,sq)&&Math.abs(sq-b.from)<Math.abs(b.to-b.from)));
      if(handover<0)continue;
      const during=reports[handover]!;
      if(during[end]===tag&&!c)continue;
      const earlier=reports.slice(0,handover);
      const stops=differences(base,during).filter(n=>during[n]===tag);
      // A checking reply can keep the return trip in progress
      // until the block. If the first piece passed the crossing
      // before check, test its witnessed stops beyond that square.
      if(c&&first.origin==="gap"&&first.at===second.at&&b.san.endsWith("+")&&
         sameRay(a,c.to)&&Math.abs(c.to-a.from)<Math.abs(a.to-a.from)){
        const passed=earlier.findIndex(p=>p[a.to]===tag);
        if(passed>=0)for(const p of earlier.slice(passed+1))for(const n of differences(base,p)){
          if(p[n]===tag&&sameRay(a,n)&&Math.abs(n-a.from)>Math.abs(a.to-a.from)&&!stops.includes(n))stops.push(n);
        }
      }
      const found:Alternative[]=[];
      for(const via of stops){
        if(via===a.to||!earlier.some(p=>p[via]===tag&&p[b.from]===base[b.from]))continue;
        const alt=solver.moves(a.before,a.from).find(m=>m.to===via&&!m.capture);
        if(!alt||(via%8-a.from%8)*((a.to>>3)-(a.from>>3))!==
          (a.to%8-a.from%8)*((via>>3)-(a.from>>3)))continue;
        const reply=solver.moves(alt.after,b.from).find(m=>m.uci===b.uci);
        const next=reply&&solver.direct(reply.after,(c??b).after.board).find(m=>m.from===via&&m.to===end);
        if(!reply||!next)continue;
        const steps=[alt,reply,next];
        const tail=plies[i+3]?.step;
        if(tail){
          const finish=solver.direct(next.after,tail.after.board).find(m=>m.uci===tail.uci);
          if(!finish)continue;
          steps.push(finish);
        }
        found.push(Object.freeze({from:i,steps:Object.freeze(steps)}));
      }
      if(found.length)return Object.freeze(found);
    }
  }
  function observe(previous:Placement|null,frame:Placement,at:number){
    if(!previous)points.length=0;
    if(previous!==frame){
      if(points.length===16)points.shift();
      points.push(Object.freeze({board:frame,at}));
    }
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
    function tryOrder(from:number,legs:readonly Leg[]){
      const alternate=replay(plies,from,legs,()=>{
        if(visits>=budget){limited=true;return false}
        visits++;
        return true;
      });
      if(alternate)alternatives.push(alternate);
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
  function shorter(current:View,locked:number,limits:SearchLimits){
    return shorterRoute(points,current,locked,solver,limits);
  }
  return Object.freeze({observe,shorter,orders,lateTransfer,watch,unsettled,pawnContact,possiblePawnReturn,briefStop,secondTurn,earlierLift,knights});
}
