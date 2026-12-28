import {test} from "node:test";
import assert from "node:assert/strict";
import {trial,take} from "./trial.mts";
import {pgn} from "../src/score.mts";

const misread=Object.freeze({c4:".",d3:"B"});
test("A later bishop capture can revise an already corroborated move and its intervening replies",()=>{
  for(const skip of [false,true]){
    const {read,s,verify,score}=trial();
    read("e4");read("e5");
    read("Bc4",misread);read("",misread);
    const early=read("Nc6",misread);
    assert.deepEqual(score(),["e4","e5","Bd3"]);
    read("Bxf7+",{},skip);read("Kxf7");
    verify();
    assert.equal(s.view().revisions,1);
    assert.equal(s.view().gaps,Number(skip));
    assert.match(pgn(s.view()),/Bc4 \{revised from later report\}/);
    assert.match(pgn(early),/Bd3/);
    assert.equal(s.view().lines[0]!.plies[2]?.at,early.lines[0]!.plies[2]?.at);
    assert.equal(s.resolve(early.version,{action:"confirm"}).kind,"invalid");
  }
});
test("A contradiction can reach past nine intervening half-moves",()=>{
  const {read,verify}=trial();
  read("e4");read("e5");
  for(const san of "Bc4 Nc6 Nc3 Nf6 Nf3 a6 a3 b5 a4 bxa4".split(" "))read(san,misread);
  assert.match(read("Bxf7+").note,/Bd3 to Bc4/);verify();
});
test("If a person affirmed the early reading, retain the contradiction for review",()=>{
  const {read,s,score}=trial();
  read("e4");read("e5");
  const early=read("Bc4",misread);
  take(s.resolve(early.version,{action:"confirm"}));
  read("Nc6",misread);read("Bxf7+");
  assert.equal(s.view().revisions,0);
  assert.equal(score()[2],"Bd3");
  assert.notEqual(s.view().stage,"ready");
});
test("Correct square and opponent reply registered together still repair the earlier arrival",()=>{
  const {read,verify}=trial();
  read("e4");read("e5");read("Bc4",misread);
  const fork=read("Nc6");
  assert.equal(fork.lines.length,2);assert.equal(fork.confirmed,2);
  assert.equal(read("Bxf7+").lines.length,1);verify();
});

test("A pawn captures a pawn which is replaced by an identical pawn on recapture",()=>{
  const {read,verify}=trial("4k3/p7/1p6/2P5/8/8/5P2/4K3 w - - 0 1");
  read("cxb6",{},true);
  assert.equal(read("axb6").common,0);
  read("f4",{},true);assert.equal(read("Kd7").common,4);verify();
});
test("Successive pairs of reports can contain a real repetition",()=>{
  const {read,verify}=trial();
  read("Nf3",{},true);read("Nf6");read("Ng1",{},true);
  assert.equal(read("Ng8").stage,"takeback");
  read("e4",{},true);read("c5");verify();
});
test("An illegal intermediate reading on the way to block check cannot invent a three-ply detour",()=>{
  const {read,verify}=trial("4k3/8/2r5/8/8/8/4Q3/6K1 b - - 0 1");
  const v=read("",{c6:".",d6:"r"});
  assert.equal(v.stage,"moving");assert.equal(v.common,0);read("Re6");verify();
});
test("Prefer the knight that was present rather than a different knight that went off earlier",()=>{
  const {read,verify}=trial("1n2k3/8/5n2/8/8/8/5P2/4K3 w - - 0 1");
  read("",{b8:"."});read("f4",{b8:"."});read("Nfd7",{b8:"."});
  read("Kd2");verify();
});

test("One reply reveals an extra pawn turn hidden in an earlier pair",()=>{
  const {read,verify,score}=trial();
  read("a3",{},true);read("a6",{},true);
  const guessed=read("a4");
  assert.equal(guessed.confirmed,0);assert.deepEqual(score("live"),["a4","a6"]);
  const next=read("Nc6");
  assert.equal(next.revisions,1);assert.equal(next.lines.length,1);
  read("Nc3");verify();
});
test("Four shuttles fit. Never confirm a particular returning knight on this evidence",()=>{
  const {read,score}=trial();
  read("Nc3",{},true);read("a6",{},true);read("Nb1");
  const v=read("Nc6");
  assert.equal(v.lines.length,4);
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")==="Nc3 a6 Nb1 Nc6"));
  assert.equal(v.common,0);assert.deepEqual(score(),[]);
});
test("A sliding pawn and two actual consecutive pawn turns stay separate",()=>{
  const {read,score}=trial();
  read("a3",{},true);read("b6",{},true);read("a4");
  const v=read("b5");
  assert.deepEqual(v.lines.map(l=>l.plies.map(p=>p.step.san).join(" ")),["a4 b5","a3 b6 a4 b5"]);
  assert.equal(v.confirmed,0);assert.deepEqual(score(),[]);
});

test("A repetition and a takeback can yield the same next move. Keep both",()=>{
  const {read,s,score}=trial();
  read("Nf3");read("Nf6");read("Ng1",{},true);
  const returned=read("Ng8");
  assert.equal(returned.stage,"takeback");
  read("e4");const view=read("c5");
  assert.deepEqual(view.lines.map(l=>l.plies.map(p=>p.step.san).join(" ")),["Nf3 Nf6 Ng1 Ng8 e4 c5","e4 c5"]);
  assert.deepEqual(score(),[]);
  take(s.resolve(view.version,{action:"choose",index:1}));
  assert.deepEqual(score(),["e4","c5"]);
});
test("Two lifts at the end may conceal captures. Only the estimate may include them",()=>{
  const {read,s,score}=trial("4k3/p7/1p6/2P5/8/8/5P2/4K3 w - - 0 1");
  read("cxb6",{},true);read("axb6");read();
  const safe=pgn(s.view()),candidate=pgn(s.view(),"estimate");
  assert.deepEqual(score(),[]);
  assert.doesNotMatch(safe,/cxb6/);
  assert.match(candidate,/\[RookEstimate "unconfirmed final pair"\]/);
  assert.match(candidate,/cxb6 .*axb6/);
  read("f4");read();
  assert.deepEqual(score(),["cxb6","axb6","f4"]);
  assert.doesNotMatch(pgn(s.view(),"estimate"),/unconfirmed final pair/);
});

test("A return to the latest board can conceal four plies of repetition",()=>{
  const {read,s,score}=trial();
  read("Nf3",{},true);read("Nf6");
  read("Ng1",{},true);read("Ng8");
  read("Nf3",{},true);read("Nf6");
  read("e4",{},true);read("c5");read();
  assert.deepEqual(s.view().lines.map(l=>l.plies.map(p=>p.step.san).join(" ")),[
    "Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 e4 c5","Nf3 Nf6 e4 c5"
  ]);
  assert.deepEqual(score(),["Nf3","Nf6"]);
});

test("A hidden recapture survives the next lift and a temporarily displaced bystander",()=>{
  for(const shift of [{},{h1:".",g1:"R"},{h1:".",h2:"R"}]){
    const {read,verify}=trial("4k3/p7/1p6/2P5/8/8/5P2/4K2R w - - 0 1");
    read("cxb6",{},true);read("axb6");
    if("h1" in shift)read("",shift);
    read("",{...shift,f2:"."});
    read("f4",shift);read("Kd7",shift);
    read("Kf2");verify();
  }
});

test("Two lifted pieces returned to their squares retire the guessed recapture",()=>{
  const {read,s,verify}=trial("4k3/p7/1p6/2P5/8/8/5P2/4K3 w - - 0 1");
  read("",{c5:".",a7:"."});
  assert.equal(s.view().possibleEnd.length,1);
  read();
  assert.equal(s.view().possibleEnd.length,0);
  assert.doesNotMatch(pgn(s.view(),"estimate"),/cxb6/);
  read("f4");verify();
});

test("A recapture hidden by equal tags can be followed immediately by a handoff or a dropout",()=>{
  for(const lost of [false,true]){
    const {read,verify}=trial("4k3/p7/1p6/2P5/8/8/5P2/4K2R w - - 0 1");
    read("cxb6",{},true);read("axb6");
    if(lost)read("",{h1:"."});
    read("f4",lost?{h1:"."}:{e8:"."});
    read("Kd7");read("Kf2");verify();
  }
});

test("A missed repetition and replacing the previous reply can give exactly the same board",()=>{
  const {read,score}=trial();
  read("Nf3");read("Nf6");
  read("Ng1",{},true);read("Ng8");
  read("Nf3",{},true);read("Nc6");
  const view=read("e4");
  assert.deepEqual(view.lines.map(l=>l.plies.map(p=>p.step.san).join(" ")).sort(),
    ["Nf3 Nc6 e4","Nf3 Nf6 Ng1 Ng8 Nf3 Nc6 e4"]);
  assert.deepEqual(score(),["Nf3"]);
});

test("A bump cannot retrospectively confirm a three-turn interpretation of two moves",()=>{
  const {read,verify}=trial();
  const noise={h7:".",h6:"p"};
  read("d4",{},true);read("c6");
  assert.equal(read("",noise).confirmed,0);
  assert.equal(read("Nf3",noise).confirmed,0);
  read("Nf6");verify();
});

test("Replaying the same first move after a possible repetition can lead to a different reply",()=>{
  const {read,score}=trial();
  read("Nf3");read("Nf6");read("Ng1",{},true);read("Ng8");
  read("Nf3");
  read("c5",{b1:"."});read("Nc3");
  const view=read("d6");
  assert.equal(view.stage,"ready");
  assert.deepEqual(view.lines.map(l=>l.plies.map(p=>p.step.san).join(" ")).sort(),
    ["Nf3 Nf6 Ng1 Ng8 Nf3 c5 Nc3 d6","Nf3 c5 Nc3 d6"]);
  assert.deepEqual(score(),["Nf3"]);
});

test("A misaligned king can imitate a signature for several moves",()=>{
  const {read,verify}=trial("R7/8/8/2k5/2p1K3/3r4/8/8 w - - 0 1");
  const shifted={c5:".",d5:"k"};
  assert.equal(read("",shifted).stage,"signal");
  for(const m of ["Rb8","Rh3","Rb7","c3"])read(m,shifted);
  read("Rc7");read("Kb4");verify();
});

test("A bump immediately after a short king move does not erase the king's turn",()=>{
  const {read,g,score}=trial("3rr2k/p4qp1/2ppbn1p/5p2/2PQ1P2/1PN3P1/P1B1R2P/4R1K1 w - - 0 1");
  read("Rd2");read("Kg8");
  const knock={e8:".",f8:"r"};
  read("",knock);read("d2e2",knock);read("Kh8");const v=read();
  assert.deepEqual(v.lines[0]!.plies.map(p=>p.step.san),g.history());
  assert.deepEqual(v.lines[1]!.plies.map(p=>p.step.san),["Rd2","Rf8","Rde2","Rfe8"]);
  assert.deepEqual(score(),["Rd2"]);
});

test("A visible rook advance can hide two shuttles around a repeated board",()=>{
  const {read,score,g}=trial("5k2/5p2/5p1p/3B4/3b3P/p1r2RP1/P2r1PK1/5R2 w - - 0 1");
  read("f3f4",{},true);read("c3c2");
  read("f4f3",{},true);read("c2c3");
  read("f3f5",{},true);read("c3c2");
  read("f5f4",{},true);read("c2b2");const last=read();
  assert.ok(last.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),g.history().slice(0,last.confirmed));
});

test("A king triangle returns to the same pieces with the other player to move",()=>{
  const {read,verify}=trial("4k3/8/8/8/8/8/5P2/R3K3 b - - 0 1");
  read("Kd8");read("Ra2");read("Ke7");read("Ra1",{},true);
  assert.equal(read("Ke8").stage,"takeback");
  // The initial board has Black to move. Only the ongoing game allows f4.
  assert.equal(read("f4").stage,"ready");read("Kd7");verify();
});

test("A queen trade settles which side moved after a repetition",()=>{
  const {read,verify}=trial("4k3/8/8/2Q5/8/8/8/q5K1 w - - 0 1");
  read("Kg2",{},true);read("Qf6");read("Kg1",{},true);read("Qa1+");
  read("Kh2",{},true);
  const options=read("Qf6");
  assert.equal(options.lines.length,2);
  read("Qc3",{},true);read("Qxc3");read("Kg1");verify();
});

test("A missed pair that visits a previous position can lead straight into another lift",()=>{
  const {read,g,score}=trial("8/6k1/8/8/8/8/5K2/6r1 b - - 0 1");
  read("Rc1");read("Kf3");read("Rf1+");read("Ke3");
  read("Rg1",{},true);read("Kf2");
  read("Rc1",{f2:"."});read("Kg2");read("Kh7");
  const v=read();
  assert.equal(v.stage,"ready");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),g.history().slice(0,v.confirmed));
});
