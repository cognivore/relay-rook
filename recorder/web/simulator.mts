// Versioned, effect-free entry point for the GM3 inspection site. Only fixture IDs,
// sampling intervals and release delays enter the model. No BLE or file access.
import {examples,lesson,type Example} from "../src/examples.mts";
import {diagram,label} from "../src/diagram.mts";
import {discrepancies} from "../src/disturbance.mts";
import {current} from "../src/recorder.mts";
import {notation} from "../src/score.mts";
import {session} from "../src/session.mts";
import {cells,type Placement} from "../src/board.mts";
import {encode,type Sample} from "../src/trace.mts";

export const version="rook-sim/1";
export const menu=examples;
// Constant-period sampling is independent of set-down and lift lag. Each cell must
// retain its requested value long enough for the corresponding sensor delay.
export function simulate(name:Example,period=0,place=0,clear=0){
  if(!examples.some(x=>x.id===name)||![period,place,clear].every(n=>Number.isInteger(n)&&n>=0&&n<=500))
    throw new RangeError("Select a built-in example and use whole milliseconds from zero to 500.");
  const demo=lesson(name);
  const frames=demo.trace.events.filter((x):x is Sample=>x.kind==="sample");
  const simulated=session(demo.trace.config);
  const records=[];
  let signal:Placement=frames[0]!.board;
  const requested=signal.split(""),due=Array<number>(64).fill(Infinity);
  const read=(at:number,index:number)=>{
    const prior=simulated.view().game;
    const result=simulated.sample(signal,at,"simulation");
    if(result.kind==="invalid")throw new Error(result.reason);
    const s=result.value,v=s.game;
    const predicted=current(v).board;
    const last=v.lines[0]!.plies.at(-1)?.step;
    return Object.freeze({at,note:demo.notes[index]!,event:index,observed:diagram(signal,{compare:predicted}),
      expected:diagram(predicted,{compare:signal,step:last}),confirmed:v.confirmed,common:v.common,
      moves:notation(v.lines[0]!.plies.slice(0,v.common)),options:Object.freeze(v.lines.map(l=>notation(l.plies))),
      stage:v.stage,explanation:v.note,changed:v.revisions>prior.revisions,
      differences:Object.freeze(discrepancies(predicted,signal).map(d=>d.square+" · read "+label(d.reported)+", expected "+label(d.expected))),
      result:s.decision?.result??null,hold:s.signal?at-s.signal.since:null});
  };
  let cursor=0,nextSample=0;
  const finish=frames.at(-1)!.at+Math.max(place,clear);
  const times=period===0?frames.map(x=>x.at):Array.from({length:Math.ceil(finish/period)+1},(_,i)=>i*period);
  if(!period&&(place||clear))times.push(finish);
  function advance(t:number){
    if(!due.some(d=>d<=t))return;
    const next=signal.split("");
    for(let i=0;i<64;i++)if(due[i]!<=t){next[i]=requested[i]!;due[i]=Infinity}
    const b=cells(next.join(""));
    if(b.kind!=="ok")throw new Error(b.reason);
    signal=b.value;
  }
  // Keep the frame count small even for a 1 ms simulated scan. Never drop a change or a
  // confirmation. Identical heartbeats need no second copy of the diagram.
  let previous="",lastChanged=true;
  for(const t of times){
    const start=cursor;
    while(cursor<frames.length&&frames[cursor]!.at<=t){
      const f=frames[cursor++]!;
      advance(f.at);
      for(let i=0;i<64;i++)if(requested[i]!==f.board[i]){
        requested[i]=f.board[i]!;
        due[i]=signal[i]===f.board[i]?Infinity:f.at+(f.board[i]==="."?clear:place);
      }
    }
    advance(t);
    const changed=previous!==signal;
    const timed=simulated.view().signal?.due;
    if(changed||lastChanged||cursor!==start||(timed!=null&&t>=timed)||t===times.at(-1)){
      records.push(read(t,Math.max(0,cursor-1)));
    }else{
      const ok=simulated.sample(signal,t,"simulation");
      if(ok.kind==="invalid")throw new Error(ok.reason);
    }
    lastChanged=changed;previous=signal;nextSample++;
  }
  const final=simulated.view(),v=final.game;
  const match=v.common===demo.truth.length&&v.lines[0]!.plies.every((p,i)=>p.step.san===demo.truth[i]);
  const fits=v.lines.some(l=>l.plies.length===demo.truth.length&&l.plies.every((p,i)=>p.step.san===demo.truth[i]));
  return Object.freeze({name,version,records:Object.freeze(records),trueLine:demo.truth.join(" "),match,fits,
    resolution:match?"exact":fits?"ambiguous":"incomplete",changes:v.changes,reports:nextSample,revised:v.revisions,
    pgn:simulated.pgn("live"),trace:encode(simulated.trace())});
}
