// Slow, deterministic end-to-end check of the fixture-only GM3 entry point.
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {lesson,type Example} from "../src/examples.mts";
import type {Result} from "../src/result.mts";
import {replay} from "../src/session.mts";
import {parseTrace} from "../src/trace.mts";
import {faults,menu,simulate} from "../web/simulator.mts";
import {take} from "./trial.mts";

// Expected gesture after the full three-second hold, independent of move recovery.
const results:Readonly<Record<Example,Result|null>>=Object.freeze({
  bishop:null,drag:null,repair:null,loss:null,undo:null,turn:null,rights:null,castle:null,
  gesture:"1/2-1/2",ruling:"0-1",pawn:"1-0",unknown:"1/2-1/2",
});
const timing=[[0,0,0],[25,10,50],[50,75,0],[100,0,75],[160,50,100],[250,150,100]] as const;
const seeds=[1,18,77331] as const;
const by=menu.map(({id})=>{
  const {truth}=lesson(id);
  let runs=0,full=0,signed=0,signedFull=0,partial=0;
  for(const {id:profile} of faults)for(const [period,place,clear] of timing)for(const seed of seeds){
    const which=`${id} with ${profile}, seed ${seed}, scan ${period} ms, landing ${place} ms, lift ${clear} ms`;
    const run=simulate(id,period,place,clear,3000,profile,seed);
    const last=run.records.at(-1);
    assert.ok(last,`${which} produced no readings to inspect`);
    const result=profile==="quiet"||profile==="tear"?null:results[id];
    assert.equal(last.result,result,`${which} did not respect the final uninterrupted hold`);
    const saved=take(replay(take(parseTrace(run.trace))));
    assert.equal(saved.pgn(),run.confirmedPgn,`${which} changed the confirmed export on replay`);
    assert.equal(saved.view().decision?.result??null,result,`${which} changed the result on replay`);

    // Parse the actual download, including its starting FEN. A legal continuation
    // may still differ from the moves played, even when the final board matches.
    const exported=new Chess();
    exported.loadPgn(run.confirmedPgn);
    const moves=exported.history(),headers=exported.getHeaders();
    assert.deepEqual(moves,truth.slice(0,moves.length),`${which} confirmed a move outside the played line`);
    const complete=moves.length===truth.length;
    if(result){
      assert.equal(headers.Result,result,`${which} exported the wrong result`);
      assert.equal(headers.RookScore==="partial",run.partial,`${which} changed the partial label on export`);
      assert.ok(complete||run.partial,`${which} signed a short score without a partial label`);
      signed++;
      if(complete)signedFull++;
      if(run.partial)partial++;
    }
    if(complete)full++;
    runs++;
  }
  return Object.freeze({id,runs,full,signed,signedFull,partial});
});
console.log(JSON.stringify({by,runs:by.reduce((n,x)=>n+x.runs,0)}));
