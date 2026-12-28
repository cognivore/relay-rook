import {invalid,ok,type Parsed} from "./board.mts";
import {packet,type Frame} from "./chessnut.mts";

export const protocol="rook/1";
export const states=Object.freeze(["searching","connecting","online","stopped","lost","retrying","permission","unavailable","notfound","failed","overload","paused"] as const);
export type Phase=typeof states[number];
export type Extension="pgn"|"rook"|"csv";
export type Request=Readonly<{op:"hello"|"scan"|"stop"|"tested"}|{op:"connect";slot:number}|
  {op:"save";ext:Extension;contents:string;reference:number}>;
export type Message=Readonly<{
  run:number;at:number
} & (
  {kind:"ready";test:boolean}|
  {kind:"state";state:Phase;code:number|null}|
  {kind:"choice";slot:number;pro:boolean;strength:number}|
  {kind:"data";frame:Frame}|{kind:"rejected";reason:string}|{kind:"tick"}|
  {kind:"saved";reference:number;outcome:"saved"|"failed"|"cancelled"}
)>;
export const integer=(x:unknown,max=2_147_483_647):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0&&x<=max;
export function readMessage(text:unknown):Parsed<Message>{
  if(typeof text!=="string"||text.length>768)return invalid("The device message exceeds the supported envelope. Close the connection and reconnect.");
  let value:unknown;
  try{value=JSON.parse(text)}catch(cause){
    if(!(cause instanceof SyntaxError))throw cause;
    return invalid("Unreadable device message. Keep this recording and reconnect.");
  }
  if(!value||typeof value!=="object"||Array.isArray(value))return invalid("Expected a device message object. Reconnect to continue.");
  const {v,run,kind,at,state,data,pro,strength,slot,outcome,reference,test,code}=value as Record<string,unknown>;
  if(v!==protocol||!integer(run)||typeof at!=="number"||!Number.isFinite(at)||at<0||at>Number.MAX_SAFE_INTEGER)
    return invalid("This device adapter is incompatible. Keep the recording and reopen a complete app build.");
  const meta={run,at};
  switch(kind){
    case "ready":
      if(typeof test==="boolean")return ok(Object.freeze({...meta,kind,test}));
      break;
    case "state":{
      const phase=states.find(p=>p===state);
      if(phase&&(code===undefined||(typeof code==="number"&&Number.isSafeInteger(code))))
        return ok(Object.freeze({...meta,kind,state:phase,code:code??null}));
      break;
    }
    case "choice":
      if(integer(slot,31)&&typeof pro==="boolean"&&typeof strength==="number"&&Number.isInteger(strength)&&strength>=-255&&strength<=127)
        return ok(Object.freeze({...meta,kind,slot,pro,strength}));
      break;
    case "data":{
      const report=packet(data);
      return report.kind==="ok"?ok(Object.freeze({...meta,kind,frame:report.value})):
        ok(Object.freeze({...meta,kind:"rejected" as const,reason:report.reason}));
    }
    case "tick":return ok(Object.freeze({...meta,kind}));
    case "saved":
      if(integer(reference)&&(outcome==="saved"||outcome==="failed"||outcome==="cancelled"))
        return ok(Object.freeze({...meta,kind,outcome,reference}));
      break;
  }
  return invalid("The adapter sent an unfamiliar event. Keep the existing score and reopen the paired app.");
}
