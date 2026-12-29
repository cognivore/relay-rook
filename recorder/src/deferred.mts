import {differences,side,type Placement,type Step} from "./board.mts";
import {localNoise} from "./disturbance.mts";
import {sameRay} from "./drag.mts";
import {score,type Engine,type Route,type SearchLimits} from "./search.mts";
import type {View} from "./recorder.mts";

export type RouteMatch=Readonly<{prior:View;from:number;routes:readonly Route[];follow?:boolean;lifted?:boolean}>;

function moved(m:Step,points:readonly View[]){
  return points.some(v=>v.board![m.from]==="."&&v.board![m.to]===m.after.board[m.to]);
}

// The first slider outlived a duplicate crossing. The crossing is
// empty again, and its actual destination has been recaptured.
function recaptured(first:Step,via:number,frame:Placement,points:readonly View[],solver:Engine){
  const source=first.before.board[first.from]!;
  if(first.to===via||!sameRay(first,via)||!points.some(v=>v.board![first.from]==="."&&
    v.board![via]===source&&v.board![first.to]===source))return;
  const reply=solver.direct(first.after,frame).find(m=>m.capture&&m.to===first.to);
  if(reply){
    // A slider can return from its overshoot before the opponent
    // lands there. An ordinary reply followed by a lift of the
    // slider does not prove that it was captured on the overshoot.
    const prior=points.at(-1)!;
    const lifted=prior.stage==="ready"&&prior.lines.some(l=>{
      const last=l.plies.at(-1)?.step,stop=l.plies.at(-2)?.step;
      return stop?.from===first.from&&stop.to===via&&last?.from===reply.from&&last.to===reply.to&&!last.capture;
    });
    return Object.freeze({route:Object.freeze([first,reply]),lifted});
  }
}

// The last reply provides a landing for a slider which disappeared
// after a crossing. Require a witness for every intervening move.
// A captured tag replaced by the same type can look unchanged.
function afterSlide(step:Step,frame:Placement,points:readonly View[],solver:Engine,k:number){
  const result:Route[]=[];
  const tag=step.before.board[step.from]!;
  for(const first of solver.moves(step.before,step.from)){
    if(first.to===step.to||!sameRay(step,first.to)||first.castle||first.promotion)continue;
    const refresh=frame[first.to]===tag&&moved(first,points);
    const unchanged=frame[first.to]===step.before.board[first.to]&&points.every(v=>v.board![first.to]===frame[first.to]);
    const replaced=first.to===k&&Math.abs(k-step.from)>Math.abs(step.to-step.from)&&
      frame[k]===tag&&points.every(v=>v.board![k]===".");
    if(!refresh&&!unchanged&&!replaced)continue;
    if(refresh&&points.some(v=>v.board===first.after.board))continue;
    const origins=differences(first.after.board,frame).filter(n=>side(first.after.board[n]!)===first.after.turn&&frame[n]==="."&&n!==first.to);
    if(origins.length!==1)continue;
    for(const reply of solver.moves(first.after,origins[0]!)){
      const exchange=reply.to===first.to&&reply.capture;
      if(exchange){
        if(!points.some(v=>v.board![reply.from]==="."&&differences(first.after.board,v.board!).some(n=>
          n!==reply.to&&sameRay(reply,n)&&v.board![n]===reply.after.board[reply.to])))continue;
      }else if(replaced||!moved(reply,points))continue;
      for(const last of solver.direct(reply.after,frame)){
        if(last.to!==k||last.castle||last.promotion)continue;
        if(refresh){
          if(last.from===first.to||!points.some(v=>v.board![last.from]==="."&&v.board![first.to]===tag))continue;
        }else if(exchange){
          if(!points.some(v=>v.board![last.from]==="."&&v.board![reply.from]===".")&&
             (!last.capture||last.to!==reply.to))continue;
        }else if(last.from!==first.to||!last.capture||!points.some(v=>v.board![last.to]==="."&&
            differences(reply.after.board,v.board!).some(n=>v.board![n]===tag&&sameRay(last,n))))continue;
        result.push(Object.freeze([first,reply,last]));
      }
    }
  }
  return Object.freeze(result);
}

// The sensor first acknowledges a landing after the opponent has
// already replied. A further move needs its own witnessed lift.
export function withReply(first:Step,frame:Placement,points:readonly View[],solver:Engine){
  const routes:Route[]=[];
  const p=first.after;
  const origins=differences(p.board,frame).filter(n=>side(p.board[n]!)===p.turn&&frame[n]===".");
  if(origins.length!==1)return Object.freeze(routes);
  for(const reply of solver.moves(p,origins[0]!)){
    if(reply.castle||reply.promotion)continue;
    const seen=points.some(v=>v.board![reply.to]===reply.after.board[reply.to]&&v.board![reply.from]===".");
    if(reply.after.board===frame&&seen)routes.push(Object.freeze([first,reply]));
    else if(seen||reply.capture&&reply.to===first.to&&points.some(v=>differences(p.board,v.board!)
        .some(n=>v.board![n]===p.board[reply.from]&&v.board![reply.from]==="."&&sameRay(reply,n)))){
      for(const last of solver.direct(reply.after,frame)){
        if(last.from===first.to){
          if(first.capture&&sameRay(first,last.to)&&points.some(v=>v.board![first.to]===p.board[first.to]&&
            v.board![last.to]===p.board[first.to]&&v.board![reply.to]===reply.after.board[reply.to]))
            routes.push(Object.freeze([first,reply,last]));
          continue;
        }
        if(!points.some(v=>v.board![last.from]==="."))continue;
        if(!seen&&(!last.capture||last.to!==reply.to))continue;
        routes.push(Object.freeze([first,reply,last]));
      }
    }
  }
  return Object.freeze(routes);
}

// During a slow lift, both endpoints can report the same piece until
// after its owner's next move. A legal reply must be witnessed even if
// its final position looks exactly like a physical takeback.
export function duplicateTurn(history:readonly View[],frame:Placement,at:number,k:number,solver:Engine):RouteMatch|undefined{
  for(let i=history.length-3;i>=0;i--){
    const next=history[i+1]!,b=next.board;
    let start=i;
    while(start>0&&history[start]!.stage!=="ready")start--;
    const prior=history[start]!,p=prior.board;
    if(!p||!b||at-next.at>1000)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null||prior.pendingCastle)continue;
    // A slider can cross several cells while its source still reads
    // occupied. Check the last crossing before the reply as well.
    if(start!==i&&(p!==frame||at-prior.at>2000))continue;
    const delta=differences(p,b);
    if(delta.length!==1)continue;
    const j=delta[0]!,tag=b[j]!;
    if(p[j]!=="."||tag==="."||!"kn".includes(tag.toLowerCase())&&frame!==p)continue;
    const pos=prior.lines[0]!.plies.at(-1)?.step.after??prior.start;
    if(pos.turn!==side(tag))continue;
    const sources=p===frame||k===j?Array.from(p).flatMap((v,n)=>v===tag?[n]:[]):[k];
    const routes:Route[]=[];
    for(const from of sources){
      if(p[from]!==tag||history.slice(start+1).some(v=>v.board![from]!==tag))continue;
      const first=solver.moves(pos,from).find(m=>m.to===j&&!m.castle);
      if(!first)continue;
      for(const h of history.slice(i+2)){
        const raw=h.board!;
        if(raw[j]!==tag)continue;
        const transfer=differences(b,raw);
        if(transfer.length!==2)continue;
        const origin=transfer.find(n=>raw[n]===".");
        if(origin===undefined||side(b[origin]!)!==first.after.turn)continue;
        const reply=solver.moves(first.after,origin).find(m=>transfer.includes(m.to)&&raw[m.to]===m.after.board[m.to]);
        if(!reply)continue;
        if(p===frame){
          const back=solver.moves(reply.after,j).find(m=>m.to===from);
          const last=back&&solver.direct(back.after,frame).find(m=>m.from===reply.to&&m.to===reply.from);
          if(back&&last&&history.some(v=>v.at>h.at&&v.board![j]==="."&&v.board![reply.to]===raw[reply.to]))
            routes.push(Object.freeze([first,reply,back,last]));
        }else{
          const finish=solver.direct(reply.after,frame).find(m=>m.from===j);
          if(finish)routes.push(Object.freeze([first,reply,finish]));
          else if(tag.toLowerCase()==="n"&&frame[from]==="."){
            for(const jump of solver.moves(reply.after,j)){
              if(frame[jump.to]!==tag||!history.some(v=>v.at>h.at&&v.board![jump.to]===tag&&v.board![j]==="."))continue;
              const answer=solver.direct(jump.after,frame).find(m=>m.from===reply.to);
              if(answer)routes.push(Object.freeze([first,reply,jump,answer]));
            }
          }
        }
      }
    }
    if(routes.length)return Object.freeze({prior,from:prior.common,routes:Object.freeze(routes)});
  }
}

export function deferred(history:readonly View[],frame:Placement,at:number,solver:Engine,protectedCount:number,k:number):RouteMatch|undefined{
  const old=history.at(-1)!.board!;
  for(let i=history.length-3;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1500)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.pendingCastle||prior.reviewFrom!==null)continue;
    const ply=prior.lines[0]!.plies.at(-1),pos=ply?.step.after??prior.start;
    if(frame[k]==="."){
      if(p[k]!=="."||!"rbq".includes(old[k]!.toLowerCase())||pos.turn!==side(old[k]!))continue;
      for(const from of differences(p,frame).filter(n=>p[n]===old[k]&&frame[n]===".")){
        for(const step of solver.moves(pos,from)){
          const exchange=recaptured(step,k,frame,history.slice(i+1),solver);
          if(exchange)return Object.freeze({prior,from:prior.common,routes:Object.freeze([exchange.route]),lifted:exchange.lifted});
        }
      }
    }else if(ply&&prior.common>protectedCount&&side(frame[k]!)===ply.step.before.turn&&
      !ply.step.capture&&"rbqp".includes(p[ply.step.to]!.toLowerCase())&&
      next.at-ply.at<500&&b[ply.step.to]==="."&&differences(p,b).length===1){
      if(history.slice(i+1).some(v=>v.stage==="ready"&&v.lines.some(l=>{
        const reply=l.plies[prior.common];
        return reply?.origin==="seen"||reply?.origin==="corrected";
      })))continue;
      const routes=afterSlide(ply.step,frame,history.slice(i+1),solver,k);
      if(routes.length)return Object.freeze({prior,from:prior.common-1,routes:Object.freeze(routes)});
    }
  }
}

// The last stale tag can clear when the opposing slider is still
// passing the overshoot. The victim was seen back on its release
// square before the capture. Check that exchange from the original
// position when the capturing slider reaches the same square.
function pastExchange(prior:View,history:readonly View[],frame:Placement,solver:Engine,locked:number):RouteMatch|undefined{
  if(prior.lines.length!==1||prior.possibleEnd.length!==1||prior.stage!=="moving"||!prior.board)return;
  const plies=prior.possibleEnd[0]!.plies,from=plies.length-2;
  if(from<locked||prior.common!==plies.length)return;
  const first=plies[from]!.step,take=plies[from+1]!.step;
  if(first.capture||!take.capture||take.to!==first.to||take.after.board!==prior.board||
     frame[take.to]!=="."||!"rbq".includes(first.after.board[first.to]!.toLowerCase()))return;
  const updates=differences(prior.board,frame);
  if(updates.length!==2)return;
  const to=updates.find(k=>frame[k]===take.after.board[take.to]);
  if(to===undefined||!sameRay(first,to)||!sameRay(take,to))return;
  const via=prior.lines[0]!.plies[from]!.step;
  if(via.before.fen!==first.before.fen||via.from!==first.from||via.to===first.to||via.to===to)return;
  const tag=first.after.board[first.to]!;
  for(let i=history.length-2;i>=0;i--){
    const board=history[i]!.board;
    if(!board||board[via.to]!==tag)break;
    if(board[first.to]===tag)break;
    if(board[to]!==tag)continue;
    const stop=solver.moves(first.before,first.from).find(m=>m.to===to);
    const reply=stop&&solver.direct(stop.after,frame).find(m=>m.capture&&m.from===take.from&&m.to===to);
    if(stop&&reply)return Object.freeze({prior,from,routes:Object.freeze([Object.freeze([stop,reply])])});
    break;
  }
}

// The crossing was the last clean position. The sensor saw a
// farther stop, but the complete board arrived only after a capture
// on that square. The reply must account for every other change.
function takenInTransit(prior:View,history:readonly View[],frame:Placement,solver:Engine,locked:number):RouteMatch|undefined{
  const p=prior.lines[0]!.plies.at(-1),m=p?.step;
  if(!m||prior.lines.length!==1||prior.common<=locked||m.capture||frame[m.to]!=="."||
    !"rbq".includes(m.after.board[m.to]!.toLowerCase()))return;
  const tag=m.after.board[m.to]!;
  const diff=differences(m.before.board,frame);
  if(diff.length!==3||frame[m.from]!==".")return;
  const to=diff.find(n=>side(frame[n]!)===m.after.turn);
  if(to===undefined||!sameRay(m,to)||Math.abs(to-m.from)<=Math.abs(m.to-m.from)||
    // Reports in the same Bluetooth burst can share a time. Only a
    // contact seen after this particular landing extends the slide.
    !history.some(v=>v.lines[0]!.plies.at(-1)===p&&v.board?.[to]===tag))return;
  const first=solver.moves(m.before,m.from).find(step=>step.to===to);
  const take=first&&solver.direct(first.after,frame).find(step=>step.capture&&step.to===to);
  if(first&&take)return Object.freeze({prior,from:prior.common-1,routes:Object.freeze([Object.freeze([first,take])])});
}

// A gap ending in a capture can hide a quiet reply. The missing
// piece may reappear on another square, or the capturing slider
// may still be on the way to the actual exchange.
function missedLanding(prior:View,frame:Placement,solver:Engine,protectedCount:number):RouteMatch|undefined{
  const plies=prior.lines[0]!.plies,n=plies.length-2;
  const a=plies[n],b=plies[n+1];
  if(n<protectedCount||!a||!b||a.origin!=="gap"||a.at!==b.at||a.step.capture||
    plies[n-1]?.at===a.at||
    !b.step.capture||a.step.to!==b.step.to||prior.lines.length!==1)return;
  const crossing=plies[n-1];
  if(crossing?.origin==="disturbed"){
    // The victim left before the approaching slider was halfway
    // across. Its absence looked like a move onto the crossing.
    const m=crossing.step;
    if(n<=protectedCount||m.capture||m.to!==b.step.from||!sameRay(m,b.step.to)||
      !sameRay(m,a.step.from)||Math.abs(a.step.from-m.from)<=Math.abs(b.step.to-m.from)||
      !"rbq".includes(m.after.board[m.to]!.toLowerCase()))return;
    const take=solver.direct(m.before,frame).find(r=>r.capture&&r.from===m.from&&r.to===a.step.from);
    if(take)return Object.freeze({prior,from:n-1,routes:Object.freeze([Object.freeze([take])])});
    return;
  }
  const delta=differences(b.step.after.board,frame);
  if(delta.length===1&&frame[delta[0]!]===a.step.after.board[a.step.to]&&
     b.step.after.board[delta[0]!]==="."){
    const first=solver.moves(a.step.before,a.step.from).find(m=>m.to===delta[0]&&!m.capture&&!m.promotion);
    const second=first&&solver.direct(first.after,frame).find(m=>m.uci===b.step.uci);
    if(first&&second)return Object.freeze({prior,from:n,routes:Object.freeze([Object.freeze([first,second])])});
  }
  if(delta.length!==2||frame[b.step.to]!=="."||!"rbq".includes(b.step.after.board[b.step.to]!.toLowerCase()))return;
  const dest=delta.find(i=>frame[i]===b.step.after.board[b.step.to]);
  if(dest===undefined||!sameRay(b.step,dest)||Math.abs(dest-b.step.from)<=Math.abs(b.step.to-b.step.from))return;
  const first=solver.moves(a.step.before,a.step.from).find(m=>m.to===dest&&m.capture&&!m.promotion);
  const reply=first&&solver.direct(first.after,frame).find(m=>m.from===b.step.from&&m.to===dest&&m.capture);
  if(first&&reply)return Object.freeze({prior,from:n,routes:Object.freeze([Object.freeze([first,reply])])});
}

// A, B, A back, B back and a takeback leave the same pieces on
// the board. Require both B away before A returns and B still away
// afterwards. The two reports need not be free of duplicate tags.
function reversals(first:Step,points:readonly View[],solver:Engine,previous?:Step,finish?:Placement):readonly Route[]{
  const result:Route[]=[];
  const at=first.after;
  if(first.capture||first.castle||first.promotion||points.length<2)return Object.freeze(result);
  const tried=new Set<string>();
  for(const [i,v] of points.entries()){
    const board=v.board!;
    if(board[first.to]!==at.board[first.to]||board[first.from]!==".")continue;
    const origins=differences(at.board,board);
    // A stuck source still permits a return to the preceding square.
    const frozen=previous&&board[previous.to]===at.board[previous.to]&&
      board[previous.from]===at.board[previous.to]&&at.board[previous.from]===".";
    for(const from of finish&&previous?[previous.to]:frozen?[...origins,previous.to]:origins){
      const tag=at.board[from]!;
      if(side(tag)!==at.turn)continue;
      const lifted=board[from]===".";
      const checked=lifted&&first.san.endsWith("+")&&tag.toLowerCase()==="k"&&!board.includes(tag);
      for(const second of solver.moves(at,from)){
        if(second.capture||second.castle||second.promotion||tried.has(second.uci)||
          !lifted&&!finish&&previous?.from!==second.to||!checked&&board[second.to]!==tag)continue;
        tried.add(second.uci);
        const third=solver.moves(second.after,first.to).find(m=>m.to===first.from);
        if(!third||!points.slice(i+1).some(p=>
          (finish?p.board![third.to]===third.after.board[third.to]&&p.board![from]===".":moved(third,[p]))&&
          (checked?!p.board!.includes(tag):p.board![second.to]===tag)))continue;
        const last=solver.direct(third.after,finish??first.before.board).find(m=>m.from===second.to&&(finish||m.to===from));
        if(last)result.push(Object.freeze([second,third,last]));
      }
    }
  }
  return Object.freeze(result);
}

export function returned(history:readonly View[],frame:Placement,solver:Engine,protectedCount:number):RouteMatch|undefined{
  let i=history.length-1;
  while(i>=0&&history[i]!.stage!=="ready")i--;
  const prior=history[i];
  if(!prior||prior.lines.length!==1||prior.common<protectedCount||prior.pendingCastle)return;
  const first=prior.lines[0]!.plies.at(-1)?.step;
  if(!first||first.before.board!==frame||first.after.board!==prior.board)return;
  const routes=reversals(first,history.slice(i+1),solver,prior.lines[0]!.plies.at(-2)?.step);
  if(routes.length)return Object.freeze({prior,from:prior.common,routes});
}

// A reply can go out and back while its opponent moves twice.
// If the second landing looks like a revision of the old move,
// replay both halves of the reply from their witnessed squares.
export function excursion(history:readonly View[],revised:Step,at:number,solver:Engine,locked:number):RouteMatch|undefined{
  let i=history.length-1;
  while(i>=0&&history[i]!.stage==="moving")i--;
  const prior=history[i];
  if(!prior?.board||prior.lines.length!==1||prior.common<=locked||prior.pendingCastle||
     at-prior.at>2000||history.length-i<3)return;
  const old=prior.lines[0]!.plies.at(-1)?.step;
  if(!old||old.before.fen!==revised.before.fen||old.from!==revised.from||old.to===revised.to||
    old.after.board!==prior.board||old.capture||revised.capture)return;
  const points=history.slice(i+1),routes:Route[]=[];
  const tried=new Set<string>();
  for(const [n,v] of points.entries()){
    if(!v.board)continue;
    for(const from of differences(prior.board,v.board)){
      if(side(prior.board[from]!)!==old.after.turn||v.board[from]!==".")continue;
      for(const out of solver.moves(old.after,from)){
        if(out.capture||tried.has(out.uci)||v.board[out.to]!==prior.board[from])continue;
        tried.add(out.uci);
        for(const tail of reversals(out,points.slice(n),solver,old,revised.after.board))
          routes.push(Object.freeze([out,...tail]));
      }
    }
  }
  if(routes.length)return Object.freeze({prior,from:prior.common,routes:Object.freeze(routes)});
}

// A frozen capture square can hide the arrival of both pieces.
// Two separate pickups in turn order, followed by a landing on
// the contested square, distinguish this from a static absence.
function chain(route:Route,reports:readonly Placement[],frame:Placement){
  const [a,b,c]=route;
  if(!a||!b||!c||!b.capture||b.to!==a.to||
    a.from===c.from||!a.capture&&(!c.capture||a.to!==c.to))return false;
  const picked=reports.findIndex(r=>r[a.from]==="."&&r[b.from]===a.before.board[b.from]);
  if(picked<0||!reports.slice(picked+1).some(r=>r[a.from]==="."&&r[b.from]==="."))return false;
  if(a.capture&&!reports.some(r=>r[a.to]==="."))return false;
  return frame[c.to]===c.after.board[c.to]&&frame[b.to]===c.after.board[b.to]&&
    frame[a.from]==="."&&frame[b.from]==="."&&frame[c.from]===".";
}

// When reports for different moves interleave, an early guess can
// leave the recorder following a misplaced piece long after it has
// actually landed. Recheck the last exact board against the new one.
// Require a witnessed route and retain any other legal ordering.
export function joined(history:readonly View[],state:View,frame:Placement,solver:Engine,protectedCount:number,limits:SearchLimits):RouteMatch|undefined{
  if(state.stage==="ready"||state.pendingCastle||state.reviewFrom!==null)return;
  const previous=history.at(-1);
  if(previous&&state.at-previous.at<1000){
    const taken=pastExchange(previous,history,frame,solver,protectedCount)??takenInTransit(previous,history,frame,solver,protectedCount);
    if(taken)return taken;
  }
  if(state.possibleEnd.length)return;
  if(previous&&state.at-previous.at<1000){
    const missed=missedLanding(previous,frame,solver,protectedCount);
    if(missed)return missed;
  }
  if(!["disturbed","unmatched","limit"].includes(state.stage)&&state.uncertainFrom===null)return;
  if(!previous?.board)return;
  const changed=differences(previous.board,frame);
  if(!changed.length||changed.length>6)return;
  let remaining=limits.nodes;
  for(let i=history.length-1;i>=0;i--){
    const prior=history[i]!;
    if(!prior.board||state.at-prior.at>2200||prior.stage==="takeback")return;
    if(prior.stage!=="ready")continue;
    if(prior.pendingCastle||prior.reviewFrom!==null||prior.lines.length!==1||prior.common<protectedCount)return;
    const moves=prior.lines[0]!.plies,start=moves.at(-1)?.step.after??prior.start;
    if(start.board!==prior.board||frame===start.board)return;
    const later=state.lines[0]!.plies.length-prior.common;
    // A displacement hypothesis may already have rewritten an earlier
    // landing. Start from the last exact position if the handover is
    // still the same move in every provisional line.
    if(later>0&&later<=4&&state.lines.every(l=>!prior.common||
        l.plies[prior.common-1]?.step.uci===moves[prior.common-1]!.step.uci)){
      const points=history.slice(i+1);
      const reports=points.map(v=>v.board!);
      // A bump which stays put is not a fresh move. Do not erase a
      // witnessed out-and-back just because counting the stationary
      // piece as a move can explain the same final position.
      if(later>=2&&reports.length&&state.lines[0]!.plies.slice(prior.common).every(p=>p.origin==="disturbed")){
        const first=reports[0]!,diff=differences(start.board,first);
        if(diff.length===2&&localNoise(start.board,first)&&diff.every(n=>frame[n]===first[n]&&
          reports.every(r=>r[n]===first[n])))return;
      }
      for(const depth of [2,3] as const){
        if(depth>limits.plies)break;
        const found=solver.gap(start,frame,depth,{...limits,nodes:remaining});
        if(found.limited)return;
        remaining-=found.visits;
        if(!found.routes.length)continue;
        // Do not split a single slide just to make the turn count fit.
        // A real return can revisit its ray after a witnessed stop.
        if(found.routes.some(r=>r.length===3&&r[0]!.to===r[2]!.from&&sameRay(r[0]!,r[2]!.to)&&
          (Math.sign(r[2]!.to-r[2]!.from)===Math.sign(r[0]!.to-r[0]!.from)||
           !reports.some(b=>b[r[0]!.to]===r[0]!.after.board[r[0]!.to]&&b[r[2]!.to]!==frame[r[2]!.to]))))return;
        // A doubled tag farther along the same slide arrived before
        // the opponent's turn. Let the lag repair pair it with its
        // delayed lift instead of inserting a second slider move.
        const last=moves.at(-1)?.step;
        if(last&&"rbq".includes(last.after.board[last.to]!.toLowerCase())&&found.routes.some(([a,b])=>
          a&&b&&b.from===last.to&&sameRay(last,b.to)&&reports.some(board=>
            board[last.to]===board[b.to]&&board[b.to]===frame[b.to]&&board[a.from]===start.board[a.from]&&
            board[a.to]===start.board[a.to])))return;
        const supported=found.routes.some(route=>chain(route,reports,frame)||route.every((m,k)=>{
          if(k===route.length-1)return changed.some(n=>m.changed.includes(n))||reports.some(b=>b[m.to]===m.after.board[m.to]);
          const tag=m.after.board[m.to]!;
          const arrived=reports.some(b=>b[m.to]===tag&&m.before.board[m.to]!==tag);
          if(route[k+1]!.to===m.to&&route[k+1]!.capture)return arrived;
          return arrived||reports.some(b=>b[m.from]===".")&&frame[m.to]===tag;
        }));
        if(supported){
          const rows=found.routes.map(r=>({r,cost:score(r,reports)}));
          rows.sort((a,b)=>a.cost-b.cost);
          const routes=rows.map(row=>row.r);
          // A delayed exchange may obscure a complete repetition.
          // The early provisional turns must be legal again after
          // replaying the exchange on the corrected position.
          const a=state.lines[0]!.plies[prior.common]?.step;
          if(depth===2&&a&&!a.capture&&a.before.board===start.board){
            for(const {r} of rows){
              const first=solver.moves(r[1]!.after,a.from).find(m=>m.uci===a.uci);
              if(!first)continue;
              for(const tail of reversals(first,points,solver))routes.unshift(Object.freeze([...r,first,...tail]));
            }
          }
          return Object.freeze({prior,from:prior.common,routes:Object.freeze(routes)});
        }
      }
    }
    // The latest two inferred turns can themselves be a mistaken
    // exchange at an intermediate square. Do not skip a witnessed turn.
    const a=moves.at(-2),b=moves.at(-1);
    if(!a||!b||a.at!==b.at||a.origin!=="gap"||!b.step.capture||b.step.to!==a.step.to)return;
  }
}
