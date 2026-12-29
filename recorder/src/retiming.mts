import {cells,differences,side,squares,type Placement} from "./board.mts";
import {centre} from "./result.mts";
import {sameRay} from "./drag.mts";
import type {View} from "./recorder.mts";
import type {Engine} from "./search.mts";

// A settled position breaks the timing inference unless the original
// board permits this exact transfer, or a slide on the same ray.
function linked(anchor:View,from:number,to:number,landing:boolean,solver:Engine){
  const previous=anchor.lines[0]!.plies.at(-1)?.step;
  if(solver.moves(previous?.after??anchor.start,from).some(m=>m.to===to))return true;
  if(!landing||!previous||previous.capture||previous.to!==from)return false;
  return sameRay(previous,to)&&solver.moves(previous.before,previous.from).some(m=>m.to===to);
}

// A solitary change may complete a tag transfer whose other end was already
// visible several reports ago. A simultaneous independent transfer can be
// left where it was. Both sensor values must actually have been witnessed.
export function lagged(history:readonly View[],frame:Placement,at:number,solver:Engine){
  const end=history.at(-1);
  if(history.length<3||!end?.board||centre(frame))return;
  const old=end.board;
  const changed=differences(old,frame);
  if(changed.length>3)return;
  const unpaired=changed.filter(k=>!changed.some(j=>j!==k&&(frame[k]!=="."?old[j]===frame[k]:frame[j]===old[k])));
  // A stalled landing may refresh on the exact scan that another
  // piece of that side is lifted. Leave the independent lift alone.
  const lift=unpaired.find(i=>frame[i]===".");
  const simultaneous=unpaired.length===2&&lift!==undefined&&end.stage==="disturbed";
  const k=simultaneous?unpaired.find(i=>i!==lift&&old[i]==="."&&side(frame[i]!)===side(old[lift]!)):
    unpaired.length===1?unpaired[0]:undefined;
  if(k===undefined)return;
  const from=old[k]!,to=frame[k]!,landing=to!==".";
  const tag=landing?to:from;
  let settled=false;
  for(let i=history.length-1;i>0;i--){
    const step=history[i]!,previous=history[i-1]!.board,board=step.board;
    if(!previous||!board||previous[k]!==from||at-step.at>1000)return;
    if(step.stage==="takeback")return;
    if(step.stage==="ready"){settled=true;continue}
    const delta=differences(previous,board);
    const opposite=delta.filter(n=>landing?previous[n]===tag&&board[n]===".":board[n]===tag);
    if(opposite.length!==1||delta.some(n=>landing?board[n]===tag:previous[n]===tag))continue;
    if(i===history.length-1){
      // Pair an adjacent lift and landing first. Only an unsettled
      // source or a gap that may have misidentified a second piece
      // of the same type justifies crossing a fresh movement.
      const started=history[i-1]!;
      if(landing?started.stage==="ready":started.lines.every(l=>l.plies.at(-1)?.origin!=="gap"))return;
      continue;
    }
    let base=i-1;
    while(base>=0&&history[base]!.stage!=="ready")base--;
    const anchor=history[base];
    if(!anchor||anchor.lines.length>1||anchor.reviewFrom!==null||anchor.pendingCastle)return;
    if(settled||simultaneous){
      if(anchor.board![k]!==from||landing&&end.stage!=="ready"&&end.stage!=="moving"&&!simultaneous)return;
      if(landing&&end.lines.some(l=>l.plies.slice(anchor.common).some(({origin,step:m})=>
        (origin==="seen"||origin==="corrected")&&m.capture&&m.before.board[m.to]===tag)))return;
      const j=opposite[0]!;
      if(!linked(anchor,landing?j:k,landing?k:j,landing,solver)){
        if(!landing||simultaneous&&old[j]!=="."&&side(old[j]!)!==side(tag))continue;
        return;
      }
    }
    const count=(p:Placement)=>p.split(tag).length-1;
    const initial=count(anchor.board!);
    if(landing?history.slice(i).some(v=>count(v.board!)>=initial):count(board)<=initial)continue;
    // The duplicate must persist until its source clears. A legal capture
    // during that interval can account for the surplus disappearing sooner.
    const taken=!landing&&count(old)<=initial?tag:null;
    const snapshots=history.slice(base+1).map(({board:raw,at},j)=>{
      if(j+base+1<i)return Object.freeze({board:raw!,at});
      const candidate=cells(raw!.slice(0,k)+to+raw!.slice(k+1));
      if(candidate.kind==="invalid")throw new Error("Retiming the reading on "+squares[k]+" at "+at+" ms failed. "+candidate.reason);
      return Object.freeze({board:candidate.value,at});
    });
    if(snapshots.some(s=>centre(s.board)))return;
    if(changed.length>1)snapshots.push(Object.freeze({board:frame,at}));
    return Object.freeze({kind:landing?"landing" as const:"lift" as const,anchor,snapshots:Object.freeze(snapshots),name:squares[k],taken});
  }
}

// A late update alone cannot prove an unseen trip out and back.
export function invisibleReturn(view:View,from:number){
  return view.lines.every(l=>l.plies.slice(from).some((p,i,tail)=>{
    const first=tail[i-2];
    return first?.at===p.at&&first.origin==="gap"&&p.origin==="gap"&&
      first.step.to===p.step.from&&first.step.from===p.step.to;
  }));
}
