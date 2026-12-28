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
