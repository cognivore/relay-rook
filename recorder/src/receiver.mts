import {readMessage,type Message,type Phase} from "./port.mts";
import type {Input,Table} from "./table.mts";
import type {Session,Status} from "./session.mts";

type Ingress=Readonly<{deliver:(msg:Message)=>void;fail:(problem:string)=>void}>;
export type Admission="ignored"|"stale"|"accepted"|"fault";

// Live and simulated hosts both supply serialized rook/1 messages. Only a new
// physical scan changes the generation. An in-place radio retry keeps its clock.
export function receiver(effects:Ingress){
  const {deliver,fail}=effects;
  let run=0,zero=0,latest=-1,ready=false;
  function next(){run++;zero=0;latest=-1}
  function receive(value:unknown):Admission{
    const p=readMessage(value);
    if(p.kind==="invalid"){fail(p.reason);return "fault"}
    const msg=p.value;
    // Save sheets have their own outstanding references and may outlive a scan.
    if(msg.kind==="saved"){deliver(msg);return "accepted"}
    if(msg.run!==run)return "stale";
    if(msg.kind==="ready"){
      if(ready||run!==0)return "ignored";
      ready=true;deliver(msg);return "accepted";
    }
    if(!ready)return "ignored";
    if(msg.at<latest){
      fail("The Bluetooth event clock ran backwards. Your last score is intact. Reconnect to keep recording.");
      return "fault";
    }
    if(latest<0)zero=msg.at;
    latest=msg.at;
    deliver(Object.freeze({...msg,at:latest-zero}));
    return "accepted";
  }
  return Object.freeze({receive,next,run:()=>run,ready:()=>ready});
}

type Radio=Extract<Message,{kind:"state"|"data"|"rejected"|"tick"}>;
type Effects=Readonly<{
  phase:(next:Phase,code:number|null)=>void;
  input:(input:Input,at:number)=>void;
  rejected:(reason:string)=>void;
}>;

// Interpret one clocked radio event. A late value after loss cannot prime the
// signature timer. Some Pros send their first value before enable completes.
export function dispatch(phase:Phase,msg:Radio,at:number,target:Effects){
  if(msg.kind==="state"){
    target.phase(msg.state,msg.code);
    if(!["online","connecting","searching"].includes(msg.state))target.input(Object.freeze({kind:"disconnect"}),at);
  }else if(phase==="online"||phase==="connecting"){
    if(msg.kind==="rejected")target.rejected(msg.reason);
    target.input(msg.kind==="data"?msg.frame:Object.freeze({kind:msg.kind}),at);
  }else return "inactive";
  return "delivered";
}

type Recording=Readonly<{kind:"observed";before:Session;changed:boolean;status:Status}|
  {kind:"rejected";reason:string;status:Status}|{kind:"fault";reason:string}>;
export function record(desk:Table,input:Input,at:number):Recording{
  const before=desk.current(),events=before.view().events;
  const result=desk.offer(input,at);
  if(result.kind==="invalid"){
    if("board" in input){
      const rejected=desk.offer({kind:"rejected"},at);
      if(rejected.kind==="ok")return Object.freeze({kind:"rejected",reason:result.reason,status:rejected.value});
      return Object.freeze({kind:"fault",reason:result.reason+" Could not record the rejected report. "+rejected.reason});
    }
    return Object.freeze({kind:"fault",reason:result.reason});
  }
  return Object.freeze({kind:"observed",before,changed:before!==desk.current()||events!==result.value.events,status:result.value});
}
