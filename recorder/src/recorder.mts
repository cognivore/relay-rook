import {differences,invalid,ok,type Parsed,type Placement,type Position,type Step} from "./board.mts";
import {engine,score,standard,type Route,type SearchLimits} from "./search.mts";

export type Origin="seen"|"gap"|"overlap"|"corrected"|"selected";
export type Ply=Readonly<{step:Step;at:number;origin:Origin}>;
type Line=Readonly<{plies:readonly Ply[];penalty:number}>;
type Stage="waiting"|"ready"|"moving"|"unmatched"|"limit"|"takeback"|"reconnect";
export type View=Readonly<{
  start:Position;board:Placement|null;at:number;version:number;stage:Stage;
  lines:readonly Line[];common:number;confirmed:number;pendingCastle:boolean;note:string;
  candidates:readonly string[];restore:number;frames:number;changes:number;gaps:number;revisions:number;
}>;
type Command=Readonly<{action:"choose";index:number}|{action:"takeback"|"confirm"|"bridge"}>;
const frozen=<T,>(a:T[])=>Object.freeze(a);
const line=(plies:readonly Ply[],penalty=0):Line=>Object.freeze({plies:Object.freeze(plies),penalty});
const extend=(prev:Line,steps:Route,at:number,origin:Origin,penalty=0)=>line(
  [...prev.plies,...steps.map(step=>Object.freeze({step,at,origin}))],prev.penalty+penalty);
function commonPrefix(lines:readonly Line[]){
  const first=lines[0]!.plies;
  if(lines.length===1)return first.length;
  let i=0;
  while(i<first.length&&lines.every(x=>x.plies[i]?.step.uci===first[i]!.step.uci))i++;
  return i;
}
export function current(view:View){
  return view.lines[0]!.plies.at(-1)?.step.after??view.start;
}
export function playable(view:View){
  return view.lines.length===1&&view.stage==="ready"&&!view.pendingCastle;
}
function startView(start:Position):View{
  return Object.freeze({start,board:null,at:0,version:0,stage:"waiting",lines:frozen([line([])]),common:0,confirmed:0,
    pendingCastle:false,note:"Set up the starting position to begin.",candidates:frozen<string>([]),
    restore:0,frames:0,changes:0,gaps:0,revisions:0});
}
const defaults=standard;
const maximumPlies=1024;
export function recorder(start:Position,policy:SearchLimits=defaults){
  const limits=Object.freeze({...policy});
  if(![limits.nodes,limits.plies,limits.branches].every(Number.isSafeInteger)||limits.plies<1||limits.plies>5||
    limits.nodes<1||limits.nodes>2048||limits.branches<1||limits.branches>64)
    throw new RangeError("Search needs 1–5 plies, 1–2048 origin expansions and 1–64 histories. Choose bounded settings before recording.");
  const solver=engine();
  let state=startView(start),evidence:readonly Placement[]=frozen([]),protectedCount=0;
  const end=(x:Line)=>x.plies.at(-1)?.step.after??start;
  function set(change:Partial<View>,invalidate=true){
    state=Object.freeze({...state,...change,version:state.version+Number(invalidate)});
    return state;
  }
  function seen(lines:readonly Line[],at:number,origin:Origin){
    const first=lines[0]!,length=first.plies.length;
    if(length>maximumPlies)return set({stage:"limit",note:"The 1,024 half-move score is full. Export and start another segment from the last agreed FEN."});
    const last=first.plies.at(-1)?.step;
    const pendingCastle=lines.some(x=>{
      const last=x.plies.at(-1)?.step;
      return last?.before.board[last.from]?.toLowerCase()==="r"&&solver.partial(last.before,last.after.board).some(s=>s.castle);
    });
    const common=commonPrefix(lines);
    const note=lines.length>1?lines.length+" legal histories fit. Play can continue while their shared moves are recorded.":
      pendingCastle?"The rook has moved. The king may follow.":origin==="corrected"?"Revised the previous reading to "+last?.san+".":
      origin==="gap"?"Recovered a legal sequence across missed positions. Check the highlighted moves.":"Read "+last?.san+".";
    evidence=frozen([]);
    return set({stage:"ready",lines:frozen([...lines]),at,common,confirmed:Math.min(common,Math.max(0,length-1)),pendingCastle,
      note,restore:0,candidates:frozen([]),gaps:state.gaps+Number(origin==="gap"),revisions:state.revisions+Number(origin==="corrected")});
  }
  function attempt(frame:Placement,at:number){
    const active=state.lines;
    const anchor=current(state);
    const hold=(stage:Stage,note:string,candidates:readonly string[]=[],restore=0)=>{
      if(evidence.at(-1)!==frame)evidence=frozen([...evidence.slice(-15),frame]);
      return set({stage,note,restore,candidates:frozen([...new Set(candidates)].slice(0,16))});
    };
    if(frame===anchor.board){
      evidence=frozen([]);
      const unchanged=state.stage==="ready"&&(state.confirmed===state.common||state.pendingCastle);
      if(unchanged)return state;
      return set({stage:"ready",restore:0,candidates:frozen([]),confirmed:state.pendingCastle?state.confirmed:state.common,
        note:state.pendingCastle?"Rook move or castling. Wait for the next action or confirm the rook move.":
          active.length>1?"Several move orders still fit. Resolve them from the evidence.":state.common?"Position matches the score.":"Ready for the first move."});
    }

    // Do not wait for a duplicate packet. A subsequent position can still correct the last move.
    const next=active.flatMap(l=>solver.direct(end(l),frame).map(s=>extend(l,[s],at,"seen")));
    if(next.length)return seen(next,at,"seen");
    const corrected:Line[]=[];
    for(const l of active){
      const last=l.plies.at(-1)?.step;
      if(!last||l.plies.length<=protectedCount)continue;
      for(const replacement of solver.direct(last.before,frame)){
        if((last.from===replacement.from&&last.to!==replacement.to)||
           (last.promotion&&replacement.promotion&&last.from===replacement.from&&last.to===replacement.to)||
           (state.pendingCastle&&replacement.castle)){
          corrected.push(extend(line(l.plies.slice(0,-1),l.penalty),[replacement],at,"corrected"));
        }
      }
    }
    if(corrected.length)return seen(corrected,at,"corrected");
    const options=active.flatMap(l=>solver.partial(end(l),frame));
    if(options.length)return hold("moving","Handling pieces. The exact position has not arrived yet.",options.map(m=>m.san));
    if(state.pendingCastle&&active.some(l=>{
      const last=l.plies.at(-1)?.step;
      return last&&solver.partial(last.before,frame).some(m=>m.castle);
    }))return hold("moving","The king and rook are moving. Waiting for the final squares.");
    // Never erase a move because of an old or out-of-order report.
    const best=active[0]!;
    if(active.length===1){
      for(let n=best.plies.length-1;n>=Math.max(0,best.plies.length-8);n--){
        if(frame===(best.plies[n-1]?.step.after??start).board)
          return hold("takeback","The board matches an earlier position. Confirm a takeback or restore the latest position.",[],best.plies.length-n);
      }
    }

    if(!differences(anchor.board,frame).some(i=>frame[i]!=="."))
      return hold("moving","Several pieces are lifted. Waiting for a landing.");
    const overlapping=active.flatMap(l=>solver.overlap(end(l),frame).map(s=>extend(l,[s],at,"overlap")));
    if(overlapping.length&&overlapping.every(l=>end(l).board===end(overlapping[0]!).board)&&overlapping.length<=limits.branches){
      const match=seen(overlapping,at,"overlap");
      if(match.stage==="limit")return match;
      return hold("moving","A move landed while another piece was already lifted.",
        solver.partial(end(overlapping[0]!),frame).map(m=>m.san));
    }
    let remaining=limits.nodes;
    const known=new Map<string,ReturnType<typeof solver.gap>>();
    for(let depth=2;depth<=limits.plies;depth++){
      const found:Line[]=[];
      for(const l of active){
        const p=end(l),key=p.fen+"|"+depth;
        let trial=known.get(key);
        if(!trial){
          trial=solver.gap(p,frame,depth,{...limits,nodes:remaining});remaining-=trial.visits;
          known.set(key,trial);
        }
        if(trial.limited||found.length+trial.routes.length>limits.branches)
          return hold("limit","The gap needs more search than this live budget permits. Preserve the trace. Restore a known board or review the missing moves.");
        for(const route of trial.routes)found.push(extend(l,route,at,"gap",score(route,evidence)));
      }
      if(found.length){
        found.sort((a,b)=>a.penalty-b.penalty);
        return seen(found,at,"gap");
      }
    }
    return hold("unmatched","The board does not yet match a legal continuation. The score is intact. Complete the move or restore the last position.");
  }

  function observe(frame:Placement,at:number):Parsed<View>{
    if(!Number.isFinite(at)||at<state.at||at>86_400_000)
      return invalid("Use a monotonic session clock between 0 and 86,400,000 ms. The previous score is unchanged.");
    const changed=frame!==state.board;
    set({board:frame,at,frames:state.frames+1,changes:state.changes+Number(changed)},false);
    if(state.stage==="waiting"&&frame!==start.board)return ok(state);
    if(state.stage==="reconnect"&&frame!==current(state).board)return ok(changed?set({}):state);
    if(!changed&&state.stage!=="ready"&&state.stage!=="reconnect"&&state.stage!=="waiting")return ok(state);
    return ok(attempt(frame,at));
  }
  function interrupt(){
    evidence=frozen([]);
    if(state.stage==="waiting")return set({board:null});
    return set({stage:"reconnect",board:null,candidates:frozen([]),restore:0,
      note:"Stream interrupted. Match the last recorded board to resume, or explicitly review a gap."});
  }
  function resolve(version:number,cmd:Command):Parsed<View>{
    if(version!==state.version)return invalid("The board changed before the review. Check the current position and try again.");
    if(cmd.action==="bridge"&&state.stage==="reconnect"&&state.board)
      return ok(attempt(state.board,state.at));
    if(cmd.action==="takeback"&&state.stage==="takeback"&&state.restore>0){
      const remaining=state.lines[0]!.plies.slice(0,-state.restore);
      evidence=frozen([]);protectedCount=remaining.length;
      return ok(set({stage:"ready",lines:frozen([line(remaining)]),confirmed:remaining.length,common:remaining.length,
        pendingCastle:false,note:"Takeback recorded. Earlier evidence remains in the trace.",restore:0,revisions:state.revisions+1}));
    }
    if(state.stage!=="ready")return invalid("A review needs a complete matching board. Restore the current position first.");
    if(cmd.action==="choose"&&state.lines.length>1&&Number.isSafeInteger(cmd.index)&&cmd.index>=0){
      const chosen=state.lines[cmd.index];
      if(chosen){
        const plies=chosen.plies.map((v,i)=>i<state.common?v:Object.freeze({...v,origin:"selected" as const}));
        evidence=frozen([]);protectedCount=plies.length;
        return ok(set({lines:frozen([line(plies)]),common:plies.length,confirmed:plies.length,pendingCastle:false,
          note:"Recorded the manually selected continuation.",revisions:state.revisions+1}));
      }
    }
    if(cmd.action==="confirm"&&state.lines.length===1){
      protectedCount=state.common;
      return ok(set({confirmed:protectedCount,pendingCastle:false,note:"Current score confirmed by the operator."}));
    }
    return invalid("That decision is unavailable for the current position. Keep the score and review the visible choices.");
  }
  return Object.freeze({view:()=>state,observe,resolve,interrupt});
}
export type Recorder=ReturnType<typeof recorder>;
export type Decision=Parameters<Recorder["resolve"]>[1];
