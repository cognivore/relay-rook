import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,position,cells,squares,type Parsed,type Placement} from "../src/board.mts";
import {recorder} from "../src/recorder.mts";
import {pgn} from "../src/score.mts";

export function take<T>(r:Parsed<T>):T{
  assert.equal(r.kind,"ok",r.kind==="invalid"?r.reason:"Success expected");
  return r.value;
}
export function shift(p:Placement,values:Readonly<Record<string,string>>){
  const q=p.split("");
  for(const [k,v]of Object.entries(values)){const i=squares.findIndex(s=>s===k);assert.ok(i>=0);q[i]=v}
  return take(cells(q.join("")));
}
export function trial(fen=initial){
  const g=new Chess(fen),s=recorder(take(position(fen)));
  function read(move="",changes:Readonly<Record<string,string>>={},skip=false){
    if(move)g.move(move);
    if(skip)return s.view();
    const raw=shift(take(position(g.fen())).board,changes);
    return take(s.observe(raw,s.view().at+7));
  }
  read();
  function score(which:"live"|"confirmed"="confirmed"){
    const c=new Chess();c.loadPgn(pgn(s.view(),which));return c.history();
  }
  function verify(){
    assert.deepEqual(score("live"),g.history());read();assert.deepEqual(score(),g.history());
  }
  return {g,s,read,score,verify};
}
