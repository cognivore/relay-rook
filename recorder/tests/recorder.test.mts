import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,position,placement,cells,squares,type Parsed,type Placement} from "../src/board.mts";
import {recorder,type Recorder} from "../src/recorder.mts";
import {pgn,notation} from "../src/score.mts";

function take<T>(r:Parsed<T>):T{assert.equal(r.kind,"ok");return r.value}
const pos=(fen=initial)=>take(position(fen));
const place=(fen:string)=>take(placement(fen.split(" ")[0]));
function read(s:Recorder,p:Placement){return take(s.observe(p,s.view().at+12))}
function begin(fen=initial){
  const p=pos(fen),s=recorder(p);read(s,p.board);return s;
}
function play(moves:string,fen=initial){
  const c=new Chess(fen);
  for(const m of moves.split(" "))c.move(m);
  return place(c.fen());
}
function write(p:Placement,values:Record<string,string>){
  const q=p.split("");
  for(const [k,v]of Object.entries(values)){const i=squares.findIndex(s=>s===k);assert.ok(i>=0);q[i]=v}
  return take(cells(q.join("")));
}
const san=(s:Recorder)=>notation(s.view().lines[0]!.plies);
function parseScore(s:Recorder,which:"live"|"confirmed"="confirmed"){
  const game=new Chess();game.loadPgn(pgn(s.view(),which));return game.history();
}
test("An initial match is required and recognition is immediate, with independent confirmation",()=>{
  const s=recorder(pos()),e4=play("e4");
  assert.equal(read(s,e4).stage,"waiting");
  read(s,pos().board);
  const v=read(s,e4);assert.equal(v.common,1);assert.equal(v.confirmed,0);
  assert.deepEqual(parseScore(s,"live"),["e4"]);assert.deepEqual(parseScore(s),[]);
  assert.equal(read(s,e4).confirmed,1);assert.deepEqual(parseScore(s),["e4"]);
  assert.equal(v.confirmed,0);assert.ok(Object.isFrozen(v.lines[0]?.plies[0]?.step));
  assert.equal(s.observe(e4,0).kind,"invalid");assert.equal(s.observe(e4,NaN).kind,"invalid");
  assert.equal(s.view().frames,4);
});
test("A slide through e3 can be revised, even after a duplicate report",()=>{
  const s=begin();read(s,play("e3"));read(s,play("e3"));const snap=s.view();
  read(s,write(play("e3"),{e3:"."}));read(s,play("e4"));
  assert.equal(san(s),"1. e4");assert.equal(s.view().revisions,1);
  assert.equal(s.resolve(snap.version,{action:"confirm"}).kind,"invalid");
  const revision=s.view().version;
  take(s.resolve(revision,{action:"confirm"}));assert.deepEqual(parseScore(s),["e4"]);
  read(s,play("e3"));assert.equal(san(s),"1. e4");
});
test("Rook first, king first and a genuine rook move stay distinguishable",()=>{
  const fen="4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1";
  for(const [castle,rook] of [["O-O","Rf1"],["O-O-O","Rd1"]] as const){
    const s=begin(fen),early=play(rook,fen);
    read(s,early);assert.equal(read(s,early).confirmed,0);
    assert.equal(s.view().pendingCastle,true);assert.deepEqual(parseScore(s),[]);
    read(s,write(early,{e1:"."}));const final=play(castle,fen);
    read(s,final);read(s,final);
    assert.equal(san(s),"1. "+castle);assert.deepEqual(parseScore(s),[castle]);
    const k=begin(fen);
    read(k,write(pos(fen).board,{e1:".",[castle==="O-O"?"g1":"c1"]:"K"}));
    assert.equal(k.view().common,0);read(k,final);assert.equal(san(k),"1. "+castle);
    const normal=begin(fen);read(normal,early);read(normal,play(rook+" Ke7",fen));
    assert.equal(normal.view().confirmed,1);assert.deepEqual(parseScore(normal),[rook]);
  }
});
test("Capture-first, en passant, promotion exchange and a black-to-move setup round trip",()=>{
  for(const [fen,hand,line] of [
    ["4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 9",{d5:"."},"exd5"],
    ["4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 18",{e5:".",d6:"P"},"exd6"],
    ["4k3/P7/8/8/8/8/8/4K3 w - - 0 16",{a7:".",a8:"P"},"a8=N"],
    ["4k3/8/8/8/8/8/p7/4K3 b - - 0 12",{a2:".",a1:"p"},"a1=Q+"]
  ] as const){
    const s=begin(fen);read(s,write(pos(fen).board,hand));assert.equal(s.view().common,0);
    const end=play(line,fen);read(s,end);read(s,end);
    assert.deepEqual(parseScore(s),[line]);assert.ok(pgn(s.view()).includes('[SetUp "1"]'));
    if(line==="a1=Q+")assert.match(pgn(s.view()),/12\.\.\. a1=Q\+/);
  }
});
test("Alternating lifts across four missing stable positions keep the score live",()=>{
  const s=begin(),g=new Chess(),moves=["e4","e5","Nf3","Nc6","Bb5"];
  for(const [i,m]of moves.entries()){
    g.move(m);const next=["e7","g1","b8","f1"][i],board=place(g.fen());
    const v=read(s,next?write(board,{[next]:"."}):board);
    assert.equal(v.common,i+1);assert.equal(v.confirmed,i);
  }
  read(s,place(g.fen()));assert.deepEqual(parseScore(s),moves);
});
test("Ambiguity survives later legal moves and a stale review cannot confirm the wrong game",()=>{
  const s=begin(),a=read(s,play("e4 e5 Nf3"));
  assert.equal(a.lines.length,2);assert.equal(a.common,0);assert.deepEqual(parseScore(s,"live"),[]);
  read(s,play("e4 e5 Nf3 Nc6"));
  assert.equal(s.resolve(a.version,{action:"choose",index:0}).kind,"invalid");
  assert.equal(s.view().lines.length,2);
  assert.equal(s.resolve(s.view().version,{action:"choose",index:17}).kind,"invalid");
  const idx=s.view().lines.findIndex(l=>l.plies[0]?.step.san==="Nf3");
  take(s.resolve(s.view().version,{action:"choose",index:idx}));
  assert.deepEqual(parseScore(s),["Nf3","e5","e4","Nc6"]);
});
test("En passant rights resolve a genuinely ambiguous three-ply gap without a manual choice",()=>{
  const fen="4k3/8/8/8/3p4/8/4P3/4K1N1 w - - 0 1";
  const s=begin(fen);
  const g=read(s,play("Nf3 Kd7 e4",fen));
  assert.equal(g.lines.length,2);
  read(s,play("Nf3 Kd7 e4 dxe3",fen));
  assert.equal(s.view().lines.length,1);assert.deepEqual(parseScore(s,"live"),["Nf3","Kd7","e4","dxe3"]);
});
test("On reconnect require match or a deliberate gap review. A takeback is explicit",()=>{
  const s=begin();const before=read(s,play("e4"));s.interrupt();
  const wait=read(s,play("e4 e5"));assert.equal(wait.stage,"reconnect");
  read(s,play("e4 e5 Nf3"));
  assert.equal(s.resolve(wait.version,{action:"bridge"}).kind,"invalid");
  take(s.resolve(s.view().version,{action:"bridge"}));
  assert.equal(s.view().gaps,1);assert.equal(san(s),"1. e4 e5 2. Nf3");
  const back=read(s,before.board!);assert.equal(back.stage,"takeback");
  take(s.resolve(back.version,{action:"takeback"}));assert.deepEqual(parseScore(s),["e4"]);
  read(s,play("e4 c5"));assert.equal(san(s),"1. e4 c5");
});
test("A checkmate is recorded, PGN headers stay inside a tag, an unmatched board cannot overwrite it",()=>{
  const g=new Chess(),s=begin();for(const m of ["f3","e5","g4","Qh4#"]){g.move(m);read(s,place(g.fen()))}
  const final=read(s,place(g.fen()));
  const text=pgn(final,"confirmed",{date:"2026.01.01",white:'A"]\n[Event "fake',black:"B",event:"Demo"});
  assert.equal(text.match(/^\[Event /gm)?.length,1);assert.ok(text.endsWith("Qh4# 0-1\n"));
  assert.deepEqual(parseScore(s),g.history());
  read(s,write(place(g.fen()),{e1:".",e8:"."}));assert.equal(s.view().common,4);
  assert.deepEqual(parseScore(s),g.history());
});

test("The reconnect search never exceeds an explicit cap to choose a pawn history",()=>{
  for(const branches of [1,2]){
    const p=pos(),s=recorder(p,{nodes:128,plies:3,branches});
    read(s,p.board);s.interrupt();
    const pending=read(s,play("e4 e5"));
    const view=take(s.resolve(pending.version,{action:"bridge"}));
    assert.equal(view.stage,branches===1?"limit":"ready");
    assert.equal(view.lines.length,branches);
    assert.equal(view.confirmed,0);
    assert.deepEqual(parseScore(s),[]);
  }
});

test("A later match cannot certify the score after the reconnect budget ran out",()=>{
  const p=pos(),s=recorder(p,{nodes:128,plies:3,branches:1});
  read(s,p.board);s.interrupt();
  const board=read(s,play("e4 e5"));
  const held=take(s.resolve(board.version,{action:"bridge"}));
  assert.equal(held.stage,"limit");
  read(s,p.board);
  read(s,play("Nf3"));
  const resumed=read(s,play("Nf3"));
  assert.equal(san(s),"1. Nf3");
  assert.deepEqual(parseScore(s),[]);
  assert.equal(resumed.reviewFrom,0);
  assert.equal(s.resolve(board.version,{action:"confirm"}).kind,"invalid");
  assert.equal(s.view(),resumed);
  take(s.resolve(resumed.version,{action:"confirm"}));
  assert.deepEqual(parseScore(s),["Nf3"]);
  assert.equal(s.view().reviewFrom,null);
});

test("Both a corrected pawn and a knight trip can explain the first board after an outage",()=>{
  const s=begin();
  read(s,play("e3"));s.interrupt();
  const back=read(s,play("e3 Nf6 e4 Ng8"));
  const next=take(s.resolve(back.version,{action:"bridge"}));
  const routes=next.lines.map(l=>l.plies.map(p=>p.step.san).join(" "));
  assert.ok(routes.includes("e3 Nf6 e4 Ng8"));
  assert.ok(routes.includes("e4"));
  assert.equal(next.common,0);
  assert.deepEqual(parseScore(s),[]);
});
