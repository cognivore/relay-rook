import {test} from "node:test";
import assert from "node:assert/strict";
import {ratedScore,sampleOf} from "./ratings.mts";
import {evaluate} from "./adjudicate.mts";
import {replay} from "../src/session.mts";
import {lesson} from "../src/examples.mts";
import {take} from "./trial.mts";
test("Each band has nine disjoint chronological samples. Omitted samples still select the original games",()=>{
  assert.deepEqual(sampleOf("0"),sampleOf("0:1"));
  assert.deepEqual(sampleOf("3:2"),{group:3,sample:2,from:1024,until:2048});
  for(let i=1;i<9;i++)assert.equal(sampleOf("1:"+i).until,sampleOf("1:"+(i+1)).from);
  assert.equal(sampleOf("3:9").until,9216);
  assert.ok(Object.isFrozen(sampleOf("2:3")));
  for(const bad of ["","4:1","2:0","2:10","2:04","0:","2:2:2","01","1:2\n"])
    assert.throws(()=>sampleOf(bad),/rating group/);
});
test("Select rated standard blitz only within the same band and retain no player information",()=>{
  const entry='[Event "Rated Blitz game"]\n[White "E2E_PRIVATE_CANARY"]\n[Result "1-0"]\n[BlackElo "1201"]\n[WhiteElo "1200"]\n\n1. e4 { [%clk 0:03:00] } 1... e5 2. Nc3 1-0';
  const parsed=ratedScore(entry);
  assert.deepEqual(parsed,{band:1,body:"1. e4 1... e5 2. Nc3 1-0",result:"1-0"});
  assert.ok(Object.isFrozen(parsed));
  for(const other of [entry.replace("1200","1199"),entry.replace("1201","1600"),entry.replace("1200","?"),entry.replace("Blitz","Rapid"),
      entry.replace("Rated","Casual"),entry.replace('[Result','[SetUp "1"]\n[Result'),entry.replace(/1\. e4.*/,"1-0")])assert.equal(ratedScore(other),null);
  for(const [rating,expected] of [[999,0],[1200,1],[1599,1],[1600,2],[1999,2],[2000,3],[2700,3]] as const)
    assert.equal(ratedScore(entry.replaceAll(/120[01]/g,String(rating)))?.band,expected);
  assert.throws(()=>ratedScore(entry.replace(/1-0$/,"0-1")),/incomplete/);
});
test("The offline test engine ranks the same candidates without receiving the hidden answer",async()=>{
  const s=take(replay(lesson("unknown").trace));
  const first=await evaluate(s,["e2e4","e7e5","g1f3"]),second=await evaluate(s,["g1f3","e7e5","e2e4"]);
  assert.equal(first?.engine,true);assert.equal(first.offered,true);assert.equal(second?.offered,true);
  assert.notEqual(first.selected,second.selected);
  assert.equal(await evaluate(take(replay(lesson("gesture").trace)),[]),null);
});
