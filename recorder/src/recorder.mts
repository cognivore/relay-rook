import {cells,differences,invalid,ok,type Parsed,type Placement,type Position,type Step} from "./board.mts";
import {centre} from "./result.mts";
import {reconcile} from "./reconcile.mts";
import {landed,localNoise,masks} from "./disturbance.mts";
import {engine,score,standard,type Route,type SearchLimits} from "./search.mts";

export type Origin="seen"|"gap"|"disturbed"|"overlap"|"corrected"|"selected";
export type Ply=Readonly<{step:Step;at:number;origin:Origin}>;
type Line=Readonly<{plies:readonly Ply[];penalty:number}>;
type Stage="waiting"|"ready"|"moving"|"disturbed"|"unmatched"|"limit"|"takeback"|"reconnect"|"signal";
export type View=Readonly<{
  start:Position;board:Placement|null;at:number;version:number;stage:Stage;
  lines:readonly Line[];common:number;confirmed:number;pendingCastle:boolean;note:string;
  reviewFrom:number|null;uncertainFrom:number|null;candidates:readonly string[];restore:number;frames:number;changes:number;gaps:number;revisions:number;
}>;
type Command=Readonly<{action:"choose";index:number}|{action:"takeback"|"confirm"|"bridge"}|
  {action:"amend";from:number;moves:string}>;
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
  return view.lines.length===1&&view.stage==="ready"&&view.reviewFrom===null&&!view.pendingCastle;
}
function startView(start:Position):View{
  return Object.freeze({start,board:null,at:0,version:0,stage:"waiting",lines:frozen([line([])]),common:0,confirmed:0,
    reviewFrom:null,uncertainFrom:null,pendingCastle:false,note:"Set up the starting position to begin.",candidates:frozen<string>([]),
    restore:0,frames:0,changes:0,gaps:0,revisions:0});
}
const defaults=standard;
const maximumPlies=1024;
export function recorder(start:Position,policy:SearchLimits=defaults){
  return track(start,policy,true);
}
type Raw=Readonly<{frame:Placement;at:number;prefix:number}>;
function track(start:Position,policy:SearchLimits,allowReplay:boolean){
  const limits=Object.freeze({...policy});
  if(![limits.nodes,limits.plies,limits.branches].every(Number.isSafeInteger)||limits.plies<1||limits.plies>5||
    limits.nodes<1||limits.nodes>2048||limits.branches<1||limits.branches>64)
    throw new RangeError("Search needs 1–5 plies, 1–2048 origin expansions and 1–64 histories. Choose bounded settings before recording.");
  const solver=engine();
  let recent:readonly Raw[]=frozen([]);
  let state=startView(start),evidence:readonly Placement[]=frozen([]),protectedCount=0;
  const end=(x:Line)=>x.plies.at(-1)?.step.after??start;
  function set(change:Partial<View>,invalidate=true){
    const next={...state,...change,version:state.version+Number(invalidate)};
    state=Object.freeze({...next,confirmed:Math.min(next.confirmed,next.reviewFrom??Infinity,next.uncertainFrom??Infinity)});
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
    return set({stage:"ready",uncertainFrom:null,lines:frozen([...lines]),at,common,confirmed:Math.min(common,Math.max(0,length-1)),pendingCastle,
      note,restore:0,candidates:frozen([]),gaps:state.gaps+Number(origin==="gap"),revisions:state.revisions+Number(origin==="corrected")});
  }
  function replayCorrection(frame:Placement,at:number):View|null{
    if(!allowReplay||state.lines.length!==1||recent.length<2)return null;
    const plies=state.lines[0]!.plies;
    // A displaced man can itself resemble a legal move. Rewind only if its complete footprint
    // was restored and none of the other recorded moves needs either of those squares.
    let tries=0;
    for(let i=plies.length-1;i>=Math.max(0,protectedCount,plies.length-6);i--){
      const falseMove=plies[i]!,m=falseMove.step;
      if(m.capture||m.castle||m.promotion||!m.changed.every(k=>frame[k]===m.before.board[k]))continue;
      const later=plies.slice(i+1);
      if(later.some(t=>t.step.changed.some(c=>m.changed.includes(c))))continue;
      const begin=recent.findIndex(v=>v.at===falseMove.at&&v.prefix===i&&v.frame[m.to]===m.after.board[m.to]);
      if(begin<0||recent.length-begin>28)continue;
      if(++tries>2)break;
      const redo=track(m.before,{...limits,nodes:Math.min(96,limits.nodes)},false);
      redo.observe(m.before.board,0);
      let fits=true;
      for(const v of recent.slice(begin)){
        const changed=v.frame.split("");
        for(const k of m.changed){
          if(v.frame[k]!==m.before.board[k]&&v.frame[k]!==m.after.board[k]){fits=false;break}
          changed[k]=m.before.board[k]!;
        }
        if(!fits)break;
        const obs=cells(changed.join(""));
        if(obs.kind==="invalid"||redo.observe(obs.value,v.at).kind!=="ok"){fits=false;break}
      }
      const revised=redo.view();
      if(!fits||revised.stage!=="ready"||current(revised).board!==frame)continue;
      const prefix=plies.slice(0,i),paths:Line[]=[];
      for(const x of revised.lines){
        const kept=x.plies.map(v=>v.step.uci);
        if(!x.plies.length||!later.every(v=>{
          const at=kept.indexOf(v.step.uci);if(at<0)return false;
          kept.splice(at,1);return true;
        }))continue;
        paths.push(line([...prefix,...x.plies.map(t=>Object.freeze({...t,origin:"corrected" as const}))],x.penalty));
      }
      if(!paths.length)continue;
      if(state.reviewFrom!==null&&i<=state.reviewFrom)set({reviewFrom:null},false);
      seen(paths,at,"corrected");
      return set({note:"The "+m.san+" reading was restored. Replayed the unaffected moves. Check the revised score."});
    }
    return null;
  }
  function attempt(frame:Placement,at:number,previous:Placement|null){
    const active=state.lines;
    const anchor=current(state);
    const hold=(stage:Stage,note:string,candidates:readonly string[]=[],restore=0)=>{
      if(evidence.at(-1)!==frame)evidence=frozen([...evidence.slice(-15),frame]);
      return set({stage,note,restore,candidates:frozen([...new Set(candidates)].slice(0,16))});
    };
    const gesture=centre(frame);
    if(gesture)return hold("signal","Centre kings suggest "+gesture+". Confirm the result or play on. The cause is unknown.");
    if(frame===anchor.board){
      evidence=frozen([]);
      const unchanged=state.stage==="ready"&&(state.confirmed===Math.min(state.common,state.reviewFrom??Infinity)||state.pendingCastle);
      if(unchanged)return state;
      return set({stage:"ready",uncertainFrom:null,restore:0,candidates:frozen([]),confirmed:state.pendingCastle?state.confirmed:state.common,
        note:state.pendingCastle?"Rook move or castling. Wait for the next action or confirm the rook move.":
          active.length>1?"Several move orders still fit. Resolve them from the evidence.":state.common?"Position matches the score.":"Ready for the first move."});
    }

    function visible(lines:readonly Line[],origin:"disturbed"|"overlap"|"gap"){
      const safe=state.uncertainFrom??state.confirmed;
      const earlier=state.uncertainFrom;
      const matched=seen(lines,at,origin);
      if(matched.stage==="limit")return matched;
      const p=end(lines[0]!);
      const extra=solver.partial(p,frame).map(m=>m.san);
      const broad=origin!=="overlap"||earlier!==null;
      const persists=previous!==null&&differences(p.board,frame).some(i=>previous[i]===frame[i]&&anchor.board[i]!==frame[i]);
      if(broad||persists)set({uncertainFrom:safe,confirmed:Math.min(safe,matched.confirmed)},false);
      return hold(broad||persists?"disturbed":"moving",broad||persists?
        "A move landed while other squares differ. Play can continue. Check the highlighted pieces.":
        "A move landed while another piece was already lifted.",extra);
    }
    // Do not wait for a duplicate packet. A subsequent position can still correct the last move.
    const next=active.flatMap(l=>solver.direct(end(l),frame).map(s=>extend(l,[s],at,"seen")));
    if(next.length)return seen(next,at,"seen");
    const corrected:Line[]=[];
    for(const l of active){
      const last=l.plies.at(-1)?.step;
      if(!last||l.plies.length<=protectedCount)continue;
      for(const replacement of solver.direct(last.before,frame)){
        if(last.changed.every(i=>frame[i]===last.before.board[i])||
           (last.from===replacement.from&&last.to!==replacement.to)||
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
      for(let n=best.plies.length-1;n>=0;n--){
        if(frame===(best.plies[n-1]?.step.after??start).board)
          return hold("takeback","The board matches an earlier position. Confirm a takeback or restore the latest position.",[],best.plies.length-n);
      }
    }

    const repairedHistory=replayCorrection(frame,at);
    if(repairedHistory)return repairedHistory;
    if(!differences(anchor.board,frame).some(i=>frame[i]!=="."))
      return hold("moving","Several pieces are lifted. Waiting for a landing.");
    const overlapping=active.flatMap(l=>solver.overlap(end(l),frame).map(s=>extend(l,[s],at,"overlap")));
    if(overlapping.length&&overlapping.every(l=>end(l).board===end(overlapping[0]!).board)&&overlapping.length<=limits.branches){
      return visible(overlapping,"overlap");
    }
    const likely=active.flatMap(l=>landed(end(l),frame,solver).map(s=>extend(l,[s],at,"disturbed")));
    const sameBoard=(lines:readonly Line[])=>lines.length>0&&lines.length<=limits.branches&&lines.every(l=>end(l).board===end(lines[0]!).board);
    let remaining=limits.nodes;
    const known=new Map<string,ReturnType<typeof solver.gap>>();
    const masked=masks(anchor,frame,previous);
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
      if(depth===2&&remaining>0){
        const revisions:Line[]=[];
        let shortest=Infinity;
        for(const l of active){
          const repair=reconcile(l.plies,frame,protectedCount,solver,{...limits,nodes:remaining,plies:found.length?1:limits.plies});
          remaining-=repair.visited;
          if(repair.limited)return hold("limit","Could not check every repair in time. Continue recording and review the gap.");
          for(const fix of repair.alternatives){
            if(found.length&&fix.distance>1)continue;
            if(fix.extra.length>shortest)continue;
            if(fix.extra.length<shortest){revisions.length=0;shortest=fix.extra.length}
            const changed=fix.after.map((step,j)=>{
              const old=l.plies[fix.index+j]!;
              return Object.freeze({step,at:old.at,origin:j===0?"corrected" as const:old.origin});
            });
            const corrected=line([...l.plies.slice(0,fix.index),...changed],l.penalty+fix.distance);
            const full=extend(corrected,fix.extra,at,fix.extra.length===1?"seen":"gap");
            if(revisions.some(r=>r.plies.every((p,i)=>p.step.uci===full.plies[i]?.step.uci)))continue;
            if(revisions.length>=limits.branches)return hold("limit","Too many revised histories. Preserve the reports and review the score.");
            revisions.push(full);
          }
        }
        if(revisions.length){
          revisions.sort((a,b)=>a.penalty-b.penalty);
          if(found.length){
            if(revisions.length+found.length>limits.branches)return hold("limit","Several legal histories fit. Save the reports for review.");
            return seen([...revisions,...found],at,"corrected");
          }
          const updated=seen(revisions,at,"corrected");
          if(updated.stage==="limit")return updated;
          const change=revisions[0]!.plies.findIndex((p,i)=>p.step.uci!==best.plies[i]?.step.uci);
          const from=best.plies[change]?.step.san,to=revisions[0]!.plies[change]?.step.san;
          return set({gaps:updated.gaps+Number(shortest>1),note:revisions.length===1?
            "Later play changed "+from+" to "+to+". Rechecked the intervening moves.":
            revisions.length+" revised histories still fit. The score stops at their last shared move."});
        }
      }
      if(found.length){
        found.sort((a,b)=>a.penalty-b.penalty);
        const conflicted=found.every(path=>path.plies.slice(-depth).some((p,i,route)=>{
          if(!i)return false;
          const first=route[i-1]!.step;
          return evidence.some(f=>first.changed.every(k=>f[k]===first.before.board[k])&&p.step.changed.every(k=>f[k]===p.step.after.board[k]));
        }));
        if(conflicted){
          const safe=Math.max(protectedCount,state.common-1);
          set({reviewFrom:Math.min(safe,state.reviewFrom??Infinity)},false);
          const result=seen(found,at,"gap");
          if(result.stage==="limit")return result;
          return set({note:"A legal order conflicts with earlier readings. Check for a displaced piece. The confirmed score is held."});
        }
        return seen(found,at,"gap");
      }
      if(depth===2&&likely.length){
        if(sameBoard(likely))return visible(likely,"disturbed");
        return hold("disturbed","More than one landing fits. Correct misplaced pieces or play on.",likely.map(l=>l.plies.at(-1)!.step.san));
      }
      const repaired:Line[]=[];
      for(const fixed of masked){
        for(const l of active){
          const p=end(l),key=p.fen+"|"+depth+"|"+fixed;
          let trial=known.get(key);
          if(!trial){
            trial=solver.gap(p,fixed,depth,{...limits,nodes:remaining});remaining-=trial.visits;
            known.set(key,trial);
          }
          if(trial.limited||repaired.length+trial.routes.length>limits.branches)
            return hold("limit","Too many possible repairs. Keep the score, correct misplaced pieces and continue.");
          for(const route of trial.routes)repaired.push(extend(l,route,at,"gap",score(route,evidence)));
        }
      }
      if(sameBoard(repaired))return visible(repaired.sort((a,b)=>a.penalty-b.penalty),"gap");
      if(repaired.length)return hold("disturbed","Several board repairs would work. Check the displaced pieces.");
      if(depth===2&&localNoise(anchor.board,frame))
        return hold("disturbed","A piece may be misplaced. The previous position is preserved.");
    }
    return hold("unmatched","The board does not yet match a legal continuation. The score is intact. Complete the move or restore the last position.");
  }

  function observe(frame:Placement,at:number):Parsed<View>{
    if(!Number.isFinite(at)||at<state.at||at>86_400_000)
      return invalid("Use a monotonic session clock between 0 and 86,400,000 ms. The previous score is unchanged.");
    const previous=state.board,changed=frame!==previous;
    set({board:frame,at,frames:state.frames+1,changes:state.changes+Number(changed)},false);
    if(state.stage==="waiting"&&frame!==start.board)return ok(state);
    if(state.stage==="reconnect"&&frame!==current(state).board)return ok(changed?set({}):state);
    if(!changed&&state.stage!=="ready"&&state.stage!=="reconnect"&&state.stage!=="waiting")return ok(state);
    if(allowReplay&&changed)recent=frozen([...recent.slice(-47),Object.freeze({frame,at,prefix:state.common})]);
    return ok(attempt(frame,at,previous));
  }
  function interrupt(){
    evidence=frozen([]);
    recent=frozen([]);
    if(state.stage==="waiting")return set({board:null});
    return set({stage:"reconnect",board:null,candidates:frozen([]),restore:0,
      note:"Stream interrupted. Match the last recorded board to resume, or explicitly review a gap."});
  }
  function resolve(version:number,cmd:Command):Parsed<View>{
    if(version!==state.version)return invalid("The board changed before the review. Check the current position and try again.");
    if(cmd.action==="amend"){
      if(!state.board||state.stage==="waiting"||state.stage==="signal"||state.stage==="reconnect")
        return invalid("Resume with an observed playing position before reviewing a line.");
      if(!Number.isInteger(cmd.from)||cmd.from<0||cmd.from>state.common||cmd.moves.length>2048)
        return invalid("Select a shared half-move number and enter at most 2,048 characters of moves.");
      const plies=state.lines[0]!.plies.slice(0,cmd.from);
      const input=cmd.moves.trim();
      const words=input?input.split(/\s+/):[];
      if(words.length>128||plies.length+words.length>maximumPlies)
        return invalid("A repair can cover up to 128 moves by individual players within the 1,024 half-move game limit.");
      for(const [i,word]of words.entries()){
        const pos=plies.at(-1)?.step.after??start;
        const code=word.replace(/0/g,"O");
        const moves=pos.board.split("").flatMap((c,j)=>{
          if(c==="."||(c<"a")!==(pos.turn==="w"))return [];
          return solver.moves(pos,j).filter(m=>m.uci===word||m.san===code||m.san.replace(/[+#]$/,"")===code);
        });
        if(moves.length!==1)
          return invalid("Move "+(i+1)+" in the correction does not identify one legal move. Enter SAN or coordinates without move numbers.");
        plies.push(Object.freeze({step:moves[0]!,at:state.at,origin:"selected"}));
      }
      if((plies.at(-1)?.step.after??start).board!==state.board)
        return invalid("This correction does not reach the reported board. The previous score is intact. Check the starting ply and moves.");
      evidence=frozen([]);recent=frozen([]);protectedCount=plies.length;
      return ok(set({stage:"ready",lines:frozen([line(plies)]),confirmed:plies.length,common:plies.length,candidates:frozen([]),
        pendingCastle:false,uncertainFrom:null,reviewFrom:null,note:"Operator restored the score. The original reports remain in the trace.",restore:0,revisions:state.revisions+1}));
    }
    if(cmd.action==="bridge"&&state.stage==="reconnect"&&state.board)
      return ok(attempt(state.board,state.at,null));
    if(cmd.action==="takeback"&&state.stage==="takeback"&&state.restore>0){
      const remaining=state.lines[0]!.plies.slice(0,-state.restore);
      evidence=frozen([]);protectedCount=remaining.length;
      return ok(set({stage:"ready",lines:frozen([line(remaining)]),confirmed:remaining.length,common:remaining.length,
        pendingCastle:false,uncertainFrom:null,reviewFrom:null,note:"Takeback recorded. Earlier evidence remains in the trace.",restore:0,revisions:state.revisions+1}));
    }
    if(state.stage!=="ready"&&!(cmd.action==="choose"&&state.stage==="signal"))return invalid("A review needs a complete matching board. Restore the current position first.");
    if(cmd.action==="choose"&&state.lines.length>1&&Number.isSafeInteger(cmd.index)&&cmd.index>=0){
      const chosen=state.lines[cmd.index];
      if(chosen){
        const plies=chosen.plies.map((v,i)=>i<state.common?v:Object.freeze({...v,origin:"selected" as const}));
        evidence=frozen([]);protectedCount=plies.length;
        return ok(set({reviewFrom:null,lines:frozen([line(plies)]),common:plies.length,confirmed:plies.length,pendingCastle:false,
          note:"Recorded the manually selected continuation.",revisions:state.revisions+1}));
      }
    }
    if(cmd.action==="confirm"&&state.lines.length===1){
      protectedCount=state.common;
      return ok(set({reviewFrom:null,confirmed:protectedCount,pendingCastle:false,note:"Current score confirmed by the operator."}));
    }
    return invalid("That decision is unavailable for the current position. Keep the score and review the visible choices.");
  }
  return Object.freeze({view:()=>state,observe,resolve,interrupt});
}
export type Recorder=ReturnType<typeof recorder>;
export type Decision=Parameters<Recorder["resolve"]>[1];
