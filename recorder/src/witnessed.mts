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
  // A checking piece may go out and back while its source is frozen.
  // Require an isolated contact bracketing a complete legal answer.
  // Without the checking square, a king displacement alone proves no trip.
  function returningCheck(p:Position){
    if(limits.plies<3||departures.length!==2||arrivals.length!==2)return;
    const land=arrivals[0]!,lift=departures[1]!,from=departures[0]!,to=arrivals[1]!;
    if(land.index!==lift.index||land.tag!==lift.tag||p.board[land.index]!=="."||
       side(land.tag)!==p.turn||from.tag!==to.tag||side(from.tag)===p.turn||
       land.at>=Math.min(from.at,to.at)||Math.max(from.at,to.at)>=lift.at||
       at-history[land.at+1]!.at>1000)return;
    for(let source=0;source<64;source++){
      if(p.board[source]!==land.tag)continue;
      if(--left<0)return;
      const check=solver.moves(p,source).find(m=>m.to===land.index&&m.san.endsWith("+"));
      const answer=check&&solver.moves(check.after,from.index).find(m=>m.to===to.index);
      if(!check||!answer)continue;
      const back=solver.direct(answer.after,frame).find(m=>m.from===land.index&&m.to===source);
      if(!back)continue;
      const route=Object.freeze([check,answer,back]);
      routes.set(route.map(m=>m.uci).join(" "),route);
      if(routes.size>limits.branches){left=-1;return}
    }
  }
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
        // A middle capture can disappear completely between scans.
        // Its source still has to clear, and two different witnesses
        // must place the first and last attackers on the same square.
        if(path.length===1&&limits.plies>=3&&move.capture&&prev&&prev.move.to===move.to&&
           lift.at>=prev.first&&frame[move.to]!==move.after.board[move.to]&&
           side(frame[move.to]!)===prev.move.before.turn){
          for(const reply of solver.direct(move.after,frame)){
            if(reply.to!==move.to||!reply.capture||
              !arrivals.some(land=>land.index===move.to&&land.tag===frame[move.to]&&land.at>prev.last))continue;
            const route=Object.freeze([prev.move,move,reply]);
            routes.set(route.map(m=>m.uci).join(" "),route);
            if(routes.size>limits.branches){left=-1;return}
          }
        }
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
      returningCheck(p);
      if(left>=0)search(p,Object.freeze([]));
      if(left<0)return;
      paths=Object.freeze([...routes.values()]);
      checked.set(p.fen,paths);
    }
    if(paths.length+continuations.length>limits.branches)return;
    for(const route of paths)continuations.push(Object.freeze({source,route}));
  }
  if(continuations.length)return Object.freeze({anchor,continuations:Object.freeze(continuations)});
}

// A displaced piece returning during another turn also admits literal
// play from the position the players had already reached. Keep such
// routes only if they use that particular piece and exactly reproduce
// the whole new placement, including any responding capture.
export function secondTrip(history:readonly View[],current:View,locked:number,solver:Engine,limits:SearchLimits):Match|undefined{
  const line=current.lines[0]!.plies,frame=current.board;
  if(!frame||line.length<locked+2)return;
  for(let k=history.length-1;k>=0;k--){
    const anchor=history[k]!;
    if(current.at-anchor.at>3000)return;
    if(anchor.stage!=="ready"||anchor.lines.length!==1||anchor.reviewFrom!==null||anchor.pendingCastle)continue;
    const source=anchor.lines[0]!,old=source.plies;
    const extra=line.length-old.length;
    if(extra<1||extra>3||old.length<=locked||anchor.board!==old.at(-1)!.step.after.board)continue;
    const floor=Math.max(locked,old.length-8);
    let i=old.length;
    while(i>floor&&old[i-1]!.step.uci===line[i-1]!.step.uci)i--;
    if(i===floor||i===old.length)continue;
    const first=old[i-1]!,revised=line[i-1]!.step,a=first.step;
    const tag=a.after.board[a.to]!;
    if(first.origin==="gap"||a.from!==revised.from||a.before.fen!==revised.before.fen||
      a.capture||revised.capture||a.to===revised.to||!"prbq".includes(tag.toLowerCase())||
      Math.abs(a.to%8-revised.to%8)>1||Math.abs((a.to>>3)-(revised.to>>3))>1||
      anchor.board[a.to]!==tag||frame[a.to]===tag)continue;
    // Do not promote a simple sideways knock followed by a return.
    // A shortened reply also needs evidence of a second arrival on
    // the disputed square before the intervening turn was played.
    const returned=history.some(v=>v.at<first.at&&v.board?.[a.to]===tag&&v.board[a.from]===".");
    const inward=sameRay(a,revised.to)&&Math.abs(revised.to-a.from)<Math.abs(a.to-a.from);
    if(!returned&&(extra===1||!inward&&tag.toLowerCase()!=="p"))continue;
    if(!old.every((p,j)=>j===i-1||p.step.uci===line[j]!.step.uci))continue;
    const depth=Math.max(2,extra);
    const result=solver.gap(old.at(-1)!.step.after,frame,depth,limits);
    if(result.limited)return;
    const routes=result.routes.filter(route=>route.some(m=>m.from===a.to&&
      (m.to===revised.to||sameRay(m,revised.to))));
    if(!routes.length)return;
    return Object.freeze({anchor,continuations:Object.freeze(routes.map(route=>Object.freeze({source,route})))});
  }
}

// A delayed report can give every local explanation the same false first move.
// Check whether two apparent turns were just contact along the path.
// Only reopen a quiet crossing next to a gap. Each move on the shorter
// line must have a landing in a real report or in the current position.
export function shorterRoute(history:readonly Readonly<{at:number;board:Placement}>[],current:View,locked:number,solver:Engine,limits:SearchLimits){
  const line=current.lines[0]!.plies,frame=current.board;
  const end=Math.min(...current.lines.map(l=>l.plies.length));
  if(!frame||end<locked+4||current.common<=locked||line.at(-1)?.step.after.board!==frame)return;
  let nodes=limits.nodes;
  for(let i=Math.max(locked,end-9);i<current.common&&i<=end-4;i++){
    const first=line[i]!,a=first.step;
    if(current.at-first.at>2500||a.capture||a.castle||!"rbq".includes(a.after.board[a.to]!.toLowerCase())||
      !line.slice(i).some(p=>p.origin==="gap")||!line.slice(i,i+3).some(p=>p.origin==="disturbed"||p.origin==="overlap"))continue;
    // The opponent's capture can register before this contact.
    const recent=history.filter(v=>v.at>=first.at-900);
    if(recent.length<2||recent.some(v=>v.board===line[i+1]!.step.after.board))continue;
    for(let depth=2+(end-i)%2;depth<=Math.min(limits.plies,end-i-2);depth+=2){
      const result=solver.gap(a.before,frame,depth,Object.freeze({...limits,nodes}));
      nodes-=result.visits;
      if(result.limited)return;
      const routes=result.routes.filter(route=>route[0]!.uci!==a.uci&&
        route.some(m=>m.from===a.from&&m.to!==a.to&&sameRay(a,m.to))&&route.every(m=>{
          const tag=m.after.board[m.to];
          return frame[m.to]===tag||recent.some(v=>v.board[m.to]===tag);
        }));
      if(routes.length)return Object.freeze({from:i,routes:Object.freeze(routes)});
    }
  }
}
