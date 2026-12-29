import {test} from "node:test";
import assert from "node:assert/strict";
import {simulate,menu,faults,preview} from "../web/simulator.mts";
import {parseTrace} from "../src/trace.mts";
import {replay} from "../src/session.mts";
import {take} from "./trial.mts";

test("A replay can inspect both sides without treating a lifted piece as a legal board",()=>{
  const run=simulate("bishop"),frame=run.records[0]!,copy=JSON.parse(JSON.stringify(frame));
  const e2=preview(copy,"e2",false,false)!;
  assert.deepEqual([...e2.matchAll(/data-target="(\w+)"/g)].map(m=>m[1]),["e4","e3"]);
  assert.match(e2,/data-square="a8" transform="translate\(16 4\)"/);
  assert.match(preview(copy,"e2",true,false)!,/data-square="h1" transform="translate\(16 4\)"/);
  assert.doesNotMatch(preview(copy,"e7",true,false)!,/data-target/);
  copy.reported="."+frame.reported.slice(1);
  assert.doesNotMatch(preview(copy,"e2",true,true)!,/data-target/);
  assert.ok(Object.isFrozen(frame.marked));
  assert.equal(preview(copy,"<script>",true,false),null);
  assert.equal(preview(copy,"e2","false",true),null);
  for(const patch of [{fen:"?"},{reported:"?"},{marked:[99]},{marked:[0,1,2,3,4]}])
    assert.equal(preview({...copy,...patch},"e2",true,false),null);
  assert.equal(run.pgn,simulate("bishop").pgn);
});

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

test("The simulated board marks a silent estimate. Even a legal choice can differ from the hidden game",()=>{
  const run=simulate("unknown"),last=run.records.at(-1)!;
  assert.equal(last.choice?.method,"Rook search");
  assert.ok(Object.isFrozen(last.choice));
  assert.equal(last.options[last.choice.index],"1. Nf3 e5 2. e4");
  assert.equal(run.trueLine,"e4 e5 Nf3");
  assert.equal(run.choiceMatches,false);
  assert.equal(last.moves,"");
  assert.equal(last.confirmed,0);
  assert.ok(run.records.every(frame=>!frame.warn&&(!frame.choice||frame.result)));
  assert.match(run.estimate,/Rook search chose Nf3\. Also possible e4/);
  assert.doesNotMatch(run.confirmedPgn,/RookEngine|Nf3|e4/);
  assert.equal(run.resolution,"ambiguous");
  assert.ok(simulate("rights").records.every(x=>x.choice===null));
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

test("A reconnect can reveal a capture and recapture by a previously misread piece",()=>{
  for(const profile of ["blackout","storm"] as const){
    const out=simulate("bishop",0,0,0,3000,profile,17);
    assert.deepEqual(out.records.filter(r=>r.action==="drop").map(r=>r.event),[5,6]);
    assert.equal(out.records.find(r=>r.action==="lost")?.moves,"1. e4 e5 2. Bd3");
    assert.equal(out.match,true);
    assert.equal(out.records.at(-1)?.moves,"1. e4 e5 2. Bc4 Nc6 3. Bxf7+ Kxf7");
    assert.doesNotMatch(out.confirmedPgn,/Bd3/);
    assert.equal(take(replay(take(parseTrace(out.trace)))).pgn(),out.confirmedPgn);
  }
});

test("The rook-only report can be late or be the last packet before the king and reply",()=>{
  for(const profile of ["echo","blackout","storm"] as const){
    const out=simulate("castle",0,0,0,3000,profile,2);
    assert.equal(out.match,true,profile);
    assert.equal(out.records.at(-1)?.moves,"1. O-O Kd7");
    assert.doesNotMatch(out.confirmedPgn,/Rf1|Kf2|Kd8/);
    assert.equal(take(replay(take(parseTrace(out.trace)))).pgn(),out.confirmedPgn);
  }
});

test("A radio outage spanning a double advance and en passant keeps every legal order",()=>{
  const out=simulate("rights",0,0,0,3000,"blackout",0);
  assert.ok(out.fits);
  assert.deepEqual(out.records.at(-1)?.options.slice().sort(),
    ["1. Nf3 Kd7 2. e4 dxe3","1. e4 dxe3 2. Nf3 Kd7","1. Nf3 Kd7 2. e3 dxe3",
      "1. e3 dxe3 2. Nf3 Kd7","1. e3 Kd7 2. Nf3 dxe3"].sort());
  assert.equal(out.records.at(-1)?.confirmed,0);
});

test("A takeback, an overlapping lift and a different reply can straddle a radio break",()=>{
  for(const profile of ["blackout","storm"] as const)for(const seed of [0,1,4,5,11,15]){
    const out=simulate("undo",0,0,0,3000,profile,seed);
    const name=profile+" / "+seed;
    assert.equal(out.match,true,name);
    assert.equal(out.records.at(-1)?.moves,"1. e4 c5 2. Nc3",name);
    assert.equal(out.records.at(-1)?.confirmed,3,name);
    const trace=take(parseTrace(out.trace));
    assert.ok(out.records.some(r=>r.moves.includes("Nf3")),name);
    assert.doesNotMatch(out.confirmedPgn,/e5|Nf3|Nc6/,name);
    assert.equal(take(replay(trace)).pgn(),out.confirmedPgn,name);
  }
});

test("After a radio break a double pawn advance can still be two turns in either interval",()=>{
  for(const profile of ["blackout","storm"] as const)for(const seed of [0,5]){
    const out=simulate("turn",0,0,0,3000,profile,seed);
    const last=out.records.at(-1)!;
    assert.equal(last.confirmed,0);
    const s=take(replay(take(parseTrace(out.trace))));
    const lines=s.view().game.lines.map(l=>l.plies.map(p=>p.step.san).join(" "));
    assert.ok(lines.includes("a3 a6 a4 Nc6 Nf3"),profile+" / "+seed);
    assert.ok(lines.includes("a4 a6 Nf3 Nc6"));
    assert.doesNotMatch(s.pgn(),/\ba4\b|\ba3\b/);
  }
});

test("A lost e4, a read on f3 and a lift during the repair settle without a hand edit",()=>{
  const run=simulate("pawn",0,0,0,3000,"storm",1);
  assert.deepEqual(run.records.filter(r=>r.action==="drop").map(r=>r.event),[1]);
  const first=run.records.find(r=>r.event===2&&r.action==="data")!;
  assert.equal(first.confirmed,0);
  assert.equal(first.reported[45],"P");
  assert.ok(run.records.some(r=>r.event===6&&r.reported[36]==="P"&&r.reported[61]==="."));
  assert.equal(run.records.at(-1)?.moves,"4. e4 Bb7 5. Qc2 Qh4 6. Bd3 f5 7. Nf3 Qh6 8. e5 Ne7");
  assert.equal(run.records.at(-1)?.result,"1-0");
  assert.equal(run.partial,false);
  assert.equal(run.match,true);
  assert.doesNotMatch(run.confirmedPgn,/\be3\b/);
});

test("Two independent outages reject each link’s late callback and replay the same score",()=>{
  const run=simulate("pawn",0,0,0,3000,"twice",1);
  assert.equal(run.cuts,2);
  assert.equal(run.stale,2);
  assert.equal(run.dropped,2);
  assert.equal(run.rejected,6);
  const resumed=run.records.filter(r=>r.action==="restart");
  assert.equal(resumed.length,2);
  assert.notEqual(resumed[0]?.run,resumed[1]?.run);
  for(const stale of run.records.filter(r=>r.action==="stale")){
    assert.equal(stale.outcome,"stale");
    assert.equal(stale.stale,true);
    assert.equal(stale.hold,null);
    assert.equal(stale.result,null);
  }
  const recovered=take(replay(take(parseTrace(run.trace))));
  assert.equal(recovered.view().cuts,2);
  assert.equal(recovered.pgn(),run.confirmedPgn);
  assert.equal(recovered.view().decision?.result,"1-0");
  assert.match(run.estimate,/Ne7/);
  assert.equal(run.match,true);
  assert.ok(run.records.at(-1)!.confirmed<=10);
  if(run.partial)assert.match(run.confirmedPgn,/\[RookScore "partial"\]/);
  const brief=simulate("unknown",0,0,0,3000,"twice",1);
  assert.equal(brief.cuts,1);
  assert.equal(brief.stale,1);
  assert.equal(brief.rejected,3);
});

test("A capture can report the king twice until the origin sensor releases",()=>{
  for(const link of ["blackout","storm"] as const){
    const run=simulate("bishop",25,10,50,3000,link,77331);
    assert.ok(run.records.some(r=>r.reported.split("k").length===3));
    assert.equal(run.match,true);
    assert.equal(run.records.at(-1)?.moves,"1. e4 e5 2. Bc4 Nc6 3. Bxf7+ Kxf7");
    assert.doesNotMatch(run.confirmedPgn,/Bd3/);
  }
});

test("A delayed report can show a completed rewind with the next pawn already in hand",()=>{
  for(const link of ["clean","echo","storm"] as const){
    const run=simulate("undo",50,75,0,3000,link,1);
    assert.equal(run.match,true,link);
    assert.equal(run.records.at(-1)?.moves,"1. e4 c5 2. Nc3");
    assert.doesNotMatch(run.confirmedPgn,/e5|Nf3|Nc6/);
    assert.equal(take(replay(take(parseTrace(run.trace)))).pgn(),run.confirmedPgn);
  }
});

test("Slow polling can merge two moves, the next lift and then a hidden exchange",()=>{
  const run=simulate("bishop",250,150,100);
  assert.equal(run.match,true);
  assert.equal(run.records.at(-1)?.moves,"1. e4 e5 2. Bc4 Nc6 3. Bxf7+ Kxf7");
  assert.doesNotMatch(run.confirmedPgn,/Na6|Bxa6|Bd3/);
  assert.ok(run.records.every(r=>!r.moves.includes("Bxa6")));
});

test("A second missed pair does not decide whether the opening pawn used one turn or two",()=>{
  const run=simulate("turn",250,150,100);
  const last=run.records.at(-1)!;
  assert.ok(last.options.includes("1. a4 a6 2. Nf3 Nc6"));
  assert.ok(last.options.includes("1. a3 a6 2. a4 Nc6 3. Nf3"));
  assert.equal(last.confirmed,0);
  assert.doesNotMatch(run.confirmedPgn,/a4/);
  const echo=simulate("turn",50,75,0,3000,"echo",18);
  assert.equal(echo.fits,true);
  assert.doesNotMatch(echo.confirmedPgn,/1\. a4/);
});

test("A firmware pipeline delays arrivals without deleting crossings or starting a hold early",()=>{
  for(const id of ["drag","gesture","ruling"] as const){
    for(const profile of ["clean","burst","sweep","freeze"] as const){
      const baseline=simulate(id,0,0,0,3000,profile,18);
      const slow=simulate(id,0,0,0,3000,profile,18,500);
      assert.equal(slow.latency,500);
      assert.deepEqual(slow.records.map(r=>[r.at-500,r.reported,r.moves,r.result,r.warn]),
        baseline.records.map(r=>[r.at,r.reported,r.moves,r.result,r.warn]));
      assert.ok(slow.records.filter(r=>r.action==="data").every(r=>r.at-r.sampledAt>=500));
      const replayed=take(replay(take(parseTrace(slow.trace))));
      assert.equal(replayed.pgn(),slow.confirmedPgn);
    }
  }
  for(const n of [Infinity,0.1,-1,2001])assert.throws(()=>simulate("drag",0,0,0,3000,"clean",1,n),/delivery delay/);
});

test("Simulation marks when the live recorder would warn and keeps the slip independent",()=>{
  const dispute=simulate("ruling");
  const unreconciled=dispute.records.find(x=>x.stage==="unmatched")!;
  assert.deepEqual(dispute.records.filter(x=>x.warn).map(x=>x.at),[unreconciled.at+2000]);
  assert.equal(dispute.records.at(-1)?.result,"0-1");
  for(const id of ["gesture","unknown","drag","repair"] as const)
    assert.ok(simulate(id).records.every(x=>!x.warn));
  const drag=simulate("drag");
  assert.equal(drag.trueLine,"Ra5 h5 Rxh5+");
  assert.equal(drag.records.at(-1)!.confirmed,3);
  assert.ok(drag.records.filter(x=>x.event<7).every(x=>x.confirmed===0));
});

test("A delayed black pawn cannot decide which of two White landings came first",()=>{
  for(let seed=0;seed<16;seed++){
    const run=simulate("unknown",50,75,0,3000,"sweep",seed);
    assert.ok(run.fits,"Missing the played order for sweep "+seed);
    const last=run.records.at(-1)!;
    assert.equal(last.confirmed,0,"Premature move order for sweep "+seed);
    assert.equal(last.result,"1/2-1/2");
    assert.equal(last.partial,true);
    assert.ok(run.records.every(frame=>!frame.options.some(s=>/Nc6|Na6|Nh6|Nf6/.test(s))),"No unseen knight trip");
  }
});
