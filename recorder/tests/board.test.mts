import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initial,compress,placement,position,reverse,continuations,squares} from '../src/board.mts';
import {decode,relay,enable} from '../src/chessnut.mts';

const start=position(initial);
if(start.kind!=="ok")throw new Error("Unable to load the standard chess position.");
const root=start.value;
const payload="58233185"+"44".repeat(4)+"00".repeat(16)+"77".repeat(4)+"a6c99b6a";
const hex="0124"+payload+"facedead";
const view=(v=hex)=>{
  const bytes=Buffer.from("ff"+v+"00","hex");
  return new DataView(bytes.buffer,bytes.byteOffset+1,bytes.length-2);
};
test("Physical h8-first reports agree with known rank patterns in both supported lengths",()=>{
  for(const [wire,kind] of [[hex,"relay38"],["0122"+payload+"0000","pro36"],["0124"+payload+"ddee","pro36-length36"]] as const){
    const v=view(wire),r=decode(v);
    assert.equal(r.kind,"ok");v.setUint8(2,255);
    assert.equal(r.value.board,root.board);assert.equal(r.value.format,kind);
    assert.equal(compress(r.value.board),initial.split(" ")[0]);
    assert.equal(reverse(reverse(r.value.board)),root.board);
    assert.equal(Object.isFrozen(r.value),true);
  }
  const changed=decode(view(hex.replace("77777777","77077777")));
  assert.equal(changed.kind,"ok");assert.equal(changed.value.board[squares.indexOf("e2")],".");
  assert.equal(changed.value.board[squares.indexOf("d2")],"P");
  assert.deepEqual(enable,[33,1,0]);
});
test("Partial and opaque observations stay distinct from a legal starting position",()=>{
  assert.equal(placement("8/8/8/8/8/8/8/8").kind,"ok");
  for(const v of ["8/8/8/8/8/8/8/8 w - - 0 1","8/8/8/8/8/8/4k3/4K3 w - - 0 1",
    "4k3/8/8/8/8/8/8/4K3 w KQ - 0 1","4k3/8/8/8/8/8/8/4K3 w - e6 0 2",
    "4k3/8/8/8/8/8/4R3/4K3 w - - 0 1",initial+" trailing",null])
    assert.equal(position(v).kind,"invalid");
  const children=continuations(root);
  assert.equal(children.length,20);assert.ok(Object.isFrozen(children)&&Object.isFrozen(children[0]?.changed));
  assert.deepEqual(continuations(root,"e2").map(t=>t.san),["e3","e4"]);
  for(const v of [hex.slice(0,-2),hex+"00","0234"+payload,hex.replace("5823","582d"),hex.replace("0124","0122")])
    assert.equal(decode(view(v)).kind,"invalid");
  assert.equal(decode(view("0124"+payload+"0000"),"relay38").kind,"invalid");
});
test("Relay Rook consumes only live notifications. Its cache and commands never enter the game",()=>{
  const data=Buffer.from(hex,"hex").toString("base64");
  const parse=(event:string,characteristic:string)=>relay(JSON.stringify({event,characteristic,data}));
  const r=parse("notification","fen");
  assert.ok(r.kind==="ok"&&r.value.event==="frame"&&r.value.frame.board===root.board);
  for(const s of [parse("latest_fen","fen"),parse("notification","cmd"),parse("ack","")])
    assert.ok(s.kind==="ok"&&s.value.event==="ignore");
  assert.deepEqual(relay('{"event":"disconnected"}'),{kind:"ok",value:{event:"disconnect"}});
  for(const input of ["{","null"," ".repeat(2049),'{"event":"notification","characteristic":"fen","data":"oops"}']){
    assert.equal(relay(input).kind,"invalid");
  }
});
