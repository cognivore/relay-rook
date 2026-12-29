import {cells,differences,side,type Placement,type Position,type Step} from "./board.mts";
import {besideRay} from "./disturbance.mts";
import type {Ply} from "./recorder.mts";
import type {Engine} from "./search.mts";

export function sameRay(m:Step,to:number){
  const dx=m.to%8-m.from%8,dy=(m.to>>3)-(m.from>>3);
  const x=to%8-m.from%8,y=(to>>3)-(m.from>>3);
  return dx*y===dy*x&&dx*x+dy*y>0;
}
const slider=(m:Step)=>!m.capture&&"rbq".includes(m.before.board[m.from]!.toLowerCase());

// Repeated samples at a crossing do not establish a release. Keep the live
// square, but let the next move or a longer pause settle the confirmation.
export function crossing(ply:Ply,previous:Placement,at:number,solver:Engine,sampling=false){
  const {step:m}=ply;
  const elapsed=at-ply.at;
  if(elapsed>=1000||m.capture||previous===m.after.board||
      !(ply.origin==="seen"||ply.origin==="corrected"||ply.origin==="gap")||
      !"rbqp".includes(m.before.board[m.from]!.toLowerCase()))return false;
  // A piece can come back from the very end of a legal ray. The
  // penultimate square is still a candidate even on a double pawn move.
  const inFlight=sampling||ply.origin==="corrected"||ply.origin==="seen"&&previous!==m.before.board||
    previous[m.from]==="."||previous[m.to]===m.after.board[m.to];
  if(!inFlight&&ply.origin==="gap")return false;
  const moves=solver.moves(m.before,m.from);
  const alternatives=moves.filter(s=>s.to!==m.to&&sameRay(m,s.to)&&
    (inFlight||Math.abs(s.to-m.from)>Math.abs(m.to-m.from)));
  // Even the first repeat can be a corner crossing. Give it one short
  // interval to settle when the same piece can turn to a legal landing.
  if(!alternatives.length&&elapsed<350)return moves.some(s=>s.to!==m.to&&besideRay(m.from,m.to,s.to));
  return alternatives.length>0&&(elapsed<500||ply.origin==="corrected"||alternatives.length>1);
}

// A tag can reappear after the opponent has played. Its return can be
// either a fresh move or the end of the original overshoot. Recompute
// both plies to verify the reply, including check and castling rights.
export function lateLanding(first:Ply,reply:Ply,now:Step,solver:Engine):readonly [Step,Step]|undefined{
  const m=first.step;
  if(first.origin!=="corrected"||!(reply.origin==="disturbed"||reply.origin==="overlap")||
      !slider(m)||now.capture||now.from!==m.to||!sameRay(m,now.to))return;
  const landing=solver.moves(m.before,m.from).find(s=>s.to===now.to&&!s.capture);
  if(!landing)return;
  const replay=solver.direct(landing.after,now.after.board).find(s=>s.uci===reply.step.uci);
  if(replay)return Object.freeze([landing,replay]);
}

export function resumeSlide(m:Step,frame:Placement,solver:Engine){
  if(!slider(m)||frame[m.to]!==".")return;
  return solver.direct(m.before,frame).find(alt=>!alt.capture&&alt.from===m.from&&sameRay(m,alt.to));
}

// After a freeze or a break an adjusted landing and reply can be the first
// complete position. Retain the literal turn count alongside the correction.
export function answeredSlide(m:Step,frame:Placement,solver:Engine):readonly [Step,Step]|undefined{
  const pawn=m.before.board[m.from]!.toLowerCase()==="p"&&!m.capture&&!m.promotion&&Math.abs(m.to-m.from)===8;
  if((!slider(m)&&!pawn)||frame[m.to]===m.after.board[m.to])return;
  for(const alt of solver.moves(m.before,m.from)){
    if(alt.to===m.to||!sameRay(m,alt.to)||frame[alt.to]===".")continue;
    const reply=solver.direct(alt.after,frame)[0];
    if(reply)return Object.freeze([alt,reply]);
  }
}

// A stale crossing and the real landing may be visible together until the
// next capture. Retry witnessed squares on the same ray. Two successive
// vacancies can also hide the landing itself. Replay the other move and
// require the missing tag to arrive exactly under the slider.
type Exchange=readonly [Step,Step,Step];
export function sweptCapture(prior:Ply,reply:Step|undefined,frame:Placement,seen:readonly Placement[],solver:Engine):readonly Exchange[]|"moving"{
  const m=prior.step;
  const routes:Exchange[]=[];
  if(!slider(m)||frame[m.to]!==".")return Object.freeze(routes);
  const tag=m.before.board[m.from]!;
  const changes=differences(m.before.board,frame);
  const from=changes.find(i=>frame[i]==="."&&side(m.before.board[i]!)===m.after.turn);
  const to=changes.find(i=>frame[i]===tag);
  if(changes.length!==3||from===undefined||to===undefined||frame[m.from]!==".")return Object.freeze(routes);
  const held=reply?prior.origin==="corrected"&&seen.some(b=>b[m.to]==="."&&b[reply.to]===reply.after.board[reply.to]):
    seen.some(b=>b[m.to]==="."&&b[from]===m.before.board[from])&&seen.some(b=>b[m.to]==="."&&b[from]===".");
  let sliding=false;
  for(const alt of solver.moves(m.before,m.from)){
    if(alt.to===m.to||alt.capture||!sameRay(m,alt.to)||!held&&!seen.some(b=>b[alt.to]===tag&&b[m.from]==="."))continue;
    for(const target of solver.moves(alt.after,from)){
      if(target.capture||target.promotion||target.castle||reply&&target.uci!==reply.uci)continue;
      if(target.to!==to&&!reply&&!held&&!seen.some(b=>b[from]==="."&&(b[alt.to]===tag||b[target.to]===target.after.board[target.to])))continue;
      if(crossingCapture(target.after,frame,solver,alt.to)){sliding=true;continue}
      const capture=solver.direct(target.after,frame).find(s=>s.capture&&s.from===alt.to&&s.to===target.to);
      if(capture)routes.push(Object.freeze([alt,target,capture]));
    }
  }
  return sliding&&!routes.length?"moving":Object.freeze(routes);
}

// A fast set-down sensor and a slow release sensor can paint a whole row
// of rooks. Require an actual surplus of matching tags on consecutive cells.
// A second, stationary rook on the same file is not part of this evidence.
export function trail(board:Placement,frame:Placement,diff:readonly number[]){
  if(diff.length<2||diff.length>9)return false;
  const added=diff.filter(i=>frame[i]!==".");
  if(added.length<2)return false;
  const first=added[0]!,tag=frame[first]!;
  if(!"rbqp".includes(tag.toLowerCase())||added.some(i=>frame[i]!==tag))return false;
  const removed=diff.filter(i=>board[i]===tag);
  if(removed.length>1||diff.length>added.length+removed.length+1)return false;
  const dx=added[1]!%8-first%8,dy=(added[1]!>>3)-(first>>3);
  if(Math.abs(dx)>1||Math.abs(dy)>1||!added.every((sq,i)=>sq%8===first%8+i*dx&&(sq>>3)===(first>>3)+i*dy))return false;
  const aligned=(i:number)=>(i%8-first%8)*dy===((i>>3)-(first>>3))*dx;
  if(removed.length)return aligned(removed[0]!);
  for(let i=0;i<64;i++)if(board[i]===tag&&aligned(i))return true;
  return false;
}

// The victim may be taken off first. Only explain the three changed cells
// when a legal capture from the original position accounts for both empty
// squares and the tag is on its ray, including one square of overshoot.
export function crossingCapture(p:Position,frame:Placement,solver:Engine,origin?:number):Step|undefined{
  const diff=differences(p.board,frame);
  if(diff.length!==3)return;
  const from=diff.find(i=>side(p.board[i]!)===p.turn&&frame[i]===".");
  const via=diff.find(i=>p.board[i]===".");
  const target=diff.find(i=>i!==from&&frame[i]===".");
  if(from===undefined||via===undefined||target===undefined||origin!==undefined&&origin!==from||
    p.board[from]!==frame[via]||!"rbq".includes(p.board[from]!.toLowerCase()))return;
  const dx=target%8-from%8,dy=(target>>3)-(from>>3);
  const x=via%8-from%8,y=(via>>3)-(from>>3);
  if(x*dy!==y*dx||x*dx+y*dy<=0||Math.max(Math.abs(x),Math.abs(y))>Math.max(Math.abs(dx),Math.abs(dy))+1)return;
  return solver.moves(p,from).find(m=>m.to===target&&m.capture);
}

// A captured slider may light an extra square as it returns from
// overshooting. Ignore only the duplicate witnessed on the capture
// ray, and only while the opponent is approaching the same square.
export function frozenOvershoot(move:Step,frame:Placement,evidence:readonly Placement[],solver:Engine){
  if(!move.capture||!"rbq".includes(move.after.board[move.to]!.toLowerCase())||frame[move.to]!==".")return false;
  const x=move.to%8+Math.sign(move.to%8-move.from%8),y=(move.to>>3)+Math.sign((move.to>>3)-(move.from>>3));
  if(x<0||x>7||y<0||y>7)return false;
  const beyond=y*8+x,tag=move.after.board[move.to]!;
  if(frame[beyond]!==tag||move.after.board[beyond]!=="."||
    !evidence.some(p=>p[beyond]===tag&&p[move.to]===tag))return false;
  const without=cells(frame.slice(0,beyond)+"."+frame.slice(beyond+1));
  return without.kind==="ok"&&crossingCapture(move.after,without.value,solver)?.to===move.to;
}

// The captured piece can still register as the captor returns
// through a different square. Check the exact capture, intervening
// reply and return before treating the vacancy as a fresh lift.
export function delayedCapture(plies:readonly Ply[],frame:Placement,solver:Engine):readonly Step[]|undefined{
  const [a,b,c]=plies.slice(-3);
  if(!a||!b||!c||a.origin!=="gap"||a.at!==b.at||!slider(a.step)||a.step.to!==c.step.from)return;
  const missing=differences(c.step.after.board,frame);
  const target=missing[0];
  if(missing.length!==1||target===undefined||frame[target]!==".")return;
  const take=solver.moves(a.step.before,a.step.from).find(m=>m.to===target&&m.capture);
  const reply=take&&solver.moves(take.after,b.step.from).find(m=>m.uci===b.step.uci);
  const next=reply&&solver.direct(reply.after,frame).find(m=>m.from===target&&m.to===c.step.to);
  if(take&&reply&&next&&sameRay(next,c.step.from)&&Math.abs(next.to-target)>Math.abs(c.step.from-target))
    return Object.freeze([take,reply,next]);
}

// A slow scan may miss the landing of the piece now being captured.
// Reopen one observed lift, and only while its opponent is on the way
// to a legal capture. The complete two-ply board takes priority.
export function missedTarget(p:Position,frame:Placement,previous:Placement,solver:Engine){
  const diff=differences(p.board,frame);
  if(diff.length!==3&&diff.length!==5)return false;
  if(!diff.some(i=>side(frame[i]!)!==p.turn&&"rbq".includes(frame[i]!.toLowerCase())))return false;
  return diff.some(from=>side(p.board[from]!)===p.turn&&previous[from]==="."&&frame[from]==="."&&
    solver.moves(p,from).some(m=>!m.capture&&crossingCapture(m.after,frame,solver)));
}

// A third jump can start before the reply's source clears. Its corner
// only looks like a second landing from a different first square.
export function thirdJump(pos:Position,from:number,via:number,reply:Step,
  previous:Placement,frame:Placement,solver:Engine){
  const tag=pos.board[from]!;
  if(tag.toLowerCase()!=="n"||frame[via]!==tag||previous[via]!=="."||
     previous[from]!=="."||previous[reply.from]!==reply.before.board[reply.from]||
     previous[reply.to]!==reply.after.board[reply.to])return false;
  return solver.moves(pos,from).some(jump=>{
    if(previous[jump.to]!==tag||frame[jump.to]!==".")return false;
    const answer=solver.moves(jump.after,reply.from).find(m=>m.uci===reply.uci);
    return answer&&differences(previous,answer.after.board).every(i=>i===reply.from)&&
      Math.max(Math.abs(jump.to%8-via%8),Math.abs((jump.to>>3)-(via>>3)))===1&&
      solver.moves(answer.after,jump.to).some(m=>Math.abs(m.to%8-via%8)<=1&&Math.abs((m.to>>3)-(via>>3))<=1)&&
      differences(answer.after.board,frame).every(i=>i===jump.to||i===via);
  });
}

// If a new contact only makes sense by changing an earlier move,
// first check the original piece for a corner on a knight path or
// one square of overshoot beyond a legal capture.
export function passingStop(pos:Position,from:number,via:number,frame:Placement,solver:Engine){
  const tag=pos.board[from]!;
  if(side(tag)!==pos.turn||frame[from]!=="."||frame[via]!==tag||
    pos.board[via]!=="."||differences(pos.board,frame).length!==2)return false;
  const x=via%8-from%8,y=(via>>3)-(from>>3);
  if(tag.toLowerCase()==="n"){
    if(x*y!==0||Math.abs(x+y)>2)return false;
    return solver.moves(pos,from).some(m=>m.to%8===via%8&&y===0||(m.to>>3)===(via>>3)&&x===0);
  }
  if(!"rbq".includes(tag.toLowerCase()))return false;
  const target=via-Math.sign(x)-8*Math.sign(y);
  return solver.moves(pos,from).some(m=>m.capture&&m.to===target&&sameRay(m,via));
}

// Re-evaluate the same piece from its original square. A staggered scan
// may see either end of the reply first. Require a legal partial reply.
export function handover(m:Step,frame:Placement,solver:Engine):Step|undefined{
  if(m.capture||m.castle||frame[m.to]!=="."||!"rbqp".includes(m.before.board[m.from]!.toLowerCase()))return;
  return solver.moves(m.before,m.from).find(alt=>{
    if(alt.to===m.to||!alt.changed.every(i=>frame[i]===alt.after.board[i]))return false;
    const extra=differences(alt.after.board,frame);
    if(extra.length===3&&trail(alt.after.board,frame,extra)){
      const from=extra.find(i=>frame[i]===".");
      if(from===undefined||side(alt.after.board[from]!)!==alt.after.turn)return false;
      const moves=solver.moves(alt.after,from);
      return extra.every(i=>i===from||moves.some(next=>next.to===i&&next.after.board[i]===frame[i]));
    }
    // Two empty squares can be the king and rook of a legal castle
    // or both pieces lifted during a capture.
    if(extra.length===2&&extra.every(i=>frame[i]==="."))
      return solver.partial(alt.after,frame).some(next=>next.castle||
        next.capture&&extra.includes(next.to)&&extra.includes(next.from));
    return extra.length===1&&solver.partial(alt.after,frame).some(next=>
      extra.every(i=>side(frame[i]==="."?alt.after.board[i]!:frame[i]!)===alt.after.turn||next.capture&&next.to===i));
  });
}
