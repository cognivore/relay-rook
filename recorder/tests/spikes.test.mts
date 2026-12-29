import {test} from "node:test";
import assert from "node:assert/strict";
import {differences,initial,position,type Placement} from "../src/board.mts";
import {lesson} from "../src/examples.mts";
import {scans,transmit,type Injection,type Scans} from "../src/faults.mts";
import {laboratory} from "../src/lab.mts";
import {replay} from "../src/session.mts";
import {parseTrace,settings,type Sample} from "../src/trace.mts";
import {simulate} from "../web/simulator.mts";
import {shift,take} from "./trial.mts";

const start=take(position(initial));
function source(...boards:readonly Placement[]):Scans{
  return Object.freeze(boards.map((board,index)=>Object.freeze({at:index*50,index,board,visible:true})));
}
function deliver(frames:Scans,mode:"burst"|"freeze",seed:number){
  const rows:Injection[]=[];
  transmit(frames,mode,seed,3000,Object.freeze({send:(row:Injection)=>rows.push(row)}));
  return Object.freeze(rows);
}

test("Queued notifications reach the actual Pro receiver in acquisition order at the same clock tick",()=>{
  const demo=lesson("bishop");
  const samples=demo.trace.events.filter((e):e is Sample=>e.kind==="sample");
  const frames=scans(samples,0,0,0);
  const rows=deliver(frames,"burst",1);
  assert.deepEqual(rows,deliver(frames,"burst",1));
  const packets=rows.filter(e=>e.action==="data");
  assert.deepEqual(packets.map(e=>[e.index,e.board,e.sampledAt]),frames.map(e=>[e.index,e.board,e.at]));
  assert.ok(packets.some((e,i)=>i>0&&e.at===packets[i-1]!.at));
  assert.ok(packets.every(e=>e.at>=e.sampledAt!&&e.at-e.sampledAt!<=700&&Object.isFrozen(e)));
  const run=simulate("bishop",0,0,0,3000,"burst",1);
  assert.equal(run.match,true);
  assert.equal(run.reports,samples.length);
  assert.equal(run.cuts+run.dropped+run.rejected,0);
  assert.equal(take(replay(take(parseTrace(run.trace)))).pgn(),run.confirmedPgn);
});

test("A frozen square refreshes from the most recent board, including after the last change",()=>{
  const first=shift(start.board,{e2:".",e4:"P"}),next=shift(first,{g8:".",f6:"n"});
  const frames=source(start.board,first,next);
  const rows=deliver(frames,"freeze",1);
  assert.equal(rows[1]!.physical,first);
  assert.equal(rows[2]!.physical,next);
  assert.equal(differences(first,rows[1]!.board).length,1);
  assert.deepEqual(differences(first,rows[1]!.board),differences(next,rows[2]!.board));
  const fresh=rows.at(-1)!;
  assert.equal(fresh.board,next);
  assert.equal(fresh.sampledAt,fresh.at);
  assert.ok(fresh.at>frames.at(-1)!.at);
  assert.equal(frames[1]!.board,first);
  const coincident=Object.freeze([...frames,Object.freeze({...frames[2]!,at:fresh.at})]);
  const exact=deliver(coincident,"freeze",1);
  assert.equal(exact.filter(x=>x.at===fresh.at).length,1);
  assert.equal(exact.at(-1)?.board,next);
  assert.match(exact.at(-1)!.why,/refreshed/);
});

test("Lag before a king gesture contributes no time to signing, including when the board falls quiet",()=>{
  const kings=shift(start.board,{e1:".",e8:".",d5:"K",e4:"k"});
  for(const mode of ["burst","freeze"] as const)for(const seed of [0,1,9,18]){
    const desk=laboratory(settings(start));
    const rows=deliver(source(start.board,kings),mode,seed);
    const fresh=rows.at(-1)!;
    for(const row of rows){
      const {status,outcome}=desk.inject(row);
      assert.equal(outcome,"accepted");
      assert.equal(status.signal?.since??null,row===fresh?fresh.at:null);
    }
    const advance=(ms:number)=>desk.inject(Object.freeze({...fresh,at:fresh.at+ms,action:"tick"})).status;
    assert.equal(advance(2999).decision,null);
    const signed=advance(3000);
    assert.equal(signed.decision?.result,"1-0");
    assert.equal(signed.signature?.heldMs,3000);
    assert.equal(take(replay(take(parseTrace(desk.trace())))).pgn(),desk.session().pgn());
  }
});

test("An intermediate king lift in a burst still cancels a gesture, even if the kings end where they started",()=>{
  const kings=shift(start.board,{e1:".",e8:".",d5:"K",e4:"k"});
  const reports=deliver(source(start.board,kings,shift(kings,{d5:"."}),kings),"burst",1);
  const desk=laboratory(settings(start));
  const readings=reports.filter(x=>x.action==="data");
  assert.equal(readings[1]!.at,readings[3]!.at);
  assert.deepEqual(reports.map(x=>desk.inject(x).status.signal?.result??null),[null,null,"1-0",null,"1-0"]);
  const run=simulate("gesture",0,0,0,3000,"burst",1);
  assert.equal(run.records.at(-1)?.result,"1/2-1/2");
  assert.ok(run.records.every(x=>x.result!=="1-0"));
  assert.equal(simulate("gesture",0,0,0,null,"burst",1).records.at(-1)?.result,null);
});
