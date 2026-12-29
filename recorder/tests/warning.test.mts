import assert from "node:assert/strict";
import {test} from "node:test";
import {lesson,type Example} from "../src/examples.mts";
import {session} from "../src/session.mts";
import {warning} from "../src/warning.mts";
import {take,shift} from "./trial.mts";

function readings(id:Example){
  const {trace}=lesson(id),s=session(trace.config);
  return Object.freeze(trace.events.map(e=>take(s.replay(e))));
}
test("An unexplainable landing needs two quiet seconds on both clocks, once per episode",()=>{
  const w=warning(),frames=readings("ruling");
  const ready=frames[2]!,stuck=frames[3]!,gesture=frames[4]!,signed=frames[5]!;
  assert.equal(stuck.game.stage,"unmatched");
  w.sample(stuck,30,100);
  assert.equal(w.tick(2029,3100),"quiet");
  w.interrupt();
  w.sample(stuck,3200,10000);
  assert.equal(w.tick(5199,11999),"quiet");
  assert.equal(w.tick(5320,11999),"quiet");
  w.sample(stuck,5800,11999);
  assert.equal(w.tick(5800,12000),"warn");
  assert.equal(w.tick(9500,22000),"shown");
  w.interrupt();
  assert.equal(w.tick(11500,25000),"quiet");
  w.sample(stuck,11500,25000);
  assert.equal(w.tick(13500,27000),"shown");
  w.sample(ready,13600,27100);
  w.sample(stuck,13700,27200);
  assert.equal(w.tick(15700,29200),"warn");
  w.sample(gesture,15800,29300);
  assert.equal(w.tick(18000,32000),"quiet");
  w.sample(signed,18800,32300);
  assert.equal(w.tick(25000,39000),"quiet");
});
test("A new placement, an interrupted stream and a game change cancel a pending alert",()=>{
  const w=warning(),s=session(lesson("ruling").trace.config);
  const start=s.config.start.board;
  take(s.sample(start,0,"simulation"));
  for(const [i,target] of ["a5","a6"].entries()){
    const bad=take(s.sample(shift(start,{a2:".",[target]:"P"}),100+1200*i,"simulation"));
    assert.equal(bad.game.stage,"unmatched");
    w.sample(bad,bad.at,bad.at);
  }
  assert.equal(w.tick(2100,2100),"quiet");
  w.interrupt();
  assert.equal(w.tick(6100,6100),"quiet");
  w.sample(s.view(),6200,6200);w.reset();
  assert.equal(w.tick(9000,9000),"quiet");
  w.sample(s.view(),9400,9400);
  assert.equal(w.tick(11400,11400),"warn");
});
test("Lifts, repairs, viable alternatives and a result gesture are quiet even when held",()=>{
  for(const id of ["repair","castle","unknown","gesture"] as const){
    const w=warning();
    for(const v of readings(id)){
      w.sample(v,v.at,v.at);
      assert.equal(w.tick(v.at+6000,v.at+6000),"quiet",id+" at "+v.at+" "+v.game.note);
    }
  }
});
