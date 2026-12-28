import {test} from "node:test";
import assert from "node:assert/strict";
import {table} from "../src/table.mts";
import {lesson} from "../src/examples.mts";
import {take} from "./trial.mts";

test("A new setup starts the next game hands-free. Old controls cannot sign it",()=>{
  const {config,events}=lesson("gesture").trace;
  const desk=table(config);
  const frame={format:"pro36",board:config.start.board}as const;
  take(desk.offer(frame,0));
  const stale=desk.ticket();
  for(const e of events)if(e.kind==="sample")take(desk.offer({...frame,board:e.board},e.at));
  const old=desk.current();
  assert.equal(old.view().decision?.result,"1/2-1/2");
  assert.equal(take(desk.offer(frame,8000)).events,1);
  assert.equal(desk.ticket().game,2);
  assert.equal(desk.decide(stale,{action:"confirm"}).kind,"invalid");
  assert.ok(old.pgn().includes("1/2-1/2"));
  assert.equal(desk.offer(frame,7900).kind,"invalid");
  assert.equal(take(desk.offer({kind:"disconnect"},8010)).cuts,1);
  assert.equal(take(desk.offer({kind:"disconnect"},8015)).cuts,1);
  assert.equal(take(desk.offer(frame,8050)).at,50);
});
