import {cells,differences,side,squares,type Placement,type Position,type Step} from "./board.mts";
import {centre} from "./result.mts";
import {crossingCapture,sameRay} from "./drag.mts";
import type {Engine,Route} from "./search.mts";
import type {View} from "./recorder.mts";

// A victim's sensor can still show its old piece while an attacker
// overshoots by one square. This apparent jump must not rewrite a much
// earlier move. A real landing on the target is still required.
export function pastVictim(pos:Position,frame:Placement,previous:Placement,solver:Engine){
  const changed=differences(pos.board,frame);
  if(changed.length!==2)return false;
  const from=changed.find(i=>frame[i]==="."&&side(pos.board[i]!)===pos.turn);
  const to=changed.find(i=>pos.board[i]===".");
  if(from===undefined||to===undefined||previous[from]!=="."||frame[to]!==pos.board[from]||
    !"rbq".includes(frame[to]!.toLowerCase()))return false;
  const dx=to%8-from%8,dy=(to>>3)-(from>>3);
  if(dx&&dy&&Math.abs(dx)!==Math.abs(dy))return false;
  const target=to-Math.sign(dx)-8*Math.sign(dy);
  return pos.board[target]!=="."&&solver.moves(pos,from).some(s=>s.to===target&&s.capture);
}

// One slider occupies a crossing and its real landing simultaneously.
// Its stale crossing can refresh directly to another tag, or the piece
// can return there after a reply without a single intervening reading.
export function staleSource(history:readonly View[],frame:Placement,at:number,solver:Engine,protectedCount:number){
  const old=history.at(-1)?.board;
  if(!old||centre(frame))return;
  const updates=differences(old,frame);
  if(updates.length!==1)return;
  const k=updates[0]!;
  for(let i=history.length-3;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1000)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.common<=protectedCount||prior.reviewFrom!==null)continue;
    const step=prior.lines[0]!.plies.at(-1)!.step;
    const through=step.to,tag=p[through]!;
    if(step.capture||!"rbq".includes(tag.toLowerCase())||step.after.board!==p||old[through]!==tag)continue;
    if(k!==through&&(old[k]!==tag||frame[k]!=="."||p[k]!=="."))continue;
    const delta=differences(p,b);
    if(delta.length!==1||b[delta[0]!]!==tag||p[delta[0]!]!==".")continue;
    const points=history.slice(i+1);
    if(points.some(v=>v.board![through]!==tag))continue;
    const extra=new Set<number>();
    let together=false,captured=false;
    for(const point of points){
      const board=point.board!;
      const diff=differences(p,board);
      const added=diff.filter(n=>board[n]===tag);
      for(const n of added)extra.add(n);
      if(diff.some(n=>side(board[n]!)===step.after.turn)){
        if(added.length)together=true;
        break;
      }
    }
    if(!together)captured=points.some(v=>[...extra].some(n=>side(v.board![n]!)===step.after.turn));
    const beyond=solver.moves(step.before,step.from).find(m=>
      m.to!==through&&!m.capture&&m.to===delta[0]&&sameRay(step,m.to));
    if(!beyond||!together&&!captured&&!crossingCapture(beyond.after,frame,solver))continue;
    const snapshots=points.map(({board,at})=>{
      const raw=board!;
      const candidate=cells(raw.slice(0,through)+"."+raw.slice(through+1));
      if(candidate.kind==="invalid")throw new Error("Unable to remove the duplicate on "+squares[through]+" at "+at+" ms. "+candidate.reason);
      return Object.freeze({board:candidate.value,at});
    });
    if(snapshots.some(s=>centre(s.board)))return;
    snapshots.push(Object.freeze({board:frame,at}));
    return Object.freeze({anchor:prior,snapshots:Object.freeze(snapshots),name:squares[through],taken:null});
  }
}

// The attacker crossed a square and disappeared. Its target may still
// show the old victim when the next player has already recaptured there.
export function recapture(m:Step,frame:Placement,previous:Placement,seen:readonly Placement[],solver:Engine){
  const tag=m.before.board[m.from]!.toLowerCase();
  if(!"rbq".includes(tag)||m.capture||frame[m.to]!=="."||!seen.some(b=>b[m.to]==="."))return;
  const dx=m.to%8-m.from%8,dy=(m.to>>3)-(m.from>>3);
  const changed=differences(m.before.board,frame);
  const origins=changed.filter(i=>side(m.before.board[i]!)===m.after.turn&&frame[i]===".");
  if(origins.length!==1)return;
  const choices:Route[]=[];
  for(const attack of solver.moves(m.before,m.from)){
    if(!attack.capture||frame[attack.to]===previous[attack.to]||side(frame[attack.to]!)!==m.after.turn)continue;
    const x=attack.to%8-m.from%8,y=(attack.to>>3)-(m.from>>3);
    if(dx*y!==dy*x||dx*x+dy*y<=dx*dx+dy*dy)continue;
    for(const answer of solver.moves(attack.after,origins[0]!)){
      if(!answer.capture||answer.to!==attack.to||frame[attack.to]!==answer.after.board[attack.to])continue;
      if(answer.after.board===frame)choices.push(Object.freeze([attack,answer]));
      else for(const following of solver.direct(answer.after,frame))
        choices.push(Object.freeze([attack,answer,following]));
    }
  }
  if(choices.length)return Object.freeze(choices);
}

// A missing first capture can also hide the next slider's target.
export function unseenTarget(p:Position,frame:Placement,previous:Placement,solver:Engine){
  const changed=differences(p.board,frame);
  if(changed.length!==4||changed.filter(i=>frame[i]!==".").length!==1)return false;
  const origin=changed.find(i=>frame[i]==="."&&side(p.board[i]!)===p.turn&&previous[i]===".");
  return origin!==undefined&&solver.moves(p,origin).some(m=>m.capture&&frame[m.to]==="."&&
    crossingCapture(m.after,frame,solver)?.to===m.to);
}

// A tracking square may stay unchanged for the duration of an entire
// exchange. Either the moving piece disappears, or a duplicate appears.
// Require one witnessed crossing, then account for every square with a
// legal slide and a legal reply on the frozen square.
export function hidden(history:readonly View[],frame:Placement,at:number,solver:Engine,protectedCount:number){
  const last=history.at(-1)?.board;
  if(!last)return;
  const updates=differences(last,frame);
  if(updates.length!==1)return;
  const k=updates[0]!;
  if(frame[k]===".")return;
  for(let i=history.length-2;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||p[k]!==last[k]||at-next.at>1000)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.common<=protectedCount||prior.pendingCastle||prior.reviewFrom!==null)continue;
    const source=prior.lines[0]!,ply=source.plies.at(-1)!,m=ply.step;
    if(m.capture||m.after.board!==p||side(frame[k]!)!==m.after.turn||!"rbq".includes(p[m.to]!.toLowerCase()))continue;
    const delta=differences(p,b);
    if(delta.length!==1)continue;
    const j=delta[0]!,blank=p[k]===".";
    if(blank?j!==m.to||b[j]!==".":m.to!==k||p[j]!=="."||b[j]!==p[k])continue;
    if(blank&&history.slice(i+1).some(v=>v.board![j]!=="."||differences(p,v.board!).some(n=>v.board![n]===p[m.to])))continue;
    for(const alt of solver.moves(m.before,m.from)){
      if(alt.capture||alt.to===m.to||(blank?alt.to!==k:frame[alt.to]!==p[k]))continue;
      if(!sameRay(m,alt.to))continue;
      const reply=solver.direct(alt.after,frame).find(r=>r.to===k&&r.capture===blank);
      if(reply)return Object.freeze({source,alt,reply});
    }
  }
}

// If the same tag disappears and returns after a reply, the frozen square
// may never have registered it. Reconstruct only routes with a legal reply
// witnessed on the actual squares and retain every compatible turn.
type RouteMatch=Readonly<{prior:View;from:number;routes:readonly Route[]}>;
export function transit(history:readonly View[],frame:Placement,at:number,solver:Engine,protectedCount:number):RouteMatch|undefined{
  const last=history.at(-1)?.board;
  if(!last)return;
  const updates=differences(last,frame);
  if(updates.length!==1)return;
  const k=updates[0]!,tag=frame[k]!;
  if(tag==="."||tag.toLowerCase()==="k")return;
  for(let i=history.length-2;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1000)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null)continue;
    const delta=differences(p,b);
    if(delta.length!==1)continue;
    const j=delta[0]!;
    if(b[j]!=="."||p[j]!==tag)continue;
    if(history.slice(i+1).some(v=>v.board![j]!=="."||v.board![k]!==last[k]))return;
    const ply=prior.lines[0]!.plies.at(-1),m=ply?.step;
    const slide=ply&&m&&m.to===j&&!m.capture&&"rbqp".includes(tag.toLowerCase())&&next.at-ply.at<500&&prior.common>protectedCount?m:null;
    const start=slide?.before??m?.after??prior.start;
    if(start.turn!==side(tag))return;
    const from=slide?.from??j;
    const before=prior.common-Number(!!slide);
    const origins=differences(start.board,frame).filter(r=>frame[r]==="."&&start.board[r]!=="."&&side(start.board[r]!)!==start.turn);
    if(origins.length>1)return;
    const enemy=origins[0];
    if(enemy!==undefined&&!history.slice(i+1).some(v=>v.board![enemy]==="."))return;
    const routes:Route[]=[];
    for(const alt of solver.moves(start,from)){
      if(alt.capture&&alt.to!==k||alt.castle||alt.promotion||alt.to===j||alt.to!==k&&frame[alt.to]!==".")continue;
      if(slide&&!sameRay(slide,alt.to))continue;
      if(history.slice(i+1).some(v=>v.board![alt.to]!==start.board[alt.to]))continue;
      if(enemy===undefined){
        if(alt.capture&&alt.after.board===frame)routes.push(Object.freeze([alt]));
        continue;
      }
      for(const reply of solver.moves(alt.after,enemy)){
        if(reply.after.board[reply.to]!==frame[reply.to]||reply.castle||reply.promotion)continue;
        if(alt.to===k){
          if(reply.after.board===frame)routes.push(Object.freeze([alt,reply]));
        }else for(const final of solver.direct(reply.after,frame)){
          if(final.from===alt.to&&final.to===k&&!final.capture)routes.push(Object.freeze([alt,reply,final]));
        }
      }
    }
    if(routes.length)return Object.freeze({prior,from:before,routes:Object.freeze(routes)});
    return;
  }
}
