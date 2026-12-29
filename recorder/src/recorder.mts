import {cells,differences,invalid,ok,side,type Parsed,type Placement,type Position,type Step} from "./board.mts";
import {contested,displacement,follow,lifted,type Shadow,type Alternatives} from "./shadow.mts";
import {central,centre} from "./result.mts";
import {invisibleReturn,lagged} from "./retiming.mts";
import {followsCrossing,hidden,pastVictim,recapture,staleSource,transit,unseenTarget} from "./hidden.mts";
import {continuationsAfterBreak,hiddenTurns} from "./recovery.mts";
import {reconcile} from "./reconcile.mts";
import {excursion,joined,returned} from "./deferred.mts";
import {secondTrip,witnessed} from "./witnessed.mts";
import {corner,directCapture,registration,twoSlides} from "./registration.mts";
import {landed,localNoise,masks,passing} from "./disturbance.mts";
import {answeredSlide,crossing,crossingCapture,delayedCapture,frozenOvershoot,handover,lateLanding,missedTarget,passingStop,resumeSlide,sweptCapture,sameRay,thirdJump,trail} from "./drag.mts";
import {engine,score,standard,type Route,type SearchLimits} from "./search.mts";

export type Origin="seen"|"gap"|"disturbed"|"overlap"|"corrected"|"selected"|"restored";
export type Ply=Readonly<{step:Step;at:number;origin:Origin}>;
type Line=Readonly<{plies:readonly Ply[];penalty:number}>;
type Stage="waiting"|"ready"|"moving"|"disturbed"|"unmatched"|"limit"|"takeback"|"reconnect"|"signal";
export type View=Readonly<{
  start:Position;board:Placement|null;at:number;version:number;stage:Stage;
  lines:readonly Line[];possibleEnd:readonly Line[];common:number;confirmed:number;pendingCastle:boolean;note:string;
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
  return Object.freeze({start,board:null,at:0,version:0,stage:"waiting",lines:frozen([line([])]),possibleEnd:frozen<Line>([]),common:0,confirmed:0,
    reviewFrom:null,uncertainFrom:null,pendingCastle:false,note:"Set up the starting position to begin.",candidates:frozen<string>([]),
    restore:0,frames:0,changes:0,gaps:0,revisions:0});
}
function doubleAdvance(m:Step){
  return Math.abs(m.to-m.from)===16&&m.before.board[m.from]?.toLowerCase()==="p";
}
function splitAdvance(route:Route){
  return route.some((m,i)=>m.before.board[m.from]?.toLowerCase()==="p"&&Math.abs(m.to-m.from)===8&&
    route.slice(i+2).some(t=>t.before.turn===m.before.turn&&t.from===m.to&&Math.abs(t.to-t.from)===8));
}
const maximumPlies=1024;
export function recorder(start:Position,policy?:SearchLimits){
  return assemble(start,policy);
}
function assemble(start:Position,policy?:SearchLimits,restore?:Readonly<{view:View;protectedCount:number}>){
  const limits=Object.freeze({...policy??standard});
  // Reserve a fifth ply for a split pawn advance or a witnessed lift and return.
  // An explicit caller budget also caps this alternative.
  const outageDepth=policy?limits.plies:5;
  // On a fresh link a single visible move can also be a two-step slide
  // via many different squares. Allow a second set of histories until
  // the next landing resolves whose turn it is. Respect explicit caps.
  const recoveryBranches=policy?limits.branches:2*limits.branches;
  if(![limits.nodes,limits.plies,limits.branches].every(Number.isSafeInteger)||limits.plies<1||limits.plies>5||
    limits.nodes<1||limits.nodes>2048||limits.branches<1||limits.branches>64)
    throw new RangeError("Search needs 1–5 plies, 1–2048 origin expansions and 1–64 histories. Choose bounded settings before recording.");
  const solver=engine();
  type Rewind=Readonly<{sources:readonly Line[];common:number;removed:number}>;
  let shadows:readonly Alternatives[]=frozen([]),returnTo:Rewind|null=null;
  let beforeLanding:Placement|null=null;
  let lastRepeat=-Infinity,sampling=false,changedAt=-Infinity;
  let state=restore?.view??startView(start),evidence:readonly Placement[]=frozen([]),protectedCount=restore?.protectedCount??0;
  let beforeSignal:Readonly<{view:View;rewind:Rewind|null}>|null=null;
  const sensors=registration(solver);
  const end=(x:Line)=>x.plies.at(-1)?.step.after??start;
  function previousPosition(frame:Placement,active:readonly Line[]):Rewind|null{
    const prefixes=new Map<string,Line>();
    let removed=Infinity;
    for(const candidate of active){
      for(let n=candidate.plies.length-1;n>=0;n--){
        if(frame!==(candidate.plies[n-1]?.step.after??start).board)continue;
        const prefix=candidate.plies.slice(0,n),key=prefix.map(p=>p.step.uci).join(" ");
        if(!prefixes.has(key))prefixes.set(key,line(prefix));
        removed=Math.min(removed,candidate.plies.length-n);
        break;
      }
    }
    if(!prefixes.size)return null;
    const sources=frozen([...prefixes.values()]);
    return Object.freeze({sources,common:commonPrefix(sources),removed});
  }
  const homePawn=(frame:Placement,i:number)=>i>=8&&i<16&&frame[i]==="p"||i>=48&&i<56&&frame[i]==="P";
  // Look back at most four full moves after a break. An increased piece
  // count or a restored home pawn rules out a literal forward line. If all
  // changes are reversible, a rewind can only be an additional possibility.
  function missedRewind(l:Line,frame:Placement,at:number){
    const now=end(l).board;
    const changed=differences(now,frame);
    const home=changed.some(i=>homePawn(frame,i));
    // Even after a break, a single adjacent slip cannot establish
    // a new line from a missed rewind. Exact returns are checked separately.
    if(home&&changed.length===2&&displacement(end(l),frame,l.plies,at))return null;
    const gained=(c:"w"|"b")=>changed.reduce((n,i)=>n+Number(side(frame[i]!)===c)-Number(side(now[i]!)===c),0)>0;
    const forced=home||gained("w")||gained("b");
    const count=l.plies.length;
    let budget=limits.nodes;
    for(let n=count-1;n>=Math.max(protectedCount,count-8);n--){
      const before=l.plies[n]!.step.before;
      if(before.board===frame)return null; // An exact return has its own repetition check.
      const next=solver.direct(before,frame);
      const source=()=>line(l.plies.slice(0,n));
      if(!forced){
        if(count-n>=2&&next.length)
          return Object.freeze({kind:"alternative",lines:frozen(next.map(m=>extend(source(),[m],at,"restored")))});
        continue;
      }
      const diff=differences(before.board,frame);
      const lifted=diff.length<=2&&diff.every(i=>frame[i]===".")&&solver.partial(before,frame).length;
      if(!lifted&&!next.length&&!(home&&solver.overlap(before,frame).length)){
        const pair=solver.gap(before,frame,2,{...limits,nodes:budget});
        if(pair.limited)return "limit" as const;
        budget-=pair.visits;
        if(!pair.routes.length)continue;
      }
      const rewind=Object.freeze({sources:frozen([source()]),common:n,removed:count-n});
      return Object.freeze({kind:"return",rewind});
    }
    return null;
  }
  // A later matching board cannot settle a gap the search did not finish.
  // Retain an owned prefix so a revision before the break shortens the
  // supported score too. Only an accepted human review can release it.
  let unresolved:Line|null=null;
  function preserveGap(view:View,through=view.confirmed){
    const n=Math.min(through,view.common,unresolved?commonPrefix([unresolved,view.lines[0]!]):Infinity);
    unresolved=line(view.lines[0]!.plies.slice(0,n));
  }
  function reviewed(change:Partial<View>){
    unresolved=null;recovery=null;exchange=null;landing=null;
    return set(change);
  }
  function set(change:Partial<View>,invalidate=true){
    const next={...state,...change,version:state.version+Number(invalidate)};
    if(unresolved)next.reviewFrom=Math.min(next.reviewFrom??Infinity,commonPrefix([unresolved,next.lines[0]!]));
    // The first observed landing after a gap can be an adjacent square
    // reached by the same piece. Let the regular correction logic watch
    // for a repair before promoting live moves. A heartbeat is not play.
    let safe=Math.min(contested(shadows,next.lines[0]!.plies,next.at),
      Math.max(protectedCount,sensors.unsettled(next.lines[0]!.plies,next.at)));
    if(recovery)safe=Math.min(safe,commonPrefix([next.lines[0]!,...recovery.lines]));
    if(landing){
      const moves=next.lines[0]!;
      if(next.stage==="ready"&&moves.plies.length>=landing.until)landing=null;
      else safe=Math.min(safe,commonPrefix([landing.prefix,moves]));
    }
    state=Object.freeze({...next,confirmed:Math.min(next.confirmed,next.common-next.restore,next.reviewFrom??Infinity,next.uncertainFrom??Infinity,safe)});
    return state;
  }
  function seen(lines:readonly Line[],at:number,origin:Origin){
    const earliest=limits.plies>=3?Math.max(protectedCount,state.uncertainFrom??Infinity):Infinity;
    const maySplit=origin==="gap"&&outageDepth>=5;
    if(state.stage!=="reconnect"&&(earliest!==Infinity||maySplit)){
      const variants:Line[]=[];
      let budget=limits.nodes;
      for(const l of lines){
        const a=l.plies.at(-4);
        const split=!!a&&maySplit&&l.plies.length-4>=protectedCount&&end(l).board===state.board&&doubleAdvance(a.step)&&
          (a.origin==="disturbed"||evidence.length>0&&a.at===at);
        if(!split&&earliest===Infinity)continue;
        const orders=sensors.orders(l.plies,at,earliest,split,budget);
        budget-=orders.visits;
        if(orders.limited){preserveGap(state);break}
        for(const {from,steps} of orders.alternatives){
          const updated=extend(line(l.plies.slice(0,from),l.penalty),steps,at,"gap");
          if([...lines,...variants].some(q=>q.plies.length===updated.plies.length&&commonPrefix([q,updated])===q.plies.length))continue;
          if(lines.length+variants.length>=limits.branches){preserveGap(state);break}
          variants.push(updated);
        }
      }
      if(variants.length)lines=frozen([...lines,...variants]);
    }
    const first=lines[0]!,length=first.plies.length;
    if(lines.some(l=>l.plies.length>maximumPlies))return set({stage:"limit",note:"The 1,024 half-move score is full. Export and start another segment from the last agreed FEN."});
    returnTo=null;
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
    // A simultaneous inferred pair can hide an extra turn. Keep this interval
    // provisional until the position settles or another move arrives.
    const endOfEvidence=length-(origin==="gap"&&first.plies.at(-2)?.at===at?2:1);
    return set({stage:"ready",uncertainFrom:null,possibleEnd:frozen<Line>([]),lines:frozen([...lines]),at,common,confirmed:Math.min(common,Math.max(0,endOfEvidence)),pendingCastle,
      note,restore:0,candidates:frozen([]),gaps:state.gaps+Number(origin==="gap"),revisions:state.revisions+Number(origin==="corrected")});
  }
  // Different histories often converge on the same FEN. Search it once.
  // null denotes an exhausted budget, never evidence against a history.
  function inferred(sources:readonly Line[],frame:Placement,at:number,depth:2|3=2):readonly Line[]|null{
    const result:Line[]=[];
    const searched=new Map<string,readonly Route[]>();
    let remaining=limits.nodes;
    for(const l of sources){
      const p=end(l);
      let paths=searched.get(p.fen);
      if(!paths){
        const pair=solver.gap(p,frame,depth,{...limits,nodes:remaining});
        if(pair.limited)return null;
        remaining-=pair.visits;
        paths=pair.routes;
        searched.set(p.fen,paths);
      }
      if(result.length+paths.length>limits.branches||paths.length&&l.plies.length+depth>maximumPlies)return null;
      for(const path of paths)result.push(extend(l,path,at,"gap"));
    }
    return frozen(result);
  }
  function attempt(frame:Placement,at:number,previous:Placement|null,priorAt=at){
    const active=state.lines;
    const anchor=current(state);
    const reconnecting=state.stage==="reconnect";
    const hold=(stage:Stage,note:string,candidates:readonly string[]=[],restore=0)=>{
      if(reconnecting&&stage==="limit")preserveGap(state);
      if(evidence.at(-1)!==frame)evidence=frozen([...evidence.slice(-15),frame]);
      return set({stage,note,restore,candidates:frozen([...new Set(candidates)].slice(0,16))});
    };
    // Two adjacent observations can each span a missing reply. Recheck the first
    // interval independently, preserving hidden rights and the side to move.
    function across(mid:Placement,sources:readonly Line[],includeOriginal=false):View|null{
      const results:Line[]=[];
      let capacity=limits.nodes;
      for(const l of sources){
        const first=solver.gap(end(l),mid,2,{...limits,nodes:capacity});
        if(first.limited)return hold("limit","Too many explanations for the preceding report. Keep the trace.");
        capacity-=first.visits;
        for(const path of first.routes){
          const hidden=extend(l,path,priorAt,"gap");
          const matches=solver.direct(end(hidden),frame);
          if(matches.length){
            for(const m of matches)results.push(extend(hidden,[m],at,"seen"));
          }else{
            const more=solver.gap(end(hidden),frame,2,{...limits,nodes:capacity});
            if(more.limited)return hold("limit","Could not check all continuations after a missed move.");
            capacity-=more.visits;
            for(const route of more.routes)results.push(extend(hidden,route,at,"gap"));
          }
          if(results.length>limits.branches)return hold("limit","Too many move orders. The last score is intact.");
        }
      }
      if(!results.length)return null;
      if(includeOriginal){
        if(results.length+sources.length>limits.branches)return hold("limit","Several repetitions fit these readings. Keep the trace.");
        results.push(...sources);
      }
      return seen(results,at,"gap");
    }
    const gesture=centre(frame);
    if(gesture)return hold("signal","Centre kings suggest "+gesture+". Hold to sign or play on.",[],returnTo===null?0:Math.max(0,state.common-returnTo.common));
    if(frame===anchor.board&&returnTo&&previous&&state.possibleEnd.length){
      // A lift or a duplicate can intervene between two visits. Replay
      // from the actual earlier position, not the partial last sample.
      const repeats:Line[]=[];
      for(const l of state.possibleEnd){
        for(const m of solver.direct(end(l),frame))repeats.push(extend(l,[m],at,"seen"));
      }
      if(!repeats.length&&limits.plies>=2){
        const pair=inferred(state.possibleEnd,frame,at);
        if(!pair)return hold("limit","Too many moves fit the return. Keep the recording for review.");
        repeats.push(...pair);
      }
      if(repeats.length){
        if(repeats.length+active.length>limits.branches)
          return hold("limit","Too many possible repetitions. Keep the recording for review.");
        return seen([...repeats,...active],at,"gap");
      }
    }
    if(frame===anchor.board&&state.stage==="takeback"&&previous&&state.possibleEnd.length){
      // A–B–A may be a stray report of B or two consecutive missing pairs.
      // A later arrival cannot be appended to just one of these histories.
      const repeat=across(previous,active,true);
      if(repeat)return repeat;
    }
    if(frame===anchor.board){
      returnTo=null;
      evidence=frozen([]);
      if(state.possibleEnd.length)set({possibleEnd:frozen<Line>([])},false);
      const unchanged=state.stage==="ready"&&(state.confirmed===Math.min(state.common,state.reviewFrom??Infinity,contested(shadows,active[0]!.plies,at))||state.pendingCastle);
      if(unchanged)return state;
      const tail=active[0]!.plies.at(-1);
      const sliding=active.length===1&&tail&&beforeLanding&&crossing(tail,beforeLanding,at,solver,sampling);
      if(state.stage==="ready"&&sliding)return state;
      return set({stage:"ready",uncertainFrom:null,restore:0,candidates:frozen([]),confirmed:state.pendingCastle||sliding?state.confirmed:state.common,
        note:state.pendingCastle?"Rook move or castling. Wait for the next action or confirm the rook move.":
          active.length>1?"Several move orders still fit. Resolve them from the evidence.":state.common?"Position matches the score.":"Ready for the first move."});
    }

    function lateAlternatives(lines:readonly Line[]){
      const alternatives:Line[]=[];
      const unsettled=state.stage==="disturbed"||state.stage==="moving"&&state.uncertainFrom!==null;
      if(!previous||returnTo||!unsettled)return frozen(alternatives);
      for(const l of lines){
        const first=l.plies.at(-3),reply=l.plies.at(-2),now=l.plies.at(-1)?.step;
        if(!first||!reply||!now||previous[now.from]!=="."||l.plies.length-3<protectedCount)continue;
        const fix=lateLanding(first,reply,now,solver);
        if(!fix)continue;
        const revised=extend(line(l.plies.slice(0,-3),l.penalty),[fix[0]],first.at,"corrected");
        alternatives.push(extend(revised,[fix[1]],reply.at,"seen"));
      }
      return frozen(alternatives);
    }
    function visible(lines:readonly Line[],origin:"disturbed"|"overlap"|"gap"){
      const safe=state.uncertainFrom??state.confirmed;
      const earlier=state.uncertainFrom;
      const alternatives=lateAlternatives(lines);
      if(alternatives.length+lines.length>limits.branches)return hold("limit","Several landings fit the disputed position. Preserve the reports.");
      if(alternatives.length)lines=frozen([...alternatives,...lines]);
      const matched=seen(lines,at,origin);
      if(matched.stage==="limit")return matched;
      const p=end(lines[0]!);
      const extra=solver.partial(p,frame).map(m=>m.san);
      const broad=origin!=="overlap"||earlier!==null;
      const prior=lines[0]!.plies.at(-2);
      const sliding=prior?.origin==="corrected"&&frame[prior.step.to]==="."&&crossing(prior,frame,at,solver);
      const persists=previous!==null&&differences(p.board,frame).some(i=>previous[i]===frame[i]&&anchor.board[i]!==frame[i]);
      if(broad||persists||sliding)set({uncertainFrom:safe,confirmed:Math.min(safe,matched.confirmed)},false);
      return hold(broad||persists?"disturbed":"moving",broad||persists?
        "A move landed while other squares differ. Play can continue. Check the highlighted pieces.":
        "A move landed while another piece was already lifted.",extra);
    }
    // Do not wait for a duplicate packet. A subsequent position can still correct the last move.
    const next=active.flatMap(l=>solver.direct(end(l),frame).map(s=>extend(l,[s],at,"seen")));
    if(next.length){
      // When the original slide and a second turn both fit, a single
      // step beyond the captured piece can still be part of that slide.
      // Preserve the longer line for a reply and the shorter for a return.
      if(active.length>1&&!reconnecting&&!returnTo&&!state.possibleEnd.length&&
        next.length<=limits.branches&&active.some(l=>{
          const tail=l.plies.at(-1),m=tail?.step;
          if(!tail||!m?.capture||at-tail.at>1000||!"rbq".includes(m.after.board[m.to]!.toLowerCase()))return false;
          return next.some(n=>{
            const s=n.plies.at(-1)!.step;
            return !s.capture&&s.from===m.to&&n.plies.length>l.plies.length+1&&
              s.to%8-s.from%8===Math.sign(m.to%8-m.from%8)&&(s.to>>3)-(s.from>>3)===Math.sign((m.to>>3)-(m.from>>3));
          });
        })){
        set({possibleEnd:frozen(next)},false);
        return hold("moving","The piece may have passed its capture square. Waiting for the return or a reply.");
      }
      // An ordinary capture on a crossing square and en passant after an
      // unseen double push can produce exactly the same report.
      if(!returnTo&&!reconnecting&&active.length===1&&next.length===1){
        const l=active[0]!,prior=l.plies.at(-1),take=next[0]!.plies.at(-1)!.step;
        // A crossing can occupy the same number of scans as the
        // vacancy before en passant. Duplicates keep the first vacancy.
        const vanished=prior&&previous&&changedAt>=prior.at&&changedAt-prior.at<=at-changedAt&&
          previous[prior.step.to]==="."&&differences(prior.step.after.board,previous).length===1;
        if(prior&&l.plies.length>protectedCount&&take.capture&&take.to===prior.step.to&&
            Math.abs(prior.step.to-prior.step.from)===8&&homePawn(prior.step.before.board,prior.step.from)){
          // Seeing the long landing before both sensors clear is stronger
          // evidence for en passant. A real short move plus a nudge still fits.
          const beyond=2*prior.step.to-prior.step.from;
          const crossed=prior.step.before.board[beyond]==="."&&
            evidence.some(b=>b[beyond]===prior.step.after.board[prior.step.to]);
          const swapped=previous&&at-prior.at<750&&previous[take.to]===frame[take.to]&&
            sensors.briefStop(take.to,prior.at)&&
            previous[take.from]===take.before.board[take.from];
          const brief=(prior.at===priorAt&&at-prior.at<750||vanished&&changedAt-prior.at<750||swapped)&&prior.origin!=="corrected"&&
            l.plies.length>state.confirmed;
          const push=solver.moves(prior.step.before,prior.step.from).find(doubleAdvance);
          const ep=push&&solver.direct(push.after,frame).find(m=>m.uci===take.uci);
          if((crossed||brief)&&push&&ep){
            if(limits.branches<2)return hold("limit","A pawn capture and en passant both fit. Keep the earlier score.");
            const revised=extend(line(l.plies.slice(0,-1),l.penalty),[push],prior.at,"corrected");
            const enPassant=extend(revised,[ep],at,"seen");
            return seen(frozen(crossed?[enPassant,next[0]!]:[next[0]!,enPassant]),at,"corrected");
          }
        }
      }
      const alternatives=lateAlternatives(next);
      if(alternatives.length+next.length>limits.branches)return hold("limit","Too many possible landings during the reply. Keep the original readings.");
      if(alternatives.length)return seen(frozen([...alternatives,...next]),at,"corrected");
    }
    const competing=next.length>0&&active.some(l=>end(l).turn!==anchor.turn);
    if(competing&&!reconnecting&&!returnTo&&next.every(l=>{
      const m=l.plies.at(-1)!.step;
      return !m.capture&&m.before.board[m.from]!.toLowerCase()==="p"&&Math.abs(m.to-m.from)===8&&
        active.some(other=>{
          const prev=other.plies.at(-1)?.step;
          return other.plies.length+2===l.plies.length&&prev?.to===m.from&&
            (prev.from===2*m.from-m.to&&!homePawn(prev.before.board,prev.from)||doubleAdvance(prev));
        });
    })){
      // If a reply lands before the tag returns, the pawn may really
      // have advanced a second time. Keep that turn through the lift.
      if(next.length>limits.branches)return hold("limit","Too many advances fit the lift. Keep the original reports.");
      set({possibleEnd:frozen(next)},false);
      return hold("moving","A pawn could be passing the final square of the previous turn.");
    }
    if(!reconnecting&&next.length&&!competing&&(!returnTo||!state.possibleEnd.length))return seen(next,at,"seen");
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
    // When two opposing slides overlap, one more sensor update can be
    // either a fresh move or the end of the same slide. Keep both legal
    // histories until the next reply distinguishes their turns.
    if(!reconnecting&&!returnTo&&competing&&corrected.length){
      const shorter=corrected.filter(l=>{
        const m=l.plies.at(-1)!.step;
        return next.some(other=>{
          const reply=other.plies.at(-1)!.step;
          return m.to===reply.to&&m.before.turn===reply.before.turn&&m.from!==reply.from&&
            m.after.board[m.to]===reply.after.board[reply.to]&&"brqp".includes(m.after.board[m.to]!.toLowerCase());
        });
      });
      if(shorter.length+next.length>limits.branches)return hold("limit","Several slide orders fit the same landing. Keep the trace for review.");
      if(shorter.length)return seen([...shorter,...next],at,"corrected");
    }
    // After a radio break a slide, correction or rewind may instead
    // represent a perfectly literal continuation of three half-moves.
    // Try it before rewriting any earlier observations.
    if(reconnecting&&!returnTo&&!state.pendingCastle&&limits.plies>=3&&
       differences(anchor.board,frame).some(i=>frame[i]!==".")){
      const triples=inferred(active,frame,at,3);
      if(!triples)return hold("limit","The radio gap has too many legal continuations. Preserve the original reports.");
      if(triples.length){
        const pairs=inferred(active,frame,at);
        const rewind=previousPosition(frame,active);
        const resumed=!rewind&&active.length===1?missedRewind(active[0]!,frame,at):null;
        const other=rewind&&rewind.common>=protectedCount?rewind.sources:
          resumed&&resumed!=="limit"&&resumed.kind==="alternative"?resumed.lines:[];
        const all=[...next,...pairs??[],...triples,...corrected,...other];
        if(!pairs||all.length>limits.branches)
          return hold("limit","Too many ways to resume after the radio gap. Preserve the recording.");
        return seen(all,at,"gap");
      }
    }
    if(next.length&&(!returnTo||!state.possibleEnd.length))return seen(next,at,"seen");
    if(returnTo&&state.possibleEnd.length){
      // A repeated placement may have a different turn or different rights.
      // Carry the forward line through the next landing before using a
      // correction, rewind or lift to explain it.
      const forward=state.possibleEnd;
      const sources=returnTo.sources;
      const arrivals=forward.flatMap(l=>solver.direct(end(l),frame).map(m=>extend(l,[m],at,"seen")));
      const pairs=inferred(forward.filter(l=>!solver.direct(end(l),frame).length),frame,at);
      if(!pairs)return hold("limit","The possible repetition needs more search. Keep the original readings.");
      const repeat=[...arrivals,...pairs];
      const fresh=sources.flatMap(l=>solver.direct(end(l),frame).map(m=>extend(l,[m],at,"restored")));
      if(repeat.length){
        const others=next.length?next:corrected.length?corrected:fresh;
        if(repeat.length+others.length>limits.branches)
          return hold("limit","Too many possible move orders after a repetition. Keep the original readings.");
        if(others===fresh&&fresh.length)protectedCount=Math.min(protectedCount,returnTo.common);
        return seen([...repeat,...others],at,"gap");
      }
      const overlap=forward.flatMap(l=>solver.overlap(end(l),frame).map(m=>extend(l,[m],at,"overlap")));
      if(!next.length&&!fresh.length&&!corrected.length&&sameBoard(overlap)){
        const alternate=sources.flatMap(l=>solver.overlap(end(l),frame).map(m=>extend(l,[m],at,"restored")));
        if(!alternate.length||sameBoard([...overlap,...alternate]))return visible([...overlap,...alternate],"overlap");
      }
      if(!next.length&&!fresh.length&&!corrected.length){
        const returned=end(forward[0]!).board;
        const delta=differences(returned,frame);
        if(delta.length<=2&&delta.every(i=>frame[i]==="."))
          return hold("moving","A piece is lifted after a possible repetition. Waiting for the landing.",[],Math.max(0,state.common-returnTo.common));
        if(previous&&previous!==returned){
          const witnessed=[...forward,...sources].flatMap(l=>landed(end(l),frame,solver)
            .filter(m=>previous[m.to]!==frame[m.to]&&differences(m.after.board,frame).every(i=>previous[i]===frame[i]))
            .map(m=>extend(l,[m],at,"disturbed")));
          if(sameBoard(witnessed))return visible(witnessed,"disturbed");
        }
        if(previous===returned&&displacement(end(forward[0]!),frame,forward[0]!.plies,at))
          return hold("disturbed","A piece shifted after a possible repetition. Waiting for another move.",[],Math.max(0,state.common-returnTo.common));
      }
    }
    if(next.length)return seen(next,at,"seen");
    // A delayed rook-only packet cannot move a castled king back two
    // squares. Leave the castle in place while waiting for fresh evidence.
    if(active.every(l=>{
      const last=l.plies.at(-1)?.step;
      return last?.castle&&frame!==last.before.board&&solver.partial(last.before,frame).some(s=>s.uci===last.uci);
    }))return hold("moving","A partial castling report arrived after the king landed. Waiting for the next position.");
    if(state.pendingCastle&&!corrected.length){
      const finished:Line[]=[];
      // Both kings can be in flight at once. A fully observed castle and
      // the reply's lift still explain one rook-first move.
      for(const l of active){
        const last=l.plies.at(-1);
        if(!last||l.plies.length<=protectedCount)continue;
        for(const castle of solver.overlap(last.step.before,frame).filter(m=>m.castle)){
          const revised=extend(line(l.plies.slice(0,-1),l.penalty),[castle],last.at,"corrected");
          finished.push(revised);
        }
        for(const castle of solver.partial(last.step.before,last.step.after.board).filter(m=>m.castle)){
          for(const reply of solver.direct(castle.after,frame)){
            const revised=extend(line(l.plies.slice(0,-1),l.penalty),[castle],last.at,"corrected");
            finished.push(extend(revised,[reply],at,"seen"));
          }
        }
      }
      if(finished.length>limits.branches)return hold("limit","Too many castling orders fit. Keep the original readings.");
      if(sameBoard(finished)&&end(finished[0]!).board!==frame)return visible(finished,"overlap");
      if(finished.length)return seen(finished,at,"corrected");
    }
    if(returnTo===null&&state.possibleEnd.length){
      // The physical board after a same-tag recapture can be indistinguishable
      // from two lifts. A third lift is not evidence against the captures.
      const shared=end(state.possibleEnd[0]!).board;
      const continuations=state.possibleEnd.flatMap(l=>solver.direct(end(l),frame).map(m=>extend(l,[m],at,"seen")));
      const landedLift=active.flatMap(l=>solver.overlap(end(l),shared).flatMap(m=>solver.direct(m.after,frame)
        .map(reply=>extend(extend(l,[m],state.possibleEnd[0]!.plies.at(-1)!.at,"overlap"),[reply],at,"seen"))));
      if(continuations.length+landedLift.length>limits.branches)
        return hold("limit","Too many possible exchanges and landings. Keep the original readings.");
      if(continuations.length||landedLift.length)return seen([...landedLift,...continuations],at,"gap");
      // Once the slider reaches the lifted victim, a complete witnessed
      // capture takes priority over speculation about an unseen reply.
      if(previous&&state.uncertainFrom!==null&&corrected.length&&corrected.every(l=>{
        const take=l.plies.at(-1)!.step;
        return take.capture&&previous[take.to]==="."&&active.some(a=>a.plies.at(-1)?.step.from===take.from);
      }))return seen(corrected,at,"corrected");
      const extra=differences(shared,frame);
      // A knight can register both its corner and its destination
      // before its starting square clears during the exchange.
      const a=extra[0]!,b=extra[1]!;
      const knight=extra.length===2&&shared[a]==="."&&shared[b]==="."&&frame[a]===frame[b]&&
        frame[a]!.toLowerCase()==="n"&&Math.max(Math.abs(a%8-b%8),Math.abs((a>>3)-(b>>3)))===1&&
        state.possibleEnd.some(l=>end(l).turn===side(frame[a]!));
      if(knight||trail(shared,frame,extra))
        return hold("moving","Multiple sensors report the same piece after a possible exchange.");
      // The capturing piece may pass its destination and come back before
      // the next capture starts. Keep the existing line through both slides.
      if(state.possibleEnd.some(l=>{
        const take=l.plies.at(-1)?.step;
        return crossingCapture(end(l),frame,solver)||take?.capture&&
          crossingCapture(take.before,frame,solver,take.from)?.to===take.to;
      }))return hold("moving","A capture is still crossing the board. Waiting for the final square.");
      if(extra.length<=2&&extra.every(i=>frame[i]===".")||state.possibleEnd.some(l=>solver.partial(end(l),frame).length))
        return hold("moving","A piece is lifted after a possible recapture. Waiting for the landing.");
      if(extra.some(i=>frame[i]!==".")){
        const pairs=inferred(state.possibleEnd,frame,at);
        if(!pairs)return hold("limit","Too many ways to continue the exchange. Keep the original readings.");
        if(pairs.length)return seen(pairs,at,"gap");
      }
      // A second handover may arrive before the first one settles. Follow
      // the lifted piece in the earlier report as well as the recapture.
      const overlap=state.possibleEnd.flatMap(l=>solver.overlap(end(l),frame).map(m=>extend(l,[m],at,"overlap")));
      const liftedAt=state.possibleEnd[0]!.plies.at(-1)!.at;
      for(const l of active)for(const m of solver.overlap(end(l),shared)){
        for(const reply of solver.overlap(m.after,frame)){
          if(shared[reply.from]!==".")continue;
          overlap.push(extend(extend(l,[m],liftedAt,"overlap"),[reply],at,"overlap"));
          if(overlap.length>limits.branches)return hold("limit","Too many continued exchanges and lifts. Keep the original reports.");
        }
      }
      if(sameBoard(overlap))return visible(overlap,"overlap");
      if(previous&&previous!==shared){
        const onTop=state.possibleEnd.flatMap(l=>landed(end(l),frame,solver)
          .filter(m=>previous[m.to]!==frame[m.to]&&differences(m.after.board,frame).every(i=>previous[i]===frame[i]))
          .map(m=>extend(l,[m],at,"disturbed")));
        if(sameBoard(onTop))return visible(onTop,"disturbed");
      }
      if(!previous||!differences(previous,frame).every(i=>previous[i]?.toLowerCase()==="k"||frame[i]?.toLowerCase()==="k"))
        set({possibleEnd:frozen<Line>([])},false);
    }
    // A home pawn alone can be a one-square knock. Look for a missed
    // rewind only if a second piece changed with its return. Continued
    // play beside the same displaced pawn is not new rewind evidence.
    const delta=differences(anchor.board,frame);
    const homeRestored=delta.some(i=>homePawn(frame,i));
    // A home pawn can register before the older tag on its destination
    // clears. The later release supplies new evidence for the takeback.
    const lateRelease=homeRestored&&previous&&active[0]!.plies.slice(-8).some(({step:m})=>
      frame[m.from]===m.before.board[m.from]&&previous[m.from]===frame[m.from]&&
      previous[m.to]===m.after.board[m.to]&&frame[m.to]===m.before.board[m.to]);
    const returning=delta.length>2&&(lateRelease||delta.some(i=>homePawn(frame,i)&&previous?.[i]!==frame[i]));
    // A restored home pawn can resolve several competing histories, but
    // only a partial or complete legal reply from their common prefix
    // can resume play here.
    if(!returnTo&&homeRestored&&delta.length>2){
      const l=active[0]!;
      for(let n=state.common-1;n>=Math.max(protectedCount,state.common-8);n--){
        const {before,from}=l.plies[n]!.step;
        if(!homePawn(before.board,from)||frame[from]!==before.board[from])continue;
        if(!solver.direct(before,frame).length&&!solver.partial(before,frame).length)continue;
        returnTo=Object.freeze({sources:frozen([line(l.plies.slice(0,n))]),common:n,removed:l.plies.length-n});
        break;
      }
    }
    const resumed=(reconnecting||returning)&&returnTo===null&&active.length===1&&!corrected.length?
      missedRewind(active[0]!,frame,at):null;
    if(resumed==="limit")return hold("limit","Too many ways to resume after a rollback. Keep the original readings.");
    if(resumed?.kind==="return")returnTo=resumed.rewind;
    if(returnTo!==null){
      const {sources,removed,common}=returnTo;
      const prior=active[0]!.plies;
      const fresh=sources.flatMap(l=>solver.direct(end(l),frame)
        .filter(m=>active.length>1||state.possibleEnd.length||m.uci!==prior[common]?.step.uci)
        .map(m=>extend(l,[m],at,"restored")));
      if(!fresh.length&&!corrected.length&&!state.possibleEnd.length&&limits.plies>=2&&
          (reconnecting||homeRestored&&state.restore>0)){
        const pairs=inferred(sources,frame,at);
        if(!pairs)return hold("limit","The missing reply after a takeback has too many possible orders. Keep the trace.");
        for(const pair of pairs){
          if(!active.some(l=>pair.plies.every((p,i)=>p.step.uci===l.plies[i]?.step.uci)))fresh.push(pair);
        }
      }
      if(fresh.length){
        protectedCount=Math.min(protectedCount,common);
        // A knock may reproduce a previous position, or happen just
        // after returning to it. Keep both the new shift and a shift
        // that has already followed the latest landing.
        const restored=end(sources[0]!).board;
        shadows=frozen(shadows.filter(group=>group.some(s=>s.landed||s.position.board===restored)));
        returnTo=null;
        set({reviewFrom:null},false);
        const changed=seen(fresh,at,fresh[0]!.plies.at(-1)!.origin);
        if(changed.stage==="limit")return changed;
        const note=fresh.length>1?"Play resumed from the restored position. Earlier move orders are still open.":
          "Play resumed with "+fresh[0]!.plies.at(-1)!.step.san+" from a restored position. Kept "+removed+" abandoned plies in the trace.";
        return set({revisions:changed.revisions+1,note});
      }
      if(homeRestored&&sources.some(l=>solver.overlap(end(l),frame).length))
        return hold("moving","The players resumed before the next piece landed. Checking both moves.",[],Math.max(0,state.common-common));
      if(sources.some(l=>solver.partial(end(l),frame).length))
        return hold("moving","Play may resume from the restored position. Wait for the landing.",[],Math.max(0,state.common-common));
    }
    if(corrected.length&&(active.length>1||active[0]!.plies.at(-1)?.origin!=="gap"))
      return seen(corrected,at,"corrected");
    const plies=active[0]!.plies,first=plies.at(-2),last=plies.at(-1);
    // The first step of a detour may have looked like a legal move. Keep
    // its original square available until the sliding tag lands.
    if(last&&previous&&!returnTo&&plies.length>protectedCount&&
        (last.origin==="seen"||last.origin==="corrected"||last.origin==="disturbed")&&!last.step.capture&&
        frame[last.step.to]==="."&&"rbqp".includes(last.step.before.board[last.step.from]!.toLowerCase())&&
        passing(last.step.before,frame,solver,previous).some(m=>m.from===last.step.from)){
      set({uncertainFrom:Math.min(state.uncertainFrom??Infinity,plies.length-1)},false);
      return hold("moving","A neighbouring sensor may be reading the moving piece. Waiting for its landing.");
    }
    // A two-square pawn advance in a gap may have taken two turns. If the next
    // landing needs the other player to move, retry the gap at the opposite parity
    // before inventing a three-ply return trip in the new interval.
    const pair=first?.origin==="gap"&&last?.origin==="gap"&&first.at===last.at&&plies.length-2>=protectedCount&&
      (plies.at(-3)?.origin!=="gap"||plies.at(-3)?.at!==last.at);
    if(limits.plies>=3&&active.length===1&&previous&&returnTo===null){
      const held=state.stage==="disturbed"&&previous!==anchor.board&&
        differences(anchor.board,previous).every(i=>side(anchor.board[i]!)!==anchor.turn&&side(previous[i]!)!==anchor.turn);
      const overshoot=pair&&delta.length===2&&last.step.before.board[last.step.from]!.toLowerCase()==="p"&&
        frame[last.step.to]==="."&&!last.step.capture&&
        (doubleAdvance(last.step)||!homePawn(last.step.before.board,last.step.from))&&
        frame[last.step.to+Math.sign(last.step.to-last.step.from)*8]===anchor.board[last.step.to];
      if(overshoot&&doubleAdvance(last.step))return hold("unmatched","The pawn slid beyond a double advance. Waiting for the release.");
      if((pair||held)&&!overshoot){
        const mid=pair?anchor.board:previous;
        const diff=differences(mid,frame);
        if(diff.length>=2&&diff.length<=4&&diff.every(i=>side(frame[i]!)!==anchor.turn)&&
          diff.some(i=>mid[i]!=="."&&side(mid[i]!)!==anchor.turn&&frame[i]===".")){
          const from=pair?first.step.before:anchor;
          const gap=solver.gap(from,mid,3,limits);
          if(gap.limited)return hold("limit","The previous interval has more possible turns than fit the live search. Keep the original readings.");
          const base=pair?line(plies.slice(0,-2)):active[0]!;
          const revised:Line[]=[];
          for(const path of gap.routes){
            const then=extend(base,path,pair?last.at:priorAt,"gap");
            for(const reply of solver.direct(end(then),frame)){
              if(revised.length>=limits.branches)return hold("limit","Too many possible continuations after a gap. Preserve the recording.");
              revised.push(extend(then,[reply],at,"seen"));
            }
          }
          if(revised.length){
            if(revised.length+corrected.length>limits.branches)return hold("limit","Too many different turn counts fit. Keep the original reports.");
            if(corrected.length)return seen([...corrected,...revised],at,"corrected");
            // An apparent capture followed by an immediate return
            // can be one stalled sensor throughout a recapture. The
            // board has not yet shown the returning piece leave home.
            if(!pair&&held&&revised.every(l=>{
              const [out,via,back,last]=l.plies.slice(-4).map(p=>p.step);
              return out&&via&&back&&last&&out.capture&&out.from===back.to&&out.to===back.from&&
                last.from===via.to&&sameRay(via,out.to)&&sameRay(via,last.to);
            })){
              return hold("moving","A capture and a delayed piece can look like a return trip. Waiting for the landing.");
            }
            const fixed=seen(revised,at,"corrected");
            if(fixed.stage==="limit")return fixed;
            return set({gaps:fixed.gaps+Number(!pair),note:revised.length===1?
              "The next reply uncovered an extra turn. Replayed the earlier gap.":
              "The reply uncovered an extra turn. Several earlier routes still fit."});
          }
        }
      }
    }
    if(corrected.length)return seen(corrected,at,"corrected");
    // A missing target beside a slider can be the opponent lifting for
    // the reply. If that very piece lands elsewhere (possibly with the
    // next player already moving), replay both turns before gap search.
    if(state.stage==="moving"&&previous&&previous!==frame&&!returnTo&&!state.possibleEnd.length&&limits.plies>=2){
      const handoffs:Line[]=[];
      for(const l of active){
        const p=end(l),capture=crossingCapture(p,previous,solver);
        if(!capture)continue;
        for(const m of solver.overlap(p,previous)){
          if(m.from!==capture.from)continue;
          const first=extend(l,[m],priorAt,"overlap");
          for(const reply of [...solver.direct(m.after,frame),...solver.overlap(m.after,frame)]){
            if(reply.from!==capture.to)continue;
            handoffs.push(extend(first,[reply],at,reply.after.board===frame?"seen":"overlap"));
            if(handoffs.length>limits.branches)return hold("limit","Too many replies fit the crossing. Keep the original reports.");
          }
        }
      }
      if(sameBoard(handoffs))return end(handoffs[0]!).board===frame?seen(handoffs,at,"seen"):visible(handoffs,"overlap");
    }
    const best=active[0]!;
    const vacant=delta;
    if(!reconnecting&&!returnTo&&active.length===1&&previous&&vacant.length===2){
      const prior=best.plies.at(-1)?.step;
      if(prior&&best.plies.length>protectedCount&&limits.plies>=2&&vacant.every(n=>frame[n]===".")&&previous[prior.to]==="."){
        const routes=recapture(prior,frame,previous,evidence,solver);
        if(routes&&routes.length<=limits.branches){
          const prefix=line(best.plies.slice(0,-1),best.penalty);
          set({possibleEnd:frozen(routes.map(r=>extend(prefix,r,at,"gap"))),uncertainFrom:Math.min(state.uncertainFrom??Infinity,prefix.plies.length)},false);
          return hold("moving","An exchange and two lifted pieces look alike. Waiting for the next landing.");
        }
      }
      if(pastVictim(anchor,frame,previous,solver)||prior&&best.plies.length>protectedCount&&pastVictim(prior.before,frame,previous,solver))
        return hold("moving","The slider crossed a possible capture square. Waiting for the landing.");
    }
    if(!returnTo&&!state.possibleEnd.length&&trail(anchor.board,frame,vacant))
      return hold("moving","Several neighbouring sensors still read the same sliding piece.");
    if(!reconnecting&&!returnTo&&!state.pendingCastle&&!state.possibleEnd.length&&vacant.length>=3){
      if(previous&&active.length===1&&evidence.length&&limits.plies>=3){
        const prior=best.plies.at(-1);
        if(vacant.length===4&&(unseenTarget(anchor,frame,previous,solver)||
          prior&&best.plies.length>protectedCount&&unseenTarget(prior.step.before,frame,previous,solver)))
          return hold("moving","The earlier capture may have been hidden. Waiting for the reply.");
        if(prior&&best.plies.length>protectedCount&&(prior.origin==="seen"||prior.origin==="corrected")&&
           (vacant.length===3||vacant.length===5)){
          const exchanges=recapture(prior.step,frame,previous,evidence,solver);
          if(exchanges&&exchanges.length<=limits.branches){
            const prefix=line(best.plies.slice(0,-1),best.penalty);
            return seen(exchanges.map(route=>extend(prefix,route,at,"gap")),at,"corrected");
          }
        }
      }
      const captures=active.flatMap(l=>{
        const capture=crossingCapture(end(l),frame,solver);
        return capture?[capture.san]:[];
      });
      if(captures.length){
        // When prior move counts differ, this same board can be a
        // completed exchange by the opposite side. Save both readings.
        if(limits.plies>=2&&active.some(l=>end(l).turn!==anchor.turn)){
          const exact=inferred(active,frame,at);
          if(!exact)return hold("limit","Too many possible replies during a crossing. Keep the original readings.");
          if(exact.length)set({possibleEnd:exact},false);
        }
        // The target might instead be lying off the board while
        // a different piece is answering the slider. Check its return.
        if(previous&&previous!==frame){
          const absent:Shadow[]=[];
          for(const l of active){
            const p=end(l),take=crossingCapture(p,frame,solver);
            if(!take||previous[take.to]!==".")continue;
            for(const m of landed(p,frame,solver)){
              const path=extend(l,[m],at,"disturbed");
              const held=lifted(m.after,frame,path.plies,at,take.to);
              if(held)absent.push(held);
            }
          }
          if(absent.length&&absent.length<=limits.branches)shadows=frozen([frozen(absent),...shadows].slice(0,6));
        }
        return hold("moving","The piece is sliding towards a possible capture.",captures);
      }
      const transfer=sensors.lateTransfer(anchor,frame,evidence);
      if(transfer)return hold("moving","A late lift may have overlapped the next move. Waiting for the final landing.",[transfer.san]);
      const revised:Line[]=[];
      for(const l of active){
        const prior=l.plies.at(-1);
        if(!prior||l.plies.length<=protectedCount)continue;
        const m=prior.step;
        const capture=crossingCapture(m.before,frame,solver,m.from);
        if(capture){
          // The same piece may have come back down its ray to take a
          // reply that the board missed. Keep that exact pair available
          // until the next landing distinguishes it from the crossing.
          const alternatives=limits.plies>=2?inferred(active,frame,at):frozen<Line>([]);
          if(!alternatives)return hold("limit","Too many replies fit the crossing. Keep the original readings.");
          set({uncertainFrom:Math.min(state.uncertainFrom??Infinity,l.plies.length-1),possibleEnd:alternatives},false);
          return hold("moving","The piece is still crossing the board during a capture.",[capture.san]);
        }
        if(prior.origin!=="seen"&&prior.origin!=="corrected"&&prior.origin!=="gap")continue;
        const alt=handover(m,frame,solver);
        if(alt)revised.push(extend(line(l.plies.slice(0,-1),l.penalty),[alt],at,"corrected"));
      }
      if(revised.length===active.length&&sameBoard(revised)){
        // A tag seen before the lift can identify an immediate capture.
        // Check that evidence before moving an earlier landing.
        if(limits.plies>=2&&(evidence.length||vacant.length===3)){
          const exact=inferred(active,frame,at);
          if(!exact)return hold("limit","Too many replies to verify the revised placement. Keep the trace.");
          if(exact.some(l=>{
            const first=l.plies.at(-2)!.step,take=l.plies.at(-1)!.step;
            return take.capture&&take.to===first.to&&evidence.some(b=>b[first.to]===first.after.board[first.to]);
          }))return seen(exact,at,"gap");
          // The slider can also take a new arrival before its tag
          // registers. Wait for the reply to distinguish that turn.
          const alternatives=exact.filter(l=>{
            const stop=l.plies.at(-3)!.step,reply=l.plies.at(-2)!.step,take=l.plies.at(-1)!.step;
            return take.capture&&take.from===stop.to&&reply.to===take.to;
          });
          if(alternatives.length){
            const safe=Math.min(state.uncertainFrom??Infinity,best.plies.length-1);
            const changed=seen(revised,at,"corrected");
            if(changed.stage==="limit")return changed;
            set({possibleEnd:frozen(alternatives),uncertainFrom:safe},false);
            return hold("moving","A slide and an immediate capture fit. Waiting for the next landing.");
          }
        }
        const changed=seen(revised,at,"corrected");
        if(changed.stage==="limit")return changed;
        return hold("moving","Revised the landing while the next piece was already moving.");
      }
    }
    // A second capture can restore the original tag while a third,
    // unrelated piece is still off the board. Require the attacker's
    // arrival in the preceding report and the same missing tag on both.
    if(vacant.length===3&&previous&&limits.plies>=2&&state.stage==="disturbed"&&vacant.every(i=>frame[i]===".")){
      const trades:Line[]=[];
      for(const l of active){
        const p=end(l);
        for(const first of landed(p,previous,solver)){
          if(!first.capture||frame[first.to]!==p.board[first.to])continue;
          for(const reply of landed(first.after,frame,solver)){
            if(!reply.capture||reply.to!==first.to)continue;
            const absent=differences(reply.after.board,frame);
            if(absent.length!==1||previous[absent[0]!]!==".")continue;
            if(trades.length>=limits.branches)return hold("limit","Too many captures fit the missing tag. Keep the original readings.");
            trades.push(extend(extend(l,[first],priorAt,"disturbed"),[reply],at,"disturbed"));
          }
        }
      }
      if(sameBoard(trades))return visible(trades,"disturbed");
    }
    if(vacant.length===2&&vacant.every(i=>frame[i]===".")&&limits.plies>=2){
      const pairs=inferred(active,frame,at);
      if(!pairs)return hold("limit","Too many explanations for two missing pieces. Keep the original readings.");
      if(pairs.length){
        set({possibleEnd:pairs},false);
        return hold("moving","Two lifts could also be a capture and recapture. The estimate keeps that possibility.");
      }
    }
    // A previously unresolved absence is not fresh evidence of a capture
    // beside the new move. Leave the established disturbance in play.
    const approach=state.uncertainFrom===null?previous:null;
    const options=active.flatMap(l=>[...solver.partial(end(l),frame),...passing(end(l),frame,solver,approach)]);
    if(options.length)return hold("moving","Handling pieces. The exact position has not arrived yet.",options.map(m=>m.san));
    if(state.pendingCastle&&active.some(l=>{
      const last=l.plies.at(-1)?.step;
      return last&&solver.partial(last.before,frame).some(m=>m.castle);
    }))return hold("moving","The king and rook are moving. Waiting for the final squares.");
    function slideWithReply(source:Line){
      const tail=source.plies.at(-1);
      if(!tail||source.plies.length<=protectedCount||limits.plies<2||
          !(tail.origin==="seen"||tail.origin==="corrected"||tail.origin==="gap"))return;
      const steps=answeredSlide(tail.step,frame,solver);
      if(!steps)return;
      const corrected=extend(line(source.plies.slice(0,-1),source.penalty),[steps[0]],tail.at,"corrected");
      return Object.freeze({steps,answer:extend(corrected,[steps[1]],at,"seen")});
    }
    // Never erase a move because of an old or out-of-order report.
    const earlier=previousPosition(frame,active);
    if(earlier){
      returnTo=earlier;
      const pairs=inferred(active,frame,at);
      // A piece crossing a square, finishing its slide, then receiving a
      // reply can repeat a position without either player taking back.
      const repeats=active.flatMap(l=>{
        const slide=slideWithReply(l);
        return slide?[slide.answer]:[];
      });
      if(!pairs||pairs.length+repeats.length>limits.branches)
        return hold("limit","Too many ways to reach a previous position. Keep the original readings.");
      set({possibleEnd:frozen([...repeats,...pairs])},false);
      return hold("takeback","An earlier position is back. Continue from here or restore the latest position.",[],Math.max(0,state.common-earlier.common));
    }
    // A lift can coexist with several earlier histories. In each one an
    // unchanged displaced piece is still old evidence, even without a shadow.
    // Asymmetric delays can show the same king twice during a capture.
    // The second report can contain only a removal, yet it establishes
    // where the king really landed and can resolve an earlier exchange.
    const kingCleared=previous!==null&&["K","k"].some(k=>previous.indexOf(k)!==previous.lastIndexOf(k)&&
      frame.includes(k)&&frame.indexOf(k)===frame.lastIndexOf(k));
    if(previous&&state.stage==="disturbed"&&!kingCleared&&differences(previous,frame).every(i=>frame[i]===".")){
      // The recapturing piece can register at its destination before it
      // clears its origin. Only join the two moves if we actually saw the
      // captured attacker there and both captures reach this exact board.
      if(delta.length===3&&limits.plies>=2&&delta.some(i=>frame[i]!=="."&&anchor.board[i]!=="."
          &&side(frame[i]!)===side(anchor.board[i]!)&&evidence.some(b=>b[i]==="."||side(b[i]!)===anchor.turn))){
        const pairs=inferred(active,frame,at);
        if(!pairs)return hold("limit","Too many ways to reconstruct a delayed capture. Keep the original readings.");
        if(pairs.some(l=>{
          const first=l.plies.at(-2)!.step,reply=l.plies.at(-1)!.step;
          return first.capture&&reply.capture&&first.to===reply.to&&previous[reply.from]!=="."
            &&evidence.some(b=>b[first.to]===first.after.board[first.to]||
              b[first.to]==="."&&b[first.from]==="."&&b[reply.from]===anchor.board[reply.from]);
        }))return seen(pairs,at,"gap");
      }
      return hold("disturbed","Waiting for the landing while a piece is still displaced.");
    }
    // The first packet after a break can also complete a move already in
    // flight. Let the gap search keep that landing alongside delayed tags.
    if(!reconnecting&&!homeRestored&&lostMaterial(frame,anchor.board))
      return hold("moving","A destination registered while another square was still occupied. Waiting for the lift.");
    if(!vacant.some(i=>frame[i]!=="."))
      return hold("moving","Several pieces are lifted. Waiting for a landing.");
    // A capture and recapture on a square with an identical replacement can leave
    // only two empty origins. Do not turn a pair of lifts into moves until later
    // evidence also fits the missing captures.
    if(previous&&previous!==anchor.board&&limits.plies>=2){
      const removed=differences(anchor.board,previous);
      if(removed.length===2&&removed.every(k=>previous[k]===".")){
        const captures=across(previous,active);
        if(captures)return captures;
      }
    }
    // Two friendly arrivals and a reply can all look like one-square bumps.
    // Check the whole observation before accepting any single disturbed move.
    const changes=delta;
    const arrivals=changes.filter(i=>frame[i]!==".");
    // A capture can finish on the same scan as the reply overshoots.
    // Do not invent extra queen or rook turns to legitimise a pawn jump.
    if(changes.length===4&&arrivals.length===2&&previous&&!reconnecting){
      for(const from of changes){
        if(frame[from]!=="."||!homePawn(anchor.board,from)||side(anchor.board[from]!)===anchor.turn)continue;
        const unit=anchor.turn==="w"?8:-8,beyond=from+3*unit;
        if(frame[beyond]!==anchor.board[from]||anchor.board[beyond]!==".")continue;
        const start=changes.find(k=>frame[k]==="."&&side(anchor.board[k]!)===anchor.turn);
        if(start!==undefined&&solver.moves(anchor,start).some(m=>previous[m.to]===frame[m.to]&&
           m.changed.every(k=>frame[k]===m.after.board[k])&&solver.moves(m.after,from).some(doubleAdvance)))
          return hold("unmatched","A pawn appeared three ranks ahead as the other move landed. Waiting for the return or a missing reply.");
      }
    }
    // An overshoot by a pawn already off its home rank can look exactly
    // like a correction to an earlier double push. Wait for the release
    // or the next reply before rewriting that earlier move.
    if(changes.length===2&&arrivals.length===1){
      const to=arrivals[0]!,from=changes.find(i=>frame[i]===".")!;
      const pawn=anchor.board[from]!;
      if((pawn==="p"||pawn==="P")&&frame[to]===pawn&&anchor.board[to]==="."&&
          to-from===(pawn==="P"?-24:24)&&homePawn(anchor.board,from))
        return hold("unmatched","A pawn appeared three ranks ahead. Waiting for a correction or a missing reply.");
      if((pawn==="p"||pawn==="P")&&frame[to]===pawn&&anchor.board[to]==="."&&
          to-from===(pawn==="P"?-16:16)&&!homePawn(anchor.board,from)){
        const last=active[0]!.plies.at(-1)?.step;
        const moves=side(pawn)===anchor.turn?solver.moves(anchor,from):
          last?.to===from?solver.moves(last.before,last.from):[];
        if(moves.some(m=>m.to===(from+to)/2))
          return hold("moving","A pawn may have slid beyond its landing. Waiting for the next reading.");
      }
    }
    const afterLift=pair&&previous&&state.stage==="disturbed"&&arrivals.length>=2&&
      differences(anchor.board,previous).every(i=>previous[i]===".");
    // Two arrivals by the other player may be a split pawn advance
    // on our side or a fourth square that has yet to report.
    const latePair=arrivals.length===3&&changes.length===6&&arrivals.filter(i=>side(frame[i]!)===anchor.turn).length===1;
    const tryExactThrough=Math.min(limits.plies,reconnecting&&arrivals.length>=2||latePair?4:afterLift||arrivals.length>=3?3:2);
    const likely=active.flatMap(l=>landed(end(l),frame,solver).map(s=>extend(l,[s],at,"disturbed")));
    function sameBoard(lines:readonly Line[]){
      return lines.length>0&&lines.length<=limits.branches&&lines.every(l=>end(l).board===end(lines[0]!).board);
    }
    // A pawn reported one rank short after a break can be straightened
    // while another piece is lifted. Give the next landing a chance to
    // prove the original double advance before recording a second turn.
    const watch=landing?.prefix.plies.length;
    const adjusting=watch!==undefined&&active.some(l=>l.plies.slice(watch,landing?.through).some(({step:m})=>
      m.before.board[m.from]?.toLowerCase()==="p"&&end(l).board[m.to]===m.before.board[m.from]&&frame[m.to]==="."&&
      solver.moves(m.before,m.from).some(alt=>doubleAdvance(alt)&&end(l).board[alt.to]==="."&&frame[alt.to]===m.before.board[m.from])));
    if(adjusting&&previous&&state.stage==="moving"&&likely.length){
      const lift=differences(anchor.board,previous);
      // A witnessed lift from this very pawn followed by a different
      // lift is a normal handover. Only wait for a piece still in hand.
      if(lift.length===1&&lift.every(i=>previous[i]==="."&&frame[i]==="."&&likely.every(l=>l.plies.at(-1)?.step.from!==i)))
        return hold("moving","A pawn may have been adjusted. Waiting for the other piece to land.");
    }
    // A single scan can contain a long slide and the entire reply. Replay
    // both legally before treating their arrivals as displaced pieces.
    const slide=active.length===1?slideWithReply(best):undefined;
    const adjusted=slide?.steps,answered=slide?.answer;
    if(!answered&&!adjusting&&previous&&previous!==anchor.board&&likely.length){
      const fresh=likely.filter(l=>{
        const m=l.plies.at(-1)!.step;
        return previous[m.to]!==frame[m.to]&&differences(m.after.board,frame).every(k=>previous[k]===frame[k]);
      });
      if(sameBoard(fresh)){
        // Two earlier landings can both look like bumps when the
        // third piece starts moving. Check their order before erasing
        // the pair, even if the opening already has several histories.
        if(changes.length===6&&arrivals.length===3&&limits.plies>=3&&
          arrivals.some(n=>side(frame[n]!)!==anchor.turn&&previous[n]===frame[n])){
          const triples=inferred(active,frame,at,3);
          if(!triples)return hold("limit","Too many orders fit the three arrivals. Keep the trace for review.");
          const ordered=triples.filter(l=>{
            const [a,b,c]=l.plies.slice(-3).map(p=>p.step);
            return a&&b&&c&&fresh.some(v=>v.plies.at(-1)!.step.uci===c.uci)&&
              [a,b].every(m=>m.changed.every(n=>previous[n]===m.after.board[n]))&&
              evidence.some(f=>f[a.to]===a.after.board[a.to]&&f[b.to]!==b.after.board[b.to]);
          });
          if(ordered.length)return seen(ordered,at,"gap");
        }
        if(limits.plies>=3&&fresh.length<=limits.branches){
          const captures:Line[]=[];
          for(const l of fresh){
            if(l.plies.length<protectedCount+3)continue;
            const delayed=delayedCapture(l.plies,frame,solver);
            if(delayed)captures.push(extend(line(l.plies.slice(0,-3),l.penalty),delayed,at,"gap"));
          }
          if(captures.length){
            const partial=visible(fresh,"disturbed");
            if(partial.stage==="limit")return partial;
            return set({possibleEnd:frozen(captures),uncertainFrom:Math.min(partial.confirmed,commonPrefix([...fresh,...captures])),
              note:"The empty square could indicate a late capture or a new lift. Waiting for the reply."});
          }
        }
        return visible(fresh,"disturbed");
      }
    }
    const overlapping=active.flatMap(l=>solver.overlap(end(l),frame).map(s=>extend(l,[s],at,"overlap")));
    if(overlapping.length&&overlapping.every(l=>end(l).board===end(overlapping[0]!).board)&&overlapping.length<=limits.branches){
      if(answered&&adjusted?.[1].capture&&adjusted[1].to===adjusted[0].to){
        // A just-landed piece may instead have dropped out while the
        // opponent moved to the neighbouring square without taking it.
        if(last&&previous?.[last.step.to]==="."){
          const missing=overlapping.map(l=>lifted(end(l),frame,l.plies,at,last.step.to)).filter(s=>s!==null);
          if(missing.length)shadows=frozen([frozen(missing),...shadows].slice(0,6));
        }
        set({possibleEnd:frozen([answered])},false);
        return hold("moving","A sliding piece may already have been captured. Waiting for the next reading.");
      }
      // A capture followed by a recapture can look like one landing and
      // an unrelated lift when earlier histories disagree about the turn.
      if(active.some(l=>end(l).turn!==anchor.turn)){
        const exact=inferred(active,frame,at);
        if(!exact)return hold("limit","Too many possible exchanges. Keep the original readings.");
        if(exact.length){
          // Keep the candidate trade off the confirmed score until the
          // apparently captured piece has had a chance to land elsewhere.
          set({possibleEnd:exact},false);
          return hold("moving","An exchange and a lift both fit. Waiting for the next landing.");
        }
        // One line may need a fresh move while another only needs the
        // previous slide to finish. The reply's lift fits either order.
        for(const l of active){
          const prior=l.plies.at(-1)?.step;
          if(!prior||l.plies.length<=protectedCount)continue;
          const revised=handover(prior,frame,solver);
          if(!revised||revised.after.board!==end(overlapping[0]!).board)continue;
          if(overlapping.length>=limits.branches)
            return hold("limit","Several slides fit the lift. Keep the original reports.");
          overlapping.push(extend(line(l.plies.slice(0,-1),l.penalty),[revised],at,"corrected"));
        }
      }
      return visible(overlapping,"overlap");
    }
    // The player who moved first can already be picking the same
    // piece up again. Its last reported landing and the reply's
    // destination arrived together, before their releases cleared.
    if(previous&&changes.length===3&&arrivals.length===1&&limits.plies>=2&&
      side(frame[arrivals[0]!]!)!==anchor.turn&&previous[arrivals[0]!]===frame[arrivals[0]!]){
      const to=arrivals[0]!,diff=differences(previous,frame);
      const via=diff.find(i=>anchor.board[i]==="."&&frame[i]==="."&&side(previous[i]!)===anchor.turn);
      const from=changes.find(i=>side(anchor.board[i]!)===anchor.turn&&frame[i]===".");
      if(via!==undefined&&from!==undefined&&diff.length===2&&previous[from]==="."&&
          previous[via]===anchor.board[from]&&diff.every(i=>frame[i]===".")){
        const held=cells(frame.slice(0,via)+previous[via]+frame.slice(via+1));
        if(held.kind==="ok"){
          const pairs=inferred(active,held.value,at);
          if(!pairs)return hold("limit","The overlapping handover needs more search. Keep the reports for review.");
          const candidates=pairs.filter(l=>l.plies.at(-2)!.step.to===via&&l.plies.at(-1)!.step.to===to);
          if(sameBoard(candidates))return visible(candidates,"overlap");
        }
      }
    }
    // At slow scan rates a quiet pair and the next lift can first
    // appear together. Try restoring just that lifted piece before a
    // longer search can manufacture a trip to a hidden capture square.
    if(changes.length===5&&arrivals.length===2&&limits.plies>=2&&
       arrivals.every(i=>anchor.board[i]===".")&&side(frame[arrivals[0]!]!)!==side(frame[arrivals[1]!]!)){
      const candidates:Line[]=[];
      for(const from of changes){
        if(frame[from]!==".")continue;
        const fixed=cells(frame.slice(0,from)+anchor.board[from]+frame.slice(from+1));
        if(fixed.kind!=="ok")continue;
        const pairs=inferred(active,fixed.value,at);
        if(!pairs)return hold("limit","Several pairs fit the lifted piece. Keep the trace.");
        candidates.push(...pairs);
        // An apparent double push could be two separate pawn moves.
        // That switches whose turn it is to lift the next piece.
        if(side(anchor.board[from]!)!==anchor.turn&&limits.plies>=3&&pairs.some(l=>doubleAdvance(l.plies.at(-2)!.step))){
          const triples=inferred(active,fixed.value,at,3);
          if(!triples)return hold("limit","The pawn may have used two turns. Keep the trace.");
          candidates.push(...triples.filter(l=>splitAdvance(l.plies.slice(-3).map(p=>p.step))));
        }
        if(candidates.length>limits.branches)return hold("limit","Several pairs fit the lifted piece. Keep the trace.");
      }
      if(sameBoard(candidates))return visible(candidates,"gap");
    }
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
      // When the previous slider returns during a double push, the
      // pawn may have advanced one square on either side of that turn.
      // Require the short advance beside both endpoints of the slider.
      if(last&&depth===2&&limits.plies>=3&&!reconnecting&&answered&&found.length&&evidence.length){
        const extra:Line[]=[];
        for(const l of found){
          const pawn=l.plies.at(-2)!.step,reply=l.plies.at(-1)!.step;
          if(!doubleAdvance(pawn)||reply.from!==last.step.to)continue;
          const mid=(pawn.from+pawn.to)/2,tag=pawn.before.board[pawn.from]!;
          if(!evidence.some(f=>f[mid]===tag&&f[reply.from]===reply.before.board[reply.from])||
             !evidence.some(f=>f[mid]===tag&&f[reply.to]===reply.after.board[reply.to]))continue;
          if((remaining-=3)<0)return hold("limit","Checking the short pawn advance needs more search. Keep the reports.");
          const first=solver.moves(anchor,pawn.from).find(m=>m.to===mid);
          const transfer=first&&solver.moves(first.after,reply.from).find(m=>m.uci===reply.uci);
          const finish=transfer&&solver.direct(transfer.after,frame).find(m=>m.from===mid&&m.to===pawn.to);
          if(first&&transfer&&finish)extra.push(extend(best,[first,transfer,finish],at,"gap"));
        }
        if(extra.length+found.length>limits.branches)return hold("limit","Too many pawn advances fit this slide. Keep the reports.");
        found.push(...extra);
      }
      // A gap on either side of an outage can conceal an extra pawn
      // turn. The two histories have opposite turns on the same board.
      // Preserve them until an actual continuation decides the order.
      if((reconnecting||pair&&depth===2&&doubleAdvance(first.step))&&
          found.length&&active.length===1&&!returnTo&&depth%2===0&&depth<outageDepth){
        const alternatives:Line[]=[];
        if(reconnecting&&found.some(l=>l.plies.slice(-depth).some(p=>p.step.before.turn===anchor.turn&&doubleAdvance(p.step)))){
          const longer=solver.gap(anchor,frame,depth+1,{...limits,nodes:remaining,plies:outageDepth});
          if(longer.limited)return hold("limit","Several pawn orders fit the missing readings. Keep the original reports.");
          remaining-=longer.visits;
          for(const path of longer.routes)if(splitAdvance(path))alternatives.push(extend(best,path,at,"gap"));
        }
        if(depth===2&&pair&&doubleAdvance(first.step)){
          const earlier=solver.gap(first.step.before,anchor.board,3,{...limits,nodes:remaining});
          if(earlier.limited)return hold("limit","The earlier pawn advance may have taken two turns. Keep the original reports.");
          remaining-=earlier.visits;
          const prefix=line(plies.slice(0,-2),best.penalty);
          const hidden=earlier.routes.filter(splitAdvance).map(route=>extend(prefix,route,last.at,"gap"));
          const replies=inferred(hidden,frame,at);
          if(!replies)return hold("limit","Too many replies fit the earlier pawn advance. Preserve the recording.");
          alternatives.push(...replies);
        }
        if(found.length+alternatives.length>limits.branches)
          return hold("limit","The pawn orders exceed the live search. Keep the trace for review.");
        found.push(...alternatives);
      }
      if(found.length&&resumed?.kind==="alternative"){
        if(found.length+resumed.lines.length>limits.branches)
          return hold("limit","Both a rollback and continued play fit. Keep the trace for review.");
        found.push(...resumed.lines);
      }
      // A missed reply and the ensuing exchange can fill the interval
      // after a break or after a pair of moves with the next piece up.
      const trade=(reconnecting||afterLift)&&depth===3&&!found.length&&changes.length>=4&&arrivals.length>=2;
      if((depth===2||trade)&&remaining>0){
        const revisions:Line[]=[];
        let shortest=Infinity;
        // Keep the literal extra turn and the witnessed slide together.
        if(depth===2&&answered){revisions.push(answered);shortest=1}
        // Independent older move orders can share a slide in progress.
        // Carry the same repair through each line with its own rights.
        // An exact answer on every line needs no deeper correction.
        if(depth===2&&active.length>1&&!reconnecting&&!landing&&state.uncertainFrom===null&&
          last&&active.every(l=>l.plies.at(-1)?.step.uci===last.step.uci)){
          for(const l of active){
            const slide=slideWithReply(l);
            if(slide){revisions.push(slide.answer);shortest=1}
          }
        }
        const covered=active.length>1&&revisions.length===active.length;
        for(const l of covered?[]:active){
          const repair=reconcile(l.plies,frame,protectedCount,solver,{...limits,nodes:remaining,plies:found.length?1:depth},
            found.length?null:landing?.prefix.plies.length??null,evidence);
          remaining-=repair.visited;
          if(repair.limited)return hold("limit","Could not check every repair in time. Continue recording and review the gap.");
          for(const fix of repair.alternatives){
            // A revised landing from the outage can still explain an
            // apparent extra turn when that same piece finally settles.
            const watched=landing&&fix.index>=landing.prefix.plies.length&&fix.index<landing.through;
            if(!reconnecting&&!watched&&fix.index<state.confirmed&&fix.extra.length===2&&
              !fix.extra[0]!.capture&&fix.extra[1]!.capture&&fix.extra[0]!.to===fix.extra[1]!.to)continue;
            const old=l.plies[fix.index]!.step,newSquare=fix.after[0]!.to;
            const delayed=found.length&&fix.extra.length===1&&found.every(q=>{
              const move=q.plies.at(-1)!.step,reply=q.plies.at(-2)!.step;
              return move.from===old.to&&move.to===newSquare&&reply.uci===fix.extra[0]!.uci&&
                evidence.some(b=>b[old.to]==="."&&b[newSquare]===move.after.board[newSquare]&&
                  reply.changed.every(k=>b[k]===reply.before.board[k]));
            });
            if(found.length&&(fix.distance>1||!watched&&!delayed&&(fix.index!==l.plies.length-1||
              !["seen","corrected","gap"].includes(l.plies.at(-1)!.origin))||fix.extra.length!==1))continue;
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
          if(shortest===2&&!reconnecting&&!found.length&&previous&&
            revisions.every(l=>followsCrossing(l.plies.at(-1)!.step,l.plies.at(-2)!.step,previous,frame)))
            return hold("moving","An exchange may still be in progress. Waiting for the landing.");
          revisions.sort((a,b)=>a.penalty-b.penalty);
          if(found.length){
            if(revisions.length+found.length>limits.branches)return hold("limit","Several legal histories fit. Save the reports for review.");
            // Keep the literal continuation first when it needs fewer changes
            // to previous reports. Both histories remain open to later replies.
            return seen([...found,...revisions].sort((a,b)=>a.penalty-b.penalty),at,"corrected");
          }
          // A piece can move again as soon as the other player's
          // landing clears. Retain that ordinary continuation beside
          // a correction which would change its original arrival.
          if(!reconnecting&&shortest>0&&shortest<limits.plies&&active.length===1){
            const forward:Line[]=[],crossing:Line[]=[];
            for(const r of revisions){
              const index=r.plies.findIndex((p,i)=>p.step.uci!==best.plies[i]?.step.uci);
              const old=best.plies[index]?.step;
              if(!old||!previous||previous[old.to]!==old.after.board[old.to]&&previous[old.to]!==".")continue;
              const moves:Step[]=[];
              let position=anchor;
              for(const p of r.plies.slice(-shortest)){
                if(--remaining<0)return hold("limit","The intervening replies exceed the search budget. Keep the original reports.");
                const m=solver.moves(position,p.step.from).find(m=>m.uci===p.step.uci);
                if(!m){
                  if(!p.step.capture&&(p===r.plies.at(-1)?passingStop(position,old.to,p.step.to,frame,solver):
                     shortest===2&&thirdJump(position,old.to,p.step.to,r.plies.at(-1)!.step,previous,frame,solver))){
                    set({possibleEnd:frozen(revisions),uncertainFrom:Math.min(index,state.uncertainFrom??Infinity)},false);
                    return hold("moving","A piece may still be passing through. Waiting for its landing before revising the score.");
                  }
                  break;
                }
                position=m.after;moves.push(m);
              }
              if(moves.length!==shortest)continue;
              const last=solver.direct(position,frame).find(m=>m.from===old.to);
              if(!last){
                if(passing(position,frame,solver,previous).some(m=>m.from===old.to))
                  crossing.push(extend(best,moves,at,"overlap"));
                continue;
              }
              const candidate=extend(best,[...moves,last],at,"gap");
              if(forward.some(l=>commonPrefix([l,candidate])===candidate.plies.length))continue;
              if(revisions.length+forward.length>=limits.branches)return hold("limit","Too many replies fit the correction. Keep the original reports.");
              forward.push(candidate);
            }
            if(!forward.length&&crossing.length&&sameBoard(crossing)&&crossing.length+revisions.length<=limits.branches){
              const v=visible(crossing,"overlap");
              if(v.stage==="limit")return v;
              return set({possibleEnd:frozen(revisions)},false);
            }
            // The continuation above plays the apparently repaired
            // piece last. When three transfers changed at least five
            // squares it may have moved first, with the same reply in
            // between. Search that depth before accepting the repair.
            if(forward.length&&shortest===2&&changes.length>=5&&forward.some(l=>{
              const first=l.plies.at(-3)!.step,later=l.plies.at(-1)!.step;
              return evidence.some(b=>later.changed.some(i=>b[i]!==anchor.board[i])&&
                first.changed.every(i=>b[i]===anchor.board[i]));
            })){
              const triple=solver.gap(anchor,frame,3,{...limits,nodes:remaining});
              if(triple.limited||triple.routes.length+revisions.length>limits.branches)
                return hold("limit","Too many orders fit the returning piece. Keep the reports for review.");
              if(triple.routes.length){
                const paths=triple.routes.map(route=>extend(best,route,at,"gap",score(route,evidence)));
                return seen([...paths,...revisions].sort((a,b)=>a.penalty-b.penalty),at,"corrected");
              }
            }
            if(forward.length)return seen([...forward,...revisions],at,"corrected");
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
        if(!reconnecting&&depth===4&&latePair&&found.every(path=>splitAdvance(path.plies.slice(-4).map(x=>x.step)))){
          const prior=state.common;
          const complete=seen(found,at,"gap");
          if(complete.stage==="limit")return complete;
          return set({reviewFrom:Math.min(state.reviewFrom??Infinity,prior),
            note:"A late reading may hide a move between the two pawn advances. The earlier score is available for review."});
        }
        const conflicted=found.every(path=>path.plies.slice(-depth).some((p,i,route)=>{
          if(!i)return false;
          const first=route[i-1]!.step;
          return evidence.some(f=>first.changed.every(k=>f[k]===first.before.board[k])&&p.step.changed.every(k=>f[k]===p.step.after.board[k]));
        }));
        if(conflicted){
          if(!reconnecting&&found.every(path=>path.plies.slice(-depth).some(({step:m},i,route)=>{
            const earlier=route[i-2]?.step;
            return earlier&&earlier.from===m.to&&earlier.to===m.from;
          })))return hold("moving","The inferred order needs a return trip between conflicting readings. Waiting for the next landing.");
          const safe=Math.max(protectedCount,state.common-1);
          set({reviewFrom:Math.min(safe,state.reviewFrom??Infinity)},false);
          const result=seen(found,at,"gap");
          if(result.stage==="limit")return result;
          return set({note:"A legal order conflicts with earlier readings. Check for a displaced piece. The confirmed score is held."});
        }
        return seen(found,at,"gap");
      }
      if(depth===2&&previous&&!reconnecting&&(changes.length===3||changes.length===5)&&active.some(l=>missedTarget(end(l),frame,previous,solver)))
        return hold("moving","A piece may have been removed again before its landing was recorded. Waiting for the capture.");
      if(depth===2&&evidence.length&&active.length===1&&!returnTo&&!reconnecting&&last){
        const reply=last.origin==="disturbed"?last:undefined;
        const earlier=reply?first:last;
        const start=plies.length-(reply?2:1);
        if(earlier&&start>=protectedCount&&(earlier.origin==="corrected"||earlier.origin==="seen")){
          const restored=sweptCapture(earlier,reply?.step,frame,evidence,solver);
          if(restored==="moving")return hold("moving","A capture may resolve an earlier crossing. Waiting for the landing.");
          if(restored.length>limits.branches)return hold("limit","Several earlier landings could explain this capture. Keep the original readings.");
          if(restored.length){
            const options=restored.map(([landing,response,take])=>{
              const adjusted=extend(line(plies.slice(0,start),best.penalty),[landing],earlier.at,"corrected");
              const answered=extend(adjusted,[response],reply?.at??at,reply?"seen":"gap");
              return extend(answered,[take],at,"seen");
            });
            // When the landing itself was never visible, a genuine extra
            // turn by each side can fit exactly the same readings.
            if(restored.some(([alt])=>!evidence.some(b=>b[alt.to]===alt.after.board[alt.to]))){
              const literal=solver.gap(anchor,frame,4,{...limits,nodes:remaining});
              if(limits.plies<4||literal.limited||options.length+literal.routes.length>limits.branches)
                return hold("limit","Could not compare a missed landing with an extra move by each player. Keep the original reports.");
              for(const route of literal.routes)options.push(extend(best,route,at,"gap"));
            }
            return seen(options,at,"corrected");
          }
        }
      }
      if(depth===2&&changes.length===2&&arrivals.length===1){
        const to=arrivals[0]!,from=changes.find(i=>frame[i]===".")!;
        // Do not manufacture an unobserved trip out and back by the other side
        // just to turn a single illegal-looking relocation into four legal plies.
        if(side(anchor.board[from]!)===anchor.turn&&anchor.board[from]===frame[to]&&
          !evidence.some(b=>differences(anchor.board,b).some(i=>i!==to&&b[i]!==".")))
          return hold("unmatched","One piece moved beyond a legal landing. Keep playing or restore the board. The result stays open.");
      }
      if(depth<tryExactThrough)continue;
      if(depth===tryExactThrough&&likely.length){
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
      // Two same-colour landings can precede the other player's delayed
      // destination. Restoring that origin would manufacture a round trip.
      // A fresh landing must be able to recover either order of the pair.
      if(depth===4&&changes.length===5&&arrivals.length===2&&
        arrivals.every(i=>anchor.board[i]==="."&&side(frame[i]!)===anchor.turn)&&
        changes.filter(i=>side(anchor.board[i]!)===anchor.turn).length===2&&
        repaired.length&&repaired.every(l=>{
          const out=l.plies.at(-3)!,back=l.plies.at(-1)!;
          return out.step.from===back.step.to&&out.step.to===back.step.from;
        }))return hold("moving","Two landings appeared before the reply. Waiting for its destination.");
      if(sameBoard(repaired))return visible(repaired.sort((a,b)=>a.penalty-b.penalty),"gap");
      if(repaired.length)return hold("disturbed","Several board repairs would work. Check the displaced pieces.");
      if(depth===tryExactThrough&&localNoise(anchor.board,frame))
        return hold("disturbed","A piece may be misplaced. The previous position is preserved.");
    }
    return hold("unmatched","The board does not yet match a legal continuation. The score is intact. Complete the move or restore the last position.");
  }

  // While two plausible reconstructions disagree about a piece in hand,
  // keep both histories behind the live board. Never let a duplicate
  // notification decide which piece was really on the board.
  // A legal return changes the game history even if all 64 squares
  // look the same. Verify both reverse moves against the current rights.
  function canReturn(first:Step,reply:Step){
    if(first.capture||reply.capture||first.castle||reply.castle||first.promotion||reply.promotion)return false;
    const back=solver.moves(reply.after,first.to).find(m=>m.to===first.from&&!m.capture);
    return !!back&&solver.direct(back.after,first.before.board).length>0;
  }
  // The first message after an outage can hide a check by a lifted
  // piece. A restored attacker and a lifted defender then resemble a
  // simple adjustment. Never add a trip the board did not witness.
  function hiddenCheck(p:Position,first:Placement,next:Placement){
    const second=differences(p.board,next),from=second[0];
    if(second.length!==1||from===undefined||next[from]!=="."||first[from]!=="."||
       p.board[from]!.toLowerCase()!=="k"||side(p.board[from]!)===p.turn)return false;
    const changed=differences(p.board,first);
    if(changed.length!==3)return false;
    const to=changed.find(i=>first[i]===p.board[from]);
    const lifted=changed.find(i=>first[i]==="."&&side(p.board[i]!)===p.turn);
    if(to===undefined||lifted===undefined)return false;
    for(const move of solver.moves(p,lifted)){
      if(!move.san.endsWith("+")||move.capture)continue;
      const reply=solver.moves(move.after,from).find(m=>m.to===to);
      if(reply&&canReturn(move,reply))return true;
    }
    return false;
  }
  type Window=Readonly<{anchor:View;lines:readonly Line[];changes:number;absent:number|null}>;
  let recovery:Window|null=null;
  let exchange:View|null=null;
  let landing:Readonly<{prefix:Line;through:number;until:number}>|null=null;
  function watchLanding(anchor:View,path:Line,at:number){
    const index=path.plies.findIndex(({step,at:landed})=>{
      if(landed!==at||step.castle||step.promotion||step.before.board[step.to]!==".")return false;
      const tag=step.before.board[step.from]!;
      return "pPnNbBrRqQ".includes(tag)&&solver.moves(step.before,step.from).some(m=>m.to!==step.to&&
        step.before.board[m.to]==="."&&Math.abs(m.to%8-step.to%8)<=1&&Math.abs((m.to>>3)-(step.to>>3))<=1);
    });
    if(index<0||index<anchor.confirmed)return;
    const n=Math.min(index,anchor.common,landing?commonPrefix([landing.prefix,path]):Infinity);
    landing=Object.freeze({prefix:line(path.plies.slice(0,n)),through:path.plies.length,until:path.plies.length+6});
  }
  function bridge(frame:Placement,at:number){
    const pending=recovery;
    recovery=null;
    const normal=attempt(frame,at,null);
    if(pending&&normal.stage==="takeback"&&normal.restore>=3){
      // Repeating a pair of moves with a pawn knocked back towards
      // home can reproduce an older position from before the pawn moved.
      const moves=pending.anchor.lines[0]!.plies;
      const first=moves.at(-2)?.step,last=moves.at(-1)?.step;
      if(first&&last&&displacement(first.before,frame,frozen(moves.slice(0,-2)),at)&&canReturn(first,last)){
        preserveGap(pending.anchor);
        return set({note:"Both a repetition and a rewind fit the return. The score before the gap is available for review."});
      }
    }
    if(!pending||returnTo||normal.stage==="signal"||normal.stage==="limit")return normal;
    if(normal.pendingCastle&&normal.revisions===pending.anchor.revisions&&
        frame.includes("k")&&frame.includes("K"))return normal;
    // Complete castling and explicit physical takebacks have their own
    // checks. A lawful return to an earlier position can also be a repeat.
    if(normal.revisions>pending.anchor.revisions&&normal.lines[0]!.plies.at(-1)?.origin==="restored"&&pending.anchor.stage!=="moving")return normal;
    return track(pending,frame,at,null,normal);
  }
  function track(pending:Window,frame:Placement,at:number,previous:Placement|null,normal?:View):View{
    const {anchor,changes}=pending;
    let absent=pending.absent;
    if(!previous){
      const p=current(anchor),missing=differences(p.board,frame);
      const square=missing[0];
      if(missing.length===1&&square!==undefined&&frame[square]==="."&&p.board[square]!.toLowerCase()!=="p")
        absent=square;
    }
    if(changes===1&&previous){
      // When just the opponent's man is absent on return, and then just
      // ours, a four-ply shuttle can look exactly like two adjustments.
      // The scores can have an identical prefix and different lengths.
      const p=current(anchor);
      const first=differences(p.board,previous),next=differences(p.board,frame);
      const a=first[0],b=next[0];
      if(first.length===1&&next.length===1&&a!==undefined&&b!==undefined&&
          previous[a]==="."&&frame[b]==="."&&side(p.board[a]!)!==p.turn&&side(p.board[b]!)===p.turn&&
          !/[pP]/.test(p.board[a]!+p.board[b]!))preserveGap(anchor);
      const earlier=anchor.lines[0]!.plies;
      const move=earlier.at(-2)?.step,reply=earlier.at(-1)?.step;
      if(absent!==null&&!next.length&&move&&reply&&absent===reply.to&&canReturn(move,reply))
        preserveGap(anchor,anchor.common);
      if(pending.lines.some(l=>hiddenCheck(end(l),previous,frame)))preserveGap(anchor);
    }
    const paths=new Map<string,Line>();
    const add=(candidate:Line)=>{
      const key=candidate.plies.map(p=>p.step.uci).join(" ");
      if(!paths.has(key))paths.set(key,candidate);
    };
    if(normal&&normal.stage==="ready")for(const l of normal.lines)add(l);
    const cache=new Map<string,ReturnType<typeof continuationsAfterBreak>>();
    // A pawn that appears one rank short can stay untouched for many turns.
    // Keep the alternative through 32 lift/landing pairs. Each reading
    // still has its own node and branch limits. Duplicates cost no turns.
    let visits=0,limited=changes>=64;
    for(const source of pending.lines){
      if(limited)break;
      const p=end(source);
      const last=source.plies.at(-1);
      if(crossingCapture(p,frame,solver)){
        add(source);
        if(paths.size>recoveryBranches){limited=true;break}
      }
      if(last&&source.plies.length===anchor.lines[0]!.plies.length&&source.plies.length>Math.max(protectedCount,anchor.confirmed)){
        const alt=previous&&resumeSlide(last.step,frame,solver);
        if(alt)add(extend(line(source.plies.slice(0,-1),source.penalty),[alt],at,"corrected"));
        if(!previous&&last.origin==="corrected"&&limits.plies>=2){
          const pair=answeredSlide(last.step,frame,solver);
          if(pair)add(extend(line(source.plies.slice(0,-1),source.penalty),pair,at,"gap"));
        }
        if(paths.size>recoveryBranches){limited=true;break}
      }
      let next=cache.get(p.fen);
      if(!next){
        next=continuationsAfterBreak(p,frame,previous,solver,
          {...limits,branches:recoveryBranches,nodes:limits.nodes-visits},Object.freeze({
            beforeBreak:anchor.stage==="moving"||anchor.stage==="disturbed"?anchor.board:null,
            openingLift:changes===1&&absent!==null&&p.board===current(anchor).board,
            checkReturn:outageDepth>=5&&normal?.stage==="ready"&&normal.lines.some(l=>
              l.plies.length===source.plies.length+4&&l.plies.at(-4)?.at===at)
          }));
        cache.set(p.fen,next);
        visits+=next.visits;
      }
      if(next.limited){limited=true;break}
      for(const path of next.paths){
        if(path.length+source.plies.length>maximumPlies){limited=true;break}
        const origin=!previous||path.length>1?"gap":path.at(-1)?.after.board===frame?"seen":"disturbed";
        // A witnessed lift immediately before the outage favours a move
        // by that piece, but does not rule out an unrelated adjustment.
        const penalty=!previous&&path[0]&&anchor.stage==="moving"&&anchor.board
          ?score([path[0]],[anchor.board]):0;
        add(path.length?extend(source,path,at,origin,penalty):source);
        if(paths.size>recoveryBranches){limited=true;break}
      }
    }
    // Revisit an apparent three-ply line only at the first landing or
    // while its previously missing reply is being taken off the board.
    if(!limited&&changes<=3&&outageDepth>=4)for(const l of [...paths.values()]){
      const n=l.plies.length-3;
      if(n<0||end(l).board!==frame||!anchor.lines.some(source=>
        source.plies.length===n&&source.plies.every((p,i)=>p===l.plies[i])))continue;
      const [a,b,c]=l.plies.slice(n);
      if(!a||!b||!c||b.at!==at||c.at!==at)continue;
      if(previous&&(a.at===at||previous[b.step.from]!=="."||previous[b.step.to]!=="."||
          previous[a.step.to]!==a.step.after.board[a.step.to]))continue;
      const extra=hiddenTurns(a.step,b.step,c.step,previous!==null,solver,
        {plies:outageDepth,branches:recoveryBranches,nodes:limits.nodes-visits});
      visits+=extra.visits;
      if(extra.limited){limited=true;break}
      for(const route of extra.paths){
        if(n+route.length>maximumPlies){limited=true;break}
        add(extend(line(l.plies.slice(0,n),l.penalty),route,at,"gap"));
        if(paths.size>recoveryBranches){limited=true;break}
      }
      if(limited)break;
    }
    recovery=null;
    if(limited||!paths.size){
      if(normal&&!limited&&normal.stage!=="unmatched")return normal;
      preserveGap(anchor);
      return normal?set({note:"Several repairs could explain the radio gap. Kept the earlier score for review."}):attempt(frame,at,previous);
    }
    const distance=(l:Line)=>differences(end(l).board,frame).length;
    const all=frozen([...paths.values()].sort((a,b)=>distance(a)-distance(b)||a.penalty-b.penalty));
    const board=end(all[0]!).board;
    const leaders=all.filter(l=>end(l).board===board);
    const settled=leaders.length===all.length&&board===frame;
    if(absent!==null&&changes>=3){
      // An unrelated missing piece can mask an entire repetition. If
      // the first mover returns and the reply can also be reversed,
      // later turns cannot tell how often the same shuttle was played.
      const offset=anchor.lines[0]!.plies.length;
      const plies=leaders[0]!.plies;
      const a=plies[offset]?.step,b=plies[offset+1]?.step,c=plies[offset+2]?.step;
      if(a&&b&&c&&a.from!==absent&&a.from===c.to&&a.to===c.from&&canReturn(a,b))
        preserveGap(anchor,anchor.common);
    }
    // Never silently replace already witnessed moves on the strength of a
    // gap hypothesis. A piece in hand can also imitate a lost exchange.
    if(settled&&leaders.some(l=>commonPrefix([anchor.lines[0]!,l])<anchor.confirmed)&&
      !(normal&&normal.revisions>anchor.revisions&&normal.lines[0]!.plies.at(-1)?.origin==="gap"))
      preserveGap(anchor);
    if(settled&&changes===0&&lostMaterial(current(anchor).board,board))exchange=anchor;
    if(!previous)watchLanding(anchor,leaders[0]!,at);
    const unchanged=normal?.stage==="ready"&&normal.lines.length===leaders.length&&normal.lines.every((l,i)=>l===leaders[i]);
    const result=unchanged?(unresolved||landing?set({},false):normal):seen(leaders,at,previous||normal&&normal.gaps>anchor.gaps?"seen":"gap");
    if(result.stage==="limit"||settled)return result;
    recovery=Object.freeze({anchor,lines:all,changes:changes+1,absent});
    // If the only competing readings differ by one adjacent sensor,
    // keep watching the other square in the background. The live board
    // is exact. The landing guard still delays confirmation while a
    // player straightens it, including during the next player's turn.
    if(board===frame&&all.every(l=>end(l).board===frame||
      l.plies.length===leaders[0]!.plies.length&&displacement(end(l),frame,l.plies,at)))return set({},false);
    return set({stage:"disturbed",uncertainFrom:Math.min(anchor.confirmed,commonPrefix([...all,anchor.lines[0]!])),
      note:"A piece may still be in hand after reconnecting. Checking the next landing before confirming the moves."});
  }

  function lostMaterial(before:Placement,after:Placement){
    const changed=differences(before,after);
    return (["w","b"] as const).some(c=>changed.reduce((n,i)=>
      n+Number(side(before[i]!)===c)-Number(side(after[i]!)===c),0)>0);
  }
  function observe(frame:Placement,at:number):Parsed<View>{
    if(!Number.isFinite(at)||at<state.at||at>86_400_000)
      return invalid("Use a monotonic session clock between 0 and 86,400,000 ms. The previous score is unchanged.");
    const previous=state.board,priorAt=state.at,changed=frame!==previous;
    sensors.observe(previous,frame,at);
    sensors.watch(state.lines[0]!.plies,previous,frame,at);
    if(changed){
      // A board sending regular heartbeats can sample a crossing twice.
      // Decide from the stream before arrival, not the duplicate itself.
      sampling=at-lastRepeat<1000;
      const origin=state.lines[0]!.plies.at(-1)?.origin;
      beforeLanding=!sampling&&state.stage==="moving"&&(origin==="overlap"||origin==="disturbed")?null:previous;
    }else if(state.stage==="ready"&&at>priorAt&&at-priorAt<=250)lastRepeat=at;
    // A king on the way to the centre can appear to require a different
    // reply to a check several moves ago. Preserve the last exact position
    // through king handling, including transfers with no separate lift.
    if(changed&&previous){
      const arranging=differences(previous,frame).every(i=>
        (previous[i]?.toLowerCase()==="k"&&frame[i]===".")||
        (central(i)&&frame[i]?.toLowerCase()==="k"));
      if(!arranging)beforeSignal=null;
      else if(!beforeSignal&&state.stage==="takeback"&&returnTo&&end(returnTo.sources[0]!).board===previous){
        // A first king transfer can look like two new moves from the
        // unrewound line. Reaching a gesture settles neither history.
        beforeSignal=Object.freeze({view:state,rewind:returnTo});
      }else if((state.stage==="ready"||state.stage==="disturbed"&&beforeSignal)&&current(state).board===previous){
        // Preserve an ordinary legal step into the centre as a possible
        // final move. It does not by itself confirm the step, rewrite an
        // earlier move or choose between competing histories.
        const plies=state.lines[0]!.plies;
        const baseline=beforeSignal?.view.lines[0]!.plies;
        if(!beforeSignal||!beforeSignal.rewind&&baseline&&beforeSignal.view.lines.length===1&&state.lines.length===1&&
          plies.length===baseline.length+1&&plies.at(-1)?.origin==="seen"&&
          baseline.every((p,i)=>p===plies[i]))beforeSignal=Object.freeze({view:state,rewind:null});
      }
    }
    set({board:frame,at,frames:state.frames+1,changes:state.changes+Number(changed)},false);
    if(state.stage==="waiting"&&frame!==start.board)return ok(state);
    if(state.stage==="reconnect"&&frame!==current(state).board)return ok(changed?set({}):state);
    if(!changed&&state.stage!=="ready"&&state.stage!=="reconnect"&&state.stage!=="waiting")return ok(state);
    if(changed&&centre(frame)){
      if(beforeSignal){
        const {lines,common,confirmed,uncertainFrom,reviewFrom,pendingCastle,possibleEnd,restore}=beforeSignal.view;
        returnTo=beforeSignal.rewind;beforeSignal=null;
        shadows=frozen([]);evidence=frozen([]);
        set({lines,common,confirmed,uncertainFrom,reviewFrom,pendingCastle,possibleEnd,restore},false);
      }
    }
    if(state.stage==="reconnect"){
      // A lifted piece may be back on its old sensor after being bumped
      // back from the neighbouring square during a break.
      const pending=recovery;
      recovery=null;
      if(pending?.anchor.stage==="ready"&&pending.anchor.lines.some(l=>{
        if(l.plies.at(-4)?.step.before.board===frame)return true;
        // Three observed moves can also be the end of a shuttle. Check
        // whether one legal move now re-enters that same three-ply line.
        const first=l.plies.at(-3)?.step,last=l.plies.at(-1)?.step;
        return first&&last&&first.from===last.to&&first.to===last.from&&
          solver.direct(end(l),first.before.board).length>0;
      })){
        // An identical report cannot distinguish a quiet link from a cycle.
        preserveGap(pending.anchor,pending.anchor.common);
      }
      if(pending?.anchor.board && (pending.anchor.stage==="moving"||pending.anchor.stage==="disturbed") && !returnTo){
        const before=pending.anchor.board;
        const changed=differences(frame,before);
        // One lifted piece may coincide with the repair of an unrelated
        // knock. Remove only that exact one-square displacement.
        const held=changed.filter(i=>{
          if(before[i]!==".")return false;
          if(changed.length===1)return true;
          if(changed.length!==3)return false;
          const repaired=cells(before.slice(0,i)+frame[i]+before.slice(i+1));
          return repaired.kind==="ok"&&displacement(current(pending.anchor),repaired.value,pending.anchor.lines[0]!.plies,at)!==null;
        });
        const from=held[0];
        if(held.length===1&&from!==undefined){
          const paths:Line[]=[];
          for(const source of pending.lines){
            const p=end(source);
            if(p.board!==frame||side(p.board[from]!)!==p.turn)continue;
            if(source.plies.length>=maximumPlies){preserveGap(pending.anchor);break}
            for(const m of solver.moves(p,from))if(!m.castle&&!m.promotion&&p.board[m.to]==="."&&
              Math.abs(m.to%8-from%8)<=1&&Math.abs((m.to>>3)-(from>>3))<=1)
              paths.push(extend(source,[m],at,"gap"));
          }
          if(paths.length){
            if(paths.length+pending.lines.length>limits.branches)preserveGap(pending.anchor);
            else {
              recovery=Object.freeze({...pending,lines:frozen([...pending.lines,...paths])});
              return ok(set({stage:"disturbed",uncertainFrom:pending.anchor.confirmed,
                note:"The lifted piece is back on its old square. Waiting for the next move to distinguish a repair."}));
            }
          }
        }
      }
    }
    if(exchange&&changed&&!centre(frame)){
      if(lostMaterial(frame,current(state).board))preserveGap(exchange);
      exchange=null;
    }
    if(recovery&&changed&&!centre(frame))return ok(track(recovery,frame,at,previous));
    const optional=state.possibleEnd;
    const latest=state.lines[0]!.plies.at(-1);
    if(changed&&previous&&!returnTo&&!optional.length&&state.lines.length===1&&latest?.step.capture&&
       at-latest.at<=1500&&differences(latest.step.after.board,frame).length===4&&
       frozenOvershoot(latest.step,frame,recent.filter(v=>v.at>=latest.at).map(v=>v.board!),solver))
      return ok(set({stage:"moving",note:"The capturing piece may still be sliding past a duplicate sensor. Waiting for the landing."}));
    // A surplus tag can be an old square that has yet to clear. It
    // cannot by itself establish the return of a displaced piece.
    const restoredLift=shadows.some(group=>group.some(s=>s.to===null&&frame[s.from]===s.tag));
    if(changed&&(returnTo===null||optional.length||shadows.length)&&(restoredLift||!lostMaterial(frame,current(state).board))){
      const rollback=returnTo===null?null:end(returnTo.sources[0]!);
      const resuming=rollback&&solver.direct(rollback,frame).length>0;
      const moving=current(state);
      const sources=previous===moving.board&&state.stage==="ready"?state.lines:
        optional.length&&previous===end(optional[0]!).board?optional:[];
      // A physical disturbance belongs to the full set of histories that
      // reached this placement. Keep their turn, castling and en passant rights
      // separate while checking each observation.
      const valid=(group:readonly (Shadow|null)[])=>frozen(group.filter((s):s is Shadow=>!!s));
      const born=valid(sources.map(l=>displacement(end(l),frame,l.plies,at)));
      const live=shadows.map(group=>valid(group.map(s=>follow(s,frame,at,solver)))).filter(group=>group.length);
      const inPlay=live.filter(group=>!group[0]!.restored);
      shadows=frozen((born.length?[born,...inPlay]:inPlay).slice(0,6));
      // A displaced king next to the other one starts a real timer. Track
      // play behind the gesture in case the king returns before signature.
      if(centre(frame))return ok(attempt(frame,at,previous,priorAt));
      function consistent(group:Alternatives){
        const first=group[0]!;
        return group.every(s=>s.plies.length<=maximumPlies&&s.position.board===first.position.board);
      }
      const resumed=live.filter(group=>group[0]!.restored&&(group[0]!.corner||group[0]!.plies.length>group[0]!.baseline)&&consistent(group));
      const resume=resumed[0];
      const resolved=resume?.[0];
      const restoring=resolved?.landed&&previous?.[resolved.plies.at(-1)!.step.from]===".";
      const duplicate=previous&&lostMaterial(previous,moving.board);
      const approach=state.uncertainFrom===null?previous:null;
      const literal=()=>state.lines.some(l=>solver.direct(end(l),frame).length||passing(end(l),frame,solver,approach,"repair").length||
        crossingCapture(end(l),frame,solver)||duplicate&&solver.overlap(end(l),frame).length);
      // Two short opposing explanations can settle on the same report.
      // Prefer the one that changed fewer earlier moves, but retain both.
      if(resumed.length>1&&resumed.every(group=>group[0]!.complete)){
        const paths=new Map<string,Line>();
        for(const group of resumed)for(const candidate of group){
          const key=candidate.plies.map(p=>p.step.uci).join(" ");
          if(!paths.has(key))paths.set(key,line(candidate.plies));
        }
        if(paths.size>limits.branches)return ok(set({stage:"limit",note:"Too many possible displacements. Keep the original readings."}));
        if(paths.size>1)return ok(seen([...paths.values()],at,"corrected"));
      }
      if(resume&&resolved?.corner&&resolved.complete){
        // Returning the bumped knight can itself look like a new
        // displacement in the opposite direction. Retire that echo.
        shadows=frozen(inPlay);
        return ok(seen(resume.map(s=>line(s.plies)),at,"corrected"));
      }
      if(resume&&resolved&&(restoring||!literal())){
        // If treating the nudge as a move required rewriting the
        // original landing, its return corroborates that first landing.
        const shifted=state.lines.every(l=>{
          const changed=l.plies[resolved.baseline-1];
          return changed?.origin==="corrected"&&changed.step.to===resolved.to&&
            resolved.plies[resolved.baseline-1]?.step.to===resolved.from;
        });
        // When a player actually plays to an earlier overshoot square,
        // the opponent may already have lifted a reply. That lift fits
        // the new turn and cannot certify a repair of the earlier one.
        if(!resolved.complete&&shifted&&state.stage==="ready"&&previous===moving.board&&
           state.lines.every(l=>solver.overlap(end(l),frame).length))
          return ok(attempt(frame,at,previous,priorAt));
        const lifted=shifted&&resolved.landed&&previous&&solver.partial(moving,previous)
          .some(m=>m.uci===resolved.plies.at(-1)!.step.uci);
        if(resolved.complete&&(!shifted&&previous===moving.board&&state.stage==="ready"||
            shifted&&resolved.landed&&(resolved.plies.length===resolved.baseline+1||duplicate||lifted))){
          const exact=inferred(state.lines,frame,at);
          if(!exact||exact.length+resume.length>limits.branches)
            return ok(set({stage:"limit",note:"Too many ways to distinguish a repeated move from a correction. Keep the original readings."}));
          if(exact.length)return ok(seen([...exact,...resume.map(s=>line(s.plies))],at,"gap"));
          if(duplicate&&shifted){
            const m=resolved.plies.at(-1)!.step;
            const reply=solver.moves(moving,m.from).find(s=>s.uci===m.uci);
            if(reply&&passing(reply.after,frame,solver,null).length)
              return ok(set({stage:"moving",note:"Another piece may still be passing through its earlier square."}));
          }
        }
        const changedHistory=state.lines.length!==1||state.lines[0]!.plies.some((p,i)=>p.step.uci!==resolved.plies[i]?.step.uci);
        if(!resolved.complete&&changedHistory&&state.lines.length===1&&
          commonPrefix([state.lines[0]!,line(resolved.plies)])<state.confirmed)
          return ok(attempt(frame,at,previous,priorAt));
        const former=state.lines[0]!;
        const settled=seen(resume.map(s=>line(s.plies)),at,changedHistory?"corrected":"seen");
        if(settled.stage==="limit")return ok(settled);
        if(!resolved.complete){
          return ok(set({stage:"moving",confirmed:Math.min(settled.confirmed,commonPrefix([former,line(resolved.plies)])),note:"A displaced piece returned while the next player was lifting a piece."}));
        }
        if(changedHistory)return ok(set({note:"A displaced piece returned. Rechecked the intervening moves.",reviewFrom:null}));
        return ok(settled);
      }
      const lift=inPlay.some(group=>group.some(x=>!x.complete&&x.plies.length>x.baseline&&x.position.fen===moving.fen));
      if(lift&&!resuming&&!literal()){
        // With the displaced piece restored in the hypothesis, only a lift
        // remains. Seeing the same misplaced piece again is not a new arrival.
        return ok(set({stage:"disturbed",note:"Another piece is lifted while a displaced piece is still being corrected."}));
      }
      // A more recent neighbouring move may also be a plausible bump. Prefer
      // the repair which has tracked the longest uninterrupted sequence.
      const span=(group:Alternatives)=>group[0]!.plies.length-group[0]!.baseline;
      const continuing=inPlay.filter(group=>group[0]!.to!==null&&group[0]!.landed&&consistent(group)).sort((a,b)=>span(b)-span(a))[0];
      const movingOn=continuing?.[0];
      if(continuing&&movingOn&&!resuming&&!literal()){
        if(optional.some(l=>solver.direct(end(l),frame).length||solver.overlap(end(l),frame).length))
          return ok(attempt(frame,at,previous,priorAt));
        // A lift at the handover does not favour a displaced piece over
        // an ordinary continuation that accounts for the same landing.
        const lifting=previous&&differences(moving.board,previous).every(i=>previous[i]===".");
        if(lifting&&(solver.overlap(moving,frame).length||
          limits.plies>=2&&solver.gap(moving,frame,2,limits).routes.some(([first])=>
            previous===moving.board||first&&previous?.[first.from]===".")||
          landed(moving,frame,solver).some(m=>previous[m.to]!==frame[m.to]&&
            differences(m.after.board,frame).every(i=>previous[i]===frame[i]))))
          return ok(attempt(frame,at,previous,priorAt));
        const safe=Math.min(state.uncertainFrom??state.confirmed,movingOn.baseline,
          commonPrefix([state.lines[0]!,line(movingOn.plies)]));
        const changedHistory=state.lines[0]!.plies.some((p,i)=>p.step.uci!==movingOn.plies[i]?.step.uci);
        const next=seen(continuing.map(s=>line(s.plies)),at,changedHistory?"corrected":"disturbed");
        if(next.stage==="limit")return ok(next);
        return ok(set({stage:"disturbed",uncertainFrom:safe,note:"A piece may be one square away. Kept the moves around it provisional."}));
      }
    }
    return ok(attempt(frame,at,previous,priorAt));
  }
  let recent:readonly View[]=frozen([]);
  let delayed:ReturnType<typeof lagged|typeof staleSource>;
  function observed(frame:Placement,at:number):Parsed<View>{
    const before=state;
    const result=observe(frame,at);
    if(before.board!==frame&&result.kind==="ok")changedAt=at;
    // Scratch replays cannot start another replay. Explicit search limits
    // do not grant an extra budget for retrospective reconstruction.
    if(restore||policy||result.kind!=="ok"||before.board===frame)return result;
    const priorGuess=delayed;
    delayed=undefined;
    if(!before.board||before.stage==="waiting"||before.stage==="reconnect"||before.stage==="signal"||
       before.stage==="takeback"&&!recent.some(v=>v.board&&["K","k"].some(tag=>v.board!.indexOf(tag)!==v.board!.lastIndexOf(tag)))||
       before.reviewFrom!==null||unresolved||recovery||landing){
      recent=frozen([]);
      return result;
    }
    // The trace stays unmodified. Keep at most 16 distinct observed boards.
    recent=frozen([...recent.slice(-15),before]);
    if(before.stage==="ready"&&state.stage==="ready"&&state.lines.length===1)return result;
    if(state.stage==="takeback"&&returnTo&&state.possibleEnd.length===0){
      const crossed=returned(recent,frame,solver,protectedCount)??transit(recent,frame,at,solver,protectedCount);
      // A late tag can reveal a legal reversal by both players. Other
      // routes may invent an extra stop for the same sliding piece.
      const returns=crossed?.routes.filter(route=>route.length===2&&crossed.from>=2&&route.every((m,i)=>{
          const previous=crossed.prior.lines[0]!.plies[crossed.from-2+i]!.step;
          return previous.from===m.to&&previous.to===m.from;
      }));
      const replay=returns?.length?returns:crossed?.routes.every(r=>r.length===3&&r[0]!.from===r[2]!.to)?crossed.routes:undefined;
      if(crossed&&replay&&replay.length<=limits.branches){
        const origin=crossed.prior.lines[0]!;
        const prefix=line(origin.plies.slice(0,crossed.from),origin.penalty);
        const options=replay.map(route=>extend(prefix,route,at,"gap"));
        return ok(set({possibleEnd:frozen(options),note:"The earlier position may also be a repetition. Waiting for the next move."}));
      }
    }
    if(state.stage!=="takeback"&&state.stage!=="signal"&&!state.pendingCastle){
      const crossed=transit(recent,frame,at,solver,protectedCount)??joined(recent,state,frame,solver,protectedCount,limits);
      if(crossed){
        const {prior,from,routes}=crossed;
        // A slide can bend around a corner over several turns. Keep
        // both witnessed stops when a shorter route requires a
        // completely unseen turn on a different file or diagonal.
        if(state.stage==="ready"&&state.lines.some(l=>{
          const [a,firstReply,b,reply,last]=l.plies.slice(from);
          return a&&b&&reply&&last?.origin==="seen"&&a.step.to===b.step.from&&b.step.to===last.step.from&&
            a.at<b.at&&b.at<reply.at&&reply.at<last.at&&"rbq".includes(a.step.before.board[a.step.from]!.toLowerCase())&&
            routes.every(r=>r.length===3&&r[0]!.from===a.step.from&&r[2]!.to===last.step.to&&
              (!sameRay(r[0]!,a.step.to)||firstReply?.origin==="seen"&&firstReply.step.to===reply.step.from&&
                firstReply.at<b.at&&r[1]!.from===firstReply.step.from&&!sameRay(r[1]!,firstReply.step.to)))&&
            [a,b].every(p=>recent.some(v=>v.at>=p.at&&v.at<reply.at&&v.board?.[p.step.from]==="."&&
              v.board[p.step.to]===p.step.after.board[p.step.to]));
        }))return result;
        const prefix=line(prior.lines[0]!.plies.slice(0,from),prior.lines[0]!.penalty);
        const options=routes.map(route=>extend(prefix,route,at,"gap"));
        if(crossed.lifted&&state.stage==="moving"&&!state.possibleEnd.length){
          return ok(set({possibleEnd:frozen(options),uncertainFrom:Math.min(from,state.uncertainFrom??Infinity),
            note:"The reported lift could also be an exchange. Waiting for the next landing."}));
        }
        const fresh=options.filter(a=>!state.lines.some(b=>commonPrefix([a,b])===a.plies.length&&a.plies.length===b.plies.length));
        // The piece may really have moved again after a reply. An
        // observed first stop and a fresh lift support that turn order.
        const exact=state.stage==="ready"?state.lines.filter(l=>{
          if(commonPrefix([l,prior.lines[0]!])<Math.min(prior.confirmed,from))return false;
          if(l.plies.length<=options[0]!.plies.length)return true;
          // An isolated lift and landing can extend multiple histories
          // through a gap. Keep those witnessed continuations alongside
          // a shorter reconstruction of the same position.
          const landed=l.plies.at(-1);
          if(before.stage==="moving"&&before.lines.length>1&&landed?.origin==="seen"&&landed.at===at&&
            before.board?.[landed.step.from]==="."&&differences(landed.step.before.board,before.board).length===1&&
            before.lines.some(b=>b.plies.length+1===l.plies.length&&commonPrefix([b,l])===b.plies.length))return true;
          const stop=l.plies[from],reply=l.plies[from+1],last=l.plies[from+2];
          return l.plies.length===from+3&&stop&&reply&&last&&last.origin==="seen"&&
            stop.step.to===last.step.from&&stop.at<reply.at&&reply.at<last.at&&
            routes.some(r=>r.length===2&&r[0]!.from===stop.step.from&&r[0]!.to===last.step.to&&r[1]!.uci===reply.step.uci);
        }):[];
        if(fresh.length&&fresh.length+exact.length<=limits.branches){
          if(!crossed.follow)recent=frozen([]);
          shadows=frozen([]);beforeSignal=null;
          return ok(seen([...exact,...fresh],at,"corrected"));
        }
      }
      const pair=hidden(recent,frame,at,solver,protectedCount);
      if(pair&&!(state.stage==="moving"&&crossingCapture(current(state),frame,solver))&&
        state.lines.every(l=>l.plies.length>pair.source.plies.length+1||end(l).board!==frame)){
        const prefix=line(pair.source.plies.slice(0,-1),pair.source.penalty);
        const exchange=extend(prefix,[pair.alt,pair.reply],at,"gap");
        // After a detour the live line may end at a provisional stop.
        // An apparent capture there can still be the same piece on its
        // way to the witnessed target. Keep both until the next landing.
        if(state.stage==="moving"&&pair.reply.capture&&pair.reply.after.board===frame&&
           !state.possibleEnd.length&&crossingCapture(end(pair.source),frame,solver,pair.reply.from))
          return ok(set({possibleEnd:frozen([exchange]),uncertainFrom:Math.min(prefix.plies.length,state.uncertainFrom??Infinity),
            note:"The capture may still be moving. Waiting for the next landing."}));
        if(!pair.inbound)recent=frozen([]);
        shadows=frozen([]);beforeSignal=null;
        const matched=seen([exchange],at,"corrected");
        return ok(pair.reply.after.board===frame||matched.stage==="limit"?matched:set({
          stage:"moving",note:"A reply landed during a delayed exchange. Waiting for the next landing."}));
      }
    }
    // A possible capture can still be resolved by a late victim
    // removal. Only defer quiet revisions during a crossing.
    const disputed=state.uncertainFrom;
    if(state.stage==="moving"&&disputed!==null&&state.possibleEnd.some(l=>{
      const tail=l.plies.at(-1);
      return tail?.at===at&&!tail.step.capture&&tail.step.after.board===frame&&l.plies[disputed]?.origin==="corrected";
    }))return result;
    const resumed=priorGuess&&(before.stage!=="ready"||state.stage==="takeback")&&recent.includes(priorGuess.anchor)&&at-priorGuess.anchor.at<1600&&
      priorGuess.snapshots.length<16?Object.freeze({...priorGuess,snapshots:frozen([...priorGuess.snapshots,Object.freeze({board:frame,at})])}):undefined;
    // Prefer a pending correction while its refreshed square still
    // agrees. Another contact can supersede it once the piece moves on.
    const consistent=resumed&&resumed.landing===frame[resumed.index];
    const guess=staleSource(recent,frame,at,solver,protectedCount)??
      (consistent?resumed:lagged(recent,frame,at,solver)??resumed);
    if(!guess||state.stage==="takeback"&&guess!==resumed||state.stage==="signal"||state.pendingCastle)return result;
    const trial=assemble(start,policy,{view:guess.anchor,protectedCount:Math.max(protectedCount,
      Math.min(guess.anchor.confirmed,guess.anchor.common-1))});
    for(const scan of guess.snapshots){
      const x=trial.observe(scan.board,scan.at);
      if(x.kind==="invalid")return result;
    }
    const alternate=trial.view();
    if(alternate.stage==="unmatched"&&state.stage==="ready"&&invisibleReturn(state,guess.anchor.common)){
      preserveGap(guess.anchor,guess.anchor.common);
      return ok(set({note:"The delayed reading conflicts with the inferred return of a piece. Kept the earlier score for review."}));
    }
    // A pawn two ranks ahead can have taken one turn or two. A partial
    // reply does not settle that distinction, even after retiming.
    const lift=alternate.stage==="moving"&&state.stage!=="ready"&&
      !alternate.lines.some(l=>l.plies.length>guess.anchor.common&&doubleAdvance(l.plies.at(-1)!.step))&&
      solver.partial(current(alternate),frame).length>0;
    const crossing=alternate.stage==="moving"&&alternate.lines.length===1?
      crossingCapture(current(alternate),frame,solver):undefined;
    if((alternate.stage!=="ready"&&!lift&&!crossing)||alternate.board!==frame||alternate.pendingCastle||alternate.uncertainFrom!==null){
      // A repaired piece can disprove the very position used as a
      // timing reference. Do not carry that stale guess into a new turn.
      const repaired=state.stage==="ready"&&state.lines.every(l=>commonPrefix([l,guess.anchor.lines[0]!])<guess.anchor.common);
      if(!repaired&&(alternate.stage==="moving"||alternate.stage==="disturbed")&&alternate.lines.length===1&&
        alternate.lines[0]!.plies.length>=guess.anchor.common&&alternate.reviewFrom===null)delayed=guess;
      return result;
    }
    if(invisibleReturn(alternate,guess.anchor.common))return result;
    // A later lift and a frozen crossing can produce the same moving
    // position. Replay both until the next actual landing distinguishes them.
    if(crossing&&before.stage==="ready"&&state.stage==="moving"&&solver.partial(current(state),frame).length){
      delayed=guess;
      return result;
    }
    if(guess.taken&&(!crossing||crossing.before.board[crossing.to]!==guess.taken)&&alternate.lines.some(l=>!l.plies.slice(Math.max(0,guess.anchor.common-1))
      .some(({step:m})=>m.capture&&m.before.board[m.to]===guess.taken)))return result;
    const other=alternate.lines;
    // A complete delayed reconstruction can still compete with a
    // deliberate lift or slide in the latest position. Wait for the
    // landing before replacing the observed moves with a capture.
    if(state.stage==="moving"&&alternate.stage==="ready"&&
      state.lines.length===1&&alternate.lines.length===1&&
      other[0]!.plies.length>=state.lines[0]!.plies.length&&
      (guess.taken||resumed!==guess&&other[0]!.plies.at(-1)?.step.capture)&&
      (solver.partial(current(state),frame).length||crossingCapture(current(state),frame,solver))){
      return result;
    }
    if(resumed===guess&&state.stage==="ready"&&other[0]!.plies.length>=state.lines[0]!.plies.length)return result;
    if(crossing&&state.stage==="ready"&&state.lines.some(l=>l.plies.length<=other[0]!.plies.length+1))return result;
    const fresh=other.filter(a=>!state.lines.some(b=>a.plies.length===b.plies.length&&commonPrefix([a,b])===a.plies.length));
    if(!fresh.length)return result;
    // Prefer a witnessed transfer to adding turns just to accommodate a
    // stale square. A split pawn advance is an actual longer alternative.
    const shorter=state.lines.every(l=>l.plies.length>other[0]!.plies.length&&
      !splitAdvance(l.plies.slice(guess.anchor.common).map(p=>p.step)));
    // Two alternating handovers can leave the earlier square empty
    // exactly when the reply lands. A fresh move from that square
    // belongs to the next turn, even if a shorter slide also fits.
    const handover=shorter&&state.stage==="ready"&&state.lines.some(l=>{
      const [a,b,c]=l.plies.slice(-3);
      return a?.origin==="overlap"&&b?.origin==="overlap"&&c?.at===at&&
        a.at<b.at&&b.at<c.at&&c.step.from===a.step.to&&before.board?.[c.step.from]==="."&&
        fresh.some(t=>t.plies.length===l.plies.length-1&&t.plies.at(-1)?.step.uci===b.step.uci&&
          t.plies.at(-2)?.step.from===a.step.from&&t.plies.at(-2)?.step.to===c.step.to);
    });
    const all=handover?[...state.lines,...fresh]:state.stage==="ready"&&!shorter?[...fresh,...state.lines]:[...other];
    if(all.length>limits.branches)return result;
    recent=frozen([]);shadows=frozen([]);beforeSignal=null;
    if(alternate.reviewFrom!==null)preserveGap(alternate,alternate.reviewFrom);
    const revised=seen(all,at,"corrected");
    return ok(set({note:"A delayed reading on "+guess.name+" can explain the earlier movement. Checked the intervening reports.",
      stage:alternate.stage,candidates:alternate.candidates,confirmed:Math.min(revised.confirmed,alternate.confirmed)}));
  }
  // First let the timing repairs consume the original observations.
  // Only then challenge a legal line built from unwitnessed stops.
  function checked(frame:Placement,at:number):Parsed<View>{
    const previous=state;
    const result=observed(frame,at);
    if(!restore&&!policy&&result.kind==="ok"&&previous.board!==frame&&
       !previous.pendingCastle&&!previous.restore&&previous.reviewFrom===null&&!recovery&&!landing&&!unresolved&&
       (previous.stage==="ready"||previous.stage==="moving"||previous.stage==="disturbed")&&
       state.stage!=="signal"&&state.stage!=="takeback"&&state.reviewFrom===null&&!state.restore){
      const base=previous.lines[0]!,from=base.plies.length-3;
      const last=base.plies.at(-1)?.step;
      if(last&&last.before.board[last.from]!.toLowerCase()==="n"&&from>=protectedCount&&previous.common>=from&&
          previous.lines.every(l=>l.plies.length===base.plies.length&&
        l.plies[from]!.step.from===base.plies[from]!.step.from&&l.plies[from+1]!.step.uci===base.plies[from+1]!.step.uci)){
        const paths=corner(base.plies,frame,at,solver);
        if(paths?.length){
          const readings=recent.filter(v=>v.at>=base.plies[from]!.at-1100).map(v=>v.board!);
          const prefix=line(base.plies.slice(0,from),base.penalty);
          const options=paths.map(r=>extend(prefix,r,at,"gap",score(r,readings)));
          if(state.stage==="ready")for(const l of state.lines){
            if(!options.some(x=>x.plies.length===l.plies.length&&commonPrefix([x,l])===x.plies.length))options.push(l);
          }
          if(options.length<=limits.branches){
            // If the old endpoint was a real stop and the new one
            // merely a bump, the tag can return during the next turn.
            const prior=previous.lines.flatMap(l=>{
              const slip=displacement(end(l),frame,l.plies,at);
              return slip?[Object.freeze({...slip,corner:true})]:[];
            });
            shadows=prior.length?frozen([frozen(prior)]):frozen([]);
            delayed=undefined;beforeSignal=null;
            return ok(seen(frozen(options.sort((a,b)=>a.penalty-b.penalty)),at,"corrected"));
          }
        }
      }
    }
    if(!restore&&!policy&&result.kind==="ok"&&previous.board!==frame&&!state.pendingCastle&&
       !state.possibleEnd.length&&!recovery&&!landing&&!unresolved&&state.reviewFrom===null&&
       ["disturbed","limit","unmatched","moving"].includes(state.stage)){
      const fit=witnessed(recent,frame,at,solver,limits);
      const last=fit?.anchor.lines[0]!.plies.at(-1)?.step;
      // A stationary knock can itself look like a legal turn. Do not
      // reinstall that guess after the live line has already revised it.
      // An exchange can hide the preceding move. Only reopen that
      // anchor if every continuation independently explains a capture
      // of the first mover on the same square.
      const exchangeFit=fit?.continuations.every(({route:[a,b]})=>a&&b?.capture&&a.to===b.to);
      if(fit&&fit.anchor.common>=protectedCount&&(!last||exchangeFit||frame[last.to]!==last.after.board[last.to]||
        commonPrefix([state.lines[0]!,fit.anchor.lines[0]!])>=fit.anchor.common)){
        const options=fit.continuations.map(({source,route})=>extend(source,route,at,"gap"));
        if(options.every(l=>l.plies.length<=maximumPlies)){
          recent=frozen([]);delayed=undefined;shadows=frozen([]);beforeSignal=null;
          return ok(seen(frozen(options),at,"gap"));
        }
      }
    }
    if(result.kind!=="ok"||previous.board===frame||restore||policy||state.stage!=="ready"||
       previous.stage==="reconnect"||state.pendingCastle||
       state.reviewFrom!==null||state.possibleEnd.length||recovery||landing)return result;
    const shorterFit=sensors.shorter(state,protectedCount,limits);
    if(shorterFit&&state.lines.length+shorterFit.routes.length<=limits.branches){
      const first=state.lines[0]!;
      const start=line(first.plies.slice(0,shorterFit.from),first.penalty);
      const extra=shorterFit.routes.map(r=>extend(start,r,at,"gap"));
      return ok(seen(frozen([...extra,...state.lines]),at,"corrected"));
    }
    const pairs:Line[]=[];
    for(const l of state.lines){
      const pair=directCapture(l.plies,at,protectedCount,solver);
      if(!pair)continue;
      const candidate=extend(line(l.plies.slice(0,pair.from),l.penalty),pair.steps,at,"gap");
      if(![...pairs,...state.lines].some(x=>x.plies.length===candidate.plies.length&&
        commonPrefix([x,candidate])===x.plies.length))pairs.push(candidate);
    }
    if(pairs.length&&pairs.length+state.lines.length<=limits.branches)
      return ok(seen(frozen([...pairs,...state.lines]),at,"corrected"));
    if(state.lines.length!==1)return result;
    const match=state.lines[0]!;
    const trip=secondTrip(recent,state,protectedCount,solver,limits);
    if(trip&&trip.continuations.length<limits.branches){
      const options=trip.continuations.map(({source,route})=>extend(source,route,at,"gap"));
      return ok(seen(frozen([...options,match]),at,"corrected"));
    }
    // En passant and a capture after a single push leave identical
    // boards. A doubled tag or a gap through the reply can make a
    // short advance look long too. Keep both on a fast handover.
    for(let i=Math.max(protectedCount,match.plies.length-4);i+1<match.plies.length;i++){
      const pawn=match.plies[i]!,reply=match.plies[i+1]!;
      const m=pawn.step;
      if(at-pawn.at>1100||!reply.step.capture||m.capture||m.before.board[m.from]!.toLowerCase()!=="p"||
        reply.step.before.board[reply.step.from]!.toLowerCase()!=="p")continue;
      const unit=m.before.turn==="w"?-8:8;
      if((m.from>>3)!==(m.before.turn==="w"?6:1)||reply.step.to!==m.from+unit)continue;
      const long=doubleAdvance(m);
      if(long?!(sensors.possiblePawnReturn(pawn,reply,at)||reply.origin==="gap"):
        !sensors.pawnContact(pawn,reply.step,at,m.from+2*unit)&&!sensors.pawnContact(pawn,reply.step,at,m.from+3*unit))continue;
      const other=solver.moves(m.before,m.from).find(p=>p.to===m.from+unit*(long?1:2));
      const take=other&&solver.direct(other.after,reply.step.after.board).find(p=>p.uci===reply.step.uci);
      if(!other||!take||take.after.fen!==reply.step.after.fen)continue;
      const variant=line([...match.plies.slice(0,i),
        Object.freeze({...pawn,step:other}),Object.freeze({...reply,step:take}),...match.plies.slice(i+2)],match.penalty);
      return ok(seen(frozen([match,variant]),at,"corrected"));
    }
    const last=match.plies.at(-1);
    if(last?.origin==="corrected"&&last.at===at&&previous.stage==="moving"){
      const back=excursion(recent,last.step,at,solver,protectedCount);
      if(back&&back.routes.length<limits.branches){
        const start=back.prior.lines[0]!;
        return ok(seen(frozen([...back.routes.map(r=>extend(start,r,at,"gap")),match]),at,"corrected"));
      }
    }
    // The opening move of a round trip can be inferred with the
    // preceding exchange. Its first position was never read on its
    // own, so a return to it can also be a physical rollback.
    const n=match.plies.length-4;
    if(n>=protectedCount&&n>0){
      const first=match.plies[n]!;
      if(first.origin==="gap"&&first.at===match.plies[n-1]!.at&&first.step.before.board===frame)
        return ok(seen(frozen([match,line(match.plies.slice(0,n),match.penalty)]),at,"corrected"));
    }
    const early=sensors.earlierLift(match.plies,at,protectedCount);
    if(early&&limits.branches>1){
      const start=line(match.plies.slice(0,early.from),match.penalty);
      const other=line(match.plies,match.penalty+1);
      return ok(seen(frozen([extend(start,early.steps,at,"gap"),other]),at,"corrected"));
    }
    const swap=sensors.knights(match.plies,at,protectedCount);
    if(swap){
      const start=line(match.plies.slice(0,-3),match.penalty);
      return ok(seen(frozen([extend(start,swap,at,"gap"),match]),at,"corrected"));
    }
    const turn=sensors.secondTurn(match.plies,at,protectedCount);
    if(turn){
      const extra=turn.map(t=>extend(line(match.plies.slice(0,t.from),match.penalty),t.steps,at,"gap"));
      return ok(seen(frozen([...extra,match]),at,"corrected"));
    }
    const shorter=twoSlides(match.plies,at,protectedCount,solver);
    if(!shorter)return result;
    const start=line(match.plies.slice(0,shorter.from),match.penalty);
    return ok(seen(frozen([extend(start,shorter.steps,at,"gap"),match]),at,"corrected"));
  }
  function interrupt(){
    lastRepeat=-Infinity;sampling=false;changedAt=-Infinity;
    delayed=undefined;
    recent=frozen([]);
    if(state.stage!=="reconnect"&&state.stage!=="waiting"&&(!returnTo||state.possibleEnd.length||shadows.length)){
      const lines=recovery?.lines??frozen([...state.lines,...state.possibleEnd,...shadows.flatMap(group=>group.map(s=>line(s.plies)))]);
      recovery=Object.freeze({anchor:recovery?.anchor??state,lines,changes:0,absent:null});
    }
    beforeSignal=null;
    evidence=frozen([]);
    shadows=frozen([]);
    // A witnessed rewind is historical evidence. It carries no connection
    // state. Never let it silently decide a possible repetition on resume.
    if(state.possibleEnd.length||returnTo&&returnTo.common<protectedCount||
      !["moving","takeback","reconnect"].includes(state.stage))returnTo=null;
    if(state.stage==="waiting")return set({board:null});
    return set({stage:"reconnect",board:null,possibleEnd:frozen<Line>([]),candidates:frozen([]),restore:0,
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
      evidence=frozen([]);shadows=frozen([]);returnTo=null;protectedCount=plies.length;
      return ok(reviewed({stage:"ready",possibleEnd:frozen<Line>([]),lines:frozen([line(plies)]),confirmed:plies.length,common:plies.length,candidates:frozen([]),
        pendingCastle:false,uncertainFrom:null,reviewFrom:null,note:"Operator restored the score. The original reports remain in the trace.",restore:0,revisions:state.revisions+1}));
    }
    if(cmd.action==="bridge"&&state.stage==="reconnect"&&state.board)
      return ok(bridge(state.board,state.at));
    if(cmd.action==="takeback"&&state.stage==="takeback"&&returnTo!==null){
      const {sources,common}=returnTo;
      evidence=frozen([]);shadows=frozen([]);returnTo=null;protectedCount=common;
      return ok(reviewed({stage:"ready",possibleEnd:frozen<Line>([]),lines:sources,confirmed:common,common,
        pendingCastle:false,uncertainFrom:null,reviewFrom:null,note:"Takeback recorded. Earlier evidence remains in the trace.",restore:0,revisions:state.revisions+1}));
    }
    if(state.stage!=="ready"&&!(cmd.action==="choose"&&state.stage==="signal"))return invalid("A review needs a complete matching board. Restore the current position first.");
    if(cmd.action==="choose"&&state.lines.length>1&&Number.isSafeInteger(cmd.index)&&cmd.index>=0){
      const chosen=state.lines[cmd.index];
      if(chosen){
        const plies=chosen.plies.map((v,i)=>i<state.common?v:Object.freeze({...v,origin:"selected" as const}));
        evidence=frozen([]);shadows=frozen([]);returnTo=null;protectedCount=plies.length;
        return ok(reviewed({reviewFrom:null,lines:frozen([line(plies)]),common:plies.length,confirmed:plies.length,pendingCastle:false,
          note:"Recorded the manually selected continuation.",revisions:state.revisions+1}));
      }
    }
    if(cmd.action==="confirm"&&state.lines.length===1){
      shadows=frozen([]);returnTo=null;protectedCount=state.common;
      return ok(reviewed({reviewFrom:null,confirmed:protectedCount,pendingCastle:false,note:"Current score confirmed by the operator."}));
    }
    return invalid("That decision is unavailable for the current position. Keep the score and review the visible choices.");
  }
  return Object.freeze({view:()=>state,observe:checked,interrupt,resolve:(version:number,cmd:Command)=>{
    const chosen=resolve(version,cmd);
    if(chosen.kind==="ok"){beforeSignal=null;recent=frozen([]);delayed=undefined;changedAt=-Infinity}
    return chosen;
  }});
}
export type Recorder=ReturnType<typeof recorder>;
export type Decision=Parameters<Recorder["resolve"]>[1];
