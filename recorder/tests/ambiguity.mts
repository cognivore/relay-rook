// Slow, exhaustive observation model. Start at the standard position.
// Each edge is one legal ply. An observer knows N and the indices of
// the retained reports. It sees all 64 piece tags on those landings,
// no clock, lift, identity within a type, placement or takeback in between.
// Traverse every history even after a transposition. Only bucket the
// observer's output. chess.js is independent of the chessops resolver.
import assert from "node:assert/strict";
import {Chess} from "chess.js";

function buckets(){
  const sizes=new Map<string,number>();
  function add(observation:string){
    sizes.set(observation,(sizes.get(observation)??0)+1);
  }
  function results(total:number){
    const frequencies:Record<number,number>={};
    let worst=0,count=0;
    for(const size of sizes.values()){
      frequencies[size]=(frequencies[size]??0)+1;
      worst=Math.max(worst,size);
      count+=size;
    }
    assert.equal(count,total,"Each legal history must fall into exactly one observation class.");
    // For a uniform prior on paths, any rule returning one path per
    // observation can be right at most once in each class.
    const unique=frequencies[1]??0;
    return Object.freeze({observations:sizes.size,unique,ambiguousPaths:total-unique,
      unavoidableErrors:total-sizes.size,worst,frequencies:Object.freeze(frequencies)});
  }
  return Object.freeze({add,results});
}
function explore(depth:1|2|3|4){
  const visits=new Map<string,number>();
  function id(position:string){
    const known=visits.get(position);
    if(known!==undefined)return known;
    const n=visits.size;
    visits.set(position,n);
    return n;
  }
  const final=buckets(),firstAndFinal=buckets(),secondAndFinal=buckets(),complete=buckets(),fen=buckets();
  let histories=0;
  function visit(position:Chess,plies:readonly number[]){
    for(const m of position.moves({verbose:true})){
      const tag=id(m.after.split(" ",1)[0]!);
      const line=Object.freeze([...plies,tag]);
      if(line.length<depth){visit(new Chess(m.after),line);continue}
      histories++;
      final.add(String(tag));
      firstAndFinal.add(line[0]+"/"+tag);
      secondAndFinal.add((line[1]??tag)+"/"+tag);
      complete.add(line.join("/"));
      fen.add(m.after);
    }
  }
  visit(new Chess(),Object.freeze([]));
  const report=Object.freeze({depth,histories,final:final.results(histories),
    firstAndFinal:firstAndFinal.results(histories),secondAndFinal:secondAndFinal.results(histories),
    complete:complete.results(histories),fullFen:fen.results(histories)});
  assert.equal(report.complete.observations,histories,"An exact landing after each move must identify each opening in this bound.");
  for(const richer of [report.firstAndFinal,report.secondAndFinal,report.fullFen])
    assert.ok(richer.observations>=report.final.observations,"Extra information cannot reduce the number of distinguishable paths.");
  return report;
}
const counts=Object.freeze([0,20,400,8902,197281]);
for(const depth of [1,2,3,4] as const){
  if(depth===4&&!process.argv.includes("--long"))break;
  const report=explore(depth);
  assert.equal(report.histories,counts[depth],"Incomplete opening traversal at "+depth+" plies.");
  if(depth===3){
    assert.deepEqual(report.final.frequencies,{1:1862,2:3480,4:20});
    assert.equal(report.firstAndFinal.unique,report.histories);
    assert.equal(report.secondAndFinal.unique,report.histories);
  }
  if(depth===4){
    assert.equal(report.final.observations,71852);
    assert.equal(report.final.worst,16);
    assert.equal(report.secondAndFinal.unique,report.histories);
  }
  console.log(JSON.stringify(report));
}
