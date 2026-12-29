import {cells,differences,side,squares,type Position,type Placement,type Step} from "./board.mts";
import type {Engine} from "./search.mts";

// Keep raw sensor differences visible even when a legal continuation explains the actual move.
export type Difference=Readonly<{square:string;expected:string;reported:string}>;
export function discrepancies(logical:Placement,raw:Placement|null):readonly Difference[]{
  if(!raw)return Object.freeze([]);
  return Object.freeze(differences(logical,raw).map(i=>Object.freeze({
    square:squares[i]!,expected:logical.charAt(i),reported:raw.charAt(i)})));
}
const near=(i:number,j:number)=>Math.max(Math.abs(i%8-j%8),Math.abs((i>>3)-(j>>3)))===1;
function offset(board:Placement,raw:Placement,i:number){
  const tag=raw[i]!;
  if(tag===".")return true;
  for(let j=0;j<64;j++)if(board[j]===tag&&near(i,j))return true;
  return false;
}
export function localNoise(board:Placement,raw:Placement){
  const diff=differences(board,raw);
  return diff.length>0&&diff.length<=6&&diff.every(i=>offset(board,raw,i));
}
export function landed(p:Position,raw:Placement,solver:Engine):readonly Step[]{
  const diff=differences(p.board,raw);
  if(diff.length<3||diff.length>10)return Object.freeze([]);
  const moved=diff.filter(i=>side(p.board[i]!)===p.turn&&raw[i]===".");
  const result:Step[]=[];
  for(const i of moved){
    for(const m of solver.moves(p,i)){
      if(!m.changed.every(k=>raw[k]===m.after.board[k]))continue;
      if(!localNoise(m.after.board,raw))continue;
      result.push(m);
    }
  }
  return Object.freeze(result);
}
// Only repair cells already disturbed in a recent report. The original observation is never mutated.
// Try both keeping and restoring a previously empty origin: the missing piece may itself be moving.
export function masks(p:Position,raw:Placement,previous:Placement|null):readonly Placement[]{
  if(!previous)return Object.freeze([]);
  const retained=differences(p.board,raw).filter(i=>previous[i]===raw[i]&&offset(p.board,raw,i));
  if(!retained.length||retained.length>5)return Object.freeze([]);
  const candidates:Placement[]=[];
  const counts=new Map<string,number>();
  for(const v of p.board)if(v!==".")counts.set(v,(counts.get(v)??0)+1);
  for(let bits=(1<<retained.length)-1;bits>0;bits--){
    const copy=raw.split("");
    for(const [i,k]of retained.entries())if(bits&(1<<i))copy[k]=p.board[k]!;
    const built=cells(copy.join(""));
    if(built.kind==="invalid")continue;
    const v=built.value;
    if(v===p.board||!localNoise(v,raw))continue;
    if(!differences(p.board,v).some(i=>v[i]!=="."))continue;
    // A mask cannot create a new promotion. Exact arrivals are still tested on the original board.
    const available=new Map(counts);
    let fits=true;
    for(const code of v){
      if(code===".")continue;
      const n=available.get(code)??0;
      if(!n){fits=false;break}
      available.set(code,n-1);
    }
    if(fits)candidates.push(v);
  }
  return Object.freeze(candidates);
}

// Accept a one-cell sideways reading only when the same tag just moved
// onto the neighbouring sensor. A static off-axis position is not evidence
// of that path. Do not wrap from one edge file to the other.
function neighbouring(previous:Placement|null,raw:Placement,via:number){
  if(!previous||previous[via]!==".")return false;
  const changed=differences(previous,raw);
  return changed.length===2&&changed.some(i=>near(i,via)&&previous[i]===raw[via]&&raw[i]===".");
}

// A diagonal can touch the other corner of a cell. A straight move can
// briefly run along a neighbouring file or rank without passing its target.
export function besideRay(from:number,via:number,to:number){
  const x=to%8-from%8,y=(to>>3)-(from>>3);
  const dx=via%8-from%8,dy=(via>>3)-(from>>3);
  const a=dx*Math.sign(x),b=dy*Math.sign(y);
  return x&&y?a>=0&&a<=Math.abs(x)&&b>=0&&b<=Math.abs(y)&&Math.abs(a-b)===1:
    a+b>=0&&a+b<=Math.max(Math.abs(x),Math.abs(y))&&Math.abs(x?dy:dx)===1;
}

// A slider can conduct a tag past a square that does not get its king out of check.
// If that square is on the way to a legal landing, wait rather than inferring extra turns.
export function passing(p:Position,raw:Placement,solver:Engine,previous:Placement|null,context:"landing"|"repair"="landing"):readonly Step[]{
  const changed=differences(p.board,raw);
  if(changed.length<2||changed.length>3)return Object.freeze([]);
  const from=changed.find(i=>raw[i]==="."&&side(p.board[i]!)===p.turn),via=changed.find(i=>p.board[i]===".");
  if(from===undefined||via===undefined||p.board[from]!==raw[via]||side(raw[via]!)!==p.turn)return Object.freeze([]);
  // A removed victim must be the target.
  const victim=changed.find(i=>i!==from&&i!==via);
  if(victim!==undefined&&raw[victim]!==".")return Object.freeze([]);
  const tag=raw[via]!.toLowerCase();
  const beside=neighbouring(previous,raw,via);
  const dx=via%8-from%8,dy=(via>>3)-(from>>3);
  // The piece can travel one cell past a legal block of check. Keep the
  // shorter block possible only when the reported square itself is illegal.
  const moves=solver.moves(p,from);
  const pawn=tag==="p"&&Math.abs(dy)===2&&
    (from>>3)===(p.turn==="w"?6:1);
  const beyond=(pawn||"rbq".includes(tag))&&!moves.some(m=>m.to===via);
  return Object.freeze(moves.filter(m=>{
    if(m.to===via||victim!==undefined&&(!m.capture||victim!==m.to))return false;
    const x=m.to%8-from%8,y=(m.to>>3)-(from>>3);
    if(tag==="n"){
      // On a shortest L route a knight can cross two intervening sensors.
      // Require an actual transfer for the one beyond the first ring.
      const length=Math.abs(dx)+Math.abs(dy)+Math.abs(x-dx)+Math.abs(y-dy);
      return (near(from,via)||beside)&&length===3;
    }
    if(beside&&"rbqp".includes(tag)&&besideRay(from,via,m.to)){
      // A sideways move beside a missing target may be independent.
      // Keep that landing live, but do not rewrite an older turn just
      // because this tag revisits one of its earlier crossing squares.
      if(context==="repair"||victim===undefined||x*dx+y*dy>0)return true;
    }
    if(victim!==undefined)return false;
    const extra=Math.max(Math.abs(x),Math.abs(y))-Math.max(Math.abs(dx),Math.abs(dy));
    return x*dy===y*dx&&dx*x+dy*y>0&&(extra>0||beyond&&!m.capture&&extra===-1);
  }));
}
