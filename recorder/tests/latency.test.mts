import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,position,type Placement} from "../src/board.mts";
import {transmit,type Injection} from "../src/faults.mts";
import {laboratory} from "../src/lab.mts";
import {sweep} from "../src/latency.mts";
import {replay} from "../src/session.mts";
import {parseTrace,settings,type Sample} from "../src/trace.mts";
import {simulate} from "../web/simulator.mts";
import {take,shift,trial} from "./trial.mts";

const config=settings(take(position(initial)));
const start=config.start.board;
const sample=(at:number,board:Placement):Sample=>Object.freeze({kind:"sample",format:"simulation",at,board});
const e4=shift(start,{e2:".",e4:"P"});

test("A move within one sweep can appear on neither sensor or both, then settle",()=>{
  const frames=Object.freeze([sample(0,start),sample(45,e4)]);
  // Starting at rank eight, rank four is sampled at 40 ms and rank two
  // at 60 ms. Starting at rank three, those samples are 70 and 10 ms.
  const early=sweep(frames,80,0,0,0),late=sweep(frames,80,0,0,5);
  assert.equal(early[1]!.board,shift(start,{e2:"."}));
  assert.equal(late[1]!.board,shift(start,{e4:"P"}));
  assert.equal(early[1]!.at,80);
  assert.equal(early.at(-1)!.board,e4);
  assert.equal(late.at(-1)!.board,e4);
  assert.deepEqual(sweep(frames,0,0,0,5),late);
  assert.ok(Object.isFrozen(late)&&late.every(Object.isFrozen));
  assert.equal(Reflect.set(late[1]!,"at",0),false);
  assert.equal(sweep([sample(0,start),sample(40,e4)],80,0,0,0)[1]!.board,e4);
  assert.throws(()=>sweep([],80,0,0,0),/initial position/);
  assert.throws(()=>sweep(frames,-5,0,0,0),/advance/);
  assert.throws(()=>sweep([sample(0,start),sample(86400000,e4)],1,0,0,0),/recording limit/);
});

test("Independent delays apply to every change and a superseded landing stays cancelled",()=>{
  const e3=shift(start,{e2:".",e3:"P"});
  const frames=Object.freeze([sample(0,start),sample(10,e3),sample(30,e4)]);
  const slowLanding=sweep(frames,8,60,0,0);
  assert.ok(slowLanding.every(f=>f.board!==e3));
  assert.equal(slowLanding.find(f=>f.board===shift(start,{e2:"."}))?.at,16);
  assert.equal(slowLanding.find(f=>f.board===e4)?.at,96);
  const slowLift=sweep([sample(0,start),sample(10,e4)],8,0,60,0);
  assert.equal(slowLift.find(f=>f.board===shift(start,{e4:"P"}))?.at,16);
  assert.equal(slowLift.find(f=>f.board===e4)?.at,72);
});

// Start the next lift 8 ms before the preceding landing. Remove a victim
// after its own landing, even during the immediate recapture on d4.
function handoffs(){
  const game=new Chess(),frames:Sample[]=[sample(0,start)];
  let at=0,board=start;
  function show(t:number,patch:Readonly<Record<string,string>>){
    board=shift(board,patch);frames.push(sample(t,board));
  }
  let arrival:Readonly<Record<string,string>>|undefined;
  for(const san of "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6".split(" ")){
    const m=game.move(san);
    at+=80;
    show(at,{[m.from]:"."});
    if(arrival)show(at+8,arrival);
    if(m.captured)show(at+60,{[m.to]:"."});
    arrival=Object.freeze({[m.to]:m.color==="w"?m.piece.toUpperCase():m.piece});
  }
  assert.ok(arrival);
  show(at+88,arrival);
  assert.equal(board,take(position(game.fen())).board);
  show(at+650,{});
  show(at+1200,{e1:".",e8:".",d5:"K",e5:"k"});
  return Object.freeze({frames:Object.freeze(frames),truth:Object.freeze(game.history())});
}

test("A 500 ms pipeline delay preserves rapid captures and starts the hold on receipt",()=>{
  const {frames,truth}=handoffs();
  for(const seed of [0,3,8,15])for(const delay of [0,500]){
    const source=sweep(frames,25,10,50,seed),lab=laboratory(config);
    const last=source.at(-1)!;
    function send(e:Injection){
      const {status,outcome}=lab.inject(Object.freeze({...e,at:e.at+delay}));
      assert.equal(outcome,"accepted");
      const {confirmed,lines}=status.game;
      assert.deepEqual(lines[0]!.plies.slice(0,confirmed).map(p=>p.step.san),truth.slice(0,confirmed));
      return status;
    }
    transmit(source,seed<8?"clean":"relay",seed,3000,Object.freeze({send}));
    const signal=lab.session().view().signal;
    assert.ok(signal?.due);
    assert.ok(signal.since>=frames.at(-1)!.at+delay);
    const tick=(time:number)=>send(Object.freeze({...last,at:time-delay,action:"tick",why:""}));
    assert.equal(tick(signal.due-1).signature,null);
    const signed=tick(signal.due);
    assert.equal(signed.decision?.result,"1/2-1/2");
    assert.equal(signed.decision?.through,truth.length);
    assert.equal(signed.signature?.heldMs,3000);
    assert.equal(signed.signature?.incomplete,false);
    const saved=take(parseTrace(lab.trace()));
    assert.deepEqual(saved.events.filter(e=>e.kind==="sample").map(e=>e.at),source.map(f=>f.at+delay));
    const game=new Chess();game.loadPgn(take(replay(saved)).pgn());
    assert.deepEqual(game.history(),truth);
  }
});

test("A pawn overshoot cannot rewrite an earlier single push into a double push",()=>{
  const {read,verify,score}=trial();
  read("Nf3");read("h6");read("Nc3");read("Nf6");read("d4");
  read("",{h5:"p"});
  read("",{h6:".",h4:"p"});
  assert.equal(score("live")[1],"h6");
  read("h5");read("e4");verify();
});

test("A double push may cross two early sensors and overshoot before coming back",()=>{
  const {read,verify,score}=trial();
  read("",{h2:".",h3:"P"});
  read("",{h2:".",h3:"P",h4:"P"});
  read("",{h2:".",h5:"P"});
  assert.deepEqual(score(),[]);
  read("h4");read("Nf6");verify();
});

test("Two opposing rook slides in the same sweep can look like four distinct turns",()=>{
  const {read,g,s,score}=trial("2r3k1/8/8/8/8/8/8/2R3K1 b - - 0 1");
  read("",{c8:".",b8:"r"});
  read("Ra8",{c1:".",b1:"R"});
  read("Ra1");
  assert.ok(s.view().lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),[]);
});

test("A check block can register twice and overshoot without erasing the check",()=>{
  const {read,score}=trial("4k3/8/5b2/8/8/8/P7/2R3K1 w - - 0 1");
  read("",{c1:".",d1:"R"});read("Re1+");
  read("",{e5:"b"});read("",{f6:"."});read("",{f6:".",d4:"b"});
  assert.deepEqual(score("live"),["Re1+"]);
  read("Be5");read("a4");
  assert.deepEqual(score("live"),["Re1+","Be5","a4"]);
});

test("A bishop can cross two more squares and land in the same scan as the reply",()=>{
  const {read,score}=trial("6k1/8/8/1p6/8/8/8/2B3K1 w - - 0 1");
  read("",{c1:".",d2:"B"});read("",{c1:".",e3:"B"});read("",{c1:"."});
  read("Bg5",{},true);
  const both=read("b4");
  assert.ok(both.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="Bg5 b4"));
  assert.deepEqual(score(),[]);
  read("Kf2");
  assert.deepEqual(score("live"),["Bg5","b4","Kf2"]);
});

test("A duplicated landing can disappear under a recapture before the lift clears",()=>{
  const {read,score}=trial("4k3/8/1n6/8/8/8/4B3/6K1 b - - 0 1");
  read("",{c4:"n"});read("",{b6:"."});
  read("",{b6:".",d3:"B",e2:"."});
  read("Nc4",{},true);read("Bxc4");
  assert.deepEqual(score("live"),["Nc4","Bxc4"]);
});

test("An overshoot through the only pawn block cannot rewrite a checking queen move",()=>{
  const {read,score}=trial("3q2k1/8/8/8/8/8/2P5/4K3 b - - 0 1");
  read("",{d8:".",b6:"q"});read("Qa5+");
  read("",{c3:"P"});read("",{c2:".",c4:"P"});
  assert.deepEqual(score("live"),["Qa5+"]);
  read("c3");read("Kh7");
  assert.deepEqual(score("live"),["Qa5+","c3","Kh7"]);
});

test("A pawn crosses e3 and e5 in one sweep while its reply arrives",()=>{
  const {read,score}=trial();
  read("d4");read("d6");
  read("",{e2:".",e3:"P"});read("",{e2:".",e4:"P",e5:"P"});
  read("e4",{},true);
  const handover=read("Nf6");
  assert.ok(handover.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="d4 d6 e4 Nf6"));
  assert.deepEqual(score(),["d4","d6"]);
  read("Nc3");assert.deepEqual(score("live"),["d4","d6","e4","Nf6","Nc3"]);
});

test("An ordinary pawn capture can also be en passant after an unseen double advance",()=>{
  for(const [fen,push,reply,other] of [
    ["4k3/8/8/8/3p4/8/4P3/4K3 w - - 0 1","e3","dxe3","e4"],
    ["4k3/4p3/8/3P4/8/8/8/4K3 b - - 0 1","e6","dxe6","e5"]
  ] as const){
    const {read,score}=trial(fen);
    read(push);
    const capture=read(reply);
    assert.deepEqual(capture.lines.map(l=>l.plies.map(p=>p.step.san)),[[push,reply],[other,reply]]);
    assert.deepEqual(score(),[]);
    const stable=trial(fen);
    stable.read(push);stable.read();
    assert.equal(stable.read(reply).lines.length,1);
  }
});

test("A delayed release alone can finish a witnessed double capture",()=>{
  const {read,g,score}=trial("8/8/2N5/1Pk1n3/8/8/6K1/8 w - - 0 1");
  read("",{g2:"."});read("Kg3",{c6:"."});
  read("",{c6:"n"});read("",{e5:".",c6:"."});
  read("Nxc6",{},true);read("",{c6:"P"});read("bxc6");
  assert.deepEqual(score("live"),g.history());
});

test("A hidden rook capture stays possible through two successive overshoots",()=>{
  const {read,score,g}=trial("4rk2/8/8/8/8/8/r2R4/3R2K1 b - - 0 1");
  read("",{e8:".",e6:"r"});read("",{e8:".",e3:"r"});read("",{e8:"."});
  read("Re2",{},true);read("Rxe2");
  read("",{e2:".",f2:"R"});read();read("",{e2:"."});
  read("",{e2:".",a2:".",d2:"r"});read("",{e2:".",a2:".",f2:"r"});
  read("Rxe2",{d1:".",d2:"R"});read("Rd8+");
  assert.deepEqual(score("live"),g.history());
});

test("A late bishop return and the reply lift can fit two different histories",()=>{
  const {read,score,g}=trial("4b1k1/R7/8/8/8/8/8/6K1 b - - 0 1");
  read("",{e8:".",d7:"b"});read("",{e8:".",c6:"b",b5:"b"});read("Bb5");
  read("",{a7:".",a6:"R",a5:"R"});read("Ra5",{b5:"."});
  read("",{b5:".",c6:"b"});read("Bd7",{a5:"."});
  const final=read("Ra1");
  assert.ok(final.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),[]);
});

test("A new lift before a rook returns can corroborate the original landing",()=>{
  const {read,g,score}=trial("8/5r2/8/R7/6k1/8/6K1/8 b - - 0 1");
  read("",{f7:".",d7:"r"});read("",{f7:".",c7:"r"});read("Rb7");
  read("Ra4+");read("",{g4:"."});read("Kg5");
  read("",{g2:"."});read("Kg3",{b7:".",c7:"r"});
  read("Rc7");read("Ra5+");
  assert.deepEqual(score("live"),g.history());
});

test("GM3 sweeps retain competing orders, castle through a reply lift and recover a takeback",()=>{
  const turn=simulate("turn",160,50,100,3000,"sweep",1);
  assert.ok(turn.fits);assert.equal(turn.records.at(-1)!.confirmed,0);
  const disputed=simulate("unknown",50,75,0,3000,"sweep",4);
  assert.ok(disputed.fits);assert.equal(disputed.records.at(-1)!.confirmed,0);
  const castle=simulate("castle",40,160,15,3000,"sweep",0);
  assert.equal(castle.records.at(-1)!.moves,"1. O-O Kd7");
  for(const [period,place,clear,seed] of [[50,75,0,1],[100,0,75,18]] as const){
    const game=simulate("undo",period,place,clear,3000,"sweep",seed);
    assert.equal(game.records.at(-1)!.moves,"1. e4 c5 2. Nc3");
    assert.equal(take(replay(take(parseTrace(game.trace)))).pgn(),game.confirmedPgn);
  }
});

test("A recapture registers before its origin clears and a queen is already sliding",()=>{
  const {read,g,score,s}=trial("r3kn2/2pq3r/p2p1Bp1/1p1Pn2p/7P/P2B4/1PP1Q1P1/1K3R1R w q - 1 26");
  read("",{e5:"."});
  read("",{e5:"B"});
  read("",{e5:".",f6:"."});
  read("Bxe5",{e5:"p"});
  const settled=read("dxe5");
  assert.equal(settled.stage,"ready");
  assert.equal(settled.confirmed,0);
  assert.deepEqual(score("live"),g.history());
  read("",{e2:".",e3:"Q",e4:"Q",e5:"."});
  read("Qxe5+");const landed=read("Qe7");
  assert.deepEqual(score("live"),g.history());
  // Qe7 and Qe6 both interpose. A first repeat can still be a crossing.
  assert.equal(read().confirmed,3);
  assert.deepEqual(score("live"),g.history());
  assert.ok(landed.board);
  take(s.observe(landed.board,landed.at+500));
  assert.deepEqual(score(),g.history());
});

test("A pawn clearing the farther square faster than it crossed the nearer one can have doubled back",()=>{
  for(const lift of [187,415]){
    const {s,score}=trial("6k1/5pp1/8/4P3/8/8/8/6K1 b - - 0 1");
    const base=s.view().start.board;
    const moved=shift(base,{f7:"."});
    take(s.observe(shift(moved,{f6:"p"}),100));
    take(s.observe(shift(moved,{f5:"p"}),152));
    take(s.observe(moved,lift));
    const vacant=shift(moved,{e5:"."});
    take(s.observe(vacant,487));
    take(s.observe(shift(vacant,{f6:"P"}),533));
    const v=take(s.observe(shift(vacant,{f6:"p",g7:"."}),907));
    const histories=v.lines.map(l=>l.plies.map(p=>p.step.san).join(" "));
    assert.deepEqual(histories,lift===187?["f5 exf6 gxf6","f6 exf6 gxf6"]:["f5 exf6 gxf6"]);
    assert.deepEqual(score(),lift===187?[]:["f5","exf6"]);
  }
});

test("A slow rook recapture can outlast two seconds while its victim is still missing",()=>{
  const {s,score}=trial("2k4r/8/8/8/8/8/2K5/R2Q3q w - - 0 1");
  const clear=shift(s.view().start.board,{d1:"."});
  take(s.observe(shift(clear,{e1:"Q"}),100));
  take(s.observe(shift(clear,{f1:"Q"}),150));
  take(s.observe(shift(clear,{g1:"Q"}),200));
  take(s.observe(clear,250));
  take(s.observe(shift(clear,{h8:".",h7:"r"}),550));
  const lifted=shift(clear,{h8:".",h1:"."});
  take(s.observe(shift(lifted,{h7:"r"}),700));
  for(let rank=6;rank>=2;rank--)take(s.observe(shift(lifted,{["h"+rank]:"r"}),800+(6-rank)*300));
  const v=take(s.observe(shift(lifted,{h1:"r"}),2300));
  const candidates=v.lines.map(l=>l.plies.map(p=>p.step.san).join(" "));
  assert.ok(candidates.includes("Qxh1 Rxh1"),candidates.join(" / "));
  assert.deepEqual(score(),[]);
});

test("A slow approach followed immediately by a capture is evidence of the full push",()=>{
  const {s}=trial("6k1/5pp1/8/4P3/8/8/8/6K1 b - - 0 1");
  const moved=shift(s.view().start.board,{f7:"."});
  take(s.observe(shift(moved,{f6:"p"}),100));
  take(s.observe(shift(moved,{f5:"p"}),410));
  take(s.observe(moved,522));
  take(s.observe(shift(moved,{e5:".",f6:"P"}),553));
  const v=take(s.observe(shift(moved,{e5:".",f6:"p",g7:"."}),901));
  assert.deepEqual(v.lines.map(l=>l.plies.map(p=>p.step.san)),[["f5","exf6","gxf6"]]);
});
