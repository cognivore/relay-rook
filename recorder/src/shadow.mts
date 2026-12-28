import {cells,differences,type Placement,type Position} from "./board.mts";
import type {Engine} from "./search.mts";
import type {Ply} from "./recorder.mts";

// Two neighbouring cells may report a perfectly legal move when someone touches the
// previous piece. Carry the literal reading and a separate, reversible displacement.
export type Shadow=Readonly<{
  from:number;to:number;tag:string;baseline:number;position:Position;plies:readonly Ply[];
  complete:boolean;landed:boolean;restored:boolean;
}>;
export function displacement(p:Position,raw:Placement,plies:readonly Ply[]):Shadow|null{
  const diff=differences(p.board,raw);
  if(diff.length!==2)return null;
  const from=diff.find(i=>raw[i]==="."),to=diff.find(i=>p.board[i]===".");
  if(from===undefined||to===undefined||raw[to]!==p.board[from])return null;
  if(Math.abs(from%8-to%8)>1||Math.abs((from>>3)-(to>>3))>1)return null;
  return Object.freeze({from,to,tag:raw[to]!,position:p,baseline:plies.length,plies,complete:true,landed:false,restored:false});
}
export function follow(x:Shadow,raw:Placement,at:number,engine:Engine):Shadow|null{
  const restored=raw[x.from]===x.tag&&raw[x.to]===".";
  if(!restored&&(raw[x.to]!==x.tag||raw[x.from]!=="."))return null;
  const copy=raw.split("");
  copy[x.from]=x.tag;copy[x.to]=".";
  const masked=cells(copy.join(""));
  if(masked.kind!=="ok")return null;
  const frame=masked.value;
  const step=engine.direct(x.position,frame)[0];
  if(step){
    const plies=Object.freeze([...x.plies,Object.freeze({step,at,origin:restored?"seen" as const:"disturbed" as const})]);
    return Object.freeze({...x,plies,position:step.after,complete:true,landed:true,restored});
  }
  const complete=x.position.board===frame;
  if(!complete&&!engine.partial(x.position,frame).length)return null;
  return Object.freeze({...x,complete,restored,landed:false});
}
