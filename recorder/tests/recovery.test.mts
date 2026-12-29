import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,position,type Placement} from "../src/board.mts";
import {session,replay} from "../src/session.mts";
import {settings} from "../src/trace.mts";
import {warning} from "../src/warning.mts";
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
  function sign(match:"complete"|"partial"|"prefix"="complete",result:"1-0"|"0-1"="1-0"){
    const keys:Record<string,string>={};
    for(const p of g.board().flat())if(p?.type==="k")keys[p.square]=".";
    sample(report(result==="1-0"?{...keys,d5:"k",e4:"K"}:{...keys,d4:"K",e5:"k"}));
    const signed=take(s.advance(s.view().at+3000));
    assert.equal(signed.decision?.result,result);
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

test("A pawn that briefly returns home across a cut need not erase two witnessed moves",()=>{
  const {s,g,play,read,sign}=interrupted();
  play("d4");play("b6",{h2:"."});play("h3",{f7:"."});play("f6");
  read({h3:"."});take(s.interrupt());
  const bump={f6:".",f7:"p"};
  const resumed=play("h4",bump);
  assert.ok(resumed.confirmed<=2);
  play("d6",bump);
  read({...bump,e2:"."});read({e2:"."});
  play("e4");play("Bg4");read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("A delayed pawn landing can change check during a bishop's return and the rook's reply",()=>{
  const {s,g,play,read,sign}=interrupted("4kb2/4pp1r/Q1n3p1/8/8/6B1/R1P3P1/1n2K1N1 w - - 0 22");
  play("Bf2");
  const held={f8:"."};
  read(held);play("g5",held);play("Qf1",held);play("e6",held);
  read({...held,c2:"."});take(s.interrupt());
  const short={c3:"P",c4:"."};
  play("c4",short);play("Bb4+",short);play("Kd1",short);play("f6",short);play("Ra4",short);
  const repaired=play("Re7");
  assert.ok(repaired.confirmed<=4);
  assert.ok(repaired.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  play("Kc1");play("Bd6");play("Rb4");read();
  sign("prefix");
});

test("A later pawn still gets to move twice while an unrelated landing is being watched",()=>{
  const {s,g,play,read,sign}=interrupted("r1bqkb1r/ppp1pppp/2n4n/3N4/8/7N/PPPPPPPP/R1BQKB1R w KQkq - 1 4");
  const held={h2:"."};
  read(held);play("Nxc7+",held);take(s.interrupt());
  g.move("Qxc7");g.move("Rg1");play("a6",held);
  read({...held,f2:"."});read({f2:"."});
  play("f3");read({h3:"."});read({h3:".",c8:"."});play("Bxh3");
  const queen={c7:"."};
  read(queen);play("f4",queen);play("O-O-O",queen);play("a3",queen);
  read({...queen,h3:"."});read({h3:"."});play("Be6");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("The lifted bishop can be recapturing on a square that used to hold its own pawn",()=>{
  const {s,read,play,g,sign}=interrupted("1n2k1nr/r4Npp/2pp4/2b1pK1b/N1P1P3/P7/7P/3R1B1R w k - 7 25");
  read({f7:"."});take(s.interrupt());
  g.move("Nxd6+");g.move("Bxd6");play("Ke6",{d6:"."});read({d6:"."});
  play("Bf8");play("Kxe5");play("h6");const view=read();
  assert.ok(view.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("partial");
});

test("A pawn bumped home while a different pawn is repaired can precede a capture",()=>{
  const {s,read,play,g,sign}=interrupted("1nb4r/2p1n2p/2k5/1B3p2/8/2P1PP1N/Rb1N2P1/3QK3 b - - 0 18");
  const first={g8:"p",h7:"."},second={f4:".",f3:"P"};
  read(first);play("Kxb5",first);read({...first,f3:"."});take(s.interrupt());
  play("f4",second);read(second);play("Bxc3",second);play("Ra6",second);
  read({...second,c3:"."});read({c3:"."});play("Bg7");play("Ne4");play("Rg8");const v=read();
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("The king may have escaped check twice while a pawn promoted",()=>{
  const {s,read,play,g,sign}=interrupted("8/k1p5/2Q1p3/5b2/1P6/p2P1P2/P2N3p/1R3K2 b - - 0 30");
  read({f5:"."});take(s.interrupt());
  for(const m of ["Bxd3+","Ke1","h1=Q+"])g.move(m);
  play("Kf2");read();play("Qxb1");play("Qd5");const v=read();
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("A repaired d-pawn must not turn a later handover into an extra rook trip",()=>{
  const {s,read,play,g,sign}=interrupted();
  const drift={d2:".",d3:"P"};
  read(drift);take(s.interrupt());g.move("b4");
  for(const m of ["d6","a3","g6"])play(m,drift);
  read({...drift,h2:"."});read({h2:"."});play("h3");play("Bxh3");
  play("Rxh3",{d6:"."});play("d5",{h3:"."});play("Rxh7",{g8:"."});
  play("Nf6",{h7:"."});play("Rxh8");play("a5");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("Two arrivals by Black can sandwich a quiet move by the missing white rook",()=>{
  const {s,read,play,g,sign}=interrupted("r4r2/3p2k1/pB5p/5p1P/2PP1P2/1R2K3/P4b2/8 w - - 0 36");
  const drift={b6:".",b5:"B"};
  read(drift);for(const m of ["Kf3","Rfe8","a4"])play(m,drift);
  read({...drift,f2:"."});take(s.interrupt());
  g.move("Bxd4");g.move("Rb4");play("Red8",{b4:"."});read({b4:"."});
  play("Rb1");play("Rh8");play("Bxd4+",{g7:"."});play("Kf7");
  const view=read();
  assert.ok(view.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("partial");
});

test("Three missing tags can mean two captures and the return of a bishop",()=>{
  const {s,read,play,g,sign}=interrupted("8/7k/3B4/3bp1p1/4P3/7P/2P2K2/1N5R b - - 5 37");
  take(s.interrupt());g.move("Bxe4");g.move("Bxe5");play("Bd5",{e5:"."});read({e5:"."});
  play("Bh8",{d5:"."});play("Bxh1");read({h8:"."});play("Bd4");read({h1:"."});play("Bg2");
  const view=read();
  assert.ok(view.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("A missing pawn may have captured before the queen moved in a four-ply blackout",()=>{
  const {s,read,play,g,sign}=interrupted("r1bqkbnr/pppp1ppp/Q1n5/4p3/2P5/8/PP1PPPPP/RNB1KBNR b KQkq - 1 3");
  take(s.interrupt());
  for(const move of ["bxa6","d3","Qg5"])g.move(move);
  play("g3",{a6:"."});read({a6:"."});play("a5");read({h2:"."});
  play("h4");read({c1:"."});read({c1:".",g5:"."});play("Qxc1#");
  const view=read();
  assert.ok(view.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("partial","0-1");
});

test("A bishop detour between rook moves can leave the opposite player on turn",()=>{
  const {s,read,play,g,sign}=interrupted("Bq1k2BR/p3p3/n2p1b2/2p5/8/1P1PP2b/P1P2KP1/1N1QB3 w - - 0 20");
  take(s.interrupt());
  for(const move of ["Rxh3","Ba1","Rf3"])g.move(move);
  play("Bh8");read();play("c3");play("Kc7");
  const drift={f3:".",g3:"R"};
  read(drift);play("b4",drift);play("Qb6",drift);read({...drift,f2:"."});
  play("Ke2");play("Bf6");const view=read();
  assert.ok(view.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("partial");
});

test("An unseen queen capture can hide an extra turn for both sliding pieces",()=>{
  const {s,read,play,g,sign}=interrupted("1n1Q1br1/r4k2/8/p1N3pp/P3P3/2PP2P1/2R2P1P/5K2 b - - 0 25");
  take(s.interrupt());
  for(const move of ["Be7","Qc8","Bd6","Qd7+"])g.move(move);
  read({d7:"."});read({d7:".",b8:"."});play("Nxd7");
  read({c5:"."});play("Na6");play("Rxa6",{f2:"."});play("f3",{d6:"."});
  play("Bxg3");play("h3");
  const drift={c3:".",d2:"P"};
  read(drift);for(const m of ["Rga8","Rb2","Bd6","Rb3"])play(m,drift);
  read({...drift,d7:"."});read({d7:"."});play("Nf6");read();
  assert.equal(s.view().game.confirmed,0);
  sign("partial");
});

test("An invisible first pawn push and an independent reply cannot manufacture a knight trip",()=>{
  const {g,s,read,play,sign}=interrupted();
  take(s.interrupt());g.move("a3");play("Nc6",{a3:".",a2:"P"});
  read({a3:".",a2:"P"});read({b1:"."});
  play("Nc3");play("Nh6");read();sign();
});

test("A lost complete shuttle can start one move before a recently observed repetition",()=>{
  const {s,read,play,sign}=interrupted("8/pp1r1kp1/2n1pb2/3r4/2R3P1/1P2BN2/P3RPK1/8 b - - 0 27");
  play("e5");play("Nd2");play("Bd8");play("Nf3");take(s.interrupt());
  read();read();sign("prefix");
  assert.ok(s.view().signature?.incomplete);
});

test("A hidden exchange by identical pawns cannot move past a later castle",()=>{
  const {s,g,read,play,sign}=interrupted("r1bq1rk1/pp3pb1/2n1p1p1/2pPN1Pp/3P1P1P/2N1P3/PP1Q4/R3KB1R b KQ - 0 14");
  play("exd5");play("Bg2");play("Be6");play("Rd1");take(s.interrupt());
  g.move("cxd4");g.move("exd4");play("Ne7");read();
  for(const m of ["O-O","Rc8","Qf2","Nf5","Rd2"])play(m);
  read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("A captured pawn lifted before a break cannot be assigned an extra push",()=>{
  const {s,g,read,play,sign}=interrupted("rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2");
  play("Nf3");play("e6");play("d4");play("cxd4");
  read({d4:"."});read({d4:".",f3:"."});take(s.interrupt());
  const slip={d4:".",d3:"N"};
  play("Nxd4",slip);assert.ok(read(slip).confirmed<=4);play("a6",slip);play("h3",slip);
  read({...slip,d8:"."});play("Qc7");play("Bd3");play("b5");read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("A lifted knight can return after five missed plies instead of an invented rook route",()=>{
  const {s,g,read,play,sign}=interrupted("8/1pk2p2/p2rb1p1/2n1p2p/2P1P2P/P2BP1P1/2P2R2/3RK3 w - - 5 31");
  play("Rf6");play("Nd7");play("Rf1");read({d7:"."});take(s.interrupt());
  for(const m of ["Nc5","Rd2","Rb6","Rdf2"])g.move(m);
  play("Nd7");read();play("Kd2");read({h5:"."});
  play("Kd8",{h5:"."});play("Rxf7",{h5:"."});read({h5:".",e6:"."});play("Bxf7");
  g.move("Rxf7");play("a5");read();
  const alternatives=s.view().game.lines;
  assert.ok(alternatives.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.ok(alternatives.every(l=>l.plies[3]!.step.from===l.plies[7]!.step.to&&
    l.plies[3]!.step.to===l.plies[7]!.step.from));
  sign("partial");
});

test("A pawn that has already advanced again is not an old repair during a new lift",()=>{
  const {g,s,read,play,sign}=interrupted("7k/2p1r1p1/1p1nNq1p/p2P1p2/P1P2Q2/1P2R1P1/5PK1/8 w - - 4 48");
  play("Qf3");play("Kg8");take(s.interrupt());
  const drift={b6:".",a6:"p"},held={e2:"."};
  for(const m of ["Qe2","g5","f3"])play(m,drift);
  read({...drift,f5:"."});play("f4");read({e3:"."});play("Re5");play("fxg3");read({f3:"."});
  play("f4");read(held);
  for(const m of ["Nf5","fxg5","hxg5","Re4"])play(m,held);
  read({...held,e7:"."});play("Rh7");play("Kg1");play("Qa1+");play("Qe1");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("A final king step under a live sensor dispute cannot produce an unlabelled short score",()=>{
  const {s,g,play,read,sign}=interrupted("8/p1rbk3/1npr2p1/N4p2/1P2p2p/1BR1P2P/P4PP1/2R3K1 b - - 4 29");
  play("Nd5");play("Bxd5");take(s.interrupt());g.move("Rxd5");
  for(const m of ["a4","Kd6","Nc4+","Ke6","Na5","Kd6","Nb3","Rb7","Nd4","Ke5"])play(m);
  read();read();
  sign("partial","0-1");
});

test("A second apparent landing during recovery is not a new confirmed move, even on duplicate packets",()=>{
  const {s,g,read,play,sign}=interrupted("rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2");
  const first={d4:".",e4:"P"},second={b7:".",a6:"p"},third={g3:".",g4:"P"};
  play("c4");read(first);play("e6",first);take(s.interrupt());g.move("Nf3");play("c5",first);
  read({...first,c4:"."});play("cxd5");read(second);
  for(const m of ["exd5","Nc3","Nf6"])play(m,second);
  read({...second,g2:"."});play("g3");read(third);
  for(const m of ["Nc6","Bg2","c4"]){
    play(m,third);
    const v=read(third);
    assert.deepEqual(v.lines[0]!.plies.slice(0,v.confirmed).map(p=>p.step.san),g.history().slice(0,v.confirmed));
  }
  read({...third,e1:"."});read({e1:"."});play("O-O");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("A pawn pushed too far on reconnect cannot change its earlier starting square",()=>{
  const {s,g,read,play,sign}=interrupted("1n4NR/5k2/8/3R4/6P1/1PP1P3/6P1/1K6 w - - 1 31");
  play("Rh3");play("Nd7");play("Ne7");take(s.interrupt());g.move("Kxe7");
  const drift={c4:".",c5:"P"};
  play("c4",drift);play("Nf6",drift);read({...drift,d5:"."});
  play("Rdh5");play("Nxg4",{b3:"."});play("Rc5",{b3:"."});play("Ne5");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("A missing knight may have moved before a visible pawn push or after it",()=>{
  const {s,g,read,play,sign}=interrupted("4k1nr/R4p1p/2p5/2B5/8/N2P4/1P2K2P/8 b k - 1 24");
  play("Kd8");play("b4");read({g8:"."});take(s.interrupt());
  g.move("Ne7");g.move("Bf2");play("h6",{e7:"."});read({a7:".",e7:"."});
  play("Rxe7");play("Kxe7",{f2:"."});play("Bh4+");play("Ke8");play("Be1");read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("partial");
});

test("A king can leave check while a displaced rook still masks the true file",()=>{
  const {s,g,read,play,sign}=interrupted("7r/1b1p4/1p2k3/2r4p/8/p2pP2P/P6R/4K1N1 b - - 1 35");
  play("Rb5");play("Rd2");take(s.interrupt());g.move("d6");
  const drift={c2:".",d1:"R"};
  for(const m of ["Rc2","Rb1+","Kf2","Rxg1"])play(m,drift);
  read({...drift,f2:"."});read({f2:"."});play("Kxg1");play("Be4");
  read({c2:"."});play("Rg2");play("Kd5");read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("A pawn repair after a missed pair and a reply cannot reverse the two black moves",()=>{
  const {s,g,read,play,sign}=interrupted();
  play("a4");take(s.interrupt());g.move("c6");g.move("d3");
  const drift={d3:".",e3:"P"};
  play("Nf6",drift);play("c4",drift);play("Qa5+",drift);
  read({...drift,b1:"."});play("Nd2");play("Qd8");read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("partial");
});

test("A reply landing one sensor away is not a later move during repair",()=>{
  const {s,g,read,play,sign}=interrupted("rnbqkbnr/ppp2ppp/4p3/3p4/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq - 0 3");
  play("Nd2");play("Nf6");take(s.interrupt());g.move("Ngf3");
  const drift={c5:".",d4:"p"};
  for(const m of ["c5","g3","g6","Bg2"])play(m,drift);
  read({...drift,f8:"."});read({f8:"."});play("Bg7");play("O-O");play("O-O");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("Both reported rook destinations are legal until the king lifts for a repair",()=>{
  const {s,g,read,play,sign}=interrupted("1b6/1p3r1k/2p5/3P2pp/8/4N3/5P2/1R3K2 b - - 0 41");
  play("cxd5",{e3:"."});play("Nxd5",{b8:"."});
  take(s.interrupt());g.move("Ba7");
  const drift={b2:".",a1:"R"};
  play("Rb2",drift);play("g4",drift);read({...drift,f1:"."});read({f1:"."});
  play("Kg2");play("Kg6");play("Ra2");play("Bd4",{a2:"."});play("Rd2");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("A d-pawn repair during an overlapping lift does not require hidden knight moves",()=>{
  const {s,g,read,play,sign}=interrupted();
  take(s.interrupt());g.move("d4");
  const drift={d4:".",d3:"P"};
  play("d5",drift);read(drift);play("Nf3",drift);read({...drift,e7:"."});read({e7:"."});
  play("e6");play("Bf4");play("Bd6");play("Bg3");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
});

test("A missing rook when a knight lands on its file need not have been captured",()=>{
  const {s,g,read,play,sign}=interrupted("8/3n4/6k1/R6p/5K1p/8/5P2/8 b - - 0 71");
  play("Nf6");play("Rg5+");play("Kh6");take(s.interrupt());
  const held={g1:"."};
  play("Rg1",held);assert.ok(play("Ng4",held).confirmed<=3);
  play("f3",held);read({...held,g4:"."});play("Nf2");play("Rf1");play("Nh3+");read();
  assert.ok(s.view().game.lines.some(l=>l.plies.every((p,i)=>p.step.san===g.history()[i])&&l.plies.length===g.history().length));
  sign("prefix");
});

test("An earlier king lift and a hidden rook capture leave two possible orders",()=>{
  const {s,g,read,play,sign}=interrupted("3b4/p4p2/5k1p/1R1P4/4n3/6PP/P4PK1/8 w - - 1 34");
  play("Rb4");play("Nc3");play("Rh4",{f6:"."});take(s.interrupt());
  g.move("Ke5");g.move("Rxh6");play("Nxa2",{h6:"."});
  play("Ra6");play("Bb6");read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("partial");
});

test("An unseen queen recapture can be followed by a move of that queen",()=>{
  const {s,g,read,play,sign}=interrupted("3r2k1/pp3ppp/8/2p1pq2/1nP5/1P2P3/PB2QPPP/3R2K1 b - - 0 20");
  play("Rxd1+");take(s.interrupt());g.move("Qxd1");play("Nd3",{d1:"."});
  play("Qd2",{e5:"."});
  for(const m of ["e4","h3","h5","Bc3","Kh7","Qe2","Kg6","Qd2"])play(m);
  read();
  assert.ok(s.view().game.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  sign("prefix");
});

test("An apparent first half of castling cannot suppress recovery of the opponent's castle",()=>{
  const {s,read,play,g,sign}=interrupted("r1b1kb1r/pp2pp1p/2n3p1/2q5/4QB2/2P5/PP3PPP/R3KBNR w KQkq - 0 10");
  play("Nf3");play("Bg7");play("Rd1");read({e8:"."});take(s.interrupt());
  g.move("O-O");assert.ok(play("Be3",{c5:"."}).confirmed<=3);
  play("Qf5",{e4:"."});play("Qh4",{f5:"."});play("Qg4");play("Qxg4");play("Bxg4");read();
  assert.deepEqual(s.view().game.lines[0]!.plies.map(p=>p.step.san),g.history());
  sign("prefix");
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

test("A king lifted again after castling can still be off the board on reconnect",()=>{
  const {s,g,read,play,sign}=interrupted("rnbqk2r/p2p3p/2p5/1p2P1p1/6P1/b1PPP1K1/1P2Q2P/RNB3N1 b kq - 1 14");
  take(s.interrupt());
  g.move("O-O");
  play("bxa3",{g8:"."});
  assert.equal(read({g8:"."}).confirmed,0);
  play("Kg7",{h2:"."});
  play("h3");
  play("Rf2");
  read();
  sign();
});

test("The lifted king may have escaped a second check during a long gap",()=>{
  const {s,g,read,play,sign}=interrupted("2k4r/ppp2pp1/2n1p3/7p/8/R1P5/3rKPNP/7R w - - 0 23");
  read({e2:"."});
  take(s.interrupt());
  for(const san of ["Kf3","Rxf2+","Ke3","Rxg2"])g.move(san);
  play("Rxa7");
  const open=read();
  assert.equal(open.confirmed,0);
  assert.ok(open.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  play("Rxh2");
  play("Raa1");
  read();
  sign();
});

// Compare every live confirmation and the final signed export
// to an independent chess.js game. Only the sensors see the faults.
function moving(fen:string){
  const {s,g,play,read,sign}=interrupted(fen);
  const alert=warning();
  function show(move="",patch:Readonly<Record<string,string>>={}){
    const view=move?play(move,patch):read(patch);
    const at=s.view().at;
    alert.sample(s.view(),at,at);
    assert.equal(alert.tick(at,at),"quiet");
    assert.deepEqual(view.lines[0]!.plies.slice(0,view.confirmed).map(p=>p.step.san),g.history().slice(0,view.confirmed));
    return view;
  }
  function finish(shared?:number){
    const v=show(),at=s.view().at;
    assert.equal(alert.tick(at+2100,at+2100),"quiet");
    const actual=g.history().join(" ");
    assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===actual));
    if(shared!==undefined)assert.equal(v.common,shared);
    sign(shared===undefined?"complete":"partial");
  }
  return Object.freeze({g,show,finish});
}

test("A frozen knight hides a capture while the attacking queen returns through d3",()=>{
  const {g,show,finish}=moving("1r3rk1/1p3ppb/pqn1p2p/2RpP3/1P1P4/P3nN2/3QBPPP/2R3K1 w - - 0 21");
  show("",{d2:"."});
  show("",{d2:".",c6:"."});
  g.move("Qxe3");
  show("Ne7",{e3:"n"});
  show("",{e3:"n",d3:"Q"});
  show("",{e3:".",d3:"Q"});
  show("Qc3");
  show("",{h7:".",g6:"b"});
  show("",{h7:".",f5:"b"});
  show("Be4");
  show("Ne1");
  finish();
});

test("A knight passing over b4 cannot rewrite Nc4 as Nd5",()=>{
  const {show,finish}=moving("3rkr2/1p1bb2R/pN6/2p2p2/5Pn1/BP1nP3/P2PB3/R4K2 b - - 2 26");
  show("",{e6:"b"});
  show("Be6",{b5:"N",c4:"N"});
  show("Nc4",{b5:"N"});
  show();
  show("",{b6:"p"});
  show("",{b6:"p",b5:"p"});
  show("b5",{b6:"p"});
  show("",{b4:"N"});
  show("",{c4:".",b4:"N"});
  show("Na5",{b4:"N"});
  show();
  show("b4");
  show("Nc6");
  finish();
});

test("A short pawn advance seen during both rook landings allows two pawn turns",()=>{
  const {g,show,finish}=moving("3r3k/p3rpp1/1p5p/1Np1P3/2P2P2/6P1/P5P1/1R5K b - - 0 38");
  show("",{d8:".",d2:"r",d1:"r"});
  show("Rd2");
  show("",{a3:"P"});
  show("a3",{d3:"r"});
  g.move("Rd3");
  show("a4");
  show("",{e3:"r",f3:"r",g3:"r"});
  show("Rxg3");
  show("Nd6");
  finish(0);
});

test("A repaired triple handover preserves two earlier bishop histories",()=>{
  const {show,finish}=moving("8/bp3r2/6k1/3N3p/6p1/8/R4PK1/8 b - - 3 45");
  show("",{b6:"b"});
  show("",{b6:"b",a7:"."});
  show("",{b6:"b",a7:".",c5:"b"});
  show("",{a7:".",c5:"b"});
  show("Bd4",{c5:"b"});
  show();
  show("",{b2:"R",c2:"R"});
  show("Rd2",{e2:"R"});
  show("",{c5:"b"});
  show("Bc5");
  show("Re2");
  show("Kf5");
  show("Kg3");
  show("Bd6+",{e7:"b"});
  show();
  show("Kh4");
  show("b5",{b6:"p"});
  show();
  show("",{d2:"R"});
  show("Rd2",{c2:"R"});
  show("",{e5:"b"});
  show("Be5",{e4:"N"});
  show("Ne3+");
  show("Ke4");
  show("Kxh5");
  show("g3");
  show("",{g3:"P"});
  show("fxg3");
  show("Kxe3");
  finish(0);
});

test("A rook can overshoot its victim while a knight is landing",()=>{
  const {show,finish}=moving("2r3k1/R5p1/7p/3N1p2/2pn4/7P/1r3PPK/2R5 b - - 19 37");
  show("",{d4:"."});
  show("Nc6",{c4:".",c2:"R"});
  show("",{c4:".",c5:"R",c1:"."});
  show("Rxc4");
  show("Nxa7");
  show("Ne7+");
  finish();
});

test("Returning through a check does not prove where the bishop first stopped",()=>{
  const {show,finish}=moving("r2qkbnr/pp1n1pp1/2p1p2p/7P/3P4/3Q1NN1/PPP2PP1/R1B1K2R w KQkq - 0 11");
  show("",{c1:".",d2:"B"});
  show("",{c1:".",e3:"B"});
  show("Bf4");
  show("",{f4:".",g5:"B"});
  show("",{f4:"."});
  show("",{f4:".",d8:".",c7:"q"});
  show("",{f4:".",d8:".",b6:"q"});
  show("Qa5+",{f4:"."});
  show("",{f4:".",e3:"B"});
  show("Bd2");
  show("",{d2:".",c1:"B"});
  show();
  show("Bb4");
  finish(0);
});

test("The overshoot of a captured bishop cannot extend the incoming queen slide",()=>{
  const {show,finish}=moving("r1bq1rk1/pp2ppbp/6p1/1N1n4/2Bp1B2/8/PPP2PPP/R2QR1K1 w - - 0 14");
  show("Bxd5");
  show("",{d5:".",e6:"B"});
  show("",{e6:"B"});
  show("",{d5:".",e6:"B"});
  show("",{d8:".",d5:".",d7:"q",e6:"B"});
  show("",{d8:".",d5:".",d6:"q",e6:"B"});
  show("",{d8:".",d5:".",d6:"q"});
  show("Qxd5");
  show("Nc7");
  finish();
});

test("A queen overshooting a pawn still on the board need not change an earlier move",()=>{
  const {show,finish}=moving("3rr1k1/2nq1p1p/ppn1P1pB/2pp1P2/6Q1/2P1N3/PP4PP/3R1RK1 b - - 0 23");
  show("Qe7");
  show("fxg6");
  show("fxg6");
  show("Rf7");
  show("",{e7:".",e5:"q"});
  show("",{e6:".",e7:"."});
  show("Qxe6");
  show("Rxc7");
  finish();
});

test("A queen changes direction while the other player moves the king out and back",()=>{
  const {show,finish}=moving("5n1Q/1p3k1p/p1p2p2/2P4p/1P1q3N/5PP1/6K1/8 b - - 0 42");
  show("",{d4:"."});
  show("Qb2+",{h3:"K"});
  show("Kh3");
  show("Qb1");
  show("",{h3:"."});
  show("Kg2",{d3:"q"});
  show("Qd3",{h3:"K",c2:"q"});
  show("",{h3:"K"});
  show("Kh3",{d3:"."});
  show("Qc2");
  show("Ng2");
  show("Qf5+");
  finish(2);
});

test("A late removal can still resolve a capture after two bishop overshoots",()=>{
  const {show,finish}=moving("r2br1k1/1b1p1ppp/p1q5/1p1NP3/5B2/6Q1/PPP2PPP/3R1RK1 w - - 10 20");
  show("Bg5");
  show("",{g5:".",h6:"B"});
  show("",{h6:"B"});
  show("",{h6:"B",g5:"."});
  show("",{g5:".",h6:"B",d8:".",e7:"b"});
  show("",{g5:".",h6:"B",d8:".",f6:"b"});
  show("",{g5:".",d8:".",f6:"b"});
  show("Bxg5");
  show("",{g5:".",h4:"b"});
  show();
  show("",{g5:"."});
  show("",{g5:".",g3:".",g4:"Q"});
  show("Qxg5");
  show("",{g5:".",g6:"Q"});
  show();
  show("Kh8");
  finish();
});

test("The kings cannot promote a missing bishop contact to a signed move",()=>{
  const {play,sign}=interrupted("rn1qkb1r/1pp2ppb/p3pn1p/3p4/3P1BPP/2N1PP2/PPP5/R2QKBNR w KQkq - 1 8");
  play("Bd3",{d3:".",e2:"B"});
  sign("partial");
});

test("A bishop landing seen only through an overlapping exchange still resolves the recapture",()=>{
  const {show,finish}=moving("rn1qkb1r/1pp2ppb/p3pn1p/3p4/3P1BPP/2N1PP2/PPP5/R2QKBNR w KQkq - 1 8");
  show("",{f1:"."});
  show("",{f1:".",e2:"B"});
  show("Bd3",{e2:"B"});
  show("",{d3:".",g6:"b"});
  show("",{d3:".",h7:".",f5:"b",e4:"b"});
  show("Bxd3",{e4:"b"});
  show();
  show("Qxd3",{d2:"Q"});
  show("c5",{c6:"p"});
  show();
  show("Nge2");
  finish();
});

test("A late pawn lift completes the exchange beyond the first clear bishop reading",()=>{
  const {show,finish}=moving("r1br2k1/pp1n1ppp/n2N4/3pp1P1/3P3P/4PN2/PP1K1P2/2R2B1R w - - 3 18");
  show("",{f1:".",e2:"B"});
  show("",{f1:".",e2:"B",a6:".",d3:"B"});
  show("",{f1:".",a6:".",d3:"B",b5:"B",c4:"B"});
  show("Bxa6",{b5:"B"});
  show("bxa6",{b7:"p"});
  show();
  show("Nxe5");
  show("Nxe5");
  show("dxe5");
  finish();
});

test("A queen passing through the centre can be taken at the far end of her slide",()=>{
  const {show,finish}=moving("1r4rk/pR4qp/2p5/2P2p2/4p2P/2Q1PpP1/P4P2/5B1K w - - 0 36");
  show("",{c3:".",d4:"Q"});
  show("",{c3:".",g7:".",f6:"Q",e5:"Q"});
  show("Qxg7+",{f6:"Q"});
  show("Rxg7",{g8:"r"});
  show();
  show("Rxb8+");
  show("Rg8");
  show("Rxg8+");
  show("Kxg8");
  finish();
});

test("A frozen overshoot can make an ordinary capture look like en passant",()=>{
  const {show,finish}=moving("rn1qkb1r/1b3ppp/p3pn2/1p6/P1pP4/4PN2/1P2BPPP/RNBQ1RK1 w kq - 2 10");
  show("",{b3:"P"});
  show("b3",{b4:"P"});
  show("",{b4:"P",b3:"p"});
  show("cxb3",{b4:"P",a2:"p"});
  show("",{b4:"P"});
  show();
  show("axb5");
  finish(0);
});

test("A pawn disappearing beyond its double advance can still be taken en passant",()=>{
  const {g,show,finish}=moving("r4rk1/pp2qp1p/2b1p1pQ/4P3/4R3/2PB4/P4PPP/R5K1 w - - 7 21");
  show("",{e4:".",f4:"R"});
  show("",{e4:".",g4:"R"});
  show("Rh4",{f7:".",f6:"p"});
  show("",{f7:"."});
  show("",{f7:".",f4:"p"});
  g.move("f5");
  show("exf6");
  show("Rxf6");
  finish(1);
});

test("A recapture on the frozen short push does not rule out a double push",()=>{
  const {g,show,finish}=moving("r1b1qrk1/pp1np1bp/2pp2p1/3P1p2/1PP5/1QB2NP1/P3PPBP/R4RK1 b - - 0 12");
  show("",{e7:".",e6:"p"});
  show("e5",{e6:"p"});
  show("",{e5:".",e6:"p",e4:"p"});
  show("",{e6:"p"});
  show("",{e5:".",e6:"p"});
  g.move("dxe6");
  show("",{e6:"p",e8:".",e7:"q"});
  show("",{e6:"p",e8:"."});
  show("Qxe6");
  show("Bxg7");
  finish(0);
});

test("A bishop can leave its first stop to recapture before the pawn registers",()=>{
  const {g,show,finish}=moving("r1bqkb1r/pp3ppp/2n2n2/2pp4/3P4/5NP1/PP2PPBP/RNBQ1RK1 b kq - 0 7");
  show("Be7");
  show("",{d4:"."});
  show("",{d4:".",e7:".",d6:"b"});
  show("",{d4:".",e7:".",d6:"b",c5:"."});
  g.move("dxc5");
  show("Bxc5",{d6:"b"});
  show();
  show("b3");
  finish(0);
});

test("A fresh short landing after a full overshoot still resolves a direct capture",()=>{
  const {show,finish}=moving("6k1/5pp1/p1pNp2p/P1rqP2P/5Q2/6P1/5P1K/8 b - - 4 38");
  show("f6");
  show("",{f5:"p",f6:"."});
  show();
  show("",{f6:"."});
  show("exf6");
  show("Qxh5+");
  finish();
});

test("A later capture on the same file cannot settle a missing en passant landing",()=>{
  const fen="rn1qkb1r/1b3ppp/p3pn2/1p6/P1pP4/4PN2/1P2BPPP/RNBQ1RK1 w kq - 2 10";
  const alternative=new Chess(fen);
  alternative.move("b4");
  assert.ok(alternative.move("cxb3").isEnPassant());
  for(const held of [false,true]){
    const {g,show,finish}=moving(fen);
    show("b3");
    if(held)show();
    show("",{b3:"."});
    const captured=show("cxb3");
    assert.equal(g.fen(),alternative.fen());
    assert.equal(captured.lines.length,held?1:2);
    show("",{b5:"."});
    show("axb5");
    const end=show("Be7");
    assert.deepEqual(end.lines.map(l=>l.plies.map(p=>p.step.san).join(" ")).sort(),
      held?["b3 cxb3 axb5 Be7"]:["b3 cxb3 axb5 Be7","b4 cxb3 axb5 Be7"]);
    finish(held?undefined:0);
  }
});

test("A late scan of a rook checking and returning while the king moves",()=>{
  const {show,finish}=moving("4b1kb/2n4p/2pp1npB/6N1/2PP4/1q3NPP/r2Q1P1K/4RB2 w - - 0 27");
  show("Qf4");
  show("",{f2:"."});
  show("",{f2:".",a2:".",b2:"r",c2:"r"});
  show("",{f2:".",a2:".",c2:"r",d2:"r"});
  show("Rxf2+",{d2:"r",e2:"r"});
  show("",{d2:"r"});
  show("Kg1",{d2:"r",h2:"K"});
  show("",{d2:"r"});
  show("",{d2:"r",e2:"r"});
  show("",{c2:"r",d2:"r",f2:"."});
  show("",{b2:"r",c2:"r",f2:"."});
  show("Ra2");
  show("Qxd6");
  finish();
});

test("Both queens can disappear from a disputed crossing before the recapture arrives",()=>{
  const {show,finish}=moving("2r2rk1/pb1n1ppp/1p2p3/8/P2P1q2/2PB1N1P/4QPP1/R3R1K1 w - - 0 17");
  show("Qe3");
  show("",{e3:".",e4:"Q"});
  show("",{e4:"Q"});
  show("",{e3:"."});
  show("Qxe3",{f4:"q"});
  show("",{e3:"."});
  show("",{e3:".",e2:"R"});
  show("",{e3:".",e1:"."});
  show("Rxe3",{e4:"R"});
  show();
  show("Nf6");
  finish();
});

test("A clearing scan preserves exd4 and e5 through three more captures",()=>{
  const {show,finish}=moving("r2q1rk1/pb1n1ppp/2pb1n2/1p2p1B1/3PP3/2NB1N2/PPQ2PPP/R4RK1 b - - 1 12");
  show("",{e5:"."});
  show("exd4",{e5:"P"});
  show("e5");
  show("",{e5:"."});
  show("Nxe5");
  show("Nxe5",{f3:"N"});
  show();
  show("Bxe5");
  show("f4");
  finish();
});

test("A displaced pawn held through a rook transfer still belongs to its home square",()=>{
  const {show,finish}=moving("4rbn1/8/nkpp2p1/1p3P2/3K4/7N/P1P5/R4R2 w - - 0 25");
  const bumped={d6:".",d5:"p"};
  show("fxg6");
  show("",bumped);
  show("Re7",bumped);
  show("c4",bumped);
  show("Re2",bumped);
  show("cxb5",bumped);
  show("",{...bumped,e2:"."});
  show("Rxa2");
  show("Kc3");
  finish();
});

test("A rook crosses d8 as the replying knight starts to slide",()=>{
  const {show,finish}=moving("2r1B3/4Pp2/p4Pkp/3N4/2p5/P6P/2P5/6K1 b - - 0 40");
  show("",{d8:"r",e8:"."});
  show("Rxe8",{d8:"r",c6:"N"});
  show("Nc7",{c6:"N"});
  show();
  show("",{f6:"."});
  show("Kxf6");
  show("Nxe8+");
  show("Kxe7");
  show("Nc7");
  finish();
});

test("A pawn slides past f4 while the queen capture is still clearing",()=>{
  const {show,finish}=moving("2rqnrk1/1p1Bbp1p/3p2p1/p2Pp3/2P5/3QB3/PP1N1PPP/R4RK1 b - - 0 16");
  show("",{d7:"."});
  show("Qxd7",{d8:"q"});
  show("",{f2:".",f5:"P"});
  show("f4");
  show("exf4");
  show("Bxf4");
  finish();
});

test("A queen crosses an empty d3 with the captured pawn already off the board",()=>{
  const {show,g,finish}=moving("rnbqkbnr/pppp1ppp/8/8/3pP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3");
  show("",{d1:".",d2:"Q"});
  show("",{d1:".",d2:"Q",d4:"."});
  show("",{d1:".",d3:"Q",d4:"."});
  show("",{d1:".",d4:"."});
  g.move("Qxd4");
  show("Nc6");
  show("Qe3");
  show("Nf6");
  finish(0);
});

test("The first tag of a triple exchange may outlast the last attacker's lift",()=>{
  const {show,finish}=moving("q3bb2/2B2k1p/PrN1ppp1/1P1p4/3P4/1P5P/4QPPK/2R5 b - - 2 36");
  show("Rxc6",{b6:"r"});
  show("bxc6",{b6:"r"});
  show("",{b6:"r",c6:".",d7:"b"});
  show("",{b6:"r",c6:".",d7:"b",e8:"."});
  show("",{c6:".",d7:"b",e8:"."});
  show("Bxc6");
  show("Bg3");
  finish();
});

test("A triple exchange preserves the move counters of both histories after a possible takeback",()=>{
  const {show,g,finish}=moving("q3bb2/2B3kp/PrN1ppp1/1P1p4/3P4/1P5P/4QPP1/2R4K b - - 2 36");
  show("Rb7");show("Bg3");g.move("Rb6");show("Bc7");
  show("Kf7");show("Kh2");
  show("Rxc6",{b6:"r"});
  show("bxc6",{b6:"r"});
  show("",{b6:"r",c6:".",d7:"b"});
  show("",{b6:"r",c6:".",d7:"b",e8:"."});
  show("",{c6:".",d7:"b",e8:"."});
  show("Bxc6");
  const landing=show("Bg3");
  assert.deepEqual(landing.lines.map(l=>l.plies.at(-1)!.step.after.number).sort(),[39,41]);
  for(const l of landing.lines)for(let i=1;i<l.plies.length;i++)
    assert.equal(l.plies[i]!.step.before.fen,l.plies[i-1]!.step.after.fen);
  finish(0);
});

test("Both histories accept a king landing that only became legal when a rook finished sliding",()=>{
  const {show,g,finish}=moving("7R/8/5k2/5p1p/8/4P1P1/r7/5K2 b - - 0 87");
  show("Ra3");show("Rh7");g.move("Ra2");show("Rh8");
  for(const square of ["c2","d2","g2"])show("",{a2:".",[square]:"r"});
  g.move("Rh2");
  const reply=show("Kg1");
  assert.equal(reply.stage,"ready");
  assert.deepEqual(reply.lines.map(l=>l.plies.map(p=>p.step.san)),[g.history(),["Rh2","Kg1"]]);
  show("Re2");show("Rxh5");
  finish(0);
});

test("A reply three files into a slide can look like an extra rook move in both histories",()=>{
  const {show,g,finish}=moving("7R/8/5k2/5p1p/8/4P1P1/r7/5K2 b - - 0 87");
  show("Ra3");show("Rh7");g.move("Ra2");show("Rh8");
  for(const square of ["c2","d2","e2"])show("",{a2:".",[square]:"r"});
  g.move("Rh2");
  const reply=show("Kg1");
  assert.equal(reply.lines.length,4);
  assert.equal(reply.lines.filter(l=>l.plies.at(-1)?.step.san==="Kg1").length,2);
  show("Re2");
  const settled=show("Rxh5");
  assert.deepEqual(settled.lines.map(l=>l.plies.map(p=>p.step.san)),[g.history(),["Rh2","Kg1","Re2","Rxh5"]]);
  finish(0);
});

test("A delayed queen crossing leaves room for the capturing rook to overshoot and return",()=>{
  const {show,finish}=moving("4Qbk1/3R1ppp/p3n3/3pp3/8/4P2P/2P2PPK/3q4 b - - 3 38");
  for(const square of ["e2","f3","g4"])show("",{d1:".",e2:"q",[square]:"q"});
  show("Qh5",{e2:"q"});
  show("",{e2:"q",d5:"."});
  show("",{e2:"q",d5:".",d7:".",d6:"R"});
  show("Rxd5",{e2:"q"});show();
  show("",{d5:".",d4:"R"});show();
  show("",{h5:".",g5:"q"});
  show("Qf5");show("f4");show("Nc7");
  finish();
});

test("A rook passing the capture square during a delayed recapture does not start a takeback",()=>{
  const {show,finish}=moving("2R1rbk1/5q2/1p1p2pp/pR1P1p2/PP2p3/2Pn2NP/5PP1/3Q1NK1 b - - 0 27");
  show("",{e8:".",d8:"r"});show("",{e8:"."});show("",{e8:".",b6:"."});
  show("Rxc8",{b6:"R",b5:".",c8:"R"});
  show("Rxb6");
  show("",{b6:".",b7:"R"});show();
  show("",{b4:"."});
  show("axb4");show("cxb4");show("Qxd5");
  finish();
});

test("Two sliding rooks exchange on a frozen tag before the knight registers",()=>{
  const {show,g,finish}=moving("5rk1/2r2pbp/pn1q2p1/3p4/3N1PP1/1P6/P2Q1PBP/2R1R1K1 b - - 5 28");
  for(const square of ["c6","c5","c4","c3","c2"])show("",{c7:".",[square]:"r"});
  show("",{c7:"."});
  show("",{c7:".",e1:".",d1:"R"});
  show("Rxc1",{c1:"R",e1:"."});
  g.move("Rxc1");
  show("Nd7");show("g5");show("Nc5");
  finish(0);
});

test("A rook can return to a frozen crossing after the other player moves",()=>{
  const {show,g,finish}=moving("r3r1k1/pp1n1p1p/q1p2np1/3pNp2/2PP1B2/bP2P3/P1Q1NPPP/R4RK1 b - - 2 14");
  show("",{a8:".",b8:"r"});
  show("",{a8:".",b8:"r",c8:"r"});
  show("Rad8",{c8:"r"});show("",{f4:"B",g5:"B",c8:"r"});
  g.move("Bg5");show("Rc8");
  show("",{d7:"."});show("",{d7:".",d6:"N",e5:"."});
  show("Nxd7",{d6:"N"});show();show("Nxd7");show("Nf4");show("Kg7");
  finish(0);
});

test("If the overshoot is a separate move instead, an immediate reply can still confirm it",()=>{
  const {show,finish}=moving("4Qbk1/3R1ppp/p3n3/3pp3/8/4P2P/2P2PPK/3q4 b - - 3 38");
  show("Qe2");
  for(const square of ["f3","g4","h5"])show("",{[square]:"q"});
  show("",{h5:"q",d5:"."});
  show("",{h5:"q",d5:".",d7:".",d6:"R"});
  show("Rxd5",{h5:"q"});show("Qh5");
  assert.equal(show("Rd4").stage,"moving");
  show("Qf5");show("f4");show("Nc7");
  finish();
});

test("A rook travelling past a frozen square cannot move a pawn on an earlier turn",()=>{
  const {show,finish}=moving("8/2p2bk1/1p1q1p2/3p2pp/1P1P1p1n/r1PB1P1P/3NRNP1/1Q4K1 b - - 4 32");
  show("c6");
  show("Qb2");
  show("",{a4:"r"});
  show("",{a3:".",a4:"r"});
  show("",{a3:".",a4:"r",a5:"r",a6:"r"});
  show("Ra7",{a4:"r",a8:"r"});
  show("",{a4:"r"});
  show("Re1",{a4:"r"});
  show("",{a4:"r",c5:"p"});
  show("c5",{a4:"r"});
  const cleared=show();
  assert.deepEqual(cleared.lines[0]?.plies.map(p=>p.step.san),["c6","Qb2","Ra7","Re1","c5"]);
  assert.equal(cleared.lines.length,2);
  show("bxc5");
  show("bxc5");
  finish(0);
});

test("The first square of a double push leaves a stale tag through the reply and a knight crossing",()=>{
  const {show,finish}=moving("rnb1kbnr/p1ppqppp/1p6/4N3/4P3/8/PPPP1PPP/RNBQKB1R w KQkq - 1 4");
  show("",{d2:".",d3:"P"});
  show("d4",{d3:"P"});
  show("",{d3:"P",d4:".",d5:"P"});
  show("",{d3:"P",d5:"P"});
  show("",{d3:"P"});
  show("",{d3:"P",f6:"p"});
  show("f6",{d3:"P"});
  show("",{d3:"P",f4:"N"});
  show("",{f4:"N"});
  show("",{f4:"N",e5:"."});
  show("Nf3");
  show("",{e4:".",e6:"q"});
  show("",{e7:".",e4:".",e6:"q",e5:"q"});
  show("",{e7:".",e4:".",e5:"q"});
  show("Qxe4+");
  show("Qe2");
  finish();
});

test("An early reply and a crossing on the third knight trip cannot replace a witnessed first jump",()=>{
  const {show,finish}=moving("r5k1/2p1n1pp/P4p2/2p1p3/2r5/5KPP/5P2/RR2B3 b - - 0 26");
  show("Nc6",{d6:"n"});
  show("",{b1:".",b3:"R",b4:"R"});
  show("",{b1:"."});
  show("Rb7",{b6:"R"});
  show();
  show("",{c6:".",b5:"n"});
  show("Nb4",{b5:"n"});
  show("a7",{a6:"P"});
  const passing=show("",{b4:".",c3:"n"});
  assert.equal(passing.stage,"moving");
  assert.equal(passing.lines[0]?.plies[0]?.step.san,"Nc6");
  show("Nc2");
  show("",{b8:"R"});
  show("Rb8+");
  show("Kf7");
  finish();
});

test("An ambiguous pawn capture keeps the later bishop move through a rook lift",()=>{
  const {show,finish}=moving("1r1q1rk1/1b2npbp/4p1p1/p2nP3/1p1P4/3BB1NP/PP1QN1P1/3R1RK1 w - - 1 20");
  show("",{e3:".",f4:"B"});
  show("",{e3:"."});
  show("Bg5");
  show("",{g5:".",h6:"B"});
  show();
  show("",{f7:"."});
  show("f6");
  show("",{f6:"."});
  assert.equal(show("exf6").lines.length,2);
  show("",{f6:"."});
  show("Bxf6");
  show("Bh6",{f8:"."});
  const answer=show("Rf7");
  assert.equal(answer.stage,"ready");
  assert.equal(answer.lines.length,2);
  assert.ok(answer.lines.every(l=>l.plies.at(-2)?.step.san==="Bh6"));
  show("Qc2");
  finish(1);
});

test("A rook passing a second square during a recapture supersedes the first crossing",()=>{
  const {g,show,finish}=moving("7r/1b1kbp2/p2ppp2/q1r4p/Pp1NP3/1P1P3Q/2RBKPPP/2R5 w - - 3 21");
  show("",{c2:"."});
  show("",{c2:".",c3:"R"});
  show("",{c2:"."});
  show("Rc4");
  show();
  show("",{c4:"."});
  show("",{c4:".",c5:"."});
  g.move("Rxc4");
  show("",{c1:".",c4:"."});
  show("",{c1:".",c4:".",c2:"R"});
  show("",{c1:".",c4:"."});
  show("",{c1:".",c4:".",c3:"R"});
  show("",{c1:".",c4:"."});
  show("Rxc4");
  show("",{d6:"."});
  show("d5");
  show("",{c4:"."});
  show("Rc1");
  finish();
});
