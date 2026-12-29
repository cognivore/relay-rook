import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {lesson} from "../src/examples.mts";
import {session,replay} from "../src/session.mts";
import {encode} from "../src/trace.mts";
import {advise,type Open} from "../src/uci.mts";
import {compare,portable,applies} from "../src/ranking.mts";
import {continuations,initial,position} from "../src/board.mts";
import type {View,Ply} from "../src/recorder.mts";
import {pgn} from "../src/score.mts";
import {take} from "./trial.mts";

const tied=()=>take(replay(lesson("unknown").trace));
function harness(){
  let receive!:(line:unknown)=>void,failed!:()=>void,closed=0;
  const commands:string[]=[];
  const open:Open=(input,fail)=>{
    receive=input;failed=fail;
    return Object.freeze({send:(line:string)=>{commands.push(line)},close:()=>{closed++}});
  };
  const cancel=new AbortController();
  function ready(){
    receive("id name Stockfish 19 Lite WASM");
    receive("uciok");
    receive("readyok");
  }
  return {open,commands,cancel,ready,receive:(v:unknown)=>receive(v),fail:()=>failed(),closed:()=>closed};
}
function history(body:string){
  const c=new Chess();c.loadPgn(body,{strict:true});return c.history();
}
function candidateView(fen:string,lines:readonly string[]):View{
  const base=tied().view().game,start=take(position(fen));
  const variants=lines.map(line=>{
    let state=start;
    const plies:Ply[]=[];
    for(const san of line.split(" ").filter(Boolean)){
      const step=continuations(state).find(m=>m.san===san);
      assert.ok(step,"Fixture requires a legal "+san);
      plies.push(Object.freeze({step,origin:"gap",at:200}));state=step.after;
    }
    return Object.freeze({plies:Object.freeze(plies),penalty:0});
  });
  return Object.freeze({...base,lines:Object.freeze(variants),start});
}
test("The same whole FEN can have two distinct legal histories, even with exact clocks",()=>{
  const v=candidateView(initial,["Nf3 Nf6 Nc3","Nc3 Nf6 Nf3"]);
  const [a,b]=v.lines.map(x=>x.plies.at(-1)!.step.after);
  assert.deepEqual(a,b);
  assert.deepEqual(history(pgn(v)),[]);
  assert.equal(history(pgn(v,"estimate")).length,3);
});
test("Only the engine's restricted move is exported, alongside its alternative and unchanged result",async()=>{
  const s=tied(),v=s.view(),before=encode(s.trace()),safe=s.pgn();
  const port=harness(),pending=advise(v.game,port.open,port.cancel.signal);
  assert.deepEqual(port.commands,["uci"]);
  port.ready();
  assert.equal(port.commands.at(-2),"position fen "+initial);
  assert.deepEqual(port.commands.at(-1)!.split(" ").slice(4).sort(),["e2e4","g1f3"]);
  port.receive("info depth 9 score cp 144 pv d2d4");
  port.receive("bestmove g1f3 ponder c7c5");
  const answer=await pending;
  assert.equal(answer.kind,"ranked");assert.equal(port.closed(),1);
  const r=answer.ranking;
  assert.equal(applies(v.game,r),true);
  assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.choices)&&Object.isFrozen(r.choices[0]?.other));
  const out=s.pgn("estimate",undefined,r);
  assert.match(out,/Nf3\s+\{Ambiguous at ply 1\. Stockfish 19 Lite chose Nf3\. Also possible e4/);
  assert.match(out,/\[RookConfirmedPly "0"\]/);
  assert.deepEqual(history(out),["Nf3","e5","e4"]);
  assert.deepEqual(history(safe),[]);
  assert.match(safe,/Ambiguous from ply 1/);assert.doesNotMatch(safe,/Stockfish/);
  assert.match(out,/1\/2-1\/2\s*$/);
  assert.equal(safe,s.pgn("confirmed",undefined,r));assert.equal(s.view(),v);
  assert.equal(encode(s.trace()),before);
  assert.equal(applies(tied().view().game,r),false);
  assert.doesNotMatch(tied().pgn("estimate",undefined,r),/Stockfish/);
});
test("Separate white and black comparisons follow a single branch, never a splice",async()=>{
  const game=candidateView(initial,["Nf3 Nf6 g3 g6","Nf3 g6 g3 Nf6","g3 Nf6 Nf3 g6"]);
  const port=harness(),pending=advise(game,port.open,port.cancel.signal);
  port.ready();port.receive("bestmove g1f3");port.receive("readyok");
  assert.equal(port.commands.at(-2),"position fen "+game.lines[0]!.plies[0]!.step.after.fen);
  assert.deepEqual(port.commands.at(-1)!.split(" ").slice(4).sort(),["g7g6","g8f6"]);
  port.receive("bestmove g7g6");
  const answer=await pending;
  assert.equal(answer.kind,"ranked");
  assert.equal(answer.ranking.line,game.lines[1]);
  const body=pgn(game,"estimate",undefined,null,answer.ranking);
  assert.deepEqual(history(body),["Nf3","g6","g3","Nf6"]);
  assert.equal(body.match(/Ambiguous at ply/g)?.length,2);
  const fork=compare(game,"Rook search");
  const offered=fork.next();assert.equal(offered.done,false);
  assert.throws(()=>fork.next(game.lines[1]!.plies[1]!.step),/outside/);
});
test("Preserve sensor preferences silently. Do not start an engine or attribute the estimate to it",async()=>{
  const raw=candidateView(initial,["Nc3 Nf6 Nf3","Nf3 Nf6 Nc3"]);
  const [a,b]=[raw.lines[0]!,raw.lines[1]!];
  const contact=Object.freeze({...b,plies:Object.freeze(b.plies.map(p=>Object.freeze({...p,origin:"overlap" as const})))});
  const fit=Object.freeze({...a,penalty:2});
  for(const [v,move,why] of [
    [candidateView(initial,["Nc3 Nc6 Nb1 Nb8 Nf3","Nf3"]),"Nf3",/shorter history/],
    [Object.freeze({...raw,lines:Object.freeze([fit,b])}),"Nf3",/closer match/],
    [Object.freeze({...raw,lines:Object.freeze([a,contact])}),"Nf3",/board contact/],
  ] as const){
    const reply=await advise(v,()=>assert.fail("No engine on a sensor preference"),new AbortController().signal);
    assert.equal(reply.kind,"ranked");assert.equal(reply.ranking.method,"Recorder");
    const out=pgn(v,"estimate",undefined,null,reply.ranking);
    assert.match(out,why);assert.match(out,/Also possible Nc3/);
    assert.match(out,/RookSelection "Recorder"/);assert.doesNotMatch(out,/RookEngine|Stockfish/);
    assert.equal(history(out)[0],move);
    assert.deepEqual(history(pgn(v)),[]);
    assert.equal(v.lines.length,2);
  }
});
test("A move fitting another branch can never enter the engine shortlist. Explain mixed decisions fork by fork",async()=>{
  const v=candidateView(initial,["Nf3 Nc6 g3","Nf3 g6 g3","g3 Nc6 Nf3","e4 e5 Nf3 Nc6 Bc4"]);
  const raw=v.lines;
  const lines=Object.freeze(raw.map((l,i)=>i===1?Object.freeze({...l,penalty:1}):l));
  const game=Object.freeze({...v,lines});
  const port=harness(),pending=advise(game,port.open,port.cancel.signal);
  port.ready();
  assert.deepEqual(port.commands.at(-1)!.split(" ").slice(4).sort(),["g1f3","g2g3"]);
  port.receive("bestmove g1f3");
  const reply=await pending;
  assert.equal(reply.kind,"ranked");assert.equal(reply.ranking.method,"Stockfish 19 Lite");
  const body=pgn(game,"estimate",undefined,null,reply.ranking);
  assert.deepEqual(history(body),["Nf3","Nc6","g3"]);
  assert.match(body,/Stockfish 19 Lite chose Nf3\. Also possible g3, e4/);
  assert.match(body,/closer match to the readings favours Nc6\. Also possible g6/);
  assert.equal(port.closed(),1);
  const fake=compare(game,"Rook search");fake.next();
  assert.throws(()=>fake.next(lines[3]!.plies[0]!.step),/outside/);
});
test("Ending a game cannot be assigned a chess evaluation",async()=>{
  const v=candidateView(initial,["","Nf3 Nf6 Ng1 Ng8"]);
  const reply=await advise(v,()=>assert.fail("A stop has no engine comparator"),new AbortController().signal);
  assert.equal(reply.kind,"ranked");assert.equal(reply.ranking.method,null);
  assert.match(pgn(v,"estimate"),/Ambiguous ending/);
  assert.deepEqual(history(pgn(v,"estimate")),[]);
});
test("Offline search finds a mate for either side among candidates",()=>{
  for(const [fen,options] of [
    ["7k/5Q2/6K1/8/8/8/8/8 w - - 0 1",["Qe7","Qg7#"]],
    ["8/8/8/8/8/6k1/5q2/7K b - - 0 43",["Qe2","Qg2#"]]
  ]as const){
    const v=candidateView(fen,options);
    assert.equal(portable(v).line,v.lines[1]);
    assert.deepEqual(history(pgn(v,"estimate")),[options[1]]);
  }
});
test("Incorrect worker versions, malformed replies, illegal substitutions and timeouts cannot confirm a move",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for(const kind of ["identity","protocol","outside","timeout","worker","launch"] as const){
    const s=tied(),before=s.pgn(),port=harness();
    const pending=advise(s.view().game,kind==="launch"?()=>{throw new Error("No worker")}:port.open,port.cancel.signal);
    if(kind==="identity")port.receive("id name Other");
    else if(kind!=="launch"){
      port.ready();
      if(kind==="protocol")port.receive("bestmove e2e4\nquit");
      if(kind==="outside")port.receive("bestmove d2d4");
      if(kind==="worker")port.fail();
      if(kind==="timeout")t.mock.timers.tick(8001);
    }
    const answer=await pending;
    assert.equal(answer.kind,"fallback");assert.equal(answer.issue.kind,kind);
    assert.equal(answer.ranking.method,"Rook search");
    assert.equal(s.pgn(),before);assert.equal(port.closed(),kind==="launch"?0:1);
  }
});
test("Leaving the game terminates the comparison. Later en passant evidence supersedes a prior guess",async()=>{
  const {trace}=lesson("rights"),s=session(trace.config);
  take(s.replay(trace.events[0]!));take(s.replay(trace.events[1]!));
  const view=s.view().game;
  assert.equal(view.lines.length,2);
  const port=harness(),pending=advise(view,port.open,port.cancel.signal);
  port.ready();port.cancel.abort();port.receive("bestmove e2e4");
  assert.equal((await pending).kind,"cancelled");assert.equal(port.closed(),1);
  const old=portable(view);
  for(const e of trace.events.slice(2))take(s.replay(e));
  const out=s.pgn("estimate",undefined,old);
  assert.deepEqual(history(out),["Nf3","Kd7","e4","dxe3"]);
  assert.doesNotMatch(out,/Ambiguous|RookEngine/);
});
