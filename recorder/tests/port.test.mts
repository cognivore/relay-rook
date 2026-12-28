import {test} from "node:test";
import assert from "node:assert/strict";
import {protocol,readMessage} from "../src/port.mts";
import {take} from "./trial.mts";
import {synthetic,lesson} from "../src/examples.mts";

const base={v:protocol,run:1,at:102.25};
const parse=(r:object)=>readMessage(JSON.stringify({...base,...r}));
test("The native bridge owns compact time-stamped reports and never grants arbitrary commands",()=>{
  for(const r of [{kind:"ready",test:false},{kind:"tick"},{kind:"choice",pro:false,slot:8,strength:-19},
    {kind:"saved",reference:1,outcome:"cancelled"},{kind:"state",state:"online"}])assert.ok(Object.isFrozen(take(parse(r))));
  const board=lesson("undo").trace.config.start.board;
  const raw=Buffer.from(synthetic(board).buffer);
  const frame=take(parse({kind:"data",data:raw.toString("base64")}));
  raw.fill(0);
  assert.equal(frame.kind,"data");assert.equal(frame.frame.board,board);
  assert.equal(take(parse({kind:"data",data:"wrong"})).kind,"rejected");
  for(const bad of [{v:"rook/2",kind:"tick"},{run:-1,kind:"tick"},{at:"0",kind:"tick"},{kind:"choice",pro:true,slot:32,strength:-78},
    {kind:"saved",reference:-1,outcome:"saved"},{kind:"command",op:"write"},{kind:"state",state:"inject"}])
    assert.equal(parse(bad).kind,"invalid");
  for(const value of [null,"{",[],3," ".repeat(769)])assert.equal(readMessage(value).kind,"invalid");
});
