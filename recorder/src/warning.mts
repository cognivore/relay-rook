import type {Placement} from "./board.mts";
import {central} from "./result.mts";
import type {Status} from "./session.mts";

const settleMs=2000;
type Pending=Readonly<{board:Placement;at:number;received:number}>;

// A warning describes the recorder's inability to advance. It cannot judge
// legality. The native link clock and local time must both have elapsed, so
// delivering an old batch in a single callback cannot trigger a late sound.
export function warning(){
  let pending:Pending|null=null,announced=false;
  function interrupt(){pending=null}
  function reset(){interrupt();announced=false}
  function sample(status:Status,at:number,received:number){
    const {decision,signal,latest,game:{stage}}=status;
    if(decision||stage==="ready"){reset();return}
    if(!latest||signal||(stage!=="unmatched"&&stage!=="limit")){interrupt();return}
    // One of the kings can still be in hand when a gesture is changed or withdrawn.
    const white=latest.indexOf("K"),black=latest.indexOf("k");
    if((white===-1&&central(black))||(black===-1&&central(white))){interrupt();return}
    if(pending?.board!==latest)pending=Object.freeze({board:latest,at,received});
  }
  function tick(at:number,now:number):"quiet"|"warn"|"shown"{
    if(!pending||at-pending.at<settleMs||now-pending.received<settleMs)return "quiet";
    if(announced)return "shown";
    announced=true;
    return "warn";
  }
  // A replay may schedule an idle tick on its virtual clock.
  const due=()=>pending&&!announced?pending.at+settleMs:null;
  return Object.freeze({sample,tick,interrupt,reset,due});
}
