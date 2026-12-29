import {cells,differences,squares,type Placement} from "./board.mts";
import type {Scans,VirtualBoard} from "./faults.mts";

type Scan=Scans[number];

// Choose an actual square change, independently of the score and the signing timer.
// Only arrival time and a Pro report reach the receiver. The sampler's clock and
// unmodified placement are for comparing the two sides of the simulated link.
export function transmitSpike(source:Scans,before:Placement,trigger:Scan,profile:"burst"|"freeze",roll:number,radio:VirtualBoard){
  const duration=200+(roll>>>8)%501;
  const until=trigger.at+duration;
  const changed=differences(before,trigger.board);
  const slot=changed[(roll>>>16)%changed.length];
  if(slot===undefined)throw new Error("The lag simulation needs a changed square. The reports on each side of "+trigger.at+" ms were identical.");
  const name=squares[slot];
  function send(s:Scan,at=s.at,why="",board=s.board,action:"data"|"tick"="data"){
    const sampledAt=profile==="burst"?s.at:at;
    radio.send(Object.freeze({at,index:s.index,visible:s.visible||!!why,action,why,board,physical:s.board,sampledAt}));
  }
  let active=false;
  for(const [i,s] of source.entries()){
    if(s===trigger)active=true;
    if(!active){send(s);continue}
    const next=source[i+1];
    if(profile==="burst"){
      // A clock event makes the stall visible without delivering a board early.
      // Drain in acquisition order even when all callbacks have the same timestamp.
      if(s===trigger)send(s,s.at,"Reports queued for "+duration+" ms. The link stayed open.",s.board,"tick");
      const last=!next||next.at>=until;
      const note=s===trigger?"The first queued report arrived "+duration+" ms late.":
        last?"The queue emptied. This report waited "+(until-s.at)+" ms.":"";
      send(s,until,note);
      if(last)active=false;
    }else{
      const refresh="The sensor on "+name+" refreshed.";
      if(s.at===until){active=false;send(s,until,refresh);continue}
      const stale=cells(s.board.slice(0,slot)+before[slot]+s.board.slice(slot+1));
      if(stale.kind==="invalid")throw new Error("The simulated sensor could not preserve its reading on "+name+" at "+s.at+" ms. "+stale.reason);
      send(s,s.at,s===trigger?"The sensor on "+name+" kept its previous reading for "+duration+" ms.":"",stale.value);
      // Refresh from the latest sample, never the position that triggered the fault.
      // A change-only board may otherwise send no more reports after a final lift.
      if(!next||next.at>until){
        active=false;
        send(s,until,refresh);
      }
    }
  }
}
