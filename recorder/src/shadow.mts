import {cells,differences,type Placement,type Position} from "./board.mts";
import type {Engine} from "./search.mts";
import type {Ply} from "./recorder.mts";

// Two neighbouring cells may report a perfectly legal move when someone touches the
// previous piece. Carry the literal reading and a separate, reversible displacement.
export type Shadow=Readonly<{
  since:number;from:number;to:number|null;tag:string;baseline:number;position:Position;plies:readonly Ply[];
  complete:boolean;landed:boolean;restored:boolean;corner?:true;
}>;
export function displacement(p:Position,raw:Placement,plies:readonly Ply[],at:number):Shadow|null{
  const diff=differences(p.board,raw);
  if(diff.length!==2)return null;
  const from=diff.find(i=>raw[i]==="."),to=diff.find(i=>p.board[i]===".");
  if(from===undefined||to===undefined||raw[to]!==p.board[from])return null;
  if(Math.abs(from%8-to%8)>1||Math.abs((from>>3)-(to>>3))>1)return null;
  return Object.freeze({since:at,from,to,tag:raw[to]!,position:p,baseline:plies.length,plies,complete:true,landed:false,restored:false});
}
// A nearby capture can hide the loss of a single tag. Track the
// uncaptured piece on its observed square until it actually reappears.
export function lifted(p:Position,raw:Placement,plies:readonly Ply[],at:number,from:number):Shadow|null{
  const tag=p.board[from];
  if(!plies.length||!tag||tag==="."||raw[from]!=="."||differences(p.board,raw).length!==1)return null;
  return Object.freeze({since:at,from,to:null,tag,position:p,baseline:plies.length-1,plies,complete:true,landed:false,restored:false});
}
export function follow(x:Shadow,raw:Placement,at:number,engine:Engine):Shadow|null{
  const restored=raw[x.from]===x.tag&&(x.to===null||raw[x.to]===".");
  if(!restored&&(x.to!==null&&raw[x.to]!==x.tag||raw[x.from]!=="."))return null;
  if(x.to===null&&x.plies.length-x.baseline>6)return null;
  const copy=raw.split("");
  copy[x.from]=x.tag;
  if(x.to!==null)copy[x.to]=".";
  const masked=cells(copy.join(""));
  if(masked.kind!=="ok")return null;
  const frame=masked.value;
  const direct=engine.direct(x.position,frame)[0];
  const overlaps=direct?null:engine.overlap(x.position,frame);
  const step=direct??(overlaps?.length===1?overlaps[0]:undefined);
  if(step){
    const plies=Object.freeze([...x.plies,Object.freeze({step,at,origin:!direct?"overlap" as const:restored?"seen" as const:"disturbed" as const})]);
    return Object.freeze({...x,plies,position:step.after,complete:!!direct,landed:true,restored});
  }
  const complete=x.position.board===frame;
  if(!complete&&!engine.partial(x.position,frame).length)return null;
  return Object.freeze({...x,complete,restored,landed:false});
}

// Keep the live move immediate. Protect the export while two different histories
// still fit one handling episode. A later return can still revise it after this interval.
export type Alternatives=readonly Shadow[];
export function contested(shadows:readonly Alternatives[],plies:readonly Ply[],at:number){
  let safe=Infinity;
  for(const group of shadows)for(const s of group){
    // A fast slide can cross two cells in one handling motion. A piece which
    // rested on the earlier square remains a candidate until the board
    // distinguishes the histories, even if the repair takes several turns.
    const last=s.plies[s.baseline-1];
    const glide=last&&last.step.to===s.from&&s.since-last.at<50;
    if(glide&&at-s.since>=1000||s.corner&&s.plies.length>=s.baseline+2)continue;
    const n=Math.min(s.plies.length,plies.length);
    for(let i=0;i<n;i++){
      if(plies[i]!.step.uci!==s.plies[i]!.step.uci){safe=Math.min(safe,i);break}
    }
  }
  return safe;
}
