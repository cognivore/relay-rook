import {test} from "node:test";
import assert from "node:assert/strict";
import {trial,take} from "./trial.mts";
import {type View} from "../src/recorder.mts";

function histories(v:View){
  return v.lines.map(l=>l.plies.map(p=>p.step.san).join(" "));
}

test("Two sliding pieces can meet on a single unreported square",()=>{
  const {read,score}=trial("1Q6/2B3pk/5p1p/8/4bP1P/6P1/1R5K/3q4 w - - 1 50");
  read("",{b2:".",d2:"R"});
  read("",{b2:".",f2:"R"});
  read("",{b2:".",e4:".",f3:"b"});
  read("",{b2:".",e4:"."});
  read("Rg2",{},true);
  read("Bxg2");
  read("Kxg2");
  assert.deepEqual(histories(read()),["Rg2 Bxg2 Kxg2","Rf2 Bf3 Rg2 Bxg2 Kxg2"]);
  assert.deepEqual(score(),[]);
});

test("A separate witnessed stop on each turn keeps the longer game",()=>{
  const {read,verify}=trial("1Q6/2B3pk/5p1p/8/4bP1P/6P1/1R5K/3q4 w - - 1 50");
  for(const m of ["Rf2","Bf3","Rg2","Bxg2","Kxg2"])read(m);
  verify();
});

test("Two reports show the rook beyond its crossing before a bishop recaptures",()=>{
  const {read,score,g}=trial("2rr2k1/5pb1/p1P3pp/8/1P6/1Pp2BP1/5PKP/R1B5 b - - 4 29");
  read("",{d8:".",d4:"r"});
  read("",{d8:".",d3:"r"});
  read("",{d8:".",d1:"r",d2:"r"});
  read("",{d8:"."});
  read("",{d8:".",e2:"B",f3:"."});
  read("Rd1",{},true);
  read("Bxd1",{e2:"B"});
  read();
  const v=read("c2");
  assert.equal(histories(v)[0],g.history().join(" "));
  assert.deepEqual(score(),[]);
});

test("A missing king escape and a knight corner can conceal a repetition",()=>{
  const {read,score,g}=trial("4r2k/1R5p/3pPppN/8/2n5/5PP1/Pp2PK1P/8 w - - 4 35");
  read("Nf7+");
  read("Kg8",{g8:"."});
  read("Nh6+",{g8:".",g7:"N"});
  read("Kh8");
  read("",{g7:"N"});
  read("",{h6:".",g7:"N"});
  read("Nf7+");
  const v=read("Kg8");
  assert.ok(histories(v).includes(g.history().join(" ")));
  assert.deepEqual(score(),["Nf7+"]);
});

test("A frozen queen source outlives the outward and return trips by both queens",()=>{
  const {read,g,score}=trial("3r1rk1/p5pp/1p2p1q1/2pbPp2/5P2/3BP2P/PP2Q1P1/R2R2K1 b - - 3 19");
  read("",{g5:"q"});
  read("",{g4:"q"});
  read("Qg3",{g6:"q"});
  read("Qf2",{g6:"q"});
  read("",{g3:".",g6:"q",g4:"q"});
  read("",{g3:".",g6:"q",g5:"q"});
  read("Qg6");
  read("Qe2");
  read("Qg3");
  read("Qf2");
  assert.ok(histories(read()).includes(g.history().join(" ")));
  assert.deepEqual(score(),["Qg3","Qf2"]);
});

test("A duplicate tag between two repeated positions is not a completed takeback",()=>{
  const {read,g,score}=trial("1qrrb1k1/1p2bpp1/p3pn1p/2n5/3N1B2/2N3PP/PP1RPPB1/1Q1R2K1 b - - 5 19");
  read("Qa7");
  read("Be3");
  read("Qb8",{},true);
  read("Bf4");
  read("",{a7:"q"});
  read("Qa7",{},true);
  read("Be3");
  const v=read("Qa8");
  assert.ok(histories(v).includes(g.history().join(" ")));
  assert.deepEqual(score(),["Qa7","Be3"]);
});

test("A queen can already be in the air again while the other queen's release arrives",()=>{
  const {read,g,score}=trial("3Rr1k1/4Pp2/6p1/7p/8/2q5/P3P3/KQ6 w - - 2 47");
  read("Qb2");
  read("",{d2:"q"});
  read("",{c3:".",d2:"q"});
  read("Qe1+",{d2:"q"});
  read("",{b1:"Q",d2:"q"});
  read("",{b1:"Q"});
  read("Qb1");
  read("",{d2:"q",c3:"q",e1:"."});
  read("Qc3+");
  read("Qb2");
  read("",{e1:"q"});
  read("Qe1+",{b1:"Q"});
  read("Qb1",{e1:"."});
  read("Qc3+",{d2:"q"});
  read();
  const v=read("Qb2");
  assert.ok(histories(v).includes(g.history().join(" ")));
  assert.deepEqual(score(),["Qb2"]);
});

test("An overshoot can disguise an ordinary capture as en passant",()=>{
  const {read,score}=trial("r5k1/5pbp/1Bp1b1p1/p3p1P1/Np2P2P/1P1P4/2K2P2/6R1 b - - 0 25");
  read("f6");
  read("",{f5:"p"});
  read("",{f5:"p",f6:"."});
  read("",{f6:"."});
  read("",{g5:".",f6:"."});
  read("gxf6");
  const v=read("Bxf6");
  assert.deepEqual(histories(v),["f5 gxf6 Bxf6","f6 gxf6 Bxf6"]);
  assert.deepEqual(score(),[]);
});

test("A clean double advance through the crossing square keeps en passant",()=>{
  const {read,verify}=trial("r5k1/5pbp/1Bp1b1p1/p3p1P1/Np2P2P/1P1P4/2K2P2/6R1 b - - 0 25");
  read("",{f7:".",f6:"p"});
  read("f5");
  read("",{f5:"."});
  read("gxf6");
  read("Bxf6");
  verify();
});

test("A frozen landing can hide the first push through a recapture and another slide",()=>{
  const {read,g,score}=trial("r4rk1/pp1qbpp1/n3p3/3pP1BN/3P3P/1Q6/PP3PP1/R4RK1 b - - 0 16");
  read("",{f7:".",f5:"p"});
  read("",{f7:"."});
  read("",{f7:".",e5:"."});
  read("",{f7:".",e5:".",g7:"."});
  read("",{f7:".",e5:".",g7:".",b3:".",c3:"Q"});
  read("f6",{},true);
  read("exf6",{},true);
  read("gxf6",{b3:".",c3:"Q"});
  const v=read("Qd3");
  assert.ok(histories(v).includes(g.history().join(" ")));
  assert.deepEqual(score(),[]);
});

test("A delayed lift can complete an apparent ordinary capture after a missed double push",()=>{
  const {read,g,s,score}=trial("r4rkb/pb1qnp1p/1p1pp1pP/8/2Pp1N2/1P1P2P1/PB1QPPB1/R4RK1 w - - 3 17");
  read("",{e3:"P"});
  read("",{e2:".",e3:"P"});
  const lifted=read("e4",{e4:"."}).board;
  assert.ok(lifted);
  take(s.observe(lifted,170));
  read("dxe3",{d4:"p"});
  read();
  read("fxe3");
  const board=s.view().board;
  assert.ok(board);
  const v=take(s.observe(board,1700));
  assert.ok(histories(v).includes(g.history().join(" ")));
  assert.deepEqual(score(),[]);
});

test("A short handover after a sustained stop is an ordinary capture",()=>{
  const {read,s,verify}=trial("r4rkb/pb1qnp1p/1p1pp1pP/8/2Pp1N2/1P1P2P1/PB1QPPB1/R4RK1 w - - 3 17");
  read("",{e3:"P"});
  const board=read("e3").board;
  assert.ok(board);
  take(s.observe(board,300));
  read("",{e3:"."});
  read("dxe3",{d4:"p"});
  read();
  read("fxe3");
  verify();
});

test("A routine duplicate on the way out is not a pawn returning home",()=>{
  const {read,s,verify}=trial("r5k1/5pbp/1Bp1b1p1/p3p1P1/Np2P2P/1P1P4/2K2P2/6R1 b - - 0 25");
  read("",{f7:".",f6:"p"});
  read("f5",{f6:"p"});
  const board=read().board;
  assert.ok(board);
  take(s.observe(board,260));
  read("",{f5:"."});
  read("gxf6");
  read("Bxf6");
  verify();
});
