import {test} from "node:test";
import assert from "node:assert/strict";
import {simulate,menu,faults} from "../web/simulator.mts";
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

test("packet layouts, clock resets, late callbacks and disconnects are visible through the actual receive program",()=>{
  const run=(id:typeof faults[number]["id"])=>simulate("ruling",0,0,0,3000,id);
  const clean=run("clean"),relay=run("relay"),bad=run("damage"),clock=run("clock");
  assert.equal(clean.format,"pro36");assert.equal(relay.format,"relay38");
  assert.equal(relay.trace,clean.trace);
  assert.equal(bad.rejected,3);
  assert.equal(bad.reports,clean.reports);
  assert.deepEqual(bad.records.filter(x=>x.reason).map(x=>x.action),["short","unknown","wrong-layout"]);
  assert.equal(bad.confirmedPgn,clean.confirmedPgn);
  assert.equal(clock.cuts,1);assert.equal(clock.faults,1);
  assert.match(clock.records.find(x=>x.action==="regress")?.reason??"",/backwards/);
  assert.equal(clock.records.at(-1)?.result,"0-1");
  const cut=run("blackout");
  assert.ok(cut.dropped>0);assert.equal(cut.cuts,1);assert.equal(cut.stale,1);
  assert.equal(cut.records.find(x=>x.outcome==="stale")?.hold,null);
  const mixed=run("storm");
  assert.equal(mixed.cuts,1);assert.equal(mixed.rejected,3);assert.equal(mixed.stale,1);
  assert.ok(mixed.dropped>=1);
  // In this profile each scheduled update is sent once or missed during
  // the outage. Injected corruption and echoes are extra radio callbacks.
  assert.equal(mixed.dropped+mixed.reports,clean.reports+1,"one extra valid echo");
  assert.equal(mixed.dropped,cut.dropped);
  assert.ok(run("echo").reports>clean.reports);
  assert.equal(run("echo").records.at(-1)?.result,"0-1");
  assert.throws(()=>simulate("ruling",0,0,0,null,"storm",Infinity),/seed/);
  assert.throws(()=>Reflect.apply(simulate,undefined,["ruling",0,0,0,1000,"mystery"]),/profile/);
});

test("a failed connection or corrupt report one millisecond before signing needs a fresh uninterrupted hold",()=>{
  for(const delay of [250,1000,3000,60_000]){
    const run=(id:"edge"|"quiet"|"tear")=>simulate("ruling",0,0,0,delay,id);
    const silent=run("quiet");
    const start=silent.records.find(x=>x.hold===0)!;
    assert.equal(silent.records.find(x=>x.action==="lost")!.at-start.at,delay-1);
    assert.ok(silent.records.at(-1)!.at>start.at+delay);
    assert.equal(silent.records.at(-1)?.result,null);
    assert.equal(silent.records.at(-1)?.stale,true);
    assert.equal(silent.stale,1);
    const broken=run("tear");
    assert.equal(broken.rejected,1);assert.equal(broken.records.at(-1)?.result,null);
    assert.equal(broken.cuts,0);
    const edge=run("edge"),last=edge.records.at(-1)!;
    assert.equal(last.result,"0-1");assert.equal(last.at-edge.records.at(-2)!.at,delay);
    assert.equal(edge.partial,true);
    assert.equal(edge.records.filter(x=>x.result).length,1);
  }
  assert.equal(simulate("ruling",0,0,0,null,"edge").records.at(-1)?.result,null);
});

test("every fixture and virtual radio interoperate with saved trace playback, including asymmetric sensor lag",()=>{
  for(const [i,e] of menu.entries())for(const [j,f] of faults.entries()){
    const input=[e.id,[0,25,125][i%3]!,j*6,i*3,3000,f.id,103*i+j] as const;
    const run=simulate(...input);
    const trace=take(parseTrace(run.trace)),restored=take(replay(trace));
    const key=e.id+" / "+f.id;
    assert.ok(trace.events.every(e=>e.kind!=="sample"||e.format==="simulation"),key);
    assert.equal(restored.view().reports,run.reports,key);
    assert.equal(restored.view().rejected,run.rejected,key);assert.equal(restored.view().cuts,run.cuts,key);
    assert.equal(restored.pgn("live"),run.pgn,key);
    assert.equal(restored.pgn(),run.confirmedPgn,key);
    assert.equal(restored.pgn("estimate"),run.estimate,key);
    assert.ok(run.records.every((x,k)=>Object.isFrozen(x)&&x.at>=(run.records[k-1]?.at??0)),key);
    assert.equal(run.records.at(-1)?.result,restored.view().decision?.result??null,key);
  }
  const a=simulate("repair",50,75,10,3000,"storm",17);
  assert.deepEqual(simulate("repair",50,75,10,3000,"storm",17),a);
  assert.notEqual(simulate("repair",50,75,10,3000,"storm",18).trace,a.trace);
});
