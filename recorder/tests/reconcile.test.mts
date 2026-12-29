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
  for(const missed of [false,true]){
    const {read,verify}=trial("4k3/8/8/2Q5/8/8/8/q5K1 w - - 0 1");
    read("Kg2",{},true);read("Qf6");read("Kg1",{},true);read("Qa1+");
    read("Kh2",{},true);
    const options=read("Qf6");
    assert.equal(options.lines.length,2);
    read("Qc3",{},true);read("Qxc3");read("Kg1",{},missed);read("Kd7");verify();
  }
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

test("An older alternate order must not consume a real landing during a later lift",()=>{
  const {read,verify}=trial("8/1p6/p3n1kp/8/7P/4B3/5PP1/1K1R4 w - - 0 1");
  read("Rd7");read("b5",{},true);assert.equal(read("Rd6").lines.length,2);
  read("Kf5");read("",{h6:"."});read("Rxa6",{h6:"."});read("Ke5");verify();
});

test("A queen returning one square in a lost pair could also be a correction",()=>{
  const {read,g,score}=trial("6k1/8/6p1/8/2q4Q/8/5PP1/6K1 w - - 0 1");
  read("Qg5");read("Qc5",{},true);read("Qf4");read("Qd6");read("Qc1",{},true);
  const back=read("Qc5");
  assert.ok(back.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),g.history().slice(0,back.confirmed));
  assert.equal(read("Qb2").stage,"ready");
});

test("A bump just after a legal repetition cannot force an automatic rewind",()=>{
  for(const knock of [{a7:"."},{a7:".",a6:"p"},{a7:".",b7:"p"}]){
    const {read,verify}=trial("4k3/p7/8/8/8/8/5P2/R3K3 b - - 0 1");
    read("Kd8");read("Ra2");read("Ke7");read("Ra1",{},true);read("Ke8");
    read("",knock);read("f4",knock);read("Kd7",knock);read("Kf2");verify();
  }
});

test("A knock can exactly reproduce a board seen six moves earlier",()=>{
  const {read,verify,g,score}=trial("8/3n1k2/R7/5K2/8/8/8/8 w - - 0 1");
  for(const m of ["Re6","Nf8","Rh6","Ke7","Ra6","Nd7"])read(m);
  const bump={e7:".",f7:"k"};
  assert.equal(read("",bump).stage,"takeback");
  for(const m of ["Rc6","Nf8","Rh6","Nd7"]){
    read(m,bump);
    assert.deepEqual(score(),g.history().slice(0,score().length));
  }
  read("Re6");read("Kf7");verify();
});

test("When turns differ a queen exchange may instead be the next player lifting a queen",()=>{
  const {read,g,score}=trial("6k1/5ppp/2q1p3/8/8/8/4QP1P/R5K1 w - - 0 1");
  read("Qe4");read("Qc7",{},true);read("Qe5");read("Qc6",{},true);
  read("Qe4");read("Qc7");
  const exchange=read("Qe5",{c7:"."});
  assert.equal(exchange.confirmed,0);
  assert.ok(exchange.possibleEnd.some(l=>l.plies.at(-1)?.step.san==="Qxe5"));
  read("Qc8");read("Rb1");
  const view=read();
  assert.equal(view.stage,"ready");
  assert.ok(view.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),g.history().slice(0,view.confirmed));
});

test("The exchange and both opening orders survive a bystander being nudged",()=>{
  const {read,g,score}=trial("3rr1k1/p3q3/2p5/8/8/3R4/8/1N1R2NK w - - 0 1");
  read("Nc3",{},true);read("a6",{},true);read("Nh3");read("a5");
  read("d3d8",{},true);
  assert.equal(read("e8d8").possibleEnd.length,2);
  const bump={c6:".",c7:"p"};
  read("",bump);read("d1d8",bump);read("e7d8");
  const final=read("Nd5");
  assert.equal(final.stage,"ready");
  assert.equal(final.lines.length,2);
  assert.equal(final.lines[0]?.plies.length,g.history().length);
  assert.ok(final.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),[]);
});

test("A slide and a reply between scans can be a repetition or a physical takeback",()=>{
  const {read,g,score}=trial("3r4/3k1p2/4p3/pp1nP1Q1/6P1/8/5PKP/2RBq3 w - - 0 41");
  read("Qg7");read("Ke7");
  read("",{g7:".",g6:"Q"});
  read("Qg5+",{},true);
  assert.equal(read("Kd7").stage,"takeback");
  read("",{g5:".",g7:"Q",g8:"Q"});
  read("Qg7");
  const reply=read("Re8");
  assert.deepEqual(reply.lines.map(l=>l.plies.map(p=>p.step.san)),[g.history(),["Qg7","Re8"]]);
  assert.deepEqual(score(),["Qg7"]);
});

test("An apparent crossing after Ba8 can instead be a capture on the way back",()=>{
  const {read,g,score}=trial("1n2kbnr/1B2pp1p/6p1/p1p1p1B1/8/2P2b2/PPN2PPP/R4RK1 w k - 0 12");
  read("Ba8");
  read("Bd5",{},true);
  const landing=read("Bxd5");
  assert.equal(landing.stage,"moving");
  assert.equal(landing.confirmed,0);
  assert.ok(landing.possibleEnd.some(l=>l.plies.map(p=>p.step.san).join(" ")==="Ba8 Bd5 Bxd5"));
  read("",{e5:"."});
  read("a4",{e5:"."});
  read("Rab1",{e5:"."});
  read("",{f8:".",e5:"."});
  read("Bh6");
  assert.deepEqual(score("live"),g.history());
  assert.deepEqual(score(),g.history().slice(0,-1));
});
