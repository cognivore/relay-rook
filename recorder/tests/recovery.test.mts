import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,position,type Placement} from "../src/board.mts";
import {session,replay} from "../src/session.mts";
import {settings} from "../src/trace.mts";
import {take,shift} from "./trial.mts";

function interrupted(fen=initial){
  const g=new Chess(fen);
  const s=session(settings(take(position(fen))));
  const sample=(board:Placement)=>take(s.sample(board,s.view().at+10,"pro36")).game;
  const report=(changes:Readonly<Record<string,string>>={})=>shift(take(position(g.fen())).board,changes);
  const read=(changes?:Readonly<Record<string,string>>)=>sample(report(changes));
  function play(move:string,changes?:Readonly<Record<string,string>>){
    g.move(move);return read(changes);
  }
  function sign(match:"complete"|"partial"|"prefix"="complete"){
    const keys:Record<string,string>={};
    for(const p of g.board().flat())if(p?.type==="k")keys[p.square]=".";
    sample(report({...keys,d5:"k",e4:"K"}));
    const signed=take(s.advance(s.view().at+3000));
    assert.equal(signed.decision?.result,"1-0");
    const saved=new Chess();saved.loadPgn(s.pgn());
    const recorded=saved.history(),moves=g.history();
    assert.deepEqual(recorded,moves.slice(0,recorded.length),"The slip may omit disputed plies but must never substitute a different history.");
    if(match==="partial")assert.ok(recorded.length<moves.length);
    if(match==="complete"){
      assert.equal(recorded.length,moves.length);
      assert.equal(signed.signature?.incomplete,false);
    }
    if(recorded.length<moves.length){
      assert.equal(signed.signature?.incomplete,true);
      assert.equal(saved.getHeaders().RookScore,"partial");
    }
    assert.deepEqual(take(replay(s.trace())).view(),s.view());
  }
  read();
  return Object.freeze({g,s,read,play,sign});
}

test("The same two empty squares on reconnect can mean lifts or a hidden exchange",()=>{
  for(const exchange of [false,true]){
    const {g,s,read,play,sign}=interrupted("7k/8/8/4b3/R7/6P1/7P/4K3 w - - 0 1");
    take(s.interrupt());
    const held={e5:".",h2:"."};
    g.move("Re4");
    if(exchange){g.move("Bxg3");g.move("hxg3")}
    read(held);
    const repeat=read(held);
    assert.ok(repeat.confirmed<=1);
    play(exchange?"Kg7":"Bd6");
    assert.equal(s.view().game.lines[0]!.plies.length,g.history().length);
    // The rook can cross e5 only once the bishop is truly gone.
    play("Re8");
    read();sign();
  }
});

test("A nudge that looks like a move before a break can stay through several more turns",()=>{
  const {g,s,read,play,sign}=interrupted();
  const bump={e2:".",e3:"P"};
  read(bump);take(s.interrupt());
  g.move("Nf3");
  play("Nc6",bump);
  assert.equal(read(bump).confirmed,0);
  play("d4",bump);
  read({g8:"."});
  play("Nf6");
  read();sign();
});

test("A landing inside a radio gap is recovered even if the next player already lifted",()=>{
  const {g,s,read,play,sign}=interrupted();
  take(s.interrupt());
  g.move("Nf3");
  const lifted={d2:"."};
  play("Nf6",lifted);read(lifted);
  play("d4");play("d5");read();
  sign();
});

test("A still lifted rook cannot rewrite its first landing during a break",()=>{
  const {g,s,read,play,sign}=interrupted("8/1q2p2k/4b1pb/2p1Pp1p/1rP4P/RPQ2NB1/6PK/8 b - - 2 44");
  take(s.interrupt());
  g.move("Qe4");g.move("Ra7");g.move("Rb7");
  read({a7:"."});play("Ra6");read();
  sign("partial");
});

test("A rook returning after a gap rules out a fictitious exchange",()=>{
  const {g,s,read,play,sign}=interrupted("4b3/p5kp/1p3p2/8/8/1Pr2P2/P1BR1KPP/8 w - - 0 36");
  take(s.interrupt());
  g.move("Be4");g.move("Rc7");g.move("Rc2");
  read({c7:"."});play("Rd7");read();
  sign("partial");
});

test("A one-square nudge after a blackout can itself be a legal rook move",()=>{
  const {s,read,play,sign}=interrupted("r4rk1/1b1nqpp1/pp5p/2p1N3/3PpP2/2N1PR2/PP4PP/R2Q2K1 w - - 0 16");
  take(s.interrupt());
  const offset={g3:".",h3:"R"};
  play("Rg3",offset);
  assert.equal(read(offset).confirmed,0);
  play("Rad8",offset);
  read({d1:"."});play("Qg4");read();
  sign("prefix");
});

test("Do not certify the adjacent square when a reply also vanished before repair",()=>{
  const {g,s,read,play,sign}=interrupted("5rk1/p1q1p1b1/2p4p/4Nrpn/3P4/3QPP2/PB4BK/2R1R3 w - - 1 37");
  const slide={f1:".",e2:"R"};
  take(s.interrupt());g.move("Rf1");
  for(const san of ["Bxe5+","dxe5","Rxe5","Bxe5","Qxe5+"]){
    play(san,slide);
    assert.equal(read(slide).confirmed,0);
  }
  read();read();sign();
});

test("A handover after another handover disambiguates a possible recapture",()=>{
  const {g,read,play,sign}=interrupted("5r2/p4qpk/1p5p/2p1Rp2/P4Q2/1P1P2P1/2P4P/6K1 b - - 2 38");
  play("Qf6");g.move("Qe3");
  assert.equal(play("Qg6").lines.length,2);
  assert.ok(play("Re6",{g6:"."}).possibleEnd.length);
  play("Qg4",{e3:"."});play("Qf2",{f5:"."});play("f4");read();
  sign();
});

test("An apparently replaced rook may have been knocked back from its new square",()=>{
  const {g,s,read,play,sign}=interrupted("2r2rk1/pb3pp1/1p2p2p/8/2nBP3/bBP2P2/P3N1PP/2RR1K2 w - - 2 21");
  read({c1:"."});take(s.interrupt());
  const back={b1:".",c1:"R"};
  for(const m of ["Rb1","Rfd8","e5","Ba6"])play(m,back);
  read({...back,f1:"."});read({f1:"."});play("Kf2");play("Nb2");
  assert.deepEqual(read().lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("An apparent three-ply rook manoeuvre can be a single slide and a reply",()=>{
  const {g,s,read,play,sign}=interrupted("8/r7/6R1/4N2k/4K3/8/8/8 w - - 15 66");
  read({g6:"."});take(s.interrupt());g.move("Rg2");
  const bump={g2:".",h1:"R"};
  for(const m of ["Kh6","Kf5","Kh7"])play(m,bump);
  read({...bump,f5:"."});read({f5:"."});play("Kf6");play("Ra6+");
  assert.deepEqual(read().lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("A double pawn push may be reported a square short for several turns",()=>{
  const {s,read,play,sign}=interrupted("8/pk3p1p/6p1/K7/PP6/2n4P/6P1/8 b - - 2 49");
  read({f7:"."});take(s.interrupt());
  const off={f5:".",f6:"p"};
  for(const m of ["f5","b5","Nd5","b6"]){
    play(m,off);
    assert.equal(read(off).confirmed,0);
  }
  read({...off,a7:"."});play("axb6+");play("Kb5");read();
  sign();
});

test("Opposite lifts on reconnect can hide a complete knight repetition",()=>{
  const {g,s,read,play,sign}=interrupted("8/1n1b4/4k2p/1p4pP/1B1K2P1/3N4/8/8 w - - 2 52");
  take(s.interrupt());g.move("Ne5");g.move("Nd6");
  play("Nd3",{d6:"."});play("Nb7",{d3:"."});
  play("Ne5");play("Nd6");play("Nd3");read();
  sign("partial");
});

test("A radio break cannot settle a pending repetition as a takeback",()=>{
  const {g,s,read,play,sign}=interrupted("6k1/2pb2p1/1p1p3p/3Ppq2/pPP5/PnN1P1PP/4Q1BK/8 b - - 2 30");
  play("Nc1");play("Qd1");play("Nb3");play("Qe2");g.move("Nc1");
  assert.equal(play("Qd1").stage,"takeback");take(s.interrupt());
  play("Nb3",{d1:"."});play("Qe2");play("Nc1");read();
  sign("partial");
});

test("An apparent bump cannot spend the entire search on invisible round trips",()=>{
  const {g,s,play,sign}=interrupted("r1bq1rk1/ppp2pp1/2np1n1p/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQR1K1 w - - 2 8");
  take(s.interrupt());
  g.move("h3");
  play("a5");play("Bb3");play("Ba7");play("Nbd2");
  sign();
});

test("An unseen rook lift after a break can imitate a captured rook",()=>{
  const {g,s,play,read,sign}=interrupted("4rrk1/1p1b1ppp/p5n1/4p1q1/3N4/1BP2R1P/PPQ2PP1/3R3K w - - 2 23");
  take(s.interrupt());g.move("Rg3");
  play("Qf6",{g3:"."});
  play("Rf3",{f6:"."});
  play("Qb6");g.move("Nf5");play("e4");read();
  sign("partial");
});

test("Do not certify an earlier queen check as a different move after a nudge and repetition",()=>{
  const {g,s,play,read,sign}=interrupted("6k1/pQ3pp1/7p/3n4/4qB2/6P1/P6P/6K1 b - - 3 34");
  const drift={b7:".",c7:"Q"};
  read(drift);play("Qe1+",drift);take(s.interrupt());
  g.move("Kg2");g.move("Qe2+");play("Kg1",drift);
  read({...drift,d5:"."});play("Nxf4");
  g.move("gxf4");play("Qg4+");play("Kh1");read();
  sign("prefix");
});

test("Missing two landings and a bumped pawn cannot justify a made-up queen sortie",()=>{
  const {g,s,play,read,sign}=interrupted("rnbqk1nr/p1pp1ppp/1p2p3/8/1bPP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4");
  take(s.interrupt());g.move("e4");
  const drift={e4:".",f3:"P"};
  play("Bb7",drift);play("Qc2",drift);play("Qh4",drift);
  read({...drift,f1:"."});read({f1:"."});play("Bd3");
  read({f7:"."});play("f5");
  const repaired=read();
  assert.deepEqual(repaired.lines[0]?.plies.map(p=>p.step.san),g.history());
  assert.equal(repaired.confirmed,0);
  // Both e3 and e4 could have appeared on f3. Only the pawn from e4
  // can play e5, then let Black reply without a further white move.
  play("Nf3");play("Qh6");play("e5");play("Ne7");
  sign();
});

test("A much later bishop move can settle a disputed pawn landing after reconnection",()=>{
  const {s,g,play,sign}=interrupted();
  play("e4");take(s.interrupt());g.move("e5");
  for(const move of ["Nf3","Nc6","Bc4","Bc5","O-O","Nf6","d3","d6","c3","O-O","Re1","Bb6","a4","a5","h3","h6","Bb3"])
    play(move);
  // If Black had played e6 and the pawn had slipped to e5, e6 would still be occupied.
  play("Be6");
  sign();
});

test("Several rook detours can imply the same shorter move without proving it",()=>{
  const {g,s,play,sign}=interrupted("8/5k2/6p1/6P1/1r2R2p/5K1P/5P2/8 b - - 3 46");
  take(s.interrupt());g.move("Rb5");
  play("Kg4");
  // Either b5 was correct or the rook was on b6 and reported one rank short.
  // Rb2 from either square leaves the identical board and turn.
  const reply=play("Rb2");
  assert.equal(reply.reviewFrom,null);
  assert.deepEqual(reply.lines.map(l=>l.plies[0]?.step.san).sort(),["Rb5","Rb6"]);
  for(const m of ["Rf4+","Kg7","Kxh4","Rb1","Rf3"])play(m);
  sign("partial");
});

test("The reply to a queen capture can rule out a hidden round trip",()=>{
  const {g,s,play,sign}=interrupted("3r2k1/5ppp/pqR3n1/1pp1p3/7P/2P2PB1/1PN1Q1P1/7K b - - 0 30");
  take(s.interrupt());g.move("Qxc6");
  play("h5");
  for(const m of ["Nf8","Qxe5","Re8","Qf4","Qe6","Ne1"])play(m);
  sign();
});

test("A lifted pawn back over its old sensor can have given check during a blackout",()=>{
  const {g,s,read,play,sign}=interrupted("8/8/4kb2/2p5/5PK1/2Bn3P/1P6/8 w - - 1 46");
  read({f4:"."});take(s.interrupt());g.move("f5+");
  const offset={f5:".",f4:"P"};
  play("Kf7",offset);play("Kf3",offset);play("Nxb2",offset);
  read({...offset,c3:"."});read({c3:"."});play("Bd2");play("Nc4");
  read({d2:"."});play("Bf4");play("Nb6");
  const after=read();
  assert.deepEqual(after.lines[0]?.plies.map(p=>p.step.san),g.history());
  assert.equal(after.common,0);
  assert.ok(after.lines.some(l=>l.plies[0]?.step.san==="Bd2"));
  sign("partial");
});

test("An unreported bishop is not necessarily the victim of the rook that just arrived",()=>{
  for(const returned of [true,false]){
    const {g,s,read,play,sign}=interrupted("r5k1/ppB1ppbp/2n3p1/8/2b5/2N2N2/PPP2PPP/3R2K1 w - - 0 18");
    read({c7:"."});take(s.interrupt());
    g.move(returned?"Bf4":"Bd8");
    const absent={f4:"."};
    play(returned?"Rd8":"Rxd8",absent);
    for(const m of ["Rxd8+","Nxd8","Nd1"]){
      assert.equal(play(m,absent).confirmed,0);
    }
    read({...absent,c4:"."});read({c4:"."});play("Be2");play("Nc3");read();
    if(returned){
      assert.deepEqual(s.view().game.lines[0]?.plies.map(p=>p.step.san),g.history());
      // A neighbouring landing on e5 or g3 can no longer explain Bg5.
      play("Ba6");play("Bg5");play("Ne6");read();
      sign();
    }else sign("partial");
  }
});

test("A one-rank error after reconnect is repaired while another pawn is lifted",()=>{
  const {s,play,read,sign}=interrupted();
  play("c4");take(s.interrupt());
  const short={e5:".",e6:"p"};
  play("e5",short);read(short);play("Nc3",short);play("Nc6",short);
  play("g3",short);read({...short,f7:"."});
  assert.ok(read({f7:"."}).confirmed<=1);
  assert.equal(play("f5").lines[0]!.plies[1]!.step.san,"e5");
  read({g1:"."});play("Bg2",{g1:"."});
  read({g1:".",g8:"."});read({g8:"."});play("Nf6");
  play("e3");play("g6");read();sign();
});

test("A second pawn push is genuine if the other lifted piece returns",()=>{
  const {s,g,play,read,sign}=interrupted();
  play("c4");take(s.interrupt());
  play("e6");play("Nc3");play("Nc6");play("g3");
  read({f7:"."});
  const pending=play("e5",{f7:"."});
  assert.ok(pending.confirmed<=1);
  read();play("Bg2");play("Nf6");play("e3");play("g6");
  assert.deepEqual(read().lines[0]!.plies.map(p=>p.step.san),g.history());
  sign();
});

test("A check and retreat can disappear behind an overlapping king lift",()=>{
  const {g,s,read,play,sign}=interrupted("4k3/R7/3K1Bp1/7p/p3r2P/P2p4/1P4b1/8 w - - 0 41");
  play("Bc3");read({d3:"."});take(s.interrupt());
  g.move("d2");g.move("Ra8+");play("Kf7",{a8:"."});
  play("Ra7+",{f7:"."});play("Ke8");
  play("Ra8+");play("Kf7");play("Ra7+");play("Kf8");play("Ra8+");play("Re8");read();
  sign("partial");
});

test("A missing bishop on return can hide four moves by other pieces",()=>{
  const {g,s,read,play,sign}=interrupted("8/4kp2/2b1r3/2q3p1/2Pp4/p2BrPQP/P5P1/3R1R1K w - - 0 32");
  take(s.interrupt());
  for(const m of ["Rfe1","Qa5","Rf1","Qc5"])g.move(m);
  read({d3:"."});play("Rfe1",{d3:"."});play("Qa5",{d3:"."});read({e1:".",d3:"."});
  play("Rf1");play("Ba4");play("Rb1");play("Rxd3");read();
  sign("partial");
});

test("The last piece can come back alone after two players reverse their last moves",()=>{
  const {g,s,read,play,sign}=interrupted("1r6/2k4p/5pp1/p1pPp3/1n2P2P/1P2PPP1/3R1K2/5B2 b - - 0 41");
  play("Kd6");play("Bc4");play("Ra8");play("Bb5");
  take(s.interrupt());
  g.move("Rb8");g.move("Bc4");play("Ra8",{c4:"."});play("Bb5");read();
  sign("partial");
});

test("A pawn bumped home can imitate a rewind while both kings repeat",()=>{
  const {g,s,read,play,sign}=interrupted("8/b5p1/P7/4k1p1/2K4p/5P1P/4N3/8 b - - 0 56");
  play("g6");play("Kd3");play("Kf5");read({d3:"."});take(s.interrupt());
  const bump={g6:".",g7:"p"};
  g.move("Kc4");play("Ke5",bump);read({...bump,c4:"."});read({c4:"."});play("Kd3");
  read({f3:"."});play("Kf5",{f3:"."});read({f3:".",d3:"."});read({d3:"."});
  play("Kc4");play("Ke5");read();sign("partial");
});

test("A silent round trip on a repeated board cannot certify the number of repetitions",()=>{
  const {g,s,read,play,sign}=interrupted();
  const cycle=["Nf3","Nc6","Ng1","Nb8"];
  for(const m of cycle)play(m);
  take(s.interrupt());
  for(const m of cycle)g.move(m);
  read();read();sign("partial");
});

test("A bishop check and retreat survive a pawn sliding home during castling",()=>{
  for(const link of ["continuous","before","during"]){
    const {g,s,read,play,sign}=interrupted("rnbqk2r/ppp1ppbp/3p1np1/8/3PP3/5N2/PPPN1PPP/R1BQKB1R w KQkq - 0 5");
    play("Bb5+");read({c2:"."});
    play("c6",{c2:"."});read({c2:".",b5:"."});play("Bd3");
    const bump={c6:".",c7:"p"};
    if(link==="before")take(s.interrupt());
    read(bump);
    if(link==="during")take(s.interrupt());
    play("O-O",bump);read({...bump,e1:"."});
    play("O-O");play("Qc7");play("Re1");play("e5");play("c3");read();
    assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
    sign(link==="continuous"?"complete":"prefix");
  }
});

test("A pawn sliding home between king shuffles cannot erase the repetition",()=>{
  for(const link of ["continuous","before","during"]){
    const {g,s,read,play,sign}=interrupted("8/b5p1/P7/4k1p1/2K4p/2N2P1P/8/8 w - - 22 56");
    play("Ne2",{g7:"."});play("g6");play("Kd3");read({e5:"."});
    play("Kf5");read({d3:"."});play("Kc4");
    const bump={g7:"p",g6:"."};
    if(link==="before")take(s.interrupt());
    read(bump);
    if(link==="during")take(s.interrupt());
    play("Ke5",bump);read({...bump,c4:"."});read({c4:"."});
    play("Kd3");read({f3:"."});play("Kf5",{f3:"."});read({f3:".",d3:"."});read({d3:"."});
    play("Kc4");read({f5:"."});play("Ke5");read();
    assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
    sign(link==="continuous"?"complete":"prefix");
  }
});
