import {test} from "node:test";
import assert from "node:assert/strict";
import {extract,moves,select} from "./broadcast.mts";

test("A monthly archive selects only the named events and excludes empty scores",()=>{
  const entry='[Event "World Blitz 2025 Women"]\n[Variant "Standard"]\n[Result "1-0"]\n\n1. e4 { [%clk 0:03:02] } 1... c5 1-0';
  assert.equal(extract(2024,33,entry),null);
  const row=extract(2025,33,entry);
  assert.equal(row?.section,"women");
  assert.deepEqual(row.record,{id:33,result:"1-0",body:"1. e4 1... c5 1-0"});
  assert.ok(Object.isFrozen(row.record));
  assert.equal(extract(2025,34,entry.replace(/1\. e4.*/,"1-0"))?.record,null);
  assert.throws(()=>extract(2025,0,entry.replace("Standard","Chess960")),/standard initial/);
  assert.throws(()=>extract(2025,0,entry.replace(/1-0$/,"0-1")),/stated result/);
  assert.throws(()=>extract(2025,0,entry.replace("c5","c5 (1... e5)")),/annotation/);
});
test("The replay input is bounded, legal, immutable, and contains no clock or player fields",()=>{
  assert.equal(select(undefined,undefined),null);
  assert.deepEqual(select("2024","0/16"),{year:2024,part:0,parts:16});
  assert.throws(()=>select("2023","1/2"),/Select/);
  for(const partition of ["0/0","-1/2","2/2","0/17","1.0/2"])assert.throws(()=>select("2025",partition),/zero-based/);
  const row=moves(14,"1/2-1/2","1. e4 a6 2. e5 d5 3. exd6 1/2-1/2");
  assert.deepEqual(row.line.map(t=>t.uci),["e2e4","a7a6","e4e5","d7d5","e5d6"]);
  assert.equal(row.line[4]?.victim,27);
  assert.ok(Object.isFrozen(row)&&Object.isFrozen(row.line)&&Object.isFrozen(row.line[4]));
  assert.throws(()=>moves(15,"1-0","1. Kd8 1-0"),/failed chess replay/);
  assert.throws(()=>moves(16,"1-0","1. e4 0-1"),/matching final result/);
});
