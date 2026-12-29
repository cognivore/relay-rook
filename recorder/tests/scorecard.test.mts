import assert from "node:assert/strict";
import {test} from "node:test";
import {ratingSource} from "./ratings.mts";
import {scorecard} from "./scorecard.mts";

const patterns=["slide","overshoot","knight","asymmetric","sweep","burst","freeze","combined"] as const;
const empty=Object.freeze({wrong:false,short:false,unmarked:false,wrongLive:0,beeps:0,estimate:"correct"});
function sample(group:number,part=0,parts=1,index=4){
  const source=ratingSource(group+":"+index,part+"/"+parts);
  const games=Math.ceil((source.count-part)/parts);
  const records=patterns.map(mode=>{
    const stress=mode==="combined";
    const issues=stress?[
      {id:part,...empty,short:true},
      {id:part+parts,...empty,short:true,estimate:"wrong"},
      {id:part+2*parts,...empty,wrong:true,wrongLive:6,unmarked:true,estimate:"wrong",beeps:2},
    ]:[];
    const rankings=stress?[{engine:true,considered:true,selected:true,offered:true,portable:false,first:false,estimate:"correct"}]:[];
    return {mode,games,correct:games-issues.length,short:stress?2:0,wrong:stress?1:0,live:stress?1:0,
      beeps:stress?2:0,unmarked:stress?1:0,issues,rankings,timing:{count:games*100},
      estimates:{correct:games-(stress?2:0),wrong:stress?2:0,short:0}};
  });
  return {source,seed:(0xfffffffe+Math.imul(part,0x9e3779b1))>>>0,passed:false,records};
}
const batch=Object.freeze([0,1,2,3].map(n=>JSON.stringify(sample(n))));
test("A short score, a wrong confirmation and a wrong guess are distinct outcomes",async()=>{
  const score=await scorecard(batch);
  assert.equal(score.total.games,32768);
  assert.deepEqual(score.byMode.at(-1),{mode:"combined",games:4096,correct:4084,short:8,wrong:4,live:4,beeps:8,reports:409600,
    wrongUnmarked:4,shortUnmarked:0,annotated:4088,annotatedWrong:8,annotatedShort:0,recovered:4,prefixChanged:4,
    ties:4,stockfish:4,first:0,portable:0,available:4});
  assert.equal(score.byBand[0]?.games,8192);
  assert.ok(Object.isFrozen(score)&&Object.isFrozen(score.total)&&Object.isFrozen(score.byBand)&&Object.isFrozen(score.byBand[1]));
  assert.equal(Reflect.set(score.total,"games",0),false);
  assert.equal(score.total.games,32768);
});

test("The last sample contributes 400 fresh games per band even with uneven partitions",async()=>{
  const reports=[0,1,2,3].flatMap(g=>[0,1,2].map(p=>JSON.stringify(sample(g,p,3,10))));
  const score=await scorecard([...batch,...reports]);
  assert.equal(score.total.games,(1024+400)*4*8);
  assert.equal(score.byMode[0]?.games,(1024+400)*4);
  const enlarged=reports.map(report=>report.replace('"count":400','"count":1024'));
  await assert.rejects(scorecard(enlarged),/pinned rated archive/);
});

test("All rating bands and partitions are required, even after a seed wraps",async()=>{
  const split=[0,1,2,3].flatMap(n=>[0,1,2].map(i=>JSON.stringify(sample(n,i,3))));
  const score=await scorecard([...split].reverse());
  assert.deepEqual(score.batches,[{sample:4,seed:0xfffffffe,workers:3}]);
  assert.equal(score.total.games,32768);
  await assert.rejects(scorecard([]),/Supply full/);
  await assert.rejects(scorecard(split.slice(1)),/12 worker reports/);
  await assert.rejects(scorecard([...split,split[3]!]),/Repeated band/);
  await assert.rejects(scorecard([split[0]!,batch[1]!]),/Mixed seeds or worker/);
  await assert.rejects(scorecard([...batch.slice(1),JSON.stringify({...sample(0),seed:8})]),/Mixed seeds/);
});
test("Truncated files, mismatched sources and contradictory observations cannot improve the scorecard",async()=>{
  const changed=(change:(report:ReturnType<typeof sample>)=>void)=>{
    const report=sample(0);
    change(report);
    return scorecard([JSON.stringify(report),...batch.slice(1)]);
  };
  await assert.rejects(scorecard(["{"]),/Invalid JSON/);
  await assert.rejects(scorecard([" ".repeat(4194305)]),/4 MiB/);
  await assert.rejects(changed(r=>{r.source={...r.source,from:0}}),/pinned rated archive/);
  await assert.rejects(changed(r=>{r.records[0]=r.records[1]!}),/every handling pattern/);
  await assert.rejects(changed(r=>{r.records[7]!.issues[1]!.id=0}),/repeated/);
  await assert.rejects(changed(r=>{r.records[7]!.estimates.wrong=0}),/annotated counts/);
  await assert.rejects(changed(r=>{r.records[7]!.rankings[0]!.offered=false}),/available candidates/);
  await assert.rejects(changed(r=>{r.records[7]!.unmarked=0}),/Check the worker totals/);
  await assert.rejects(changed(r=>{r.passed=true}),/pass flag/);
});
