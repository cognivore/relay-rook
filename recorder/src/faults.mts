import {cells,type Placement} from "./board.mts";
import type {Sample} from "./trace.mts";
import {centre} from "./result.mts";
import {transmitSpike} from "./spikes.mts";

export const profiles=Object.freeze([
  {id:"clean",title:"Pro · 36 bytes",hint:"The board reports normally. Vary the sampling interval and sensor delays separately."},
  {id:"burst",title:"Lag spike · queued reports",hint:"The link stays open while reports queue for 200–700 ms. The app receives them in order in one burst. The hold starts when the kings reach the app."},
  {id:"freeze",title:"Lag spike · frozen square",hint:"One square keeps its old reading for 200–700 ms while the others update. Watch the missing or duplicated piece clear on the next refresh."},
  {id:"sweep",title:"Staggered sensors",hint:"The board reads one rank at a time. A full scan takes the selected report interval, or 80 ms with On each change."},
  {id:"relay",title:"Relay · 38 bytes",hint:"The same positions arrive in the longer Relay Rook packet layout."},
  {id:"blackout",title:"Drop the link",hint:"Players carry on through a radio outage. A previous connection sends a stale callback after reconnect."},
  {id:"echo",title:"Duplicate and late",hint:"A previous position arrives late on the current connection, followed by repeated fresh values."},
  {id:"damage",title:"Damaged packets",hint:"A short packet, an unknown piece and a changed packet layout precede the next valid report."},
  {id:"clock",title:"Clock goes backwards",hint:"One radio event arrives with an earlier timestamp. A fresh connection starts its own clock."},
  {id:"edge",title:"Lose link before signing",hint:"On the final gesture the radio goes away 1 ms before signing. A fresh reading must restart the entire hold."},
  {id:"tear",title:"Bad tag during signing",hint:"An unreadable piece arrives just before the timer expires. No further valid readings arrive."},
  {id:"quiet",title:"Reconnect in silence",hint:"After a disconnect only the clock resumes. A late packet from the old connection must never sign the slip."},
  {id:"storm",title:"Mixed faults",hint:"Combine a dropped notification, a malformed burst, a radio outage, stale callbacks and duplicate values."},
  {id:"twice",title:"Repeated disconnects",hint:"A bad burst knocks the link out in each half of play. Each reconnect sends a stale reading, then a fresh one twice. Very short sequences can fit only one outage."}
] as const);
for(const f of profiles)Object.freeze(f);
export type Profile=typeof profiles[number]["id"];
type Scan=Readonly<{at:number;index:number;board:Placement;visible:boolean}>;
export type Scans=readonly Scan[];
// Each cell must keep the requested value until its sensor delay has elapsed.
export function scans(frames:readonly Sample[],period:number,place:number,clear:number):Scans{
  const records:Scan[]=[];
  let signal=frames[0]!.board;
  const requested=signal.split(""),due=Array<number>(64).fill(Infinity);
  let cursor=0;
  const finish=frames.at(-1)!.at+Math.max(place,clear);
  const times=period===0?[...new Set(frames.flatMap(x=>[x.at,x.at+place,x.at+clear]))].sort((a,b)=>a-b):
    Array.from({length:Math.ceil(finish/period)+1},(_,i)=>i*period);
  // Process timer expirations on the preceding observation before changing any cell.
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
    if(!period&&!changed&&cursor===start)continue;
    records.push(Object.freeze({at:t,index:Math.max(0,cursor-1),board:signal,
      visible:changed||lastChanged||cursor!==start||t===times.at(-1)}));
    lastChanged=changed;previous=signal;
  }
  return Object.freeze(records);
}

type Action="data"|"relay"|"short"|"unknown"|"wrong-layout"|"lost"|"restart"|"stale"|"tick"|"drop"|"regress";
export type Injection=Readonly<{at:number;index:number;board:Placement;visible:boolean;action:Action;why:string;
  physical?:Placement;sampledAt?:number}>;
export type VirtualBoard=Readonly<{send:(event:Injection)=>void}>;

// The virtual radio knows only the physical schedule. No chess moves, expected
// score, or resolver state are available to it.
export function transmit(source:Scans,profile:Profile,seed:number,hold:number|null,radio:VirtualBoard){
  const {send}=radio;
  const final=source.at(-1);
  if(!final)throw new Error("A simulated connection needs its initial board report. The sensor schedule was empty.");
  const changes=source.filter((frame,i)=>i===0||frame.board!==source[i-1]?.board);
  const roll=(Math.imul(seed,1664525)+1013904223)>>>0;
  if((profile==="burst"||profile==="freeze")&&changes.length>1){
    const i=1+roll%(changes.length-1);
    return transmitSpike(source,changes[i-1]!.board,changes[i]!,profile,roll,radio);
  }
  // Split at an actual change to give each outage its own fresh report.
  // The existing single-outage profiles retain their seed schedules.
  const split=profile==="twice"&&changes.length>=5?Math.floor((changes.length-1)/2):null;
  const choice=1+roll%Math.max(1,split===null?changes.length-2:split-1);
  const trigger=changes[choice]??final;
  const retry=split===null?null:split+1+(roll>>>8)%(changes.length-split-2);
  const again=retry===null?null:changes[retry];
  const mixed=profile==="storm"||profile==="twice";
  const cut=profile==="blackout"||mixed;
  const signTest=profile==="edge"||profile==="quiet"||profile==="tear";
  let lastGesture=final;
  if(signTest&&centre(final.board)){
    for(let i=source.length-2;i>=0;i--){
      const s=source[i]!;
      if(s.board.indexOf("K")!==final.board.indexOf("K")||s.board.indexOf("k")!==final.board.indexOf("k"))break;
      lastGesture=s;
    }
  }
  const offAt=lastGesture.at+(hold??3000)-1;
  function emit(scan:Scan,action:Action,why:string,at=scan.at,board=scan.board){
    send(Object.freeze({at,index:scan.index,board,action,why,visible:scan.visible||!!why}));
  }
  let previous=source[0]!.board,reconnect:Scan|null=null;
  for(const s of source){
    if(signTest&&s.at>=offAt)break;
    if(s===trigger||s===again){
      if(profile==="damage"||mixed){
        emit(s,"short","A truncated notification arrived.");
        emit(s,"unknown","A sensor reported an impossible piece code.");
        emit(s,"wrong-layout","The packet layout switched from 36 to 38 bytes.");
      }
      if(profile==="clock"){
        emit(s,"tick","The connection clock advanced.");
        emit(s,"regress","A callback carried an older time. The session stopped.");
        emit(s,"restart","The board connected again with a fresh clock.");
      }
      if(cut){
        const index=s===again&&retry!==null?retry:choice;
        const missed=profile==="twice"?1:1+(roll>>>15)%2;
        reconnect=changes[Math.min(changes.length-1,index+missed)]??final;
        emit(s,"lost","The radio link dropped. Play continued.");
      }
    }
    const resumed=reconnect!==null&&s.at>=reconnect.at;
    if(resumed){
      emit(s,"restart","Connected again. Waiting for a fresh position.");
      emit(s,"stale","An old connection returned a late position.",s.at,previous);
      reconnect=null;
    }
    if(reconnect){
      emit(s,"drop",s.visible?"This change happened while disconnected.":"");
      continue;
    }
    emit(s,profile==="relay"?"relay":"data","");
    if(profile==="echo"&&s===trigger){
      emit(s,"data","An earlier report arrived out of order on this link.",s.at,previous);
      emit(s,"data","The current reading arrived again.");
    }
    if((profile==="echo"&&s===trigger)||(mixed&&resumed))
      emit(s,"data","The board sent the same notification twice.");
    previous=s.board;
  }
  if(!signTest)return;
  if(profile==="tear"){
    emit(final,"unknown","A tag returned an impossible piece code.",offAt);
    emit(final,"tick","Time passed without a readable position.",offAt+(hold??3000)+1);
    return;
  }
  emit(final,"lost",hold!==null&&centre(final.board)?"The radio stopped 1 ms before the deadline.":"The radio went silent.",offAt);
  emit(final,"restart","The link is back. The previous hold has expired.",offAt+401);
  emit(final,"stale","The old connection delivered a cached reading.",offAt+402);
  emit(final,"tick","Time passed with no valid reading.",offAt+403+(hold??3000));
  if(profile==="edge")emit(final,"data","The board finally sent a fresh position.",offAt+404+(hold??3000));
}
