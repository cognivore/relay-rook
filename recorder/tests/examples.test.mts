import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {examples,lesson,synthetic} from "../src/examples.mts";
import {replay} from "../src/session.mts";
import {parseTrace,encode} from "../src/trace.mts";
import {take} from "./trial.mts";

test("Every demonstration passes through the same saved trace and PGN readers",()=>{
  for(const {id}of examples){
    const fixture=lesson(id);
    const s=take(replay(take(parseTrace(encode(fixture.trace)))));
    assert.equal(fixture.notes.length,fixture.trace.events.length);
    const g=new Chess();g.loadPgn(s.pgn());
    if(id==="unknown"){
      assert.equal(s.view().game.lines.length,2);
      assert.equal(g.history().length,0);assert.equal(s.view().signature?.incomplete,true);
    }else assert.deepEqual(g.history(),fixture.truth,id);
    if(id==="gesture")assert.equal(s.view().decision?.result,"1/2-1/2");
  }
  const view=synthetic(lesson("bishop").trace.config.start.board);
  assert.equal(Buffer.from(view.buffer).toString("hex"),"01225823318544444444"+"00".repeat(16)+"77777777a6c99b6a0000");
});

test("An explicitly marked estimate can include one full line without manufacturing consensus",()=>{
  const s=take(replay(lesson("unknown").trace));
  const estimate=s.pgn("estimate");
  const g=new Chess();g.loadPgn(estimate);
  assert.equal(g.history().length,3);assert.match(estimate,/\[RookEstimate "one of 2 histories"\]/);
  const safe=new Chess();safe.loadPgn(s.pgn());
  assert.equal(safe.history().length,0);
});
