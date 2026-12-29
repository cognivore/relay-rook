// Audit the current rated handling format. Count the two PGNs separately.
// These are local measurement files. Integrity of the source checkout and
// benchmark process must be established separately from count consistency.
import {createReadStream} from "node:fs";
import {ratingSource} from "./ratings.mts";

const modes=Object.freeze(["slide","overshoot","knight","asymmetric","sweep","burst","freeze","combined"] as const);
const maxBytes=4*1024*1024;
type Source=ReturnType<typeof ratingSource>;
function requireFact(ok:unknown,why:string):asserts ok{
  if(!ok)throw new Error(why);
}
function fields(x:unknown,label:string):Readonly<Record<string,unknown>>{
  requireFact(x!==null&&typeof x==="object"&&!Array.isArray(x),"Expected a JSON record for "+label+".");
  return x as Readonly<Record<string,unknown>>;
}
function list(x:unknown,max:number,label:string):readonly unknown[]{
  requireFact(Array.isArray(x)&&x.length<=max,"Expected at most "+max+" entries for "+label+".");
  return x;
}
function count(x:unknown,max:number,label:string){
  requireFact(typeof x==="number"&&Number.isSafeInteger(x)&&x>=0&&x<=max,"Expected "+label+" to be a whole number from 0 through "+max+".");
  return x;
}
function flag(x:unknown,label:string){
  requireFact(typeof x==="boolean","A true or false value is required for "+label+".");
  return x;
}

function row(input:unknown,source:Source){
  const r=fields(input,"handling results");
  const mode=modes.find(m=>m===r.mode);
  requireFact(mode,"Expected one of the eight handling patterns in a full rating run.");
  const {count:size,part,parts}=source,games=Math.ceil((size-part)/parts);
  const ids=new Set<number>();
  let wrong=0,short=0,wrongUnmarked=0,shortUnmarked=0,live=0,beeps=0,recovered=0,prefixChanged=0;
  const observed={correct:0,wrong:0,short:0};
  for(const entry of list(r.issues,games,"game issues")){
    const e=fields(entry,"affected game"),id=count(e.id,size-1,"game number");
    requireFact(!ids.has(id)&&id%parts===part,"Game "+id+" is repeated or belongs to a different worker in "+mode+".");
    ids.add(id);
    const bad=flag(e.wrong,"wrong score"),partial=flag(e.short,"short score"),unmarked=flag(e.unmarked,"missing warning");
    const warned=count(e.beeps,1_000_000,"board alerts"),slip=count(e.wrongLive,1_000_000,"first live discrepancy");
    requireFact(!(bad&&partial)&&(!unmarked||bad||partial)&&(bad||partial||warned||slip),"Inconsistent score flags for game "+id+" in "+mode+".");
    requireFact(e.estimate==="correct"||e.estimate==="short"||e.estimate==="wrong","The annotated result for game "+id+" is missing or unknown.");
    observed[e.estimate]++;
    if(bad){wrong++;if(unmarked)wrongUnmarked++}
    if(partial){
      short++;if(unmarked)shortUnmarked++;
      if(e.estimate==="correct")recovered++;
      if(e.estimate==="wrong")prefixChanged++;
    }
    beeps+=warned;if(slip)live++;
  }
  const correct=games-short-wrong;
  requireFact(r.games===games&&r.correct===correct&&r.short===short&&r.wrong===wrong&&
    r.unmarked===wrongUnmarked+shortUnmarked&&r.live===live&&r.beeps===beeps,
    "The game list for "+mode+" implies "+correct+" exact, "+short+" short and "+wrong+" wrong out of "+games+". Check the worker totals and warnings.");
  const projected=fields(r.estimates,"annotated scores");
  const annotated=count(projected.correct,games,"exact annotated scores"),annotatedWrong=count(projected.wrong,games,"incorrect annotated scores");
  const annotatedShort=count(projected.short,games,"short annotated scores");
  requireFact(annotated+annotatedShort+annotatedWrong===games&&annotated>=observed.correct&&annotatedWrong>=observed.wrong&&
    annotatedShort>=observed.short,"The annotated counts for "+mode+" disagree with the "+games+" trials or their recorded issues.");
  let ties=0,stockfish=0,first=0,portable=0,available=0;
  for(const entry of list(r.rankings,games,"comparisons")){
    const c=fields(entry,"comparison"),used=flag(c.engine,"engine use"),considered=flag(c.considered,"comparison");
    const chosen=flag(c.selected,"chosen line"),lead=flag(c.first,"leading line"),fallback=flag(c.portable,"portable line"),offered=flag(c.offered,"candidate coverage");
    requireFact((!used||considered)&&(offered||!(chosen||lead||fallback))&&
      (c.estimate==="correct"||c.estimate==="wrong"||c.estimate==="short")&&chosen===(c.estimate==="correct"),
      "An engine result in "+mode+" disagrees with the available candidates or the chosen PGN.");
    if(used){ties++;stockfish+=Number(chosen);first+=Number(lead);portable+=Number(fallback);available+=Number(offered)}
  }
  const reports=count(fields(r.timing,"timing").count,100_000_000,"report count");
  return Object.freeze({mode,values:Object.freeze({games,correct,short,wrong,wrongUnmarked,shortUnmarked,live,beeps,reports,
    annotated,annotatedWrong,annotatedShort,recovered,prefixChanged,ties,stockfish,first,portable,available})});
}

function partition(text:string){
  requireFact(Buffer.byteLength(text)<=maxBytes,"A rating worker report exceeds the 4 MiB limit. Split the run across more workers.");
  const result=fields(JSON.parse(text),"one rated worker");
  const s=fields(result.source,"rating source");
  const source=ratingSource(count(s.group,3,"rating band")+":"+count(s.sample,10,"sample"),
    count(s.part,15,"worker index")+"/"+count(s.parts,16,"worker count"));
  requireFact(s.digest===source.digest&&s.from===source.from&&s.count===source.count&&s.band===source.band,
    "The digest, range or band differs from the pinned rated archive for sample "+source.sample+" group "+source.group+".");
  const seed=(count(result.seed,0xffffffff,"seed")-Math.imul(0x9e3779b1,source.part))>>>0;
  const rows=list(result.records,modes.length,"handling patterns").map(r=>row(r,source));
  requireFact(new Set(rows.map(r=>r.mode)).size===modes.length,"One worker must measure every handling pattern exactly once.");
  requireFact(result.passed===rows.every(({values:r})=>!r.wrong&&!r.shortUnmarked&&!r.beeps),
    "The worker's pass flag disagrees with its alerts, wrong moves or unmarked omissions.");
  return Object.freeze({source,seed,rows:Object.freeze(rows)});
}

type Totals=ReturnType<typeof row>["values"];
function sum(rows:readonly Totals[]){
  const first=rows[0];
  requireFact(first,"An empty band or pattern cannot be counted. Check the selected ratings and partitions.");
  const sums={...first};
  const keys=Object.keys(first) as (keyof Totals)[];
  for(const r of rows.slice(1))for(const k of keys)sums[k]+=r[k];
  return Object.freeze(sums);
}

export async function scorecard(reports:AsyncIterable<string>|Iterable<string>){
  const samples=new Map<number,Readonly<{sample:number;seed:number;workers:number}>>();
  const seen=new Set<string>();
  const rows:(ReturnType<typeof row>&Readonly<{band:Source["band"]}>)[]=[];
  let ordinal=0;
  for await(const text of reports){
    ordinal++;
    try{
      const {source,seed,rows:results}=partition(text);
      const {group,sample,part,parts,band}=source,prior=samples.get(sample);
      const key=[group,sample,part].join("/");
      requireFact(!seen.has(key),"Repeated band/sample/worker "+key+". Each game must be counted once per pattern.");
      requireFact(!prior||(prior.seed===seed&&prior.workers===parts),"Mixed seeds or worker counts within sample "+sample+".");
      samples.set(sample,Object.freeze({sample,seed,workers:parts}));
      seen.add(key);
      for(const r of results)rows.push(Object.freeze({band,...r}));
    }catch(e){
      const reason=e instanceof SyntaxError?"Invalid JSON.":e instanceof Error?e.message:"Reason unavailable.";
      throw new Error("Cannot count rated report "+ordinal+". "+reason+" Check the worker files and repeat the summary.",{cause:e});
    }
  }
  requireFact(samples.size,"Supply full rated worker reports from all four bands. No scores were counted.");
  const batches=Object.freeze([...samples.values()].sort((a,b)=>a.sample-b.sample));
  const expected=batches.reduce((n,b)=>n+4*b.workers,0);
  requireFact(seen.size===expected,"The selected samples need "+expected+" worker reports across all four bands. Received "+seen.size+". No scorecard generated.");
  const bands=[0,1,2,3].map(n=>ratingSource(String(n)).band);
  const byBand=Object.freeze(bands.map(band=>Object.freeze({band,...sum(rows.filter(r=>r.band===band).map(r=>r.values))})));
  const byMode=Object.freeze(modes.map(mode=>Object.freeze({mode,...sum(rows.filter(r=>r.mode===mode).map(r=>r.values))})));
  return Object.freeze({batches,byBand,byMode,total:sum(rows.map(r=>r.values))});
}

async function* files(paths:readonly string[]){
  for(const path of paths){
    let text:string;
    try{
      const blocks:Buffer[]=[];
      for await(const block of createReadStream(path,{end:maxBytes})){
        requireFact(Buffer.isBuffer(block),"Expected bytes from a local measurement file.");
        blocks.push(block);
      }
      requireFact(blocks.reduce((n,b)=>n+b.length,0)<=maxBytes,"A worker file exceeds 4 MiB. Split the run across more workers.");
      text=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(blocks));
    }catch(cause){
      throw new Error("Could not read a rated report. Verify the selected UTF-8 JSON files and run the summary again.",{cause});
    }
    yield text;
  }
}
if(import.meta.main)console.log(JSON.stringify(await scorecard(files(process.argv.slice(2))),null,2));
