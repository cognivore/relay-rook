import {test} from "node:test";
import assert from "node:assert/strict";
import {differences,initial,position,squares,type Placement} from "../src/board.mts";
import {lesson} from "../src/examples.mts";
import {scans,transmit,type Injection,type Scans} from "../src/faults.mts";
import {laboratory} from "../src/lab.mts";
import {replay} from "../src/session.mts";
import {parseTrace,settings,type Sample} from "../src/trace.mts";
import {simulate} from "../web/simulator.mts";
import {shift,take,trial} from "./trial.mts";

const start=take(position(initial));
function source(...boards:readonly Placement[]):Scans{
  return Object.freeze(boards.map((board,index)=>Object.freeze({at:index*50,index,board,visible:true})));
}
function deliver(frames:Scans,mode:"burst"|"freeze",seed:number){
  const rows:Injection[]=[];
  transmit(frames,mode,seed,3000,Object.freeze({send:(row:Injection)=>rows.push(row)}));
  return Object.freeze(rows);
}

test("Queued notifications reach the actual Pro receiver in acquisition order at the same clock tick",()=>{
  const demo=lesson("bishop");
  const samples=demo.trace.events.filter((e):e is Sample=>e.kind==="sample");
  const frames=scans(samples,0,0,0);
  const rows=deliver(frames,"burst",1);
  assert.deepEqual(rows,deliver(frames,"burst",1));
  const packets=rows.filter(e=>e.action==="data");
  assert.deepEqual(packets.map(e=>[e.index,e.board,e.sampledAt]),frames.map(e=>[e.index,e.board,e.at]));
  assert.ok(packets.some((e,i)=>i>0&&e.at===packets[i-1]!.at));
  assert.ok(packets.every(e=>e.at>=e.sampledAt!&&e.at-e.sampledAt!<=700&&Object.isFrozen(e)));
  const run=simulate("bishop",0,0,0,3000,"burst",1);
  assert.equal(run.match,true);
  assert.equal(run.reports,samples.length);
  assert.equal(run.cuts+run.dropped+run.rejected,0);
  assert.equal(take(replay(take(parseTrace(run.trace)))).pgn(),run.confirmedPgn);
});

test("A frozen square refreshes from the most recent board, including after the last change",()=>{
  const first=shift(start.board,{e2:".",e4:"P"}),next=shift(first,{g8:".",f6:"n"});
  const frames=source(start.board,first,next);
  const rows=deliver(frames,"freeze",1);
  assert.equal(rows[1]!.physical,first);
  assert.equal(rows[2]!.physical,next);
  assert.equal(differences(first,rows[1]!.board).length,1);
  assert.deepEqual(differences(first,rows[1]!.board),differences(next,rows[2]!.board));
  const fresh=rows.at(-1)!;
  assert.equal(fresh.board,next);
  assert.equal(fresh.sampledAt,fresh.at);
  assert.ok(fresh.at>frames.at(-1)!.at);
  assert.equal(frames[1]!.board,first);
  const coincident=Object.freeze([...frames,Object.freeze({...frames[2]!,at:fresh.at})]);
  const exact=deliver(coincident,"freeze",1);
  assert.equal(exact.filter(x=>x.at===fresh.at).length,1);
  assert.equal(exact.at(-1)?.board,next);
  assert.match(exact.at(-1)!.why,/refreshed/);
});

test("Lag before a king gesture contributes no time to signing, including when the board falls quiet",()=>{
  const kings=shift(start.board,{e1:".",e8:".",d5:"K",e4:"k"});
  for(const mode of ["burst","freeze"] as const)for(const seed of [0,1,9,18]){
    const desk=laboratory(settings(start));
    const rows=deliver(source(start.board,kings),mode,seed);
    const fresh=rows.at(-1)!;
    for(const row of rows){
      const {status,outcome}=desk.inject(row);
      assert.equal(outcome,"accepted");
      assert.equal(status.signal?.since??null,row===fresh?fresh.at:null);
    }
    const advance=(ms:number)=>desk.inject(Object.freeze({...fresh,at:fresh.at+ms,action:"tick"})).status;
    assert.equal(advance(2999).decision,null);
    const signed=advance(3000);
    assert.equal(signed.decision?.result,"1-0");
    assert.equal(signed.signature?.heldMs,3000);
    assert.equal(take(replay(take(parseTrace(desk.trace())))).pgn(),desk.session().pgn());
  }
});

test("An intermediate king lift in a burst still cancels a gesture, even if the kings end where they started",()=>{
  const kings=shift(start.board,{e1:".",e8:".",d5:"K",e4:"k"});
  const reports=deliver(source(start.board,kings,shift(kings,{d5:"."}),kings),"burst",1);
  const desk=laboratory(settings(start));
  const readings=reports.filter(x=>x.action==="data");
  assert.equal(readings[1]!.at,readings[3]!.at);
  assert.deepEqual(reports.map(x=>desk.inject(x).status.signal?.result??null),[null,null,"1-0",null,"1-0"]);
  const run=simulate("gesture",0,0,0,3000,"burst",1);
  assert.equal(run.records.at(-1)?.result,"1/2-1/2");
  assert.ok(run.records.every(x=>x.result!=="1-0"));
  assert.equal(simulate("gesture",0,0,0,null,"burst",1).records.at(-1)?.result,null);
});

test("A late b8 release repairs the earlier bishop square without rewriting the wire observations",()=>{
  const run=simulate("bishop",50,75,0,3000,"freeze",1);
  const trace=take(parseTrace(run.trace));
  const samples=trace.events.filter((e):e is Sample=>e.kind==="sample");
  assert.ok(samples.some(e=>e.board[squares.indexOf("d3")]==="B"));
  assert.ok(samples.some(e=>e.board[squares.indexOf("b8")]==="n"&&e.board[squares.indexOf("c6")]==="n"));
  const last=run.records.at(-1)!;
  assert.equal(last.moves,"1. e4 e5 2. Bc4 Nc6 3. Bxf7+ Kxf7");
  assert.equal(last.confirmed,6);
  assert.equal(take(replay(trace)).pgn(),run.confirmedPgn);
  assert.doesNotMatch(run.confirmedPgn,/Bd3/);
});

test("The knight returning during a takeback can clear its old square after the replacement line begins",()=>{
  const run=simulate("undo",0,0,0,3000,"freeze",1);
  assert.equal(run.records.at(-1)!.moves,"1. e4 c5 2. Nc3");
  assert.equal(run.match,true);
  assert.equal(take(replay(take(parseTrace(run.trace)))).pgn(),run.confirmedPgn);
});

test("Retiming a pawn and knight keeps legal split advances and does not manufacture a unique move order",()=>{
  for(const run of [
    simulate("turn",25,10,50,3000,"freeze",1),
    simulate("turn",50,75,0,3000,"freeze",77331),
    simulate("turn",25,10,50,3000,"sweep",10),
    simulate("turn",40,160,15,3000,"sweep",5),
  ]){
    const last=run.records.at(-1)!;
    assert.ok(last.options.includes("1. a3 a6 2. a4 Nc6 3. Nf3"));
    if(last.options.some(line=>line.startsWith("1. a4")))assert.equal(last.confirmed,0);
  }
  for(const seed of [3,77331]){
    const run=simulate("unknown",50,75,0,3000,"sweep",seed);
    assert.equal(run.fits,true);
    assert.equal(run.records.at(-1)?.confirmed,0);
    assert.equal(run.partial,true);
  }
});

test("A delayed sensor cannot justify inventing an invisible round trip before signing",()=>{
  const run=simulate("ruling",250,150,100,3000,"freeze",1);
  assert.equal(run.records.at(-1)?.result,"0-1");
  assert.equal(run.records.at(-1)?.confirmed,0);
  assert.equal(run.partial,true);
  assert.doesNotMatch(run.confirmedPgn,/\b(?:a4|a5|Rb8|Nh6)\b/);
});

test("A rook reaching the victim after two crossings settles the capture before the recapture",()=>{
  const {read,verify}=trial("5rk1/8/5p2/8/8/5R2/8/5RK1 w - - 0 1");
  read("",{f3:".",f4:"R"});
  read("",{f3:".",f5:"R",f6:"."});
  read("",{f3:".",f6:"."});
  read("Rxf6");
  read("",{f8:".",f7:"r",f6:"."});
  read("Rxf6");
  read("",{f6:".",f1:".",f2:"R"});
  read("",{f6:".",f1:".",f2:"R",f3:"R"});
  for(const via of ["f3","f4","f5"])read("",{f6:".",f1:".",[via]:"R"});
  read("Rxf6");
  verify();
});

test("The hidden double advance can refresh on the same scan as a knight lift",()=>{
  const {read,verify}=trial("rnbqk2r/ppp1ppbp/6p1/3p4/2PPnB2/2N2N2/PP2PPPP/R2QKB1R b KQkq - 5 6");
  read("",{c7:".",c6:"p"});
  read("c5",{c5:"."});
  read("",{c5:".",d5:"."});
  read("cxd5",{c5:"."});
  read("",{c5:".",c3:"."});
  read("",{e4:".",c3:"."});
  read("Nxc3");
  read("bxc3");
  verify();
});

function settledTrial(fen:string){
  const game=trial(fen);
  function verify(){
    const {at,board}=game.s.view();
    assert.ok(board);
    take(game.s.observe(board,at+1100));
    game.verify();
  }
  return Object.freeze({read:game.read,verify});
}

test("An overshot capture can register only when the victim changes directly to the recapturing queen",()=>{
  const {read,verify}=settledTrial("3r1rk1/1pp2pp1/2q1b2p/4R3/p7/P1BP3P/1PP2PP1/R2Q2K1 b - - 2 18");
  read("Rd5");
  read("Qe2");
  read("",{d5:"."});
  read("",{d5:".",f5:"r"});
  read("Rxe5",{e5:"R"});
  for(const via of ["e3","e4"])read("",{e2:".",e5:"R",[via]:"Q"});
  read("",{e2:".",e5:"R"});
  read("Qxe5");
  read("f6");
  verify();
});

test("An identical rook can recapture on a square that never changes its tag",()=>{
  const {read,verify}=settledTrial("r5k1/6pp/q3p3/n2pNp2/PQ1PnP2/4P3/1P2b1PP/2R2RK1 b - - 0 23");
  read("Bxf1",{f1:"R"});
  for(const via of ["d1","e1"])read("",{c1:".",f1:"R",[via]:"R"});
  read("Rxf1");
  read("Qe2");
  verify();
});

test("The first lift of a recaptured rook can arrive during the second rook's last slide",()=>{
  const {read,verify}=settledTrial("3r2k1/1pp2pp1/2n1n2p/p3pN2/P3P1PP/2P2N2/1P3PK1/R2rR3 b - - 2 27");
  for(const via of ["c1","b1"])read("",{d1:".",[via]:"r"});
  read("Rxa1",{a1:"R"});
  for(const via of ["d1","c1","b1"])read("",{e1:".",a1:"R",[via]:"R"});
  read("",{a1:".",b1:"R",e1:"."});
  read("Rxa1");
  read("Rd3");
  verify();
});

test("A victim disappearing after the next capture distinguishes the knight's two routes",()=>{
  const {read,verify}=settledTrial("r1b1r1k1/1pq2p1p/2p2np1/p1n1p3/P1P1P3/2PNB1PP/2QR1PB1/3R2K1 b - - 0 21");
  read("Ncxe4",{e4:"P"});
  read("",{e4:"P",e5:"."});
  read("Nxe5",{e4:"P"});
  read("",{e4:"P",d2:"."});
  read("Nxd2",{e4:"P"});
  read();
  read("Bf4");
  verify();
});

test("A knight's unseen round trip during a repetition cannot turn into an automatic takeback",()=>{
  const {read,score,g}=trial("3qrrk1/pppb1npp/1b6/3PRp2/3P1P2/2NB1Q2/PP3BPP/4R1K1 w - - 15 19");
  for(const move of ["Bc4","Nd6","Bd3"])read(move);
  read("Nf7",{f7:"."});
  read("Bc4",{f7:"."});
  read("Nd6");
  read("Bd3");
  read("",{d3:".",e2:"B"});
  read();
  for(const move of ["Nf7","h3","a6"])read(move);
  const v=read();
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),g.history().slice(0,v.confirmed));
});

test("A check can send the king through a square whose report is frozen for the whole reply",()=>{
  const {read,g}=trial("8/1R4p1/4Pk1p/3K3P/8/2p5/1pr5/8 w - - 0 55");
  for(const via of ["c7","d7","e7"])read("",{b7:".",[via]:"R"});
  read("Rf7+");
  read("Kg5",{g5:"."});
  read("",{g5:".",g7:"."});
  read("Rxg7+",{g5:"."});
  const v=read("Kh4");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  if(v.lines.length>1)assert.equal(v.confirmed,0);
});

test("A knight can capture after its unseen landing without choosing between equal routes",()=>{
  const {read,g}=trial("7k/pprnq1bp/3pB2r/1P1PpQ2/N1n1Pp2/1R6/P4PP1/2B2RK1 b - - 4 27");
  read("Nf8",{f8:"."});
  read("Rc3",{f8:"."});
  read("",{f8:".",e6:"."});
  const v=read("Nxe6");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.ok(v.lines.length>1);
  assert.equal(v.confirmed,0);
});

test("A moving reply crossing the disputed rook's file does not prove it captured that rook",()=>{
  const {read,verify}=settledTrial("2rr2k1/1p3qp1/p1n1p1bp/4P3/Q3pP2/2N1B2P/PP4P1/2R2RK1 w - - 2 25");
  read("",{c1:".",d1:"R"});
  read("",{c1:".",e1:"R"});
  read("Rcd1",{d1:"."});
  for(const via of ["d7","d6","d5","d4"])read("",{d1:".",d8:".",[via]:"r"});
  read("Rd3",{d1:"."});
  read("",{d1:".",e4:"."});
  read("",{d1:".",e4:".",c3:"."});
  read("Nxe4",{d1:"."});
  read();
  read("Rxe3");
  verify();
});

test("A delayed lift by the surviving rook cannot erase a checked king's recapture",()=>{
  const {read,g,score}=trial("6k1/8/8/8/8/8/8/1K1R3R w - - 0 1");
  read("Rh8+");
  read("",{h8:"."});
  read("",{h8:".",g8:"."});
  read("Kxh8");
  // The next rook's crossing square reports before its source clears.
  read("",{e1:"R"});
  assert.deepEqual(score("live"),g.history());
  read("",{d1:".",e1:"R"});
  read("Rh1+");
  assert.deepEqual(score("live"),g.history());
});

test("A rook that disappears on the approach can be recaptured before its landing registers",()=>{
  const {read,verify}=trial("k7/6r1/8/6B1/8/5N2/8/4K3 b - - 0 1");
  read("",{g7:".",g6:"r"});
  read("",{g7:"."});
  read("Rxg5",{g5:"."});
  read("Nxg5");
  read("Ka7");
  verify();
});

test("A missed bishop capture can be followed by a long sliding recapture on the same square",()=>{
  const {read,verify}=trial("2r3k1/8/8/8/8/3B3R/2q5/6K1 w - - 0 1");
  read("Bxc2",{c2:"q"});
  read("",{c2:"q",c8:".",c7:"r"});
  read("",{c2:"q",c8:".",c6:"r"});
  for(const file of ["c6","c5","c4","c3"])read("",{c2:".",c8:".",[file]:"r"});
  read("Rxc2");
  verify();
});

test("A delayed king release can arrive while the queen crosses toward a capture",()=>{
  const {read,verify}=trial("k4q2/5p2/3B4/8/8/8/8/3R2K1 w - - 0 1");
  read("Kf1",{g1:"K"});
  read("",{g1:"K",d6:"."});
  read("",{g1:"K",d6:".",f8:".",e7:"q"});
  read("",{d6:".",f8:".",e7:"q"});
  read("Qxd6");
  read("Rxd6");
  verify();
});

test("A bishop overshoot and its immediate capture do not need a second move by each player",()=>{
  const {read,verify}=trial("k4b2/8/8/8/5B2/8/8/6K1 b - - 0 1");
  for(const via of ["e7","d6","c5"])read("",{f8:".",[via]:"b"});
  read("Bd6",{d6:"."});
  read("",{d6:".",f4:".",e5:"B"});
  read("",{d6:".",f4:"."});
  read("Bxd6");
  verify();
});

test("A queen can leave a frozen square on its next move before that square ever registers",()=>{
  const {read,g}=trial("6k1/8/8/8/4Q3/4q3/8/7K b - - 0 1");
  for(const via of ["d4","c5"])read("",{e3:".",[via]:"q"});
  read("Qb6",{b6:"."});
  read("Qd4",{b6:"."});
  read("",{b6:".",c6:"q"});
  const v=read("Qd6");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  if(v.lines.length>1)assert.equal(v.confirmed,0);
});

test("A duplicate stale crossing can be the actual square of a later return",()=>{
  const {read,g}=trial("7k/8/8/4q3/6Q1/8/8/7K w - - 0 1");
  for(const via of ["f5","e6"])read("",{g4:".",[via]:"Q"});
  read("Qd7",{e6:"Q"});
  read("",{e6:"Q",e5:".",d6:"q"});
  read("Qc7",{e6:"Q"});
  const v=read("Qe6");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  if(v.lines.length>1)assert.equal(v.confirmed,0);
});

test("A bishop can capture and come back through the same crossing while the target still reports empty",()=>{
  const {read,verify}=settledTrial("rn1q1rk1/pbp1ppbp/1p4p1/3P4/3P4/5NP1/PP2PPBP/R1BQR1K1 b - - 0 11");
  read("",{d5:"."});
  read("",{d5:".",b7:".",c6:"b"});
  read("Bxd5",{d5:"."});
  for(const via of ["e3","e4","e5"])read("",{d5:".",e2:".",[via]:"P"});
  read("e4",{d5:"."});
  read("",{d5:".",c6:"b"});
  read("Bb7");
  read("Bf4");
  verify();
});

test("A rook exchange can stay invisible until the third rook arrives",()=>{
  const {read,verify}=settledTrial("7r/1b2k1p1/p1p1p2p/1pP1p3/3q4/1B1r4/PP2QPPP/R3R1K1 w - - 0 27");
  for(const via of ["b1","c1"])read("",{a1:".",[via]:"R"});
  read("Rad1",{d1:"."});
  read("",{d1:".",d3:".",d2:"r"});
  read("Rxd1",{d1:"."});
  read("Rxd1");
  read("Qxc5");
  verify();
});

test("Three visible rook captures must not shift to an intermediate square on the same file",()=>{
  const {read,verify}=settledTrial("rr6/2p1k3/2b2pp1/2P1p2p/4P2P/2P2P2/R5B1/R1K5 w - - 2 29");
  for(const via of ["a3","a4","a5","a6"])read("",{a2:".",[via]:"R"});
  read("Ra7");
  read("",{a7:"."});
  read("Rxa7");
  read("",{a7:".",a6:"r"});
  read();
  read("",{a7:"."});
  for(const via of ["a2","a3","a4","a5","a6"])read("",{a1:".",a7:".",[via]:"R"});
  read("Rxa7");
  verify();
});

test("The crossing still shows the queen when its real destination is being cleared for a capture",()=>{
  const {read,verify}=settledTrial("3r2k1/5pp1/4p1p1/q7/P7/7P/1Q4P1/R6K w - - 1 44");
  for(const via of ["b3","b4"])read("",{b2:".",[via]:"Q"});
  read("Qb5",{b4:"Q"});
  read("",{b4:"Q",b5:"."});
  read("",{b5:"."});
  read("Qxb5");
  read("",{b5:".",c5:"q"});
  read();
  read("",{b5:"."});
  read("axb5");
  verify();
});

test("Two pawn pushes and the lift of a knight finish before the first pawn registers",()=>{
  const {read,g,score}=trial("rnbqk2r/ppp1ppbp/5np1/3p4/3P1B2/2N1P3/PPP2PPP/R2QKBNR w KQkq - 5 7");
  read("",{h2:".",h3:"P"});
  read("h4",{h4:"."});
  read("",{h4:".",h7:".",h6:"p"});
  read("h5",{h4:"."});
  read("",{h4:".",g1:"."});
  read("",{g1:"."});
  const v=read("Nf3");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),g.history().slice(0,v.confirmed));
});

test("A knight can leave and move again before its source registers empty",()=>{
  const {read,verify}=settledTrial("6k1/R5p1/p4p2/1b2p2p/1P2N3/r3P2P/5PPK/8 w - - 0 31");
  read("Nd6",{e4:"N"});
  for(const via of ["b3","c3"])read("",{e4:"N",a3:".",[via]:"r"});
  read("Rb3",{e4:"N"});
  read("",{e4:"N",d6:"."});
  read("Nf5",{e4:"N"});
  read("",{e4:"N",b4:"."});
  read("Rxb4",{e4:"N"});
  read();
  read("Nxg7");
  verify();
});

test("An unseen queen capture can register while the reply is already giving check",()=>{
  const {read,verify}=settledTrial("5rk1/p5b1/3p3p/3P2p1/2p5/P3Q1P1/2q2PPK/2N4R b - - 3 32");
  read("",{f2:"."});
  for(const via of ["d2","e2"])read("",{c2:".",f2:".",[via]:"q"});
  read("Qxf2",{f2:"."});
  for(const via of ["e4","e5","e6","e7"])read("",{e3:".",f2:".",[via]:"Q"});
  read("Qe6+",{f2:"."});
  read();
  read("Kh7");
  verify();
});

test("An opening queen returns to the square still showing its stale crossing",()=>{
  const {read,verify}=settledTrial(initial);
  for(const move of ["e4","d5","exd5"])read(move);
  read("",{d5:"."});
  for(const via of ["d7","d6"])read("",{d8:".",d5:".",[via]:"q"});
  read("Qxd5",{d6:"q"});
  read("Nc3",{d6:"q"});
  read("",{d5:".",d6:"q"});
  read("",{d5:".",d6:"q",d7:"q"});
  read("Qd6");
  read("d4");
  verify();
});

test("A checking knight can return before its source has registered the lift",()=>{
  const {g,read,verify}=trial("8/5k2/8/8/4N3/2K5/P7/8 w - - 0 1");
  read("Ng5+",{e4:"N"});
  read("Ke8",{e4:"N"});
  const settled=read("Ne4");
  assert.equal(settled.stage,"ready");
  assert.deepEqual(settled.lines.map(l=>l.plies.map(p=>p.step.san)),[g.history()]);
  read("Kd7");
  verify();
});

test("Two checking knights leave the origin of the trip uncertain",()=>{
  const {read,score}=trial("8/5k2/8/8/4N3/2K4N/P7/8 w - - 0 1");
  read("Neg5+",{e4:"N"});
  read("Ke8",{e4:"N"});
  const restored=read("Ne4");
  assert.deepEqual(restored.lines.map(l=>l.plies.map(p=>p.step.uci).join(" ")).sort(),
    ["e4g5 f7e8 g5e4","h3g5 f7e8 g5h3"]);
  assert.deepEqual(score(),[]);
});

test("An extra nonchecking tag does not establish a round trip",()=>{
  const {read}=trial("8/5k2/8/8/4N3/2K5/P7/8 w - - 0 1");
  read("",{g3:"N"});
  read("",{g3:"N",f7:".",e8:"k"});
  const v=read("",{f7:".",e8:"k"});
  assert.equal(v.confirmed,0);
  assert.ok(v.lines.every(l=>l.plies.length===0));
});

test("A pawn present for one scan and missing for one scan permits both captures",()=>{
  const {g,read,score}=trial("7k/8/8/8/2p5/8/PP6/7K w - - 0 1");
  const push=read("b3");
  const lift=read("",{b3:"."});
  const captured=read("cxb3");
  assert.equal(lift.at-push.at,captured.at-lift.at);
  assert.deepEqual(captured.lines.map(l=>l.plies.map(p=>p.step.uci).join(" ")).sort(),
    ["b2b3 c4b3","b2b4 c4b3"]);
  const reply=read("axb3");
  assert.equal(reply.lines.length,2);
  assert.ok(reply.lines.every(l=>l.plies.at(-1)?.step.san===g.history().at(-1)));
  assert.deepEqual(score(),[]);
});

test("A repeated report during the lift cannot turn en passant into a certain ordinary capture",()=>{
  const {s,g,read,score}=trial("r3k2r/1p2ppb1/1p4pn/2ppP3/4nPP1/2P1BN2/PP2N2P/R5RK b q - 0 21");
  read("",{f7:".",f6:"p"});
  read("f5",{f5:"."});
  const board=s.view().board;
  assert.ok(board);
  take(s.observe(board,410));
  const v=read("exf6");
  assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
  assert.deepEqual(score(),[]);
});

test("A checking queen or knight can repeat the position after a late landing looks like a takeback",()=>{
  for(const [fen,check,escape,repeat,back,target,king] of [
    ["8/5pk1/3Q2pp/4P3/5P2/6P1/6KP/2q5 b - - 4 40","Qc2+","Kg1","Qc1+","Kg2","c1","g1"],
    ["6k1/8/1pQ5/1P2p3/2q1P1N1/6PP/5P1K/4n3 b - - 8 54","Nf3+","Kg2","Ne1+","Kh2","e1","g2"]
  ] as const){
    const {read,g,score}=trial(fen);
    read(check);
    read(escape);
    read(repeat,{[target]:"."});
    read("",{[target]:".",[king]:"."});
    read(back,{[target]:"."});
    read();
    read(check);
    const v=read(escape);
    assert.ok(v.lines.some(l=>l.plies.map(p=>p.step.san).join(" ")===g.history().join(" ")));
    assert.ok(v.lines.length>1);
    assert.deepEqual(score(),g.history().slice(0,2));
  }
});
