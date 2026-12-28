import {command,enable,notify,service,write} from "../src/chessnut.mts";
import {receiver} from "../src/receiver.mts";
import {protocol,type Message,type Request,type Phase,type Extension} from "../src/port.mts";

type Host={postMessage:(text:string)=>void};
declare global{
  interface Window{
    webkit?:{messageHandlers?:{rook?:Host}};
    RookNative?:Host;
    rookReceive?:(text:unknown)=>void;
  }
}
export function link(deliver:(msg:Message)=>void,problem:(info:string)=>void){
  const host=window.webkit?.messageHandlers?.rook??window.RookNative;
  let seq=0,disposed=false;
  const pending=new Set<number>();
  const wireIn=receiver({
    deliver:msg=>{if(msg.kind!=="saved"||pending.delete(msg.reference))deliver(msg)},
    fail:problem
  });
  const run=wireIn.run;
  let release=()=>{};
  function send(command:Request){
    if(!host)return;
    host.postMessage(JSON.stringify({v:protocol,run:run(),...command}));
  }
  function stop(){
    if(disposed)return;
    const last=run();
    wireIn.next();
    release();
    host?.postMessage(JSON.stringify({v:protocol,run:last,op:"stop"}));
  }
  function receive(value:unknown){
    if(disposed)return;
    wireIn.receive(value);
  }
  window.rookReceive=receive;
  // When the standalone front end is opened directly in a compatible desktop browser,
  // use its chooser. Only the two Pro services and the documented reporting command are used.
  async function browser(id:number){
    let selected:BluetoothDevice|undefined,sub:BluetoothRemoteGATTCharacteristic|undefined;
    const wire=(event:object)=>{
      if(run()===id)receive(JSON.stringify({v:protocol,run:id,at:performance.now(),...event}));
    };
    const emit=(state:Phase)=>wire({kind:"state",state});
    let timeout=0,clock=0;
    const packet=()=>{
      const view=sub?.value;
      if(!view||view.byteLength>128){wire({kind:"data",data:""});return}
      const copy=new Uint8Array(view.buffer,view.byteOffset,view.byteLength);
      wire({kind:"data",data:btoa(String.fromCharCode(...copy))});
    };
    const disconnected=()=>{
      releaseBrowser();
      if(id!==run())return;
      emit("lost");wireIn.next();
    };
    function releaseBrowser(){
      clearInterval(clock);clearTimeout(timeout);
      sub?.removeEventListener("characteristicvaluechanged",packet);
      selected?.removeEventListener("gattserverdisconnected",disconnected);
      selected?.gatt?.disconnect();
    }
    release=releaseBrowser;
    if(!navigator.bluetooth){emit("unavailable");return}
    emit("searching");
    try{
      selected=await navigator.bluetooth.requestDevice({filters:[{namePrefix:"Chessnut"}],optionalServices:[service,command]});
      if(id!==run())return;
      if(!selected.gatt||!selected.name||!/^(Chessnut)/i.test(selected.name)||/move|air|evo|\bgo\b/i.test(selected.name)){
        emit("notfound");return;
      }
      selected.addEventListener("gattserverdisconnected",disconnected);
      emit("connecting");
      timeout=window.setTimeout(()=>{if(id===run()){releaseBrowser();emit("failed");wireIn.next()}},16000);
      const gatt=await selected.gatt.connect();
      if(id!==run()){releaseBrowser();return}
      const board=await gatt.getPrimaryService(service);
      if(id!==run())return;
      sub=await board.getCharacteristic(notify);
      if(id!==run())return;
      const controls=await gatt.getPrimaryService(command);
      if(id!==run())return;
      const sender=await controls.getCharacteristic(write);
      if(id!==run())return;
      sub.addEventListener("characteristicvaluechanged",packet);
      await sub.startNotifications();
      if(id!==run())return;
      const value=new Uint8Array(enable);
      if(sender.properties.write)await sender.writeValueWithResponse(value);
      else await sender.writeValueWithoutResponse(value);
      if(id!==run())return;
      clearTimeout(timeout);emit("online");
      clock=window.setInterval(()=>wire({kind:"tick"}),75);
    }catch(e){
      if(id!==run())return;
      releaseBrowser();
      emit(e instanceof DOMException&&e.name==="NotFoundError"&&!selected?"stopped":
        e instanceof DOMException&&e.name==="NotAllowedError"?"permission":"failed");
    }
  }
  return Object.freeze({
    native:!!host,
    open:()=>{
      if(host)send({op:"hello"});
      else receive(JSON.stringify({v:protocol,run:0,at:0,kind:"ready",test:false}));
    },
    scan(){
      stop();
      if(host){
        if(!wireIn.ready()){problem("The native adapter did not start. Reopen the app and try again.");return}
        send({op:"scan"});
      }else void browser(run());
    },
    choose(slot:number){send({op:"connect",slot})},stop,
    dispose(){stop();disposed=true;delete window.rookReceive},
    tested:()=>send({op:"tested"}),
    save(ext:Extension,contents:string,filename:string){
      if(host){
        if(pending.size){problem("Finish the open save sheet first. Your score is still here.");return}
        pending.add(++seq);
        send({op:"save",reference:seq,ext,contents});
      }else{
        const url=URL.createObjectURL(new Blob([contents],{type:"text/plain;charset=utf-8"}));
        const a=document.createElement("a");
        a.href=url;a.download=filename+"."+ext;a.click();
        setTimeout(()=>URL.revokeObjectURL(url),4000);
      }
    }
  });
}
