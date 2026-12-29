import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,position,continuations,squares,cells,type Placement} from "../src/board.mts";
import {engine,score} from "../src/search.mts";

function start(fen=initial){
  const p=position(fen);assert.equal(p.kind,"ok");return p.value;
}
function observe(line:string,fen=initial){
  const game=new Chess(fen);
  for(const move of line.split(" "))game.move(move);
  return start(game.fen()).board;
}
function lift(board:Placement,at:string){
  const copy=board.split("");copy[squares.findIndex(s=>s===at)]=".";
  const r=cells(copy.join(""));assert.equal(r.kind,"ok");return r.value;
}
test("Recognise either order of a physical capture, castle, promotion and en passant",()=>{
  const e=engine(),castle=start("4k3/8/8/8/8/8/8/4K2R w K - 0 1");
  const rook=observe("Rf1",castle.fen);
  assert.equal(e.direct(castle,rook)[0]?.san,"Rf1");
  assert.ok(e.partial(castle,rook).some(s=>s.castle));
  for(const [fen,move] of [[castle.fen,"O-O"],["4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 18","exd6"],
    ["7k/P7/8/8/8/8/8/4K3 w - - 0 16","a8=N"],["4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1","exd5"]] as const){
    const p=start(fen),q=observe(move,fen),step=e.direct(p,q)[0]!;
    assert.equal(step.san,move);
    for(const i of step.changed.filter(i=>p.board[i]!=="."))
      assert.ok(e.partial(p,lift(p.board,squares[i]!)).some(s=>s.san===move));
  }
});
test("All 400 two-ply openings are recovered from a single resulting board",()=>{
  const e=engine(),p=start();
  let cases=0;
  for(const one of continuations(p))for(const two of continuations(one.after)){
    const result=e.gap(p,two.after.board,2);cases++;
    assert.ok(!result.limited&&result.routes.length===1);
    assert.deepEqual(result.routes[0]?.map(m=>m.uci),[one.uci,two.uci]);
  }
  assert.equal(cases,400);
});
test("Legal paths survive captures, checking moves, promotions and extra turns",()=>{
  const e=engine();
  for(const [line,fen] of [["e4 d5 exd5",initial],["Nf3 d5 Ng1",initial],
    ["e4 e5 Nf3 Nc6",initial],["f3 e5 g4 Qh4#",initial],["O-O Kd7","4k3/8/8/8/8/8/8/4K2R w K - 0 1"],
    ["a8=R+ Kg7","7k/P7/8/8/8/8/8/4K3 w - - 0 16"],["exd6 Kd7","4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 18"]] as const){
    const result=e.gap(start(fen),observe(line,fen),line.split(" ").length);
    assert.ok(result.routes.some(r=>r.map(m=>m.san).join(" ")===line),line);
  }
});
test("A tie stays visible. A previous lift can rank the candidates without rewriting history",()=>{
  const e=engine(),p=start(),t=observe("e4 e5 Nf3"),r=e.gap(p,t,3);
  assert.equal(r.routes.length,2);
  assert.ok(r.routes.every(path=>score(path,[])===0));
  const ranked=r.routes.map(path=>[path[0]?.san,score(path,[lift(p.board,"g1")])]);
  assert.deepEqual(ranked,[["e4",1],["Nf3",0]]);
  const limited=e.gap(p,t,3,{nodes:1,plies:4,branches:1});
  assert.ok(limited.limited&&limited.visits===1);
});

test("Legal branches retain the order, scores and clocks of earlier chess.js recordings",()=>{
  for(const fen of [
    initial,
    "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 149 9999",
    "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 987654 654321",
    "2r1r2k/3P4/8/8/8/8/8/K7 w - - 0 19",
    "7k/8/8/8/8/8/3p4/2R1R2K b - - 0 29",
    "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 18",
    "4k3/8/8/8/3pP3/8/8/4K3 b - e3 0 18",
    "4k3/8/8/8/3Q4/3Q4/8/3Q3K w - - 150 52",
    "2r3k1/6pp/8/8/8/8/5PPP/3R2K1 w - - 0 35",
    "4k3/8/2N5/8/2N3N1/8/8/5K2 w - - 0 35",
    "4k3/3p4/2N1N3/8/8/8/8/4K3 b - - 0 1",
  ]){
    const p=start(fen),reference=new Chess(fen).moves({verbose:true}),all=continuations(p);
    assert.deepEqual(all.map(m=>[squares[m.from],squares[m.to],m.uci,m.san,m.after.fen,m.capture,m.castle,m.promotion]),
      reference.map(m=>[m.from,m.to,m.lan,m.san,m.after,!!m.captured,m.isKingsideCastle()||m.isQueensideCastle(),!!m.promotion]),fen);
    for(const sq of squares){
      const subset=continuations(p,sq);
      assert.deepEqual(subset,all.filter(m=>squares[m.from]===sq),fen+" at "+sq);
      assert.ok(Object.isFrozen(subset));
      for(const m of subset)assert.ok(Object.isFrozen(m)&&Object.isFrozen(m.after)&&Object.isFrozen(m.changed));
    }
  }
});
