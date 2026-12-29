// Versioned fixture-only entry point for the GM3 inspection site.
import {examples,lesson,type Example} from "../src/examples.mts";
import {diagram,label} from "../src/diagram.mts";
import {discrepancies} from "../src/disturbance.mts";
import {current} from "../src/recorder.mts";
import {notation,rankable} from "../src/score.mts";
import {portable} from "../src/ranking.mts";
import {cells,position,squares} from "../src/board.mts";
import {defaultHold,settings,validHold,type Sample} from "../src/trace.mts";
import {laboratory} from "../src/lab.mts";
import {warning} from "../src/warning.mts";
import {sweep} from "../src/latency.mts";
import {profiles,scans,transmit,type Profile,type Injection} from "../src/faults.mts";

export const version="rook-sim/2";
export const menu=examples;
export const faults=profiles;
// This optional display operation also works on a saved JSON snapshot.
// Never insert caller-supplied SVG or use a sensor mismatch as a new game.
export function preview(frame:unknown,chosen:unknown,black:unknown,raw:unknown):string|null{
  if(!frame||typeof frame!=="object"||typeof black!=="boolean"||typeof raw!=="boolean")return null;
  const {reported,fen,marked}=frame as Record<string,unknown>;
  const signal=cells(reported),game=position(fen);
  if(signal.kind!=="ok"||game.kind!=="ok"||!Array.isArray(marked)||marked.length>4)return null;
  const indices:number[]=[];
  for(const i of marked){
    if(typeof i!=="number"||!Number.isInteger(i)||i<0||i>=64)return null;
    indices.push(i);
  }
  const selected=squares.find(k=>k===chosen);
  if(!selected&&chosen!=="")return null;
  const review=game.value,score=review.board;
  return diagram(raw?signal.value:score,{review,flip:black,selected,compare:raw?score:signal.value,
    mark:raw?Object.freeze([]):Object.freeze(indices)});
}
export function simulate(name:Example,period=0,place=0,clear=0,holdMs:number|null=defaultHold,profile:Profile="clean",seed=1,latency=0){
  if(!Number.isSafeInteger(latency)||latency<0||latency>2000)
    throw new RangeError("Use a fixed delivery delay from zero to 2,000 whole milliseconds.");
  if(!examples.some(x=>x.id===name)||![period,place,clear].every(n=>Number.isInteger(n)&&n>=0&&n<=500))
    throw new RangeError("Select a built-in example and use whole milliseconds from zero to 500.");
  if(!validHold(holdMs))throw new RangeError("Choose a result hold between 250 and 60,000 ms, or manual signing.");
  if(!profiles.some(x=>x.id===profile)||!Number.isSafeInteger(seed)||seed<0||seed>999999)
    throw new RangeError("Choose a known connection profile and a whole-number seed from 0 to 999999.");
  const demo=lesson(name);
  const frames=demo.trace.events.filter((x):x is Sample=>x.kind==="sample");
  const config=settings(demo.trace.config.start,demo.trace.config.mode,demo.trace.config.bottom,holdMs);
  const lab=laboratory(config),blocked=warning();
  const physical=profile==="sweep"?sweep(frames,period,place,clear,seed):scans(frames,period,place,clear);
  const read=(e:Injection)=>{
    const {at,index,action}=e,timer=action==="tick";
    const {phase,status:s,outcome,reason,run,last:signal,changed,signed}=lab.inject(e);
    if(outcome==="accepted"&&(action==="data"||action==="relay"))blocked.sample(s,at,at);
    else if(phase!=="online"||outcome==="rejected"||outcome==="fault")blocked.interrupt();
    const warn=blocked.tick(at,at)==="warn";
    if(!e.visible&&!signed&&!warn)return null;
    const v=s.game,plies=v.lines[0]!.plies;
    const ranking=s.decision&&rankable(v,s.decision)?portable(v):undefined;
    const choice=ranking?Object.freeze({index:v.lines.indexOf(ranking.line),method:ranking.method}):null;
    const shown=ranking?.line.plies??(s.decision?plies.slice(0,s.decision.through):plies);
    const review=s.decision?(shown.at(-1)?.step.after??config.start):current(v);
    const predicted=review.board;
    const last=shown.at(-1)?.step;
    const differences=discrepancies(predicted,signal);
    const explanation=s.signature?s.signature.incomplete?"The result is signed. Keep the trace with this partial score.":
      "The result is signed. No reason for the outcome was inferred.":s.signal?
      (s.signal.due===null?"Manual signing. The gesture proposes a result and leaves the slip open.":
        "The same kings need to stay in place for "+((s.signal.due-at)/1000).toFixed(2)+" more seconds."):v.note;
    return Object.freeze({at,timer,warn,injected:!!e.why||warn,sampledAt:timer?at:e.sampledAt??at,
      note:warn?"Board warning. The position has stayed unexplained for two seconds. The app would beep once.":e.why||demo.notes[index]!,
      event:index,action,phase,run,outcome,reason,stale:s.latest===null,
      fen:review.fen,line:shown.map(p=>p.step.uci).join(" "),marked:last?.changed??Object.freeze([]),
      physical:e.physical??e.board,reported:signal,reconstructed:predicted,alerts:differences.map(d=>d.square).join(" "),
      last:last?[squares[last.from],squares[last.to]].join(" "):"",
      observed:diagram(signal,{compare:predicted}),expected:diagram(predicted,{compare:signal,step:last}),
      confirmed:s.decision?.through??v.confirmed,common:v.common,partial:s.signature?.incomplete??false,
      moves:notation(plies.slice(0,s.decision?.through??v.common)),options:Object.freeze(v.lines.map(l=>notation(l.plies))),
      stage:v.stage,explanation,choice,changed,
      differences:Object.freeze(differences.map(d=>d.square+" · read "+label(d.reported)+", expected "+label(d.expected))),
      result:s.decision?.result??null,hold:s.signal?at-s.signal.since:null});
  };
  const records:NonNullable<ReturnType<typeof read>>[]=[];
  let previous:Injection|undefined;
  function advance(before:number){
    const alertAt=blocked.due();
    if(alertAt!==null&&alertAt<before&&previous){
      const row=read(Object.freeze({...previous,at:alertAt,action:"tick",visible:true,why:""}));
      if(row)records.push(row);
    }
    const due=lab.session().view().signal?.due;
    if(due==null||due>=before||!previous)return;
    const row=read(Object.freeze({...previous,at:due,action:"tick",visible:true,why:"The hold elapsed without another report."}));
    if(row)records.push(row);
  }
  transmit(physical,profile,seed,holdMs,Object.freeze({send(scan:Injection){
    // Every report spends the same time in transit. Unlike per-square
    // recognition delays this keeps every intermediate board intact.
    const e=Object.freeze({...scan,at:scan.at+latency,sampledAt:scan.sampledAt??scan.at});
    advance(e.at);
    const row=read(e);
    if(row)records.push(row);
    previous=e;
  }}));
  advance(Infinity);
  const simulated=lab.session(),final=simulated.view(),v=final.game;
  const match=v.common===demo.truth.length&&v.lines[0]!.plies.every((p,i)=>p.step.san===demo.truth[i]);
  // Consult the fixture only after the recorder and ranking have finished.
  const played=(l:typeof v.lines[number])=>l.plies.length===demo.truth.length&&l.plies.every((p,i)=>p.step.san===demo.truth[i]);
  const fits=v.lines.some(played);
  const choice=records.at(-1)?.choice;
  const choiceMatches=choice?played(v.lines[choice.index]!):null;
  const {stale,dropped,faults}=lab.counts();
  return Object.freeze({name,version,holdMs,profile,seed,latency,partial:final.signature?.incomplete??false,records:Object.freeze(records),
    trueLine:demo.truth.join(" "),match,fits,choiceMatches,stale,dropped,faults,cuts:final.cuts,rejected:final.rejected,format:final.format,
    resolution:match?"exact":fits?"ambiguous":"incomplete",changes:v.changes,reports:final.reports,revised:v.revisions,
    pgn:simulated.pgn("live"),confirmedPgn:simulated.pgn(),estimate:simulated.pgn("estimate"),trace:lab.trace()});
}
