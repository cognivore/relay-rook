import {synthetic} from "./examples.mts";
import {protocol,type Phase,type Message} from "./port.mts";
import {dispatch,receiver,record,type Admission} from "./receiver.mts";
import {table,type Input} from "./table.mts";
import {encode,type Start,type Event} from "./trace.mts";
import type {Injection} from "./faults.mts";
import type {Placement} from "./board.mts";

type Outcome=Admission|"dropped"|"rejected"|"inactive";

function bytes(event:Injection){
  const report=synthetic(event.board,event.action==="relay"||event.action==="wrong-layout");
  if(event.action==="unknown")report.setUint8(5,0xfe);
  const size=event.action==="short"?report.byteLength-1:report.byteLength;
  return btoa(String.fromCharCode(...new Uint8Array(report.buffer,0,size)));
}

// This host has no device, file or wall-clock capability. The same envelope,
// admission, link-state and table interpreters run in the native client.
export function laboratory(config:Start){
  const desk=table(config);
  let phase:Phase="stopped",base=0,now=0,reason="",stale=0,dropped=0,faults=0;
  let last:Placement=config.start.board;
  const effects=Object.freeze({
    phase(next:Phase){phase=next},
    rejected(why:string){reason=why},
    input(input:Input,at:number){
      const event=record(desk,input,at);
      if(event.kind==="fault")throw new Error("The simulated table could not consume the event at "+at+" ms. "+event.reason);
      if(event.kind==="rejected")reason=event.reason;
      else if("board" in input)last=input.board;
    }
  });
  function deliver(msg:Message){
    if(msg.kind==="ready")return;
    if(msg.kind==="saved"||msg.kind==="choice")throw new Error("The board fixture unexpectedly requested an external operation.");
    now=base+msg.at;
    dispatch(phase,msg,now,effects);
  }
  const link=receiver({deliver,fail(why){
    faults++;reason=why;phase="stopped";
    effects.input(Object.freeze({kind:"disconnect"}),now);
    link.next();
  }});
  function send(at:number,payload:Readonly<{kind:"data";data:string}|{kind:"tick"}|{kind:"state";state:Phase}|{kind:"ready";test:false}>,run=link.run()){
    return link.receive(JSON.stringify({v:protocol,run,at,...payload}));
  }
  function connect(at:number){
    base=at;
    send(at,{kind:"state",state:"connecting"});
    send(at,{kind:"state",state:"online"});
  }
  send(0,{kind:"ready",test:false});
  link.next();connect(0);
  let prior=link.run();
  function inject(event:Injection){
    const {at,action}=event;
    let outcome:Outcome="accepted";reason="";
    const initial=desk.current().view();
    switch(action){
      case "lost":prior=link.run();outcome=send(at,{kind:"state",state:"lost"});break;
      case "restart":
        if(link.run()===prior)link.next();
        connect(at);break;
      case "stale":
        outcome=send(at,{kind:"data",data:bytes(event)},prior);
        if(outcome==="stale")stale++;
        break;
      case "regress":outcome=send(at-1,{kind:"data",data:bytes(event)});break;
      case "drop":dropped++;outcome="dropped";break;
      case "tick":outcome=send(at,{kind:"tick"});break;
      default:outcome=send(at,{kind:"data",data:bytes(event)});
    }
    const status=desk.current().view();
    if(status.rejected>initial.rejected)outcome="rejected";
    else if(outcome==="accepted"&&phase!=="online"&&action!=="lost")outcome="inactive";
    return Object.freeze({phase,status,outcome,reason,run:link.run(),last,
      changed:status.game.revisions>initial.game.revisions,signed:!!status.signature&&!initial.signature});
  }
  return Object.freeze({inject,session:desk.current,counts:()=>Object.freeze({stale,dropped,faults}),
    trace(){
      // Decode and lock the real wire layout first. Mark *all* exported samples
      // as synthetic, so a lab export cannot silently resume as a physical game.
      const events=desk.current().trace().events.map((e):Event=>e.kind==="sample"?Object.freeze({...e,format:"simulation"}):e);
      return encode(Object.freeze({config,events:Object.freeze(events)}));
    }
  });
}
