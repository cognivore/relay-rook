import {differences,side,type Placement,type Position,type Step} from "./board.mts";
import {sameRay} from "./drag.mts";
import type {View} from "./recorder.mts";
import type {Engine,Route,SearchLimits} from "./search.mts";

type Contact=Readonly<{at:number;index:number;tag:string}>;
type Transfer=Readonly<{move:Step;first:number;last:number}>;
type Continuation=Readonly<{source:View["lines"][number];route:Route}>;
type Match=Readonly<{anchor:View;continuations:readonly Continuation[]}>;

// Search only witnessed transfers, never a quiet move invented to get
// the turn right. A landing can arrive before its lift. Consecutive moves
// may overlap, but two successive turns of one colour require new contacts.
export function witnessed(history:readonly View[],frame:Placement,at:number,solver:Engine,limits:SearchLimits):Match|undefined{
  let index=history.length-1;
  while(index>=0&&history[index]!.stage!=="ready")index--;
  // The last exact reading may be an overshoot. Reopen the earlier
  // square only if that tag returned there during this handover.
  const landing=history[index],crossed=history[index-1];
  const now=landing?.lines[0]!.plies.at(-1),then=crossed?.lines[0]!.plies.at(-1);
  if(landing?.lines.length===1&&crossed?.stage==="ready"&&crossed.lines.length===1&&
     now?.origin==="corrected"&&then&&then.step.before.fen===now.step.before.fen&&
     then.step.from===now.step.from&&sameRay(now.step,then.step.to)&&!now.step.capture&&
     history.slice(index+1).some(v=>v.board?.[then.step.to]===then.step.after.board[then.step.to]))index--;
  const anchor=history[index];
  if(!anchor?.board||anchor.pendingCastle||history.length-index<3||at-anchor.at>3000||anchor.reviewFrom!==null)return;
  const origin=anchor.lines[0]!.plies.at(-1)?.step.after??anchor.start;
  if(frame===origin.board||origin.board!==anchor.board)return;
  const changed=differences(origin.board,frame);
  if(changed.length>8||!changed.some(i=>frame[i]!==".")||!frame.includes("K")||!frame.includes("k"))return;
  const departures:Contact[]=[],arrivals:Contact[]=[];
  // Count relative to the starting position. Compare only whole reports,
  // so an ordinary transfer never looks like a duplicated tag.
  const excess=new Map<string,number>(),peak=new Map<string,number>();
  for(let n=index;n<history.length;n++){
    const a=history[n]!.board!,b=history[n+1]?.board??frame;
    for(const i of differences(a,b)){
      const lost=a[i]!,found=b[i]!;
      if(lost!=="."){
        departures.push(Object.freeze({at:n,index:i,tag:lost}));
        excess.set(lost,(excess.get(lost)??0)-1);
      }
      if(found!=="."){
        arrivals.push(Object.freeze({at:n,index:i,tag:found}));
        excess.set(found,(excess.get(found)??0)+1);
      }
      if(departures.length>18||arrivals.length>18)return;
    }
    for(const [tag,count] of excess)if(count>(peak.get(tag)??0))peak.set(tag,count);
  }
  // A single displaced piece cannot establish a registration overrun.
  if(departures.length<2||arrivals.length<2||![...peak].some(([tag,count])=>count>excess.get(tag)!))return;
  const routes=new Map<string,Route>();
  let left=limits.nodes;
  function search(p:Position,path:readonly Transfer[]){
    const prev=path.at(-1),same=path.at(-2);
    for(const lift of departures){
      if(side(lift.tag)!==p.turn||p.board[lift.index]!==lift.tag)continue;
      // Three tags trading on one square establish turn order even
      // when the first attacker's origin clears after the next lift.
      const overlap=same&&lift.at<=same.last;
      if(overlap&&(!prev?.move.capture||!same.move.capture||prev.move.to!==same.move.to||
          lift.at<=same.first||lift.index===same.move.from))continue;
      if(--left<0)return;
      for(const move of solver.moves(p,lift.index)){
        if(move.castle||overlap&&(!move.capture||move.to!==same.move.to))continue;
        for(const land of arrivals){
          if(land.index!==move.to||land.tag!==move.after.board[move.to]||land.at<=(same?.last??-1))continue;
          const first=Math.min(lift.at,land.at),last=Math.max(lift.at,land.at);
          if(prev&&last<prev.first)continue;
          const next=Object.freeze([...path,Object.freeze({move,first,last})]);
          if(move.after.board===frame){
            if(path.length===0)continue;
            const route=Object.freeze(next.map(x=>x.move));
            routes.set(route.map(m=>m.uci).join(" "),route);
            if(routes.size>limits.branches){left=-1;return}
          }else if(next.length<limits.plies){
            search(move.after,next);
            if(left<0)return;
          }
        }
      }
    }
  }
  // Two histories can return to one placement with different rights,
  // counters or turns. Share the search only for identical positions.
  // A single budget covers all histories and their continuations.
  const checked=new Map<string,readonly Route[]>(),continuations:Continuation[]=[];
  for(const source of anchor.lines){
    const p=source.plies.at(-1)?.step.after??anchor.start;
    if(p.board!==origin.board)return;
    let paths=checked.get(p.fen);
    if(!paths){
      routes.clear();
      search(p,Object.freeze([]));
      if(left<0)return;
      paths=Object.freeze([...routes.values()]);
      checked.set(p.fen,paths);
    }
    if(paths.length+continuations.length>limits.branches)return;
    for(const route of paths)continuations.push(Object.freeze({source,route}));
  }
  if(continuations.length)return Object.freeze({anchor,continuations:Object.freeze(continuations)});
}
