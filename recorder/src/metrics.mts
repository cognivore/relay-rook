export type Timing=Readonly<{count:number;p50:number;p95:number;p99:number;maximum:number}>;
export function summary(values:readonly number[]):Timing|null{
  if(values.length===0)return null;
  const times=[...values].sort((a,b)=>a-b);
  const pct=(n:number)=>times[Math.ceil(times.length*n)-1]!;
  return Object.freeze({count:times.length,p50:pct(.50),p95:pct(.95),p99:pct(.99),maximum:pct(1)});
}
export function meter(){
  const times:number[]=[];
  let cursor=0;
  return Object.freeze({
    add(ms:number){
      if(!Number.isFinite(ms)||ms<0)return false;
      times[cursor]=ms;
      cursor=(cursor+1)%2048;
      return true;
    },
    summary:()=>summary(times)
  });
}
