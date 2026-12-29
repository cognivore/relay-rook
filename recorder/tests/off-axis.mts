import assert from "node:assert/strict";
import type {Turn} from "./broadcast.mts";

const adjacent=(a:number,b:number)=>Math.max(Math.abs(a%8-b%8),Math.abs((a>>3)-(b>>3)))===1;

// Bend the physical route without changing the legal move. Only vacant
// squares can report the carried tag. The receiver never sees the route.
export function detour(m:Turn,straight:readonly number[],pick:(n:number)=>number):readonly number[]{
  const dx=m.to%8-m.from%8,dy=(m.to>>3)-(m.from>>3);
  const x=Math.sign(dx),y=8*Math.sign(dy),step=x+y;
  const tag=m.before[m.from]!.toLowerCase();
  const free=(i:number)=>m.before[i]==="."&&i!==m.to;
  const path=[...straight];
  if(tag==="n"){
    // Try the long leg first, the short leg first, or turn twice.
    const major=Math.abs(dx)===2?x:y,minor=step-major;
    const choices=[[major,2*major],[minor,step],[major,step]];
    const first=pick(choices.length);
    for(let i=0;i<choices.length;i++){
      const via=choices[(first+i)%choices.length]!.map(n=>m.from+n);
      if(via.every(free)){path.push(...via);break}
    }
  }else if("rbqp".includes(tag)&&m.uci.length===4){
    if(x&&y){
      // Replace one diagonal crossing with two perpendicular steps.
      const i=pick(path.length+1),start=m.from+i*step;
      const first=pick(2)?x:y;
      for(const offset of [first,step-first])if(free(start+offset)){
        path.splice(i,0,start+offset);break;
      }
    }else if(path.length){
      // Either graze a single sensor or slide along the parallel lane
      // until the next occupied cell requires a return to the file or rank.
      const extend=pick(2)===0,i=pick(path.length),side=x?8:1;
      const first=pick(2)?side:-side;
      for(const offset of [first,-first]){
        const open=(sq:number)=>adjacent(sq,sq+offset)&&free(sq+offset);
        if(!open(path[i]!))continue;
        path[i]=path[i]!+offset;
        if(extend){
          for(let j=i+1;j<path.length&&open(path[j]!);j++)path[j]=path[j]!+offset;
          for(let j=i-1;j>=0&&open(path[j]!);j--)path[j]=path[j]!+offset;
          if(path[0]===m.from+step+offset&&open(m.from))path.unshift(m.from+offset);
          if(path.at(-1)===m.to-step+offset&&open(m.to))path.push(m.to+offset);
        }
        break;
      }
    }
  }
  if(path.length){
    const steps=[m.from,...path,m.to];
    assert.ok(steps.every((sq,i)=>!i||adjacent(sq,steps[i-1]!)),m.uci+" skipped a sensor in the detour fixture");
  }
  return Object.freeze(path);
}
