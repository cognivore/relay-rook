import {test} from "node:test";
import assert from "node:assert/strict";
import {cells} from "../src/board.mts";
import {bench,cycleCSV,ready,sequence,tag} from "../src/bench.mts";
import {summary,meter} from "../src/metrics.mts";
import {take,shift} from "./trial.mts";

const blank=take(cells(".".repeat(64)));
test("Bench requires clear, exact square and identity, then release before advancing",()=>{
  const start=ready(take(tag("N")));
  assert.equal(tag("n2").kind,"invalid");
  const full=shift(blank,{a1:"N",a2:"N"});
  assert.equal(take(bench(start,full,0)).stage,"clear");
  let state=take(bench(start,blank,1));
  for(const [i,frame]of [full,shift(blank,{a1:"n"}),shift(blank,{h1:"N"}),null].entries()){
    state=take(bench(state,frame,2*i+2));assert.equal(state.index,0);assert.equal(state.stage,"clear");
    state=take(bench(state,blank,2*i+3));
  }
  for(const [i,k]of sequence.entries()){
    const b=take(cells(blank.slice(0,k)+"N"+blank.slice(k+1)));
    state=take(bench(state,b,40+3*i));
    state=take(bench(state,b,41+3*i));
    assert.equal(state.index,i);assert.equal(state.stage,"lift");
    state=take(bench(state,blank,42+3*i));
    assert.equal(state.index,i+1);assert.equal(state.passes.at(-1)?.reports,2);
  }
  assert.equal(state.stage,"done");
  assert.deepEqual(state.errors.map(e=>e.problem),["several tags","wrong identity","wrong square","interrupted"]);
  assert.equal(state.passes.at(-1)?.square,"h8");
  assert.equal(bench(state,blank,0).kind,"invalid");
  assert.equal(cycleCSV(state).trim().split("\r\n").length,69);
  assert.equal(start.errors.length,0);
});
test("Intervals use nearest-rank estimates on a bounded window",()=>{
  assert.equal(summary([]),null);
  const m=meter();assert.equal(m.add(-1),false);
  for(let i=0;i<2148;i++)m.add(i);
  assert.deepEqual(m.summary(),{count:2048,p50:1123,p95:2045,p99:2127,maximum:2147});
});
