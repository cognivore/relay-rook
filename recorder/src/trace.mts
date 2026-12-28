import {cells,invalid,ok,position,type Parsed,type Placement,type Position} from "./board.mts";
import type {Format} from "./chessnut.mts";
import type {Decision} from "./recorder.mts";
import {results,reasons,type Declaration} from "./result.mts";

export type Mode="casual"|"tournament";
export type Orientation="white"|"black";
export type Start=Readonly<{start:Position;mode:Mode;bottom:Orientation;holdMs:number|null}>;
export type Sample=Readonly<{kind:"sample";at:number;board:Placement;format:Format|"simulation"}>;
export type Control=Decision|Readonly<{action:"end";declaration:Declaration}|{action:"reopen"}>;
export type Ruling=Readonly<{kind:"decision";at:number;command:Control;actor:"player"|"arbiter";revision:number;basis:string}>;
export type Event=Sample|Ruling|Readonly<{kind:"break"|"rejected"|"signature";at:number}>;
export type Trace=Readonly<{config:Start;events:readonly Event[]}>;
const schema="rook-score/1";
export const maxEvents=200_000,maxChars=32*1024*1024;
export const defaultHold=3000;
export const validHold=(n:unknown):n is number|null=>n===null||(typeof n==="number"&&Number.isInteger(n)&&n>=250&&n<=60_000);
export function settings(start:Position,mode:Mode="casual",bottom:Orientation="white",holdMs:number|null=defaultHold):Start{
  if(!validHold(holdMs))throw new RangeError("Choose a centre hold from 250 to 60,000 milliseconds, or use manual signing.");
  return Object.freeze({start,mode,bottom,holdMs});
}
export const header=(config:Start)=>JSON.stringify({schema,start:config.start.fen,mode:config.mode,bottom:config.bottom,holdMs:config.holdMs});
export const encode=(trace:Trace)=>[header(trace.config),...trace.events.map(x=>JSON.stringify(x))].join("\n")+"\n";
export const validTime=(at:unknown):at is number=>typeof at==="number"&&Number.isFinite(at)&&at>=0&&at<=86_400_000;
const natural=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
const record=(v:unknown):v is Readonly<Record<string,unknown>>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const oneOf=<T extends string>(allowed:readonly T[],v:unknown):v is T=>allowed.some(x=>x===v);
const keys=(v:Readonly<Record<string,unknown>>,exact:string)=>Object.keys(v).sort().join(" ")===exact;
function row(input:string):Parsed<Readonly<Record<string,unknown>>>{
  if(!input.length||input.length>9216)return invalid("An entry requires 1 to 9,216 characters.");
  try{
    const v:unknown=JSON.parse(input);
    return record(v)?ok(v):invalid("An entry must be a JSON object.");
  }catch(cause){
    if(!(cause instanceof SyntaxError))throw cause;
    return invalid("The entry is incomplete or invalid JSON.");
  }
}
export function startLine(input:string):Parsed<Start>{
  const value=row(input);if(value.kind!=="ok")return value;
  const v=value.value;
  const old=keys(v,"bottom mode schema start");
  if(v.schema!==schema||(!old&&!keys(v,"bottom holdMs mode schema start")))
    return invalid("Open a Rook Score version 1 trace. Other file formats and unknown fields cannot be replayed here.");
  const p=position(v.start);
  if(p.kind==="invalid")return p;
  if((v.mode!=="casual"&&v.mode!=="tournament")||(v.bottom!=="white"&&v.bottom!=="black"))
    return invalid("A game needs casual or tournament mode and the colour at the bottom.");
  const holdMs=old?null:v.holdMs;
  if(!validHold(holdMs))return invalid("The saved centre hold is invalid. Leave the original trace intact.");
  return ok(settings(p.value,v.mode,v.bottom,holdMs));
}
export function control(v:unknown):Parsed<Control>{
  if(!record(v))return invalid("A review requires a named decision.");
  const {action}=v;
  switch(action){
    case "confirm":case "takeback":case "bridge":case "reopen":
      if(keys(v,"action"))return ok(Object.freeze({action}));
      break;
    case "choose":
      if(keys(v,"action index")&&natural(v.index))return ok(Object.freeze({action,index:v.index}));
      break;
    case "amend":
      if(keys(v,"action from moves")&&natural(v.from)&&typeof v.moves==="string"&&v.moves.length<=2048&&/^[a-h1-8BNQKROx+#=qrnb0 -]*$/.test(v.moves))
        return ok(Object.freeze({action,from:v.from,moves:v.moves}));
      break;
    case "end":{
      const d=v.declaration;
      if(keys(v,"action declaration")&&record(d)&&keys(d,"reason result through")&&
        natural(d.through)&&oneOf(results,d.result)&&oneOf(reasons,d.reason))
        return ok(Object.freeze({action,declaration:Object.freeze({result:d.result,reason:d.reason,through:d.through})}));
      break;
    }
  }
  return invalid("The review is incomplete. Use a supported action, move notation or a valid result.");
}
export function eventLine(input:string):Parsed<Event>{
  const value=row(input);if(value.kind!=="ok")return value;
  const v=value.value;
  const {kind,at}=v;
  if(!validTime(at))return invalid("Use elapsed milliseconds between zero and one day.");
  if(kind==="sample"&&keys(v,"at board format kind")){
    const {format}=v;
    if(format!=="pro36"&&format!=="pro36-length36"&&format!=="relay38"&&format!=="simulation")
      return invalid("The board report has an unknown format.");
    const b=cells(v.board);
    return b.kind==="ok"?ok(Object.freeze({kind,at,board:b.value,format})):b;
  }
  if((kind==="break"||kind==="rejected"||kind==="signature")&&keys(v,"at kind"))return ok(Object.freeze({kind,at}));
  if(kind==="decision"&&keys(v,"actor at basis command kind revision")&&typeof v.basis==="string"&&v.basis.length<=6400&&natural(v.revision)&&(v.actor==="player"||v.actor==="arbiter")){
    const c=control(v.command);
    if(c.kind==="invalid")return c;
    return ok(Object.freeze({kind,at,revision:v.revision,basis:v.basis,actor:v.actor,command:c.value}));
  }
  return invalid("Use a complete sample, interruption, rejected packet or review entry.");
}
export function parseTrace(input:unknown):Parsed<Trace>{
  if(typeof input!=="string"||input.length>maxChars||input.length===0)
    return invalid("Choose a non-empty recording up to 32 MiB.");
  const start=startLine(input.split("\n",1)[0]!);
  if(start.kind==="invalid")return start;
  const events:Event[]=[];
  let cursor=input.indexOf("\n");
  let last=0;
  while(cursor!==-1&&cursor+1<input.length){
    if(events.length>=maxEvents)return invalid("A recording can have up to 200,000 entries. Split at an agreed position.");
    const end=input.indexOf("\n",cursor+1);
    const e=eventLine(input.slice(cursor+1,end===-1?undefined:end));
    if(e.kind==="invalid")return invalid("Line "+(events.length+2)+". "+e.reason);
    if(e.value.at<last)return invalid("The session clock moves backwards at line "+(events.length+2)+".");
    events.push(e.value);
    last=e.value.at;
    cursor=end;
  }
  return ok(Object.freeze({config:start.value,events:Object.freeze(events)}));
}
