import {test} from "node:test";
import assert from "node:assert/strict";
import {trial,take} from "./trial.mts";
import {type View} from "../src/recorder.mts";

function histories(v:View){
  return v.lines.map(l=>l.plies.map(p=>p.step.san).join(" "));
}

test("A fresh king lift must not erase the two escapes that fit a frozen square",()=>{
  const {read,g,score}=trial("8/7P/8/5Q1K/8/k7/7q/8 w - - 3 85");
  read("Kg5",{g5:"."});
  read("Qg3+",{g5:"."});
  read("Kf6");
  const queen=read("Qh4");
  const alternatives=histories(queen);
  assert.equal(alternatives.length,2);
  assert.ok(alternatives.includes(g.history().join(" ")));
  read("",{f6:"."});
  const continued=histories(read("Kf7"));
  for(const earlier of alternatives)assert.ok(continued.includes(earlier+" Kf7"),"Missing "+earlier+" Kf7 in "+continued.join(" or "));
  read("Ka2");
  const ending=read("Qe6+");
  assert.ok(histories(ending).includes(g.history().join(" ")));
  assert.deepEqual(score(),[]);
});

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

test("Recaptures can leave a contested square dark until the third arrival",()=>{
  const {read,verify}=trial("2qrr1k1/3n2p1/2p1pb1p/1bPp1p2/pP1P3P/P1R2NP1/3B1PB1/3QR1K1 b - - 3 30");
  read("",{e6:"."});
  read("",{e6:".",d4:"."});
  read("e5",{},true);
  read("dxe5",{},true);
  read("Nxe5");
  read("Nxe5");
  read("Bxe5");
  verify();
});

test("A third lift need not belong to the two pieces already exchanging",()=>{
  const {read,verify}=trial("4r1k1/5ppp/1p3n2/p1qp4/Q7/2P2NP1/PP2rP1P/4RRK1 w - - 0 27");
  read("",{e2:"."});
  read("",{e2:".",e1:"."});
  read("",{e2:".",e1:".",e8:"."});
  read("",{e2:".",e1:".",e8:".",f3:"."});
  read("Rxe2",{},true);
  read("Rxe2",{f3:"."});
  read("Nd4");
  verify();
});

test("A delayed escape from check can distinguish a queen returning from a crossing",()=>{
  const {read,score}=trial("3r3k/1p4p1/p6p/8/3pR2P/1Pq3P1/4QP2/6K1 b - - 4 37");
  read("Qc1+");
  read("",{h2:"K"});
  read("",{h2:"K",c1:"."});
  read("Kh2",{c1:"."});
  assert.deepEqual(histories(read("Qc6")),["Qc1+ Kh2 Qc6","Qc6 Kh2"]);
  assert.deepEqual(score(),[]);
  assert.deepEqual(histories(read("Qd3")),["Qc1+ Kh2 Qc6 Qd3"]);
});

test("Two knights can exchange apparent destinations when the response arrives first",()=>{
  const {read,score}=trial("1rbq1rk1/1p3pbp/p1n1p1p1/2pp1n2/P1P3P1/2NPPN2/1P2QPBP/1RB2RK1 b - - 0 12");
  read("",{f5:"."});
  read("Nfe7",{},true);
  read("e4",{e7:"."});
  read("",{e7:".",d4:"n"});
  assert.deepEqual(score(),[]);
  read("",{e7:".",d4:"n",c6:"."});
  read("Nd4");
  assert.deepEqual(histories(read("Qd1")),["Nfe7 e4 Nd4 Qd1","Nfd4 e4 Ne7 Qd1"]);
  assert.deepEqual(score(),[]);
});

test("A rook can cross its origin after a reply starts on the other rank",()=>{
  const {read,score,g}=trial("7k/p4p2/1br4p/n4N2/6R1/7P/6PK/8 w - - 10 41");
  read("",{g4:".",f4:"R"});
  read("Re4");
  read("",{c6:".",d6:"r"});
  read("",{c6:"."});
  read("",{c6:".",e4:".",f4:"R"});
  assert.deepEqual(score(),[]);
  read("",{c6:".",e4:".",g4:"R"});
  read("",{c6:".",e4:".",g4:"R",h4:"R"});
  read("",{c6:".",e4:".",h4:"R"});
  read("Re6",{e4:".",h4:"R"});
  read("Rg4",{h4:"R"});
  assert.equal(histories(read())[0],g.history().join(" "));
  assert.deepEqual(score(),["Re4"]);
});

test("A stationary bump cannot replace a witnessed king escape during a capture",()=>{
  const {read,verify}=trial("2b5/3k4/6B1/P1p1p3/3n4/BP6/3K4/2R5 w - - 0 36");
  read("Bxc5");
  read("Nxb3+");
  read("",{g6:".",h7:"B"});
  read("Ke1",{g6:".",h7:"B"});
  read("Nxc1",{g6:".",h7:"B"});
  read("Kd1",{g6:".",h7:"B"});
  read("",{d7:".",g6:".",h7:"B"});
  read("Ke6");
  read("Bf8");
  verify();
});

test("A pawn repair during two handovers must not collapse both bishop moves",()=>{
  const {read,score,g}=trial("2b1k1nr/1p3ppp/n7/2b5/8/1Q6/P2qPPPP/RN2KBNR w KQk - 0 12");
  read("Nxd2");
  read("Bxf2+");
  for(const move of ["","Kxf2","Kf8","Qb2"])read(move,{b7:"."});
  read("",{c8:".",b7:"."});
  read("Bf5",{b2:"."});
  read("Qc3",{f5:"."});
  assert.ok(histories(read("Bd7")).includes(g.history().join(" ")));
  assert.deepEqual(score(),g.history().slice(0,5));
  read("a3");
  assert.deepEqual(histories(read("b5")),[g.history().join(" ")]);
});

test("A three-ply handover can put the returning bishop first, even if a two-ply repair also fits",()=>{
  const {read,g,score}=trial("rnbqkb1r/pp2pppp/5n2/2pP4/2P5/3P4/PP3PPP/RNBQKBNR b - - 0 1");
  read("Bg4");read("Be2");
  read("",{f5:"b"});
  read("Bf5",{f3:"N"});
  read("Nf3",{e6:"p"});
  read("e5",{e6:"p"});
  read();
  const v=read("Nc3");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  assert.ok(histories(v).includes("Bg4 Be2 e5 Nf3 Bf5 Nc3"));
  assert.deepEqual(score(),["Bg4","Be2"]);
});

test("A queen and double pawn push can each slide across a reported stop",()=>{
  const {read,g,score}=trial("r2qkbnr/p3pppp/2p5/3pP3/3Q1B2/8/PPb1NPPP/RN2K2R b - - 0 1");
  read("",{c7:"q"});
  read("",{c7:"q",d8:"."});
  read("",{c7:"q",b6:"q",d8:"."});
  read("",{b6:"q",d8:"."});
  read("Qa5",{b6:"q"});
  read("",{b3:"P"});
  read("",{b3:"P",b2:"."});
  const v=read("b4");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  assert.ok(histories(v).includes("Qb6 b3 Qa5+ b4"));
  assert.deepEqual(score(),[]);
});

test("A frozen queen and a sliding capture can both clear before a quiet next move",()=>{
  const {read,g,score}=trial();
  for(const m of ["e4","d5","exd5","Qxd5","Nc3"])read(m);
  read("",{d5:".",e5:"q"});
  read("",{d5:".",f5:"q"});
  read("",{d5:".",f5:"q",g5:"q"});
  read("Qh5",{f5:"q"});
  const lifted={h5:".",f5:"q"};
  read("",lifted);
  for(const via of ["e2","f3","g4"])read("",{...lifted,d1:".",[via]:"Q"});
  read("",{h5:".",d1:".",g4:"Q"});
  read("Qxh5");
  const v=read("e6");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  assert.deepEqual(score(),["e4","d5","exd5","Qxd5","Nc3"]);
});

test("A dragged knight can cross a legal square for a different two-jump route",()=>{
  const {read,g,score}=trial("2r1k2r/1bqnbppp/p2pp3/1pn3P1/3NP2P/PBN1BP2/1PP3Q1/R3K2R b - - 0 1");
  read("",{d7:"."});
  read("Ne5");
  read("",{b3:"."});
  read("Ba2",{e5:"."});
  read("",{e5:".",d5:"n"});
  read("",{e5:"."});
  const landed=read("Nc4");
  assert.ok(histories(landed).includes(g.history().join(" ")),histories(landed).join(" / "));
  read("Bxc4");
  const v=read("bxc4");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  assert.deepEqual(score(),g.history().slice(0,v.confirmed));
});

test("A missed knight landing and the corner on its next turn cannot certify two invented knight trips",()=>{
  const {read,g,score}=trial("rnbqkb1r/ppp1n1pp/3p1p2/4p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w - - 0 1");
  read("",{b1:"."});
  read("",{b1:".",b8:"."});
  read("Nbd2",{},true);
  read("Nbc6",{d2:".",e2:"N"});
  assert.deepEqual(score(),[]);
  const landed=read("Nf1");
  assert.ok(histories(landed).includes(g.history().join(" ")),histories(landed).join(" / "));
  read("Bg4");read("h3");
  assert.deepEqual(score(),g.history().slice(0,4));
});

test("An actual knight bump can return from the same corner, immediately or during the reply",()=>{
  for(const reply of [false,true]){
    const {read,g,score}=trial("rnbqkb1r/ppp1n1pp/3p1p2/4p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w - - 0 1");
    read("Nc3",{},true);read("Nbc6",{},true);read("Ne2");
    read("",{e2:".",f1:"N"});
    if(reply)read("Bg4",{e2:".",f1:"N"});
    const v=read();
    assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
    if(!reply)read("Bg4");
    read("h3");
    assert.deepEqual(score(),g.history().slice(0,4));
  }
});

test("The crossing on a bishop's second trip can register during the victim lift",()=>{
  const {read,score,g}=trial("r2r2k1/pp2qpp1/4b2p/2Pnp3/2n5/1NB3P1/P1Q1PPBP/2R2RK1 w - - 5 20");
  read("",{c3:".",d2:"B"});
  read("Be1");read("",{d5:"."});read("Nf6");read("Na5");
  read("",{c4:"."});
  const moving=read("",{c4:".",e1:".",d2:"B"});
  read("",{c4:".",a5:".",e1:".",d2:"B"});
  read("Nxa5",{},true);
  read("",{a5:".",e1:".",c3:"B"});
  read("",{a5:".",e1:".",b4:"B"});
  const v=read("Bxa5");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  assert.equal(moving.confirmed,0);
  assert.deepEqual(score(),g.history().slice(0,v.confirmed));
});

test("A rook can play onto an earlier overshoot when a reply lands in the same frame",()=>{
  const {read,g,score}=trial("7r/2nkb1p1/3npp2/7p/RPP2P2/4PR1P/1B1N2P1/6K1 b - - 0 23");
  read("",{h8:".",b8:"r"});
  read("",{h8:".",a8:"r"});
  read("Rb8");read("b5");read("f5");
  read("e4",{},true);
  const v=read("Ra8");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  read("Rxa8");const reply=read("Nxa8");
  assert.ok(reply.confirmed>=5);
  assert.deepEqual(score(),g.history().slice(0,reply.confirmed));
});

test("Lifting the queen ahead of an unreported knight landing can look like a queen move",()=>{
  const {read,g,score}=trial("r3kbnr/pp3pp1/1qn1p3/2p4p/3pP1bP/1QP3N1/PP1P1PPN/R1B1KB1R b KQkq - 3 9");
  read("",{g8:"."});
  read("",{g8:".",b6:"."});
  read("Nf6",{},true);
  for(const square of ["b4","b5","b6"])read("",{f6:".",b6:".",b3:".",[square]:"Q"});
  read("Qxb6");
  read("",{b6:"."});
  const v=read("axb6");
  assert.equal(histories(v)[0],g.history().join(" "),histories(v).join(" / "));
  assert.deepEqual(score(),[]);
});

test("A confirmed meeting on a crossing remains a real capture",()=>{
  const {read,verify}=trial("r3kbnr/pp3pp1/1qn1p3/2p4p/3pP1bP/1QP3N1/PP1P1PPN/R1B1KB1R b KQkq - 3 9");
  for(const move of ["Qb4","Qxb4","Nf6","Qb6","axb6"])read(move);
  verify();
});

test("An earlier queen landing survives a bishop crossing before the reply registers",()=>{
  const {read,g,score}=trial("r2qk2r/pppb4/2n1p2b/1B2PpN1/3P2pp/2PQB3/P1P3PP/R4RK1 w kq - 2 16");
  read("Qd2");
  read("",{a7:".",b5:".",c4:"B"});
  read("a6",{b5:".",c4:"B"});
  read("Bc4",{},true);
  const v=read("Qe7");
  assert.equal(histories(v)[0],g.history().join(" "),histories(v).join(" / "));
  assert.deepEqual(score(),[]);
});

test("Two knights can recapture on the same square while the destination is frozen",()=>{
  const {read,g,score}=trial("r3kb1r/ppp2ppb/1n2pn1p/4N1P1/3q3P/1BN5/PPP1QP2/R1B1K2R b KQkq - 0 12");
  read("",{f6:"."});
  read("",{f6:".",c3:"."});
  read("",{f6:".",c3:".",b6:"."});
  read("Nfd5",{},true);read("Nxd5",{},true);read("Nxd5",{},true);
  read("g6",{d5:"."});
  const v=read();
  assert.equal(histories(v)[0],g.history().join(" "),histories(v).join(" / "));
  assert.deepEqual(score(),[]);
});

test("A queen crossing on the return trip can appear to revise the turn before the reply",()=>{
  const {read,g,score}=trial("r2q1rk1/pp3pp1/1n1b1p1p/1Q1p4/3P4/2N1P3/PP2NPPP/R4RK1 b - - 3 13");
  read("Qe8");
  read("",{b5:"."});
  read("",{b5:".",e8:"."});
  read("Qb3",{e8:"."});
  read("",{e8:".",e7:"q"});
  read("",{e8:"."});
  read("Qe6");
  const v=read("Rac1");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  assert.deepEqual(score(),[]);
});

test("A diagonal overshoot at the first landing can precede a horizontal slide",()=>{
  const {read,g,score}=trial("r2qrbk1/1b5p/p4Pp1/2p1p1P1/2p1P3/2N3N1/PPP4Q/1K1R3R b - - 1 23");
  read("",{d8:"."});
  read("",{d8:".",b6:"q"});
  read("",{d8:"."});
  read("",{d8:".",c3:"."});
  read("Qc7",{},true);
  read("Nd5",{c7:"."});
  for(const square of ["d7","e7"])read("",{c7:".",[square]:"q"});
  read("Qf7");
  const v=read("Nb6");
  assert.ok(histories(v).includes(g.history().join(" ")),histories(v).join(" / "));
  assert.deepEqual(score(),[]);
});

test("Overshooting onto the first rook's square does not reverse a witnessed exchange",()=>{
  const {read,verify}=trial("6k1/8/4pp1p/6p1/p1pP4/3bP2P/1r3PP1/R2R2K1 w - - 0 42");
  read("Rab1");read("",{b1:"."});read("",{b1:".",d3:".",c2:"b"});
  read("Bxb1");read("",{b1:"."});read("",{b1:".",d1:".",c1:"R"});
  read("Rxb1");read("",{a1:"R",b1:"."});read();
  verify();
});

test("A slide through a pawn's empty source after an exchange is a new turn",()=>{
  const {read,s,verify}=trial("r3r1k1/1b3ppp/8/p7/1ppNP1B1/P1PnP2P/1PKN2P1/3R1R2 w - - 0 21");
  read("axb4");read("axb4");read("cxb4");
  for(const sq of ["a7","a6","a5","a4","a3"])read("",{a8:".",[sq]:"r"});
  const reply=read("Ra2");
  assert.equal(reply.lines.length,1);
  take(s.observe(reply.board!,reply.at+1100));
  verify();
});

test("Two bishop drags with a frozen destination need no invisible return trip",()=>{
  const {read,g,score}=trial("rnbqkbnr/1ppp1ppp/4p3/8/p1PP4/2N2N2/PP2PPPP/R1BQKB1R b KQkq - 1 4");
  for(const square of ["e7","d6","c5"])read("",{f8:".",[square]:"b"});
  read("",{f8:"."});
  for(const square of ["d2","e3","f4","g5","h6","g5"])read("",{f8:".",c1:".",[square]:"B"});
  read("Bb4",{},true);
  read("Bg5");
  const v=read("f6");
  assert.equal(histories(v)[0],g.history().join(" "),histories(v).slice(0,3).join(" / "));
  assert.deepEqual(score(),[]);
});

test("A very late pawn report can precede all three captures at a single destination",()=>{
  const {read,g,score}=trial("r2q1r1k/1p1nbp1p/p1np2pN/2p3P1/4P2P/2P1B3/PP1NQP2/R3K2R w KQ - 2 16");
  read("",{g5:"."});read("",{g5:".",e7:".",f6:"b"});
  read("",{g5:"b",e7:"."});read("",{g5:".",e7:"."});
  read("",{g5:".",e7:".",e3:".",f4:"B"});
  read("",{g5:"B",e7:".",e3:"."});
  for(const m of ["h5","Bxg5"])read(m,{},true);
  read("Bxg5",{g5:"."});
  for(const square of ["e7","f6"])read("",{g5:".",d8:".",[square]:"q"});
  const v=read("Qxg5");
  assert.equal(histories(v)[0],g.history().join(" "),histories(v).slice(0,3).join(" / "));
  assert.deepEqual(score(),[]);
});

test("A one-report bishop landing survives an entirely missed knight recapture",()=>{
  const {read,s,verify}=trial("Q5k1/5pp1/1p6/3nB2p/7P/3q2P1/5P2/6K1 b - - 0 34");
  read("Kh7");
  read("",{f4:"B"});read("",{e5:"."});read("",{e5:".",d5:"."});
  read("Bf4",{},true);read("Nxf4",{},true);
  assert.equal(read("gxf4").stage,"ready");
  read("b5");
  const next=read("Qb7");
  take(s.observe(next.board!,next.at+1100));
  verify();
});

test("A crossing rook and the lifted queen leave the preceding pawn move intact",()=>{
  const {read,s,verify}=trial("1q3rk1/p1p2ppp/3b4/2nPpQ2/1r6/1PN1P2P/PB3PP1/R2R2K1 b - - 10 19");
  read("g6");
  read("",{g4:"Q"});
  read("Qg4",{c4:"r"});
  for(const [from,to] of [["c4","d4"],["d4","e4"],["e4","f4"]] as const)read("",{g4:".",b4:".",[from]:"r",[to]:"r"});
  read("Rxg4");
  assert.equal(read("hxg4").stage,"ready");
  const next=read("Qc8");
  take(s.observe(next.board!,next.at+1100));
  verify();
});

test("A two-queen handover must not erase three separately reported landings",()=>{
  const {read,g,s,verify}=trial("8/1p4k1/p2p2pp/P1pPp1q1/4P1n1/1P1B2Pb/2P1Q1NP/6K1 b - - 2 28");
  read("",{g5:"."});read("Qc1+");
  read("",{e2:"."});read("Qe1");
  read("",{b2:"q"});read("Qb2");
  read("Qd1",{b2:"."});
  const crossing=read("",{b2:".",c3:"q"});
  assert.ok(histories(crossing).some(x=>x.startsWith(g.history().join(" "))),histories(crossing).join(" / "));
  read("Qd4+");
  read("",{g1:"."});read("Kh1");
  read("",{g4:".",f3:"n"});
  const last=read("Nf2+");
  take(s.observe(last.board!,last.at+1100));
  verify();
});
