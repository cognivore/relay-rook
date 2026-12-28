import {continuations,differences,side,squares,type Position,type Placement,type Step} from "./board.mts";

export type Route=readonly Step[];
export type RouteSet=Readonly<{routes:readonly Route[];limited:boolean;visits:number}>;
export type SearchLimits=Readonly<{plies:number;branches:number;nodes:number}>;
export const standard=Object.freeze({plies:4,branches:24,nodes:384});
type Material=Readonly<{w:number;b:number;wk:number;bk:number;back:boolean}>;
function count(p:Placement):Material{
  let w=0,b=0,wk=0,bk=0,back=false;
  for(let i=0;i<64;i++){
    const piece=p.charAt(i);
    if(piece===".")continue;
    if(piece==="K")wk++;
    if(piece==="k")bk++;
    if((i<8||i>=56)&&(piece==="P"||piece==="p"))back=true;
    if(piece<"a")w++;else b++;
  }
  return Object.freeze({w,b,wk,bk,back});
}
const colourAt=(p:Placement,i:number)=>side(p.charAt(i));
type Bounds=Readonly<{origins:readonly number[];changed:readonly number[];own:number;spare:number}>;
function possible(p:Position,target:Placement,goal:Material,plies:number):Bounds|null{
  const {board,turn}=p;
  const own=Math.ceil(plies/2),them=Math.floor(plies/2);
  const changed=differences(board,target);
  const counts=count(board);
  const lostW=counts.w-goal.w,lostB=counts.b-goal.b;
  if(lostW<0||lostB<0||lostW>(turn==="w"?them:own)||lostB>(turn==="b"?them:own))return null;
  const rights=p.fen.split(" ")[2]!;
  const castleW=/[KQ]/.test(rights)&&target[60]!=="K";
  const castleB=/[kq]/.test(rights)&&target[4]!=="k";
  let white=0,black=0;
  const origins:number[]=[];
  for(const i of changed){
    const c=colourAt(target,i);
    if(c==="w")white++;
    if(c==="b")black++;
    if(colourAt(board,i)===turn)origins.push(i);
  }
  // Except for castling, one turn can add at most one of a side's missing destination cells.
  const needW=Math.max(0,white-Number(castleW)),needB=Math.max(0,black-Number(castleB));
  if(needW>(turn==="w"?own:them)||needB>(turn==="b"?own:them))return null;
  const spare=own-(turn==="w"?needW:needB);
  // With spare turns a piece can vacate a square that an identical piece later fills.
  if(own>1&&spare>0){
    for(let i=0;i<64;i++)if(target[i]===board[i]&&colourAt(board,i)===turn)origins.push(i);
  }
  return Object.freeze({origins:Object.freeze(origins),changed,own,spare});
}
export function compatible(step:Step,frame:Placement):boolean{
  for(let i=0;i<64;i++){
    const x=frame.charAt(i),a=step.before.board.charAt(i),b=step.after.board.charAt(i);
    if(x===a||x===b||(x==="."&&a!==b))continue;
    if(step.promotion&&i===step.to&&x===step.before.board[step.from])continue;
    return false;
  }
  return true;
}
// Small position/square cache. Values and exported choices are immutable. No chess.js board escapes.
export function engine(){
  const cache=new Map<string,readonly Step[]>();
  function moves(p:Position,i:number){
    const key=p.fen+"|"+i;
    const hit=cache.get(key);
    if(hit)return hit;
    const result=continuations(p,squares[i]!);
    if(cache.size>=768)cache.delete(cache.keys().next().value!);
    cache.set(key,result);
    return result;
  }
  function direct(p:Position,frame:Placement):readonly Step[]{
    const changes=differences(p.board,frame);
    if(changes.length<2||changes.length>4)return Object.freeze([]);
    return Object.freeze(changes.filter(i=>colourAt(p.board,i)===p.turn&&frame[i]===".")
      .flatMap(i=>moves(p,i)).filter(m=>m.after.board===frame));
  }
  function partial(p:Position,frame:Placement):readonly Step[]{
    const changes=differences(p.board,frame);
    if(changes.length===0||changes.length>4)return Object.freeze([]);
    const from=changes.filter(i=>colourAt(p.board,i)===p.turn);
    const king=p.turn==="w"?60:4;
    if(from.some(i=>p.board[i]!.toLowerCase()==="r"&&Math.abs(i-king)<=4)&&
      !from.includes(king)&&p.board[king]!.toLowerCase()==="k")from.push(king);
    // A captured man may be removed before the capturing piece is lifted.
    const candidates=from.length?from:squares.map((_,i)=>i).filter(i=>colourAt(p.board,i)===p.turn);
    return Object.freeze(candidates.flatMap(i=>moves(p,i)).filter(m=>compatible(m,frame)));
  }
  function overlap(p:Position,frame:Placement):readonly Step[]{
    const changed=differences(p.board,frame);
    if(changed.length<3||changed.length>6)return Object.freeze([]);
    const from=changed.filter(i=>colourAt(p.board,i)===p.turn&&frame[i]===".");
    return Object.freeze(from.flatMap(i=>moves(p,i)).filter(s=>{
      if(!s.changed.every(i=>s.after.board[i]===frame[i]))return false;
      const extra=changed.filter(i=>!s.changed.includes(i));
      if(!extra.length||extra.length>2||!extra.every(i=>frame[i]==="."))return false;
      return partial(s.after,frame).length>0;
    }));
  }
  function gap(p:Position,target:Placement,depth:number,limits:SearchLimits=standard):RouteSet{
    const goal=count(target),routes:Route[]=[];
    let visits=0,limited=false;
    function search(at:Position,left:number,path:Route){
      if(limited)return;
      const b=possible(at,target,goal,left);
      if(!b||!b.origins.length)return;
      for(const i of b.origins){
        if(limited)return;
        if(visits>=limits.nodes){limited=true;return}
        visits++;
        for(const m of moves(at,i)){
          if(limited)return;
          if(left===1){
            if(m.after.board!==target)continue;
            if(routes.length>=limits.branches){limited=true;return}
            routes.push(Object.freeze([...path,m]));
          }else{
            if(b.spare===0&&!m.castle&&target[m.to]!==m.after.board[m.to])continue;
            if(m.after.board===target)continue;
            search(m.after,left-1,Object.freeze([...path,m]));
          }
        }
      }
    }
    if(depth>=2&&Number.isInteger(depth)&&depth<=limits.plies&&depth<=5&&
      goal.wk===1&&goal.bk===1&&!goal.back&&goal.w<=16&&goal.b<=16&&target!==p.board){
      search(p,depth,Object.freeze([]));
    }
    return Object.freeze({routes:Object.freeze(routes),limited,visits});
  }
  return Object.freeze({direct,partial,overlap,gap,moves});
}
export type Engine=ReturnType<typeof engine>;

// Match the evidence in time order. Never count duplicate heartbeats as extra independent clues.
function cost(step:Step,frame:Placement):number{
  let misses=0;
  for(let i=0;i<64;i++){
    const x=frame.charAt(i),from=step.before.board.charAt(i),to=step.after.board.charAt(i);
    if(x===from||x===to||(x==="."&&from!==to))continue;
    if(step.promotion&&step.to===i&&x===step.before.board[step.from])continue;
    misses++;
  }
  return misses;
}
export function score(route:Route,evidence:readonly Placement[]){
  let previous=route.map(()=>0);
  for(const frame of evidence){
    let best=Infinity;
    previous=route.map((step,i)=>{
      best=Math.min(best,previous[i]!);
      return best+cost(step,frame);
    });
  }
  return Math.min(...previous);
}
