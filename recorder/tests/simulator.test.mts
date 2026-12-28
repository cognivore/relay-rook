import {test} from "node:test";
import assert from "node:assert/strict";
import {simulate,menu} from "../web/simulator.mts";
import {parseTrace} from "../src/trace.mts";
import {replay} from "../src/session.mts";
import {take} from "./trial.mts";

test("The manufacturing consumer only gets a simulator with a bounded fixture interface",()=>{
  for(const example of menu){
    const sample=simulate(example.id);
    assert.equal(sample.resolution,example.id==="unknown"?"ambiguous":"exact");
    assert.match(sample.records[0]!.observed,/^<svg/);
    for(const [t,p,c]of [[25,0,0],[50,37,23],[240,95,28],[0,12,23],[500,500,500]]as const){
      const draft=simulate(example.id,t,p,c);
      const s=take(replay(take(parseTrace(draft.trace))));
      assert.equal(s.pgn("live"),draft.pgn);
      assert.equal(s.view().reports,draft.reports);
      assert.ok(Object.isFrozen(draft.records));
    }
  }
  assert.throws(()=>simulate("bishop",-1),/milliseconds/);
  assert.throws(()=>simulate("bishop",1,1,Infinity),/milliseconds/);
  assert.equal(simulate("gesture").records.at(-1)?.result,"1/2-1/2");
  assert.ok(simulate("bishop").records.some(v=>v.changed&&v.moves.includes("Bc4")));
});

test("A change-only simulation signs on the timer, honours manual mode and never assigns blame",()=>{
  const fast=simulate("gesture",0,0,0,1000),long=simulate("gesture",0,0,0,5000);
  assert.ok(fast.records.some(r=>r.timer&&r.result==="1-0"));
  assert.equal(long.records.at(-1)?.result,"1/2-1/2");
  assert.equal(long.records.at(-1)?.timer,true);
  assert.equal(take(parseTrace(long.trace)).events.filter(x=>x.kind==="sample").length,long.reports);
  assert.equal(simulate("ruling",0,0,0,null).records.at(-1)?.result,null);
  const dispute=simulate("ruling");
  assert.equal(dispute.partial,true);
  assert.match(dispute.pgn,/\[Result "0-1"\]/);
  assert.doesNotMatch(dispute.pgn,/infraction|illegal|a5/);
  assert.throws(()=>simulate("ruling",0,0,0,20),/hold/);
  assert.match(simulate("turn").pgn,/a3 .*a6 .*a4/s);
});
