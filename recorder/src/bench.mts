import {invalid,ok,squares,type Parsed,type Placement} from "./board.mts";

declare const tagBrand:unique symbol;
export type Tag=string&{readonly [tagBrand]:true};
export function tag(raw:unknown):Parsed<Tag>{
  return typeof raw==="string"&&/^[prnbqkPRNBQK]$/.test(raw)?ok(raw as Tag):invalid("Choose the colour and type of the piece being tested.");
}
export const sequence=Object.freeze(Array.from({length:64},(_,i)=>(7-(i>>3))*8+i%8));
export type Pass=Readonly<{square:string;tag:Tag;startMs:number;clearMs:number;reports:number}>;
export type Issue=Readonly<{square:string;at:number;problem:"wrong square"|"wrong identity"|"several tags"|"interrupted";read:string}>;
export type Cycle=Readonly<{tag:Tag;stage:"clear"|"place"|"lift"|"done"|"full";index:number;
  passes:readonly Pass[];errors:readonly Issue[];reports:number;at:number;since:number}>;
export function ready(target:Tag):Cycle{
  return Object.freeze({tag:target,stage:"clear",index:0,passes:Object.freeze([]),errors:Object.freeze([]),reports:0,at:0,since:0});
}
export function bench(prev:Cycle,board:Placement|null,at:number):Parsed<Cycle>{
  if(!Number.isFinite(at)||at<prev.at||at>86_400_000)return invalid("Use a steady session clock. The last sensor cycle was kept.");
  if(prev.stage==="done"||prev.stage==="full")return ok(prev);
  const k=sequence[prev.index]!,square=squares[k]!;
  const save=(partial:Partial<Cycle>)=>ok(Object.freeze({...prev,at,...partial}));
  function reject(problem:Issue["problem"],read:string){
    const errors=Object.freeze([...prev.errors,Object.freeze({square,at,problem,read})]);
    return save({stage:errors.length>=256?"full":"clear",errors,reports:0});
  }
  if(board===null)return prev.stage==="clear"?save({}):reject("interrupted","-");
  const first=board.search(/[^.]/);
  if(first===-1){
    if(prev.stage!=="lift")return save({stage:"place",reports:0});
    const pass=Object.freeze({square,tag:prev.tag,startMs:prev.since,clearMs:at,reports:prev.reports});
    return save({stage:prev.index===63?"done":"place",index:prev.index+1,reports:0,passes:Object.freeze([...prev.passes,pass])});
  }
  if(prev.stage==="clear")return save({});
  if(board.slice(first+1).search(/[^.]/)>=0)return reject("several tags","multiple");
  if(first!==k)return reject("wrong square",squares[first]!);
  if(board[k]!==prev.tag)return reject("wrong identity",board[k]!);
  return save({stage:"lift",reports:prev.reports+1,since:prev.stage==="lift"?prev.since:at});
}
export function cycleCSV(c:Cycle){
  const rows=["target_square,expected_code,observed,first_ms,clear_ms,reports,issue"];
  const events=[...c.passes.map(p=>({at:p.clearMs,row:[p.square,p.tag,p.tag,p.startMs,p.clearMs,p.reports,""].join(",")})),
    ...c.errors.map(e=>({at:e.at,row:[e.square,c.tag,e.read,e.at,"","",e.problem].join(",")}))];
  return [...rows,...events.sort((a,b)=>a.at-b.at).map(e=>e.row)].join("\r\n")+"\r\n";
}
