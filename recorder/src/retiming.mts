import {cells,differences,squares,type Placement} from "./board.mts";
import {centre} from "./result.mts";
import type {View} from "./recorder.mts";

// A solitary change may complete a tag transfer whose other end was already
// visible several reports ago. A simultaneous independent transfer can be
// left where it was. Both sensor values must actually have been witnessed.
export function lagged(history:readonly View[],frame:Placement,at:number){
  const end=history.at(-1);
  if(history.length<3||!end?.board||centre(frame))return;
  const old=end.board;
  const changed=differences(old,frame);
  if(changed.length>3)return;
  const unpaired=changed.filter(k=>!changed.some(j=>j!==k&&(frame[k]!=="."?old[j]===frame[k]:frame[j]===old[k])));
  if(unpaired.length!==1)return;
  const k=unpaired[0]!,from=old[k]!,to=frame[k]!,landing=to!==".";
  const tag=landing?to:from;
  // A lift and landing on consecutive reports already have a partner.
  // Reusing a much older lift can resurrect a captured piece of this kind.
  const prior=history.at(-2)!;
  if(landing&&changed.length===1&&end.stage==="moving"&&prior.stage==="ready"&&prior.board){
    const lifted=differences(prior.board,old);
    if(lifted.length===1&&prior.board[lifted[0]!]===tag&&old[lifted[0]!]===".")return;
  }
  for(let i=history.length-1;i>0;i--){
    const step=history[i]!,previous=history[i-1]!.board,board=step.board;
    if(!previous||!board||previous[k]!==from||at-step.at>1000)return;
    if(i===history.length-1||step.stage==="ready"||step.stage==="takeback")continue;
    const delta=differences(previous,board);
    const opposite=delta.filter(n=>landing?previous[n]===tag&&board[n]===".":board[n]===tag);
    if(opposite.length!==1||delta.some(n=>landing?board[n]===tag:previous[n]===tag))continue;
    let base=i-1;
    while(base>=0&&history[base]!.stage!=="ready")base--;
    const anchor=history[base];
    if(!anchor||anchor.lines.length>1||anchor.reviewFrom!==null||anchor.pendingCastle)return;
    const count=(p:Placement)=>p.split(tag).length-1;
    const initial=count(anchor.board!);
    if(landing?history.slice(i).some(v=>count(v.board!)>=initial):count(board)<=initial)continue;
    // The duplicate must persist until its source clears. A legal capture
    // during that interval can account for the surplus disappearing sooner.
    const taken=!landing&&history.slice(i).some(v=>count(v.board!)<=initial)?tag:null;
    const snapshots=history.slice(base+1).map(({board:raw,at},j)=>{
      if(j+base+1<i)return Object.freeze({board:raw!,at});
      const candidate=cells(raw!.slice(0,k)+to+raw!.slice(k+1));
      if(candidate.kind==="invalid")throw new Error("Retiming the reading on "+squares[k]+" at "+at+" ms failed. "+candidate.reason);
      return Object.freeze({board:candidate.value,at});
    });
    if(snapshots.some(s=>centre(s.board)))return;
    if(changed.length>1)snapshots.push(Object.freeze({board:frame,at}));
    return Object.freeze({anchor,snapshots:Object.freeze(snapshots),name:squares[k],taken});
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
