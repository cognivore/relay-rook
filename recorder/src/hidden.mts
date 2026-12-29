import {cells,differences,side,squares,type Placement,type Position,type Step} from "./board.mts";
import {centre} from "./result.mts";
import {crossingCapture,sameRay} from "./drag.mts";
import {deferred,duplicateTurn,withReply,type RouteMatch} from "./deferred.mts";
import type {Engine,Route} from "./search.mts";
import type {View} from "./recorder.mts";

const adjacent=(i:number,j:number)=>Math.max(Math.abs(i%8-j%8),Math.abs((i>>3)-(j>>3)))===1;

// A speculative correction can invent an exchange on every square
// traversed by a slider. Keep observing until the reply lands.
export function followsCrossing(take:Step,first:Step,previous:Placement,frame:Placement){
  if(!take.capture||take.to!==first.to||previous[take.to]!=="."||
    !"rbq".includes(first.before.board[first.from]!.toLowerCase())||
    !"rbq".includes(frame[take.to]!.toLowerCase()))return false;
  const updates=differences(previous,frame);
  const via=updates.find(n=>n!==take.to);
  return updates.length===2&&via!==undefined&&previous[via]===frame[take.to]&&
    frame[via]==="."&&(via===take.from||sameRay(take,via))&&
    Math.max(Math.abs(via%8-take.to%8),Math.abs((via>>3)-(take.to>>3)))===1;
}

// A victim's sensor can still show its old piece while an attacker
// overshoots by one square. This apparent jump must not rewrite a much
// earlier move. A real landing on the target is still required.
export function pastVictim(pos:Position,frame:Placement,previous:Placement,solver:Engine):Step|undefined{
  const changed=differences(pos.board,frame);
  if(changed.length!==2)return;
  const from=changed.find(i=>frame[i]==="."&&side(pos.board[i]!)===pos.turn);
  const to=changed.find(i=>pos.board[i]===".");
  if(from===undefined||to===undefined||frame[to]!==pos.board[from]||
    previous[from]!=="."&&(previous[to]!==frame[to]||previous[from]!==pos.board[from])||
    !"rbq".includes(frame[to]!.toLowerCase()))return;
  const dx=to%8-from%8,dy=(to>>3)-(from>>3);
  if(dx&&dy&&Math.abs(dx)!==Math.abs(dy))return;
  const target=to-Math.sign(dx)-8*Math.sign(dy);
  if(pos.board[target]!==".")return solver.moves(pos,from).find(s=>s.to===target&&s.capture);
}

// A slider or a double pawn advance can register on several squares.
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
    if(step.capture||!"rbqp".includes(tag.toLowerCase())||step.after.board!==p||old[through]!==tag)continue;
    if(k!==through&&(old[k]!==tag||frame[k]!=="."||p[k]!=="."))continue;
    const delta=differences(p,b);
    if(!delta.length||delta.some(n=>b[n]!==tag||p[n]!=="."||!sameRay(step,n)))continue;
    // A scan can catch consecutive squares further along the ray.
    // Only move the clearance back when the original contact refreshes.
    if((delta.length>1||tag.toLowerCase()==="p")&&(k!==through||frame[k]!=="."||
       delta.some(n=>Math.abs(n-step.from)<=Math.abs(through-step.from))))continue;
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
      m.to!==through&&!m.capture&&delta.includes(m.to));
    if(!beyond||!together&&!captured&&!crossingCapture(beyond.after,frame,solver))continue;
    const snapshots=points.map(({board,at})=>{
      const raw=board!;
      const candidate=cells(raw.slice(0,through)+"."+raw.slice(through+1));
      if(candidate.kind==="invalid")throw new Error("Unable to remove the duplicate on "+squares[through]+" at "+at+" ms. "+candidate.reason);
      return Object.freeze({board:candidate.value,at});
    });
    if(snapshots.some(s=>centre(s.board)))return;
    snapshots.push(Object.freeze({board:frame,at}));
    return Object.freeze({index:through,landing:frame[through]!,anchor:prior,snapshots:Object.freeze(snapshots),name:squares[through],taken:null});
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
    if(!attack.capture||changed.length!==2&&frame[attack.to]===previous[attack.to]||side(frame[attack.to]!)!==m.after.turn)continue;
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
  const k=updates.find(n=>frame[n]!==".");
  if(k===undefined||updates.length>2||updates.some(n=>n!==k&&
    (last[n]!==frame[k]||frame[n]!==".")))return;
  for(let i=history.length-2;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1200)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.common<=protectedCount||prior.pendingCastle||prior.reviewFrom!==null)continue;
    const source=prior.lines[0]!,ply=source.plies.at(-1)!,m=ply.step;
    if(m.capture||m.after.board!==p||side(frame[k]!)!==m.after.turn||!"rbqp".includes(p[m.to]!.toLowerCase()))continue;
    const delta=differences(p,b);
    if(delta.length!==1)continue;
    const j=delta[0]!,lost=j===m.to&&b[j]===".";
    const via=updates.find(n=>n!==k);
    const duplicate=history.slice(0,i).some(v=>v.board![k]===p[m.to]&&v.board![m.to]===p[m.to]);
    // Either slider can overshoot by one cell. Require the motion
    // across the target, followed by a witnessed return along the ray.
    const inbound=via!==undefined&&adjacent(via,k)&&
      (j===via&&history.slice(i+1).some(v=>v.board![k]===frame[k])||
       j!==via&&Math.abs(k-m.from)<Math.abs(m.to-m.from)&&adjacent(j,k));
    if(p[m.to]!.toLowerCase()==="p"&&!inbound)continue;
    // The first slider vanished one square short. Two successive
    // crossings along the reply's ray can reveal a capture on k even
    // when k never registered the victim.
    const approach=via!==undefined&&lost&&adjacent(m.to,k)&&adjacent(via,k)&&!sameRay(m,via)&&
      adjacent(2*via-k,via)&&history.slice(i+2,-1).some(v=>v.board![2*via-k]===frame[k]&&v.board![via]===".");
    if(via!==undefined){
      if(!lost||p[via]!=="."&&via!==j&&!duplicate)continue;
      // A moving reply may cross the same ray. Only treat an empty
      // target as hidden when the first piece crossed it unseen.
      if(p[k]==="."&&(Math.abs(k-m.from)>=Math.abs(m.to-m.from)||
        history.slice(0,i).some(v=>v.common===prior.common&&v.board![k]===p[m.to]))&&
        !duplicate&&!inbound&&!approach)continue;
    }
    if(!lost&&(m.to!==k||p[j]!=="."||b[j]!==p[k]||p[k]!==last[k]))continue;
    if(lost&&history.slice(i+1).some(v=>{
      const raw=v.board!;
      if(p[k]==="."&&!duplicate&&raw[j]!=="."&&(!inbound||raw[j]!==frame[k]))return true;
      if(raw[k]!==p[k]&&raw[k]!=="."&&(!inbound||raw[k]!==frame[k]))return true;
      return differences(p,raw).some(n=>raw[n]===p[m.to])&&pastVictim(m.before,raw,b,solver)?.to!==k;
    }))continue;
    for(const alt of solver.moves(m.before,m.from)){
      if(alt.to===m.to||(lost?alt.to!==k:alt.capture||frame[alt.to]!==p[k]))continue;
      if(!sameRay(m,alt.to))continue;
      const reply=solver.direct(alt.after,frame).find(r=>r.to===k&&r.capture===lost)??
        (alt.capture&&p[k]===last[k]?solver.overlap(alt.after,frame).find(r=>r.to===k&&r.capture):undefined);
      if(reply&&(!inbound&&!approach||via!==undefined&&sameRay(reply,via)))return Object.freeze({source,alt,reply,inbound});
    }
  }
}

// The victim continued to register through a lift, a one-square
// overshoot and the return. Wait for that specific square to change.
function settledCapture(history:readonly View[],frame:Placement,at:number,k:number,solver:Engine):RouteMatch|undefined{
  for(let i=history.length-4;i>=0;i--){
    const prior=history[i]!,lift=history[i+1]!,over=history[i+2]!,back=history[i+3]!;
    if(at-lift.at>1000)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null||lift.board!==back.board||
       !prior.board||!lift.board||!over.board||prior.board[k]==="."||prior.board[k]===frame[k])continue;
    const pos=prior.lines[0]!.plies.at(-1)?.step.after??prior.start;
    const take=pastVictim(pos,over.board,lift.board,solver);
    if(!take||take.to!==k||history.slice(i+1).some(v=>v.board![k]!==prior.board![k]))continue;
    const routes:Route[]=[];
    if(frame[k]===take.after.board[k])routes.push(...withReply(take,frame,history.slice(i+3),solver));
    for(const reply of solver.direct(take.after,frame)){
      if(reply.capture&&reply.to===k)routes.push(Object.freeze([take,reply]));
    }
    if(frame[k]==="."){
      const origins=differences(take.after.board,frame).filter(n=>side(take.after.board[n]!)===take.after.turn&&frame[n]===".");
      if(origins.length!==1)continue;
      for(const reply of solver.moves(take.after,origins[0]!)){
        if(!history.slice(i+3).some(v=>v.board![reply.to]===reply.after.board[reply.to]&&v.board![reply.from]==="."))continue;
        for(const final of solver.direct(reply.after,frame)){
          if(final.from===k)routes.push(Object.freeze([take,reply,final]));
        }
      }
    }
    if(routes.length)return Object.freeze({prior,from:prior.common,routes:Object.freeze(routes)});
  }
}
export function transit(history:readonly View[],frame:Placement,at:number,solver:Engine,protectedCount:number):RouteMatch|undefined{
  const last=history.at(-1)?.board;
  if(!last)return;
  const updates=differences(last,frame);
  const k=updates.length===1?updates[0]:updates.length===2?updates.find(n=>frame[n]!=="."):undefined;
  if(k===undefined)return;
  const tag=frame[k]!;
  const late=deferred(history,frame,at,solver,protectedCount,k);
  if(late)return late;
  if("rbq".includes(tag.toLowerCase()))for(let i=history.length-3;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1000)break;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null)continue;
    const pos=prior.lines[0]!.plies.at(-1)?.step.after??prior.start;
    const delta=differences(p,b);
    if(delta.length!==1||side(tag)===pos.turn||p[k]!==last[k])continue;
    const j=delta[0]!;
    if(b[j]!=="."||side(p[j]!)!==pos.turn||!"rbqp".includes(p[j]!.toLowerCase())||
      history.slice(i+1).some(v=>v.board![k]!==last[k]))continue;
    const first=solver.moves(pos,j).find(m=>m.to===k&&!m.promotion);
    const take=first&&solver.direct(first.after,frame).find(m=>m.to===k&&m.capture);
    const previous=prior.lines[0]!.plies.at(-1)?.step;
    if(previous&&take&&previous.to===take.from&&sameRay(previous,j)&&sameRay(previous,k))continue;
    if(history.slice(i+1).some(v=>v.stage==="ready"&&v.lines.some(l=>{
      const m=l.plies[prior.common];
      return m?.origin==="seen"||m?.origin==="corrected";
    })))continue;
    if(first&&take&&history.slice(i+1).some(v=>differences(p,v.board!).some(n=>v.board![n]===tag&&sameRay(take,n))))
      return Object.freeze({prior,from:prior.common,routes:Object.freeze([Object.freeze([first,take])]),follow:true});
  }
  if(updates.length===2){
    for(let i=history.length-3;i>=0;i--){
      const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
      if(!p||!b||at-next.at>1200)break;
      if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null)continue;
      const pos=prior.lines[0]!.plies.at(-1)?.step.after??prior.start;
      const delta=differences(p,b);
      if(delta.length!==2||!delta.includes(k)||side(p[k]!)===side(tag)||p[k]==="."||b[k]!==".")continue;
      const via=delta.find(j=>j!==k)!;
      if(b[via]!==p[k]||!history.slice(i+2).some(v=>v.board![k]===p[k]&&v.board![via]===p[k]))continue;
      const direct=solver.direct(pos,frame).find(m=>m.to===k&&m.capture&&sameRay(m,via));
      if(direct)return Object.freeze({prior,from:prior.common,routes:Object.freeze([Object.freeze([direct])])});
    }
    if(history.at(-1)?.stage==="disturbed"&&history.some(v=>v.stage==="ready"&&v.board===frame))
      return duplicateTurn(history,frame,at,k,solver);
    return;
  }
  const end=history.at(-1)!;
  if(last[k]!.toLowerCase()==="k"||end.stage==="disturbed"){
    const duplicate=duplicateTurn(history,frame,at,k,solver);
    if(duplicate)return duplicate;
  }
  if(tag==="."&&end.lines.length===1&&end.common>=protectedCount+2&&end.stage==="disturbed"){
    const [first,reply]=end.lines[0]!.plies.slice(-2);
    if(first&&reply&&first.origin==="gap"&&reply.origin==="gap"&&first.at===reply.at&&at-reply.at<500&&
       reply.step.capture&&reply.step.to===first.step.to&&sameRay(reply.step,k)&&
       last[k]===reply.step.after.board[reply.step.to]&&"rbq".includes(last[k]!.toLowerCase())){
      const routes:Route[]=[];
      for(const take of solver.moves(first.step.before,first.step.from)){
        if(!take.capture||frame[take.to]!==last[k]||!sameRay(reply.step,take.to))continue;
        const recapture=solver.direct(take.after,frame).find(r=>r.capture&&r.to===take.to&&r.from===reply.step.from&&
          adjacent(r.to,k));
        if(recapture)routes.push(Object.freeze([take,recapture]));
      }
      if(routes.length)return Object.freeze({prior:end,from:end.common-2,routes:Object.freeze(routes)});
    }
  }
  if(last[k]!=="."){
    if(tag==="."&&"rbq".includes(last[k]!.toLowerCase())){
      for(let i=history.length-4;i>=0;i--){
        const prior=history[i]!,lift=history[i+1]!,over=history[i+2]!;
        if(at-lift.at>1000)break;
        if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null||!prior.board||
          !lift.board||!over.board||prior.board[k]==="."||lift.board[k]!=="."||differences(prior.board,lift.board).length!==1)continue;
        const pos=prior.lines[0]!.plies.at(-1)?.step.after??prior.start;
        const take=crossingCapture(pos,over.board,solver);
        if(!take||take.to!==k||take.after.board[k]!==last[k])continue;
        const routes=withReply(take,frame,history.slice(i+2),solver);
        if(routes.length)return Object.freeze({prior,from:prior.common,routes:Object.freeze(routes)});
      }
    }
    const settled=settledCapture(history,frame,at,k,solver);
    if(settled)return settled;
    // A late victim release distinguishes two reconstructed routes to
    // the same final square. Only revisit a gap inferred in one report.
    const prior=history.at(-1)!;
    if(tag==="."&&prior.stage==="ready"&&prior.lines.length===1&&prior.common>=protectedCount+3&&at-prior.at<=700){
      const [first,reply,final]=prior.lines[0]!.plies.slice(-3);
      if(first&&reply&&final&&first.at===prior.at&&final.at===prior.at&&
        first.origin==="gap"&&final.origin==="gap"&&!first.step.capture&&first.step.to===final.step.from){
        const attack=solver.moves(first.step.before,first.step.from).find(m=>m.to===k&&m.capture);
        const answer=attack&&solver.moves(attack.after,reply.step.from).find(m=>m.uci===reply.step.uci);
        const finish=answer&&solver.direct(answer.after,frame).find(m=>m.from===k&&m.to===final.step.to);
        if(attack&&answer&&finish)return Object.freeze({prior,from:prior.common-3,routes:Object.freeze([Object.freeze([attack,answer,finish])])});
      }
    }
  }
  if(tag===".")return;
  for(let i=history.length-3;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1000)break;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null)continue;
    const pos=prior.lines[0]!.plies.at(-1)?.step.after??prior.start;
    const delta=differences(p,b);
    const over=history[i+2]!.board!;
    if(delta.length===1&&delta[0]===k&&b[k]==="."&&side(tag)===pos.turn){
      const take=crossingCapture(pos,over,solver);
      if(take&&take.to===k&&history.slice(i+1).every(v=>v.board![k]===".")){
        const routes=withReply(take,frame,history.slice(i+2),solver);
        if(routes.length)return Object.freeze({prior,from:prior.common,routes:Object.freeze(routes)});
      }
    }
    if(delta.length===1&&b[delta[0]!]==="."&&over[k]===tag&&i+3<history.length&&history[i+3]!.board![k]==="."){
      const take=crossingCapture(pos,over,solver);
      if(take&&delta[0]===take.to&&history.slice(i+1).every(v=>v.board![take.to]===".")){
        const routes:Route[]=[];
        const origins=differences(take.after.board,frame).filter(n=>side(take.after.board[n]!)===take.after.turn&&frame[n]===".");
        if(origins.length===1)for(const reply of solver.moves(take.after,origins[0]!)){
          if(!history.slice(i+3).some(v=>v.board![reply.to]===reply.after.board[reply.to]&&v.board![reply.from]==="."))continue;
          for(const final of solver.direct(reply.after,frame)){
            if(final.from===take.to&&final.to===k)routes.push(Object.freeze([take,reply,final]));
          }
        }
        if(routes.length)return Object.freeze({prior,from:prior.common,routes:Object.freeze(routes)});
      }
    }
    if(p[k]===tag&&delta.length===2&&delta.includes(k)&&b[k]==="."){
      const via=delta.find(j=>j!==k)!;
      if(b[via]===tag&&history[i+2]!.board![via]==="."&&history.slice(i+1).every(v=>v.board![k]===".")&&
         history.slice(i+2).every(v=>differences(p,v.board!).every(n=>v.board![n]!==tag))){
        const direct=solver.direct(pos,frame);
        if(direct.length===1&&history.slice(i+2).some(v=>v.board![direct[0]!.to]===frame[direct[0]!.to]))
          return Object.freeze({prior,from:prior.common,routes:Object.freeze([Object.freeze([direct[0]!])])});
        const responses:Route[]=[];
        for(const origin of differences(p,frame).filter(n=>frame[n]==="."&&side(p[n]!)===pos.turn)){
          for(const reply of solver.moves(pos,origin)){
            if(!history.slice(i+2).some(v=>v.board![reply.to]===reply.after.board[reply.to]&&v.board![origin]==="."))continue;
            for(const final of solver.direct(reply.after,frame)){
              if(history.slice(i+2).some(v=>v.board![final.to]===frame[final.to]&&v.board![final.from]==="."))
                responses.push(Object.freeze([reply,final]));
            }
          }
        }
        if(responses.length)return Object.freeze({prior,from:prior.common,routes:Object.freeze(responses)});
      }
    }
  }
  for(let i=history.length-2;i>=0;i--){
    const prior=history[i]!,next=history[i+1]!,p=prior.board,b=next.board;
    if(!p||!b||at-next.at>1000)return;
    if(prior.stage!=="ready"||prior.lines.length!==1||prior.reviewFrom!==null)continue;
    const delta=differences(p,b);
    if(delta.length!==1)continue;
    const j=delta[0]!;
    if(b[j]!=="."||p[j]!==tag)continue;
    if(end.stage==="ready"&&end.lines.some(l=>{
      const last=l.plies.at(-1)?.step;
      if(last?.to!==j)return false;
      if(last.after.board[j]===tag)return true;
      // The second rook can be on its way to recapture while
      // both its origin and the next sensor still report it.
      if(last.capture)for(let from=last.after.board.indexOf(tag);from>=0;from=last.after.board.indexOf(tag,from+1))
        if(solver.moves(last.after,from).some(m=>m.to===k))return true;
      return false;
    }))return;
    const victim=p[k]!=="."&&side(p[k]!)!==side(tag);
    if(history.slice(i+1).some(v=>side(v.board![j]!)===side(tag)||k!==j&&v.board![k]!==last[k]&&(!victim||v.board![k]!==p[k])))return;
    const ply=prior.lines[0]!.plies.at(-1),m=ply?.step;
    const slide=ply&&m&&m.to===j&&!m.capture&&"rbqp".includes(tag.toLowerCase())&&next.at-ply.at<500&&prior.common>protectedCount?m:null;
    if(victim&&!slide&&history.slice(i+1).some(v=>differences(p,v.board!).some(n=>v.board![n]===tag)))return;
    const start=slide?.before??m?.after??prior.start;
    if(start.turn!==side(tag))return;
    const from=slide?.from??j;
    const before=prior.common-Number(!!slide);
    const origins=differences(start.board,frame).filter(r=>frame[r]==="."&&start.board[r]!=="."&&side(start.board[r]!)!==start.turn);
    if(origins.length>1)return;
    const enemy=origins[0];
    if(tag.toLowerCase()==="k"&&Math.max(Math.abs(k%8-from%8),Math.abs((k>>3)-(from>>3)))<=1&&
       (enemy===undefined||m?.to!==enemy||!"rbq".includes(p[enemy]!.toLowerCase())))return;
    if(enemy!==undefined&&!history.slice(i+1).some(v=>v.board![enemy]==="."))return;
    const routes:Route[]=[];
    for(const alt of solver.moves(start,from)){
      if(alt.capture&&alt.to!==k||alt.castle||alt.promotion||alt.to===j||alt.to!==k&&frame[alt.to]!==".")continue;
      if(slide&&!sameRay(slide,alt.to))continue;
      if(history.slice(i+1).some(v=>v.board![alt.to]!==start.board[alt.to]))continue;
      if(slide&&alt.to===k)routes.push(...withReply(alt,frame,history.slice(i+1),solver));
      if(enemy===undefined){
        if(alt.capture&&alt.after.board===frame)routes.push(Object.freeze([alt]));
        continue;
      }
      for(const reply of solver.moves(alt.after,enemy)){
        if(reply.after.board[reply.to]!==frame[reply.to]||reply.castle||reply.promotion)continue;
        if(alt.to===k){
          if(reply.after.board===frame&&!routes.some(r=>r[0]===alt&&r[1]===reply))routes.push(Object.freeze([alt,reply]));
          else if(slide&&reply.to===j)for(const following of solver.direct(reply.after,frame)){
            if(following.from!==k&&history.slice(i+1).some(v=>v.board![following.to]===frame[following.to]&&v.board![following.from]==="."))
              routes.push(Object.freeze([alt,reply,following]));
          }
        }else for(const final of solver.direct(reply.after,frame)){
          if(final.from===alt.to&&final.to===k&&(!final.capture||victim))routes.push(Object.freeze([alt,reply,final]));
        }
      }
    }
    if(routes.length)return Object.freeze({prior,from:before,routes:Object.freeze(routes)});
    return;
  }
}
