import {sameRay} from "./drag.mts";
import {differences,type Placement} from "./board.mts";
import type {Ply} from "./recorder.mts";
import type {Engine,Route,SearchLimits} from "./search.mts";

type Repair=Readonly<{index:number;after:Route;extra:Route;distance:number}>;
type Repairs=Readonly<{alternatives:readonly Repair[];limited:boolean;visited:number}>;
const distance=(i:number,j:number)=>Math.max(Math.abs((i%8)-(j%8)),Math.abs((i>>3)-(j>>3)));

// Work backwards from the contradiction. Only reopen an arrival that can explain a newly
// vacated square. The replacement must be legal from the original position, then every
// intermediate move must still be legal, with SAN and position rights recomputed.
export function reconcile(
  plies:readonly Ply[],frame:Placement,locked:number,solver:Engine,capacity:SearchLimits,
  unsettled:number|null=null,points:readonly Placement[]=[]
):Repairs{
  const candidates:Repair[]=[];
  let visited=0,limited=false;
  const result=():Repairs=>Object.freeze({alternatives:Object.freeze(candidates),limited,visited});
  const end=plies.at(-1)?.step.after;
  if(!end||capacity.nodes<=0)return result();
  const changes=differences(end.board,frame);
  if(!changes.some(i=>frame[i]!==".")||changes.length>10)return result();
  // Repeated returns to the same square cannot be the last arrival of this piece.
  const touched=new Set<number>();
  let shortest=Infinity;
  outer:for(let i=plies.length-1;i>=locked;i--){
    const old=plies[i]!.step,untouched=!touched.has(old.to);
    for(const k of old.changed)touched.add(k);
    if(!untouched||!changes.includes(old.to)||old.castle)continue;
    if(visited>=capacity.nodes){limited=true;break}
    visited++;
    for(const alt of solver.moves(old.before,old.from)){
      if(alt.uci===old.uci||alt.castle)continue;
      const offset=distance(alt.to,old.to),observed=frame[alt.to]===alt.after.board[alt.to];
      const sliding=i===plies.length-1&&observed&&!old.capture&&!alt.capture&&frame[old.to]==="."&&
        plies[i]!.origin==="gap"&&"rbq".includes(end.board[old.to]!.toLowerCase())&&
        sameRay(old,alt.to)&&Math.abs(alt.to-old.from)>Math.abs(old.to-old.from)&&
        points.some(b=>b[old.to]==="."&&b[alt.to]===frame[alt.to]&&
          differences(alt.after.board,b).every(n=>b[n]===frame[alt.to]&&sameRay(old,n)));
      if(offset>1&&!sliding)continue;
      if(touched.has(alt.to)&&old.to!==alt.to)continue;
      if(old.promotion!==alt.promotion||old.capture!==alt.capture)continue;
      const path=[alt];
      let p=alt.after;
      for(const v of plies.slice(i+1)){
        if(visited>=capacity.nodes){limited=true;break outer}
        visited++;
        const replay=solver.moves(p,v.step.from).find(x=>x.uci===v.step.uci);
        if(!replay)break;
        path.push(replay);p=replay.after;
      }
      if(path.length!==plies.length-i)continue;
      let possibilities:readonly Route[]=[];
      if(p.board===frame){
        // During a fresh blackout the first placement can still be in
        // dispute. The repair itself can be the final playing report.
        if(unsettled===null||i<unsettled||plies[i]!.origin!=="gap")continue;
        possibilities=[Object.freeze([])];
      }
      else if(shortest>=1) {
        const direct=solver.direct(p,frame);
        if(direct.length)possibilities=direct.map(m=>[m]);
        else if(shortest>=2&&capacity.plies>=2){
          const trial=solver.gap(p,frame,2,{...capacity,nodes:capacity.nodes-visited});
          visited+=trial.visits;
          if(trial.limited){limited=true;break outer}
          possibilities=trial.routes;
          // A dropped connection can hide the reply, a capture by this
          // piece and its immediate recapture. Require the whole exchange
          // on the same square before revising a previous observation.
          if(!possibilities.length&&shortest>=3&&capacity.plies>=3&&!observed&&frame[old.to]==="."){
            const trade=solver.gap(p,frame,3,{...capacity,nodes:capacity.nodes-visited});
            visited+=trade.visits;
            if(trade.limited){limited=true;break outer}
            possibilities=trade.routes.filter(([,take,back])=>take?.from===alt.to&&take.capture&&back?.capture&&back.to===take.to);
          }
        }
      }
      for(const route of possibilities){
        // The changed landing must now be visible or used by the moves it explains.
        if(!observed&&!route.some(m=>m.changed.includes(alt.to)))continue;
        if(route.length<shortest){candidates.length=0;shortest=route.length}
        if(candidates.length>=capacity.branches){limited=true;break outer}
        candidates.push(Object.freeze({index:i,after:Object.freeze(path),extra:Object.freeze(route),distance:sliding?0:offset}));
      }
    }
  }
  return result();
}
