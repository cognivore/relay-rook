import {differences,side,type Placement,type Step} from "./board.mts";
import {sameRay} from "./drag.mts";
import type {Engine,Route} from "./search.mts";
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
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1000)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null||prior.pendingCastle)continue;
    const delta=differences(p,b);
    if(delta.length!==1)continue;
    const j=delta[0]!,tag=b[j]!;
    if(p[j]!=="."||tag==="."||!"kn".includes(tag.toLowerCase())&&frame!==p)continue;
    const pos=prior.lines[0]!.plies.at(-1)?.step.after??prior.start;
    if(pos.turn!==side(tag))continue;
    const sources=p===frame||k===j?Array.from(p).flatMap((v,n)=>v===tag?[n]:[]):[k];
    const routes:Route[]=[];
    for(const from of sources){
      if(p[from]!==tag||history.slice(i+1).some(v=>v.board![from]!==tag))continue;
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
