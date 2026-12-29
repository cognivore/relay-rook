import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,placement,position} from "../src/board.mts";
import {recorder,type View} from "../src/recorder.mts";
import {pgn} from "../src/score.mts";
import {shift,take,trial} from "./trial.mts";
import {detour} from "./off-axis.mts";
import {turn} from "./broadcast.mts";

const rook="7k/7p/8/8/8/8/8/R5K1 w - - 0 1";
const moves=(v:View)=>v.lines[0]!.plies.map(p=>p.step.san);
function game(fen=initial){
  const g=new Chess(fen),s=recorder(take(position(fen)));
  function show(ms:number,move="",patch:Readonly<Record<string,string>>={}){
    if(move)g.move(move);
    const frame=shift(take(placement(g.fen().split(" ")[0])),patch);
    const v=take(s.observe(frame,s.view().at+ms));
    assert.equal(v.board,frame);
    assert.deepEqual(moves(v).slice(0,v.confirmed),g.history().slice(0,v.confirmed),"A crossing square entered the confirmed score.");
    return v;
  }
  function verify(){
    const v=show(1500),exported=new Chess();
    exported.loadPgn(pgn(v));
    assert.equal(v.lines.length,1);
    assert.deepEqual(moves(v),g.history());
    assert.deepEqual(exported.history(),g.history());
  }
  show(0);
  return {show,verify};
}

test("An overshooting rook comes back as Black lifts a pawn. The sliding capture has no extra king moves",()=>{
  for(const pace of [5,38,120,300]){
    const {show,verify}=game(rook);
    for(const sq of ["a2","a3","a4","a5","a6"]){
      const slide={a1:".",[sq]:"R"};
      const v=show(pace,"",slide);
      assert.deepEqual(moves(v),["R"+sq]);
      if(pace>5)show(12,"",slide);
    }
    const fixed=show(pace,"Ra5",{h7:"."});
    assert.deepEqual(moves(fixed),["Ra5"]);
    assert.equal(fixed.stage,"moving");
    assert.deepEqual(moves(show(20,"h5")),["Ra5","h5"]);
    show(20,"",{h5:"."});
    for(const sq of ["b5","c5","d5","e5","f5","g5"]){
      const v=show(pace,"",{h5:".",a5:".",[sq]:"R"});
      assert.equal(v.stage,"moving");
      assert.deepEqual(moves(v),["Ra5","h5"]);
    }
    assert.deepEqual(moves(show(16,"Rxh5+")),["Ra5","h5","Rxh5+"]);
    verify();
  }
});

test("A pawn can cross e3, briefly overshoot to e5 and come back without a lift",()=>{
  const {show,verify}=game();
  const via={e2:".",e3:"P"};
  assert.deepEqual(moves(show(120,"",via)),["e3"]);
  show(210,"",via);
  show(80,"",{e2:".",e4:"P"});
  show(90,"",{e2:".",e5:"P"});
  show(30,"e4",{b8:"."});
  show(30,"Nc6");
  verify();
});

test("A diagonal capture can start before the victim leaves its square, then run one square past it",()=>{
  const {show,verify}=game("7k/8/8/8/5p2/8/8/K1B5 w - - 0 1");
  show(70,"",{c1:".",d2:"B"});
  show(80,"",{c1:".",e3:"B",f4:"."});
  show(70,"",{c1:".",g5:"B",f4:"."});
  show(100,"Bxf4");
  show(50,"Kg7");
  verify();
});

test("A pawn lifted in line with a genuine rook move can land on its own turn",()=>{
  const {show,verify}=game("7k/8/8/R6p/8/8/8/6K1 w - - 0 1");
  show(75,"Rb5",{h5:"."});
  show(40,"h4");
  show(65,"Rb7");
  verify();
});

test("Crossing the overshoot square again during a later capture does not rewrite the first landing",()=>{
  const {show,verify}=game("3r3k/8/8/8/8/8/7P/3Q2K1 b - - 0 1");
  for(const sq of ["d7","d6","d5","d4"])show(30,"",{d8:".",[sq]:"r"});
  show(21,"Rd5");show(70,"h3");show(70,"",{d1:"."});
  for(const sq of ["d4","d3","d2"]){
    const v=show(20,"",{d5:".",d1:".",[sq]:"r"});
    assert.deepEqual(moves(v),["Rd5","h3"]);
  }
  show(20,"Rxd1+");verify();
});

test("A sensor stuck on the crossing square can outlast a reply and the start of a capture",()=>{
  const {show,verify}=game(rook);
  show(100,"",{a1:".",a2:"R"});show(100,"",{a1:".",a3:"R"});
  show(20,"",{a1:".",a3:"R",a5:"R"});
  show(55,"Ra5",{h7:".",a3:"R"});
  show(70,"h5",{h5:".",a3:"R"});
  show(30,"",{h5:".",a3:"R",a5:"."});
  show(40,"",{h5:".",a5:"."});
  show(70,"Rxh5+");verify();
});

test("A later move can settle whether a reappearing rook was a new move or an adjusted landing",()=>{
  const {show,verify}=game(rook);
  show(100,"",{a1:".",a4:"R"});show(100,"",{a1:".",a6:"R"});
  show(70,"Ra5",{a5:".",h7:"."});
  show(50,"h5",{a5:"."});
  const v=show(60);
  assert.deepEqual(v.lines.map(l=>l.plies.map(p=>p.step.san)),[["Ra5","h5"],["Ra6","h5","Ra5"]]);
  assert.equal(v.confirmed,0);
  show(80,"Rxh5+");verify();
});

test("A fully hidden landing and a pair of extra turns stay separate despite an identical capture",()=>{
  const {show}=game(rook);
  show(90,"",{a1:".",a2:"R"});show(80,"",{a1:".",a3:"R"});
  show(30,"",{a1:"."});
  show(70,"Ra5",{a5:".",h7:"."});
  show(80,"h5",{a5:".",h5:"."});
  const v=show(100,"Rxh5+");
  assert.deepEqual(moves(v),["Ra5","h5","Rxh5+"]);
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="Ra3 h6 Ra5 h5 Rxh5+"));
  assert.equal(v.common,0);
  assert.equal(show(650).confirmed,0);
});

test("Two reports in the same burst cannot confirm a crossing after an apparent lift",()=>{
  const {show,verify}=game(rook);
  show(120,"",{a1:".",a2:"R"});show(120,"",{a1:".",a3:"R"});
  show(0,"",{a1:"."});show(0,"",{a1:".",a3:"R"});show(0,"",{a1:".",a3:"R"});
  show(40,"Ra5");show(90,"h5");verify();
});

test("A crossing tag clears three squares behind the rook after the reply lands",()=>{
  const {show,verify}=game(rook);
  show(90,"",{a1:".",a2:"R"});
  show(70,"",{a1:".",a2:"R",a3:"R"});
  show(80,"Ra5",{a2:"R"});
  show(40,"h5",{a2:"R"});
  const v=show(30);
  assert.equal(v.confirmed,0);
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="Ra5 h5"));
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="Ra2 h5 Ra5"));
  show(50,"Rxh5+");verify();
});

test("A long freeze can hide both landings while a rook slides towards the unseen victim",()=>{
  const {show}=game(rook);
  show(160,"",{a1:".",a3:"R",a2:"R"});
  show(160,"",{a1:".",a4:"R"});
  show(160,"Ra5",{a5:"."});
  show(160,"h5",{a5:".",h5:"."});
  const crossing=show(320,"",{a5:".",h5:".",g5:"R"});
  assert.equal(crossing.stage,"moving");
  assert.equal(crossing.confirmed,0);
  assert.deepEqual(moves(show(160,"Rxh5+")),["Ra5","h5","Rxh5+"]);
});

test("Two interruptions during a slide keep the shorter score available through the capture",()=>{
  const {g,s,read}=trial(rook);
  read("",{a1:".",a3:"R"});
  read("",{a1:".",a6:"R"});
  s.interrupt();
  read("Ra5",{},true);
  const first=read("h5");
  const restored=take(s.resolve(first.version,{action:"bridge"}));
  assert.ok(restored.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="Ra5 h5"));
  assert.equal(restored.confirmed,0);
  read("",{a5:".",h5:".",b5:"R"});
  s.interrupt();
  const second=read("",{a5:".",h5:".",g5:"R"});
  take(s.resolve(second.version,{action:"bridge"}));
  const landed=read("Rxh5+");
  assert.ok(landed.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.equal(landed.confirmed,0);
});

test("The pawn can be lifted for capture before the overshooting rook reappears",()=>{
  const {show,verify}=game(rook);
  show(90,"",{a1:".",a4:"R"});
  show(90,"",{a1:".",a6:"R"});
  show(80,"Ra5",{h7:".",a5:"."});
  show(80,"h5",{a5:"."});
  show(80,"",{a5:".",h5:"."});
  const v=show(4,"",{h5:"."});
  assert.equal(v.confirmed,0);
  assert.deepEqual(moves(v),["Ra5","h5"]);
  for(const sq of ["b5","c5","f5","g5"])
    show(20,"",{a5:".",h5:".",[sq]:"R"});
  show(25,"Rxh5+");verify();
});

test("A rook can run along the adjacent rank after touching a legal first square",()=>{
  const {show,verify}=game("7k/7p/8/8/8/5R2/8/6K1 w - - 0 1");
  for(const sq of ["f4","e4","d4"]){
    const patch={f3:".",[sq]:"R"};
    show(65,"",patch);
    assert.equal(show(10,"",patch).confirmed,0);
  }
  assert.deepEqual(moves(show(65,"Rd3")),["Rd3"]);
  show(60,"h5");verify();
});

test("A queen can cut a corner even if a pawn blocks the rest of the file",()=>{
  const {show,verify}=game("7k/8/8/8/8/3P4/8/3Q2K1 w - - 0 1");
  const corner={d1:".",d2:"Q"};
  assert.deepEqual(moves(show(60,"",corner)),["Qd2"]);
  assert.equal(show(10,"",corner).confirmed,0);
  show(30,"Qc2");show(80,"Kh7");verify();
});

test("A queen starting a capture along a neighbouring file can revisit its earlier crossing",()=>{
  const {show,verify}=game("6k1/q7/8/8/8/6P1/7K/8 b - - 0 1");
  for(const sq of ["b8","c7","d7","e7","f7"])show(305,"",{a7:".",[sq]:"q"});
  show(305,"Qg7");show(266,"Kg1");
  show(370,"",{g3:"."});
  for(const sq of ["f7","f6","f5","f4","f3"])show(220,"",{g3:".",g7:".",[sq]:"q"});
  show(220,"Qxg3+");verify();
});

test("A rook jumping to another file without a neighbouring transfer stays unexplained",()=>{
  const {show,verify}=game(rook);
  const leap={a1:".",b3:"R"};
  assert.equal(show(40,"",leap).stage,"unmatched");
  assert.equal(show(2050,"",leap).stage,"unmatched");
  show(90,"Ra3");verify();
});

test("The second sensor on a knight's long leg is not an intervening pawn move",()=>{
  const {show,verify}=game("7k/7p/8/8/3p4/5N2/8/6K1 w - - 0 1");
  show(60,"",{d4:"."});
  for(const sq of ["e3","d3"]){
    const held=show(40,"",{d4:".",f3:".",[sq]:"N"});
    assert.equal(held.stage,"moving");
    assert.deepEqual(moves(held),[]);
  }
  show(40,"Nxd4");show(70,"h5");verify();
});

test("An earlier missing pawn cannot turn a genuine rook move into a detour to capture it",()=>{
  const {show,verify}=game("4r2k/4P3/8/8/8/8/P7/6K1 w - - 0 1");
  show(30,"",{e7:"."});
  show(80,"a3",{e7:"."});
  const v=show(90,"Rf8",{e7:"."});
  assert.deepEqual(moves(v),["a3","Rf8"]);
  assert.equal(v.confirmed,0);
  show(90,"a4");verify();
});

test("The detour fixture avoids the edge and occupied cells without editing the supplied route",()=>{
  const g=new Chess("7k/8/8/8/1P6/8/8/R5K1 w - - 0 1");
  const m=turn(g.move("Ra5"));
  const straight=Object.freeze([48,40,32]);
  const route=detour(m,straight,()=>0);
  assert.deepEqual(straight,[48,40,32]);
  assert.deepEqual(route,[57,49,41,32]);
  assert.ok(Object.isFrozen(route));
  assert.ok(route.every(i=>m.before[i]==="."));
});

test("A bishop picked up and placed again cannot reuse the other bishop's capture",()=>{
  const {read,g,score}=trial("6k1/p7/1q1n4/8/5B2/8/P7/4KB2 w - - 0 1");
  read("Be2");
  read("Kh8");
  read("",{d6:"."});
  read("",{d6:".",f4:"."});
  read("Bxd6");
  read("",{d6:"."});
  read("",{d6:".",b6:"."});
  read("Qxd6");
  read("a3");
  read("a6");
  read("",{e2:"."});
  const v=read("Bd3");
  assert.equal(v.stage,"ready");
  assert.deepEqual(score("live"),g.history());
});

test("Heartbeats during a slow, unbroken slide cannot confirm the squares along an open file",()=>{
  const {show,verify}=game(rook);
  for(const sq of ["a2","a3","a4"]){
    const board={a1:".",[sq]:"R"};
    show(50,"",board);
    const pause=show(850,"",board);
    assert.equal(pause.confirmed,0);
    assert.deepEqual(moves(pause),["R"+sq]);
  }
  show(50,"Ra5");
  assert.deepEqual(moves(show(120,"h5")),["Ra5","h5"]);
  show(25,"Rxh5+");verify();
});

test("A quiet rook landing on an open ray settles after one second or the opponent’s reply",()=>{
  for(const reply of [true,false]){
    const {show,verify}=game(rook);
    show(20,"Ra2");
    assert.equal(show(80).confirmed,0);
    if(reply){
      assert.equal(show(40,"h5").confirmed,1);
    }else{
      assert.equal(show(919).confirmed,0);
      assert.equal(show(1).confirmed,1);
    }
    verify();
  }
});

test("The last legal pawn square can be an overshoot even when the nearer sensor never lit up",()=>{
  for(const via of [true,false]){
    const {show,verify}=game();
    const lifted={b2:"."};
    if(via)show(30,"",{...lifted,b3:"P"});
    show(20,"",lifted);
    const tooFar={...lifted,b4:"P"};
    show(50,"",tooFar);
    const duplicate=show(5,"",tooFar);
    assert.deepEqual(moves(duplicate),["b4"]);
    assert.equal(duplicate.confirmed,0);
    show(40,"",lifted);
    show(26,"b3");
    show(60,"Nf6");
    verify();
  }
});

test("Two consecutive sweeps can miss the nearer square before a pawn comes back",()=>{
  const {show,verify}=game();
  show(60);
  const past={g2:".",g4:"P"};
  show(60,"",past);
  const heartbeat=show(60,"",past);
  assert.deepEqual(moves(heartbeat),["g4"]);
  assert.equal(heartbeat.confirmed,0);
  show(60,"g3");show(180,"h5");
  show(180,"Nf3");show(180,"h4");
  // Only the pawn on g3 can make the next capture.
  show(180,"gxh4");verify();
});


test("A rook stops one square short while the apparent victim lifts to reply",()=>{
  for(const nextLift of [true,false]){
    const {show,verify}=game("2k5/8/8/q7/8/R1P5/1P1P4/4K3 w - - 0 12");
    assert.equal(show(430,"Ra4",{a5:"."}).confirmed,0);
    const reply=show(735,"Qxc3",nextLift?{b2:"."}:{});
    assert.deepEqual(moves(reply),["Ra4","Qxc3"]);
    show(730,"b4");
    verify();
  }
});

test("The same missing queen can still be the target of a sliding capture",()=>{
  const {show,verify}=game("2k5/8/8/q7/8/R1P5/1P1P4/4K3 w - - 0 12");
  assert.equal(show(430,"",{a3:".",a4:"R",a5:"."}).confirmed,0);
  show(500,"Rxa5");verify();
});

test("A missing bishop can return while the reply and check are already on the board",()=>{
  const {show,verify}=game("1k6/R7/8/8/2B5/8/2q5/6K1 w - - 0 1");
  show(140,"",{c4:"."});show(8,"Bb3");
  show(417,"",{b3:"."});show(13,"Qa2",{b3:"."});
  assert.equal(show(306,"Rb7+",{b3:"."}).confirmed,0);
  show(271,"",{b8:".",b3:"."});
  show(16,"Ka8");verify();
});

test("An unseen knight can land and be taken between two reports of the same bishop",()=>{
  const {read,verify}=trial("1n2k3/8/8/8/8/8/8/2R1KB2 w - - 0 1");
  read("Be2");read("Na6",{},true);
  const capture=read("Bxa6");
  assert.equal(capture.confirmed,0);
  assert.deepEqual(capture.possibleEnd[0]?.plies.map(p=>p.step.san),["Be2","Na6","Bxa6"]);
  read("Ke7",{c1:"."});read("Rc3");read("Kd6");verify();
});

test("A real stop and a second move survive an unrelated pawn being straightened",()=>{
  const {show,verify}=game();
  show(32,"g4");show(521,"",{a7:"."});show(23,"a6");
  const bump={e3:"P",d2:"."};
  show(87,"",bump);show(12,"Nf3",bump);
  show(547,"",{...bump,a6:"."});show(19,"",{a6:"."});
  const v=show(31,"a5");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="g4 a6 Nf3 a5"));
  show(705,"e3",{d7:"."});show(200,"d6");verify();
});

test("Repaired tags do not revive a disproved timing guess on the next bump",()=>{
  const {show,verify}=game("2kr3r/2pb3p/8/P5p1/2p5/4P3/1B1P1PPP/RN3RK1 b - - 0 16");
  const pawn={h7:".",h6:"p"};
  show(633,"",pawn);show(29,"Rde8",pawn);show(283,"",{...pawn,b2:"."});
  show(25,"",{b2:"."});show(11,"Bc1");
  const rook={f1:".",e1:"R"};
  show(495,"",rook);show(20,"h6",rook);show(407,"Kh1",rook);
  show(118,"",{...rook,c4:"."});show(8,"",{c4:"."});show(20,"c3");verify();
});

test("A knight lifted after landing need not have fallen victim to a bishop passing the next diagonal",()=>{
  const {show,verify}=game("7r/p7/4B1kn/8/2b5/6P1/6K1/8 b - - 2 36");
  show(90,"Ng8");
  show(12,"",{g8:"."});
  for(const move of ["Bf7+","Kxf7","Kf2","Bb3"])show(120,move,{g8:"."});
  show(120,"Ke3");
  show(120,"Bd1");
  verify();
});

test("A single pawn advance after a missed reply can look like the end of a longer slide",()=>{
  const {g,read}=trial("5qr1/3k1pp1/8/P7/8/8/K7/8 w - - 2 33");
  read("Kb1",{d7:"."});
  read("Kd6");
  read("a6",{},true);
  assert.ok(read("Kc7").lines.length>1);
  read("a7");
  read("g5",{b1:"."});
  assert.deepEqual(moves(read("Ka2")),g.history());
});

test("Capture and recapture on b4 restore an identical tag while the queen is held off d8",()=>{
  const {show,verify}=game("1nQq2kb/7n/7p/p1p5/PP2p3/2P1P3/3B2KR/RN6 w - - 1 28");
  show(80,"Rxh6");
  show(90,"Bg7");
  show(12,"",{d8:"."});
  for(const move of ["Qd7","cxb4","cxb4"])show(80,move,{d8:"."});
  const reply=show(90,"Nc6",{d8:"."});
  assert.deepEqual(moves(reply),["Rxh6","Bg7","Qd7","cxb4","cxb4","Nc6"]);
  for(const move of ["Qxg7+","Kxg7","Kg1","Kxh6"])show(110,move);
  verify();
});

test("A rook crossing a possible capture in one history can be a finished exchange in the other",()=>{
  const {g,read}=trial();
  const pairs="f4 d6 e3 h5 f5 b5 Nh3 Be6 Qxh5 Nh6 Qxh6 Bc4 g3 Be2 Kxe2 Qd7 Qh5 Rxh5 Kd3 Rxh3".split(" ");
  pairs.forEach((move,i)=>{
    const v=read(move,{},i%2===0);
    assert.deepEqual(moves(v).slice(0,v.confirmed),g.history().slice(0,v.confirmed));
  });
  assert.deepEqual(moves(read("Bxh3")),g.history());
});

test("A queen crossing b6 and c7 to take a rook on d8 doesn't buy a turn on d6",()=>{
  const {show,verify}=game("6k1/1b3r2/p1r2Qp1/q3R2p/8/5P2/PpP3PP/1K1R4 w - - 0 23");
  show(100,"",{d1:"."});
  show(93,"",{d1:".",d6:"R"});
  show(93,"Rd8",{a5:"."});
  show(93,"",{a5:".",b6:"q",d8:"."});
  show(279,"",{a5:".",c7:"q",d8:"."});
  show(186,"Qxd8");
  show(465,"Qxd8+",{e7:"Q"});
  show(93);
  show(390,"Kg7");
  verify();
});

test("A rook rising through f2, f3 and f5 towards a lifted victim cannot give Black extra moves",()=>{
  const {show,verify}=game("4r1k1/pp2p1b1/2pp1r1p/8/8/2PNP2P/PP4P1/3R1RK1 b - - 1 23");
  show(100,"",{f8:"r"});
  show(15,"Ref8");
  show(183,"",{f6:"."});
  show(27,"",{f6:".",f2:"R"});
  const slide={f6:".",f1:"."};
  show(15,"",{...slide,f2:"R"});
  show(30,"",{...slide,f2:"R",f3:"R"});
  show(15,"",{...slide,f3:"R"});
  show(46,"",slide);
  assert.deepEqual(moves(show(24,"",{...slide,f5:"R"})),["Ref8"]);
  show(47,"Rxf6",{f5:"R"});
  show(15);
  show(250,"Rxf6");
  verify();
});

test("A queen overran e2 and came back. Lifting it after Rf2 does not prove an earlier capture",()=>{
  const {show,verify}=game("4rbk1/5p2/2QP2p1/ppB1Pp1p/2p2P2/6PP/1q6/5R1K b - - 2 31");
  show(200,"Qe2");
  show(28,"",{f2:"q"});
  show(54);
  show(389,"",{f1:"."});
  show(10,"",{f1:".",f3:"R"});
  show(43,"Rf2",{f3:"R"});
  show(17);
  assert.deepEqual(moves(show(243,"",{e2:"."})),["Qe2","Rf2"]);
  show(6,"Qe4+");
  show(136,"",{e4:"."});
  show(90);
  verify();
});

test("Successive rook slides down a file, along a rank and up a file survive a rolling scan",()=>{
  const {show}=game("8/8/6k1/1R3p2/5P2/5K2/8/2r5 b - - 1 57");
  show(208,"",{c1:"."});
  show(104,"",{c1:".",c2:"r"});
  show(104,"",{c1:".",c2:"r",c3:"r"});
  show(104,"Rc3+",{f3:"."});
  show(104,"Kf2",{c3:".",b3:"r"});
  show(208,"Ra3");
  show(104);
  show(104,"Kg2",{a3:"."});
  show(104,"",{a3:".",a5:"r"});
  const v=show(104,"Ra6");
  assert.deepEqual(moves(v),["Rc3+","Kf2","Ra3","Kg2","Ra6"]);
});

test("A capture followed by a recapture can leave the original sensor on until both moves finish",()=>{
  const {show,verify}=game("3r1r2/pp5k/3bP2p/5p1q/4pB2/2P1Q1P1/PP5P/R4R1K b - - 0 28");
  show(38,"",{f4:"."});
  show(43,"",{f4:".",f1:".",f2:"R"});
  show(17,"Bxf4",{d6:"b",f4:".",f1:".",f3:"R"});
  show(27,"Rxf4",{d6:"b"});
  show(137);
  verify();
});

test("A stalled black pawn does not give the queen a round trip through a recapture on e4",()=>{
  const {show,verify}=game("4r1k1/4qppp/1n6/3p4/1pbPP3/6P1/1Q1N1PBP/R5K1 b - - 0 24");
  show(10,"",{e4:"."});
  show(43,"dxe4",{d5:"p",e4:".",g2:".",f3:"B"});
  show(41,"Bxe4",{d5:"p"});
  show(93);
  verify();
});

test("A sliding queen can be halfway to an already lifted victim without taking anything else",()=>{
  const {show,verify}=game("5rk1/pp4pp/q1p5/3n2B1/7P/1Q3N1R/Pb2rPP1/1R4K1 b - - 5 23");
  show(20,"",{a6:"."});
  show(30,"Qb6");
  show(190,"",{b6:"."});
  const lifted={b6:".",b3:"."};
  show(58,"",lifted);
  show(30,"",{...lifted,b4:"Q"});
  show(43,"",lifted);
  show(30,"",{...lifted,b5:"Q"});
  show(32,"",lifted);
  show(30,"Qxb6");
  show(200,"axb6");
  verify();
});

test("Later rook and bishop moves revisiting earlier crossings cannot erase two witnessed replies",()=>{
  const {show,verify}=game("b1r3k1/2B2pp1/3P1b1p/1p3q2/8/1B4RP/5PP1/3Q2K1 b - - 0 32");
  show(93,"",{f5:".",e6:"q"});
  show(32,"",{f5:"."});
  show(13,"Qd7");
  show(277,"Rd3");
  show(202,"",{a8:".",d5:"b"});
  show(42,"",{a8:"."});
  show(13,"Be4");
  show(352,"",{d3:"."});
  show(13,"Re3");
  show(172,"",{e4:"."});
  show(13,"",{e4:".",d5:"b"});
  show(63,"",{e4:"."});
  show(13,"Bc6");
  show(49,"",{c6:"."});
  show(13,"",{c6:".",b7:"b"});
  show(49,"",{c6:"."});
  show(13);
  show(140,"",{d1:"."});
  show(64,"Qe2");
  verify();
});

test("A second rook starts its recapture before its origin clears",()=>{
  const {show,verify}=game("2r1r3/1p1b1kpp/1p3n2/3p4/3N4/P2B1P1P/1P3KP1/1R3R2 w - - 3 24");
  show(62,"Rfe1");
  show(98,"",{e1:"."});
  show(45,"",{e1:".",e8:".",e6:"r"});
  show(190,"Rxe1");
  const crossing=show(415,"",{c1:"R"});
  assert.deepEqual(moves(crossing),["Rfe1","Rxe1"]);
  show(9,"",{e1:".",c1:"R"});
  show(40,"",{e1:".",b1:".",c1:"R",d1:"R"});
  show(87,"Rxe1");
  show(120,"g6");
  verify();
});

test("A knight lifted before a break can be taken after a missed reply while a different piece is straightened",()=>{
  const {g,s,read,score}=trial();
  read("",{h1:"."});
  read("Nh3",{h1:"."});
  read("b6",{h1:"."});
  read("",{h1:".",h3:"."});
  s.interrupt();
  read("Ng5",{},true);
  read("e6",{},true);
  const restart=read("f3",{g5:"."});
  take(s.resolve(restart.version,{action:"bridge"}));
  read("",{g5:".",d8:"."});
  read("Qxg5");
  read("g3");
  read("Qxd2+");
  const v=read("Kxd2");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.equal(v.common,2);
  assert.deepEqual(score(),g.history().slice(0,v.confirmed));
});

test("A knight clears while the capturing pawn arrives before its own square clears",()=>{
  const {show,verify}=game("r2qkbnr/pp3ppp/2p1b3/2n1p3/3pP3/1B1P2N1/PPP2PPP/R1BQK1NR b KQkq - 0 8");
  show(282,"",{b3:"."});
  show(94,"Nxb3",{b3:"."});
  show(188,"axb3",{a2:"P"});
  show(94);
  show(188,"Qc7");
  verify();
});

test("A double push reported alongside its crossing remains possible after the en passant lift",()=>{
  const {show}=game("8/2r1bp2/b3p1k1/1p1pP1p1/p1rP2P1/P2N1K2/1P1B1P2/R1R5 b - - 2 35");
  show(220,"",{f7:".",f6:"p"});
  show(264,"f5",{f6:"p"});
  show(66,"",{f5:"."});
  show(66,"",{f5:".",e5:"."});
  show(66,"exf6");
  const v=show(264,"Bxf6");
  assert.deepEqual(v.lines.map(l=>l.plies[0]!.step.san),["f5","f6"]);
  assert.equal(v.confirmed,0);
});

test("A queen dragged beyond its victim before the origin clears cannot change an earlier move",()=>{
  const {show,verify}=game("r3r1k1/ppp2ppp/3b1q2/n4b2/2BP1n2/1Q2BN2/PP1N1PPP/R2R2K1 w - - 9 16");
  show(320,"Qc3");
  show(306,"",{c4:"."});
  show(52,"",{c4:".",a5:"."});
  show(36,"Nxc4");
  show(483,"",{c5:"Q"});
  show(12,"",{c3:".",c5:"Q"});
  show(39,"Qxc4",{c5:"Q"});
  show(46);
  verify();
});

test("A rook approaching a bishop's overshoot does not undo its return",()=>{
  const {show,verify}=game("8/2p5/2p5/3p1kp1/8/B1r2PK1/P3R3/1b6 w - - 0 48");
  show(264,"Bb4");
  show(40,"",{c5:"B"});
  show(65);
  show(334,"",{c4:"r"});
  show(26,"Rc4");
  show(388,"",{b4:"."});
  show(18,"Be7");
  verify();
});

test("A checked king's diagonal can be blocked by the same bishop on its way back",()=>{
  const {show,verify}=game("1R3bk1/q2r3p/6p1/3bB3/4p3/P6P/1Q2BPP1/6K1 b - - 2 37");
  show(375,"",{d5:".",c6:"b"});
  show(225,"Bb7",{c6:"b"});
  show(75);
  show(75,"",{d3:"B"});
  show(75,"Bc4+",{c6:"b"});
  show(75,"",{b7:".",c6:"b"});
  show(75,"Bd5",{c6:"b"});
  show(75);
  show(300,"Qb4");
  verify();
});

test("A knight can pass through another earlier legal landing as the opposing queen clears",()=>{
  const {show,verify}=game("2R5/1p1rqppk/n3p1b1/P3P2p/1p1N3P/4QBP1/1P3P2/6K1 w - - 1 29");
  show(300,"Nb5");
  show(300,"Rd3");
  show(300,"Qf4");
  show(390,"",{d7:"q"});
  show(468,"",{b5:".",c6:"N",d7:"q"});
  show(81,"Qd7",{b5:".",c6:"N"});
  show(153,"Nd6",{c6:"N"});
  show(78);
  show(310,"Rxd6");
  verify();
});

test("A new queen move when two replies arrive together can resemble a correction eight plies back",()=>{
  const {show,verify}=game("4r1k1/5nb1/p2p2p1/1p1P3p/1Pp1P1bP/2P1Q1N1/P1B3P1/6K1 w - - 0 41");
  for(const m of ["Qd2","Rf8","Ne2","Ne5","Nd4","Kh7"])show(310,m);
  show(110,"",{d1:"B"});
  show(165,"Bd1",{h6:"b"});
  show(55,"Bh6",{e1:"Q"});
  show(110,"Qe1");
  show(220,"Nd3");
  show(260,"Qg3");
  verify();
});

test("A rook captured after stopping short of a frozen square can still be recaptured",()=>{
  const {show,verify}=game("r5k1/1Rp3pp/p1b2pn1/b7/2P5/3rN1B1/P4PPP/R5K1 w - - 2 27");
  show(350,"",{b7:".",b4:"R"});
  show(196,"Rb3",{b4:"R"});
  show(276,"",{b3:".",b4:"R"});
  show(78,"",{b3:".",b4:"R",d3:".",c3:"r"});
  show(44,"",{b3:".",d3:".",c3:"r"});
  show(21,"Rxb3");
  show(299,"",{b3:"."});
  show(46,"axb3");
  verify();
});

test("A second knight's move can finish while the first knight's starting square is frozen",()=>{
  const {show,verify}=game("rn1q1rk1/pp2ppbp/2pp1np1/5b2/3P4/1P3NP1/PBP1PPBP/RN1Q1RK1 w - - 2 8");
  show(484,"Nbd2",{b1:"N"});
  show(344,"Na6",{b1:"N"});
  show(128,"",{f3:".",b1:"N"});
  show(24,"Nh4",{b1:"N"});
  show(10);
  show(243,"Bd7");
  verify();
});

test("A late e3 pawn can disprove a knight capture on e4 during another lift",()=>{
  const {show,verify}=game("2r2rk1/pb1nq1pp/1ppbpn2/3p1p2/2PP4/1P1N2P1/PB1NPPBP/2RQ1RK1 w - - 6 13");
  show(325,"e3",{e3:"."});
  show(212,"Ne4",{e3:"."});
  show(264,"",{e3:".",d2:"."});
  show(59,"",{d2:"."});
  show(13,"Nf3");
  verify();
});

test("A knight can drag straight through the next turn after a hidden pawn exchange",()=>{
  const {show,verify}=game("2r1k2r/1b2ppb1/p2p1np1/1p2P2p/2qN1P1P/P1N1B3/1PPQ2P1/1K1RR3 b k - 0 17");
  show(318,"dxe5",{d6:"p"});
  show(106,"fxe5",{f4:"P"});
  show(106);
  show(212,"",{d6:"P",e5:"."});
  show(106,"",{d6:"P"});
  show(106);
  show(318,"",{e4:"n",f5:"n"});
  show(106,"Ne4");
  show(106,"Nxe4",{d3:"N"});
  show(106);
  show(318,"",{c6:"b",d5:"b",e4:"b"});
  show(106,"Bxe4");
  verify();
});

test("A slow capture after a brief pawn crossing need not settle a missed double push",()=>{
  const {show}=game("2rq2k1/1b1nrp1p/p1n1p1p1/1p1pP3/3P4/PP4NP/3Q1PPN/1R2RBK1 b - - 3 29");
  show(323,"",{f7:".",f6:"p"});
  show(304,"f5",{f5:"."});
  const v=show(459,"exf6");
  assert.deepEqual(v.lines.map(l=>l.plies[0]!.step.san),["f6","f5"]);
  assert.equal(v.confirmed,0);
});

test("A queen arriving late after a rook has crossed cannot be confirmed captured",()=>{
  const {show,verify}=game("r1b2rk1/pp2bppp/2n1p3/q1p5/5B2/1PP2NP1/P3PPBP/R2Q1RK1 w - - 3 11");
  show(296,"Qc2",{c2:"."});
  show(193,"Bd7",{c2:"."});
  show(320,"",{c2:".",f1:".",e1:"R"});
  show(38,"Rfd1",{c2:"."});
  show(71);
  verify();
});

test("The overshoot tag remains present through a rook capture, then clears before the recapture",()=>{
  const {show,verify}=game("r3k3/1p1q1pb1/p3p1p1/3rP3/4QB2/8/PPR2P1P/5RK1 b q - 3 23");
  show(272,"",{a8:".",b8:"r"});
  show(44,"Rc8");
  show(44,"",{c8:".",d8:"r"});
  show(44,"",{d8:"r"});
  show(125,"",{c8:".",d8:"r"});
  for(const sq of ["c3","c4","c5","c6","c7"]){
    show(41,"",{c2:".",[sq]:"R",c8:".",d8:"r"});
  }
  show(41,"Rxc8+",{d8:"r"});
  const lift=show(193);
  assert.deepEqual(lift.possibleEnd[0]?.plies.map(p=>p.step.san),["Rc8","Rxc8+"]);
  show(251,"",{c8:"."});
  show(59,"Qxc8");
  verify();
});
