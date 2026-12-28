import {test} from "node:test";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,position,reverse,type Placement} from "../src/board.mts";
import {session,replay,type Session} from "../src/session.mts";
import {centre} from "../src/result.mts";
import {settings,encode,parseTrace,eventLine,type Mode} from "../src/trace.mts";
import {take,shift} from "./trial.mts";

const start=take(position(initial));
const after=(line:string)=>{
  const g=new Chess();for(const v of line.split(" "))g.move(v);
  return take(position(g.fen())).board;
};
function open(mode:Mode="casual"){
  const s=session(settings(start,mode));see(s,start.board);return s;
}
function see(s:Session,p:Placement){return take(s.sample(p,s.view().at+10,"pro36"))}
function again(s:Session){
  const text=encode(s.trace());
  const reloaded=take(replay(take(parseTrace(text))));
  assert.equal(encode(reloaded.trace()),text);
  assert.deepEqual(reloaded.view(),s.view());
  assert.equal(reloaded.pgn(),s.pgn());
}
test("Centre kings flag a possible result in either order, never its cause",()=>{
  for(const [a,b,result]of [["d5","e4","1-0"],["d4","e5","0-1"],["d4","d5","1/2-1/2"],["e4","e5","1/2-1/2"],["d4","e4","1/2-1/2"],["e5","d5","1/2-1/2"]] as const){
    for(const [w,k]of [[a,b],[b,a]]as const){
      const s=open(),played=after("Nf3 Nc6");see(s,played);
      const signal=shift(played,{e1:".",e8:".",[w]:"K",[k]:"k"});
      assert.equal(centre(signal),result);
      assert.equal(centre(shift(signal,{e8:"k"})),null);
      const obs=see(s,signal);
      assert.equal(obs.game.stage,"signal");assert.equal(obs.game.common,2);assert.equal(obs.decision,null);
      assert.ok(s.pgn().endsWith("*\n"));
      see(s,played);assert.equal(s.view().game.stage,"ready");
      const end=see(s,signal);
      assert.equal(s.decide(end.revision,{action:"end",declaration:{reason:"kings",result:result==="1-0"?"0-1":"1-0",through:2}}).kind,"invalid");
      take(s.decide(end.revision,{action:"end",declaration:{reason:"kings",result,through:2}}));
      const saved=s.pgn();
      assert.ok(saved.endsWith(result+"\n"));assert.doesNotMatch(saved,/infraction/);
      see(s,start.board);assert.equal(saved,s.pgn());again(s);
      take(s.decide(s.view().revision,{action:"reopen"}));
      assert.equal(s.view().game.stage,"reconnect");
      see(s,played);assert.equal(s.view().game.stage,"ready");again(s);
    }
  }
});
test("Casual rollback preserves the abandoned line. A tournament decision requires a recorded arbiter instruction",()=>{
  for(const mode of ["casual","tournament"]as const){
    const s=open(mode);
    const e4=after("e4");see(s,e4);see(s,after("e4 e5"));see(s,after("e4 e5 Nf3"));
    const rollback=see(s,e4);
    assert.equal(rollback.game.restore,2);
    const actor=mode==="casual"?"player":"arbiter";
    if(mode==="tournament"){
      assert.equal(s.decide(rollback.revision,{action:"takeback"}).kind,"invalid");
      assert.equal(s.view(),rollback);
    }
    take(s.decide(rollback.revision,{action:"takeback"},actor));
    see(s,after("e4 c5"));see(s,after("e4 c5"));
    assert.match(s.pgn(),/1\. e4 c5/);
    assert.ok(encode(s.trace()).includes(after("e4 e5 Nf3")));
    const rev=s.view().revision;
    take(s.decide(rev,{action:"end",declaration:{through:2,result:"1-0",reason:"illegal move"}},actor));
    assert.ok(s.pgn().includes('[Termination "rules infraction"]'));again(s);
  }
});
test("Repair over a missed rollback checks the full resulting position and preserves the original trace",()=>{
  const s=open();
  see(s,after("e4 e5"));see(s,after("e4 e5 Nf3"));see(s,after("e4 c5 Nc3"));
  const v=s.view();
  for(const [from,moves] of [[1,"e5 Nf3"],[0,"e2e4 c7c4"],[22,""],[1,"c5 <script>"],[1,"e4"]]as const){
    assert.equal(s.decide(v.revision,{action:"amend",from,moves}).kind,"invalid");
    assert.equal(s.view(),v);
  }
  take(s.decide(v.revision,{action:"amend",from:1,moves:"c7c5 Nc3"}));
  const g=new Chess();g.loadPgn(s.pgn());assert.deepEqual(g.history(),["e4","c5","Nc3"]);again(s);
});
test("Replay rejects changed clocks, stale decisions, incompatible reports and alien versions before replacement",()=>{
  const s=session(settings(start,"casual","black"));
  see(s,reverse(start.board));
  const v=see(s,reverse(after("e4")));
  take(s.decide(v.revision,{action:"confirm"}));
  take(s.reject());take(s.interrupt());see(s,reverse(after("e4")));
  const saved=encode(s.trace()),snap=s.view();
  assert.equal(snap.game.confirmed,1);
  assert.equal(s.sample(start.board,88,"relay38").kind,"invalid");
  assert.equal(s.sample(start.board,2,"pro36").kind,"invalid");assert.equal(s.view(),snap);
  const stale=take(parseTrace(saved.replace("|e2e4","|e2e3")));
  assert.equal(replay(stale).kind,"invalid");
  assert.equal(encode(s.trace()),saved);assert.ok(Object.isFrozen(stale.events[2]));
  for(const text of [saved.replace("score/1","score/2"),saved.replace('"at":20','"at":1'),saved+"{}\n",saved+"{",null])
    assert.equal(parseTrace(text).kind,"invalid");
  for(const v of ["",JSON.stringify({kind:"break",at:0,op:"write"}),"{",JSON.stringify({kind:"sample",format:"pro36",board:"-",at:0})])
    assert.equal(eventLine(v).kind,"invalid");
  again(s);
});

const whiteWin=shift(after("Nf3 Nc6"),{e1:".",e8:".",d5:"K",e4:"k"});
test("Three uninterrupted seconds sign a result on a change-only feed, without an invented heartbeat",()=>{
  for(const mode of ["casual","tournament"]as const){
    const s=open(mode);
    see(s,after("Nf3 Nc6"));
    const gesture=see(s,whiteWin);
    assert.equal(gesture.signal?.due,3030);
    assert.equal(take(s.advance(3029.99)).decision,null);
    assert.equal(s.view().events,3);
    const signed=take(s.advance(3030));
    assert.deepEqual(signed.decision,{result:"1-0",reason:"kings",through:2});
    assert.deepEqual(signed.signature,{method:"gesture",signedAt:3030,heldMs:3000,incomplete:false});
    assert.equal(signed.reports,3);assert.equal(signed.events,4);
    assert.match(s.pgn(),/\[RookSignedBy "gesture"\]/);assert.ok(s.pgn().endsWith("1-0\n"));
    assert.equal(take(s.advance(3150)),signed);again(s);
    const early=take(parseTrace(encode(s.trace()).replace('"at":3030','"at":3029')));
    assert.equal(replay(early).kind,"invalid");
  }
});
test("A swap, removal, rejected report or connection break invalidates the previous hold",()=>{
  const s=open();see(s,after("Nf3 Nc6"));
  const sample=(b:Placement,at:number)=>take(s.sample(b,at,"pro36"));
  sample(whiteWin,100);
  sample(shift(whiteWin,{d5:"k",e4:"K"}),2900);
  assert.equal(take(s.advance(3100)).decision,null);
  sample(shift(whiteWin,{e4:"."}),4300);
  assert.equal(take(s.advance(6000)).decision,null);
  sample(whiteWin,6200);take(s.reject(9100));
  assert.equal(take(s.advance(9900)).decision,null);
  sample(whiteWin,10000);take(s.interrupt(12999));
  assert.equal(take(s.advance(20000)).decision,null);
  sample(after("Nf3 Nc6"),20100);sample(whiteWin,21000);
  sample(shift(whiteWin,{a1:"."}),22000);
  assert.equal(sample(whiteWin,24000).signature?.heldMs,3000);
  again(s);
});
test("A custom hold or manual signing applies to the game. A tie in the score cannot suppress the result",()=>{
  for(const ms of [1200,null] as const){
    const s=session(settings(start,"tournament","white",ms));
    see(s,start.board);const b=after("Nf3 Nc6 e4");
    const v=see(s,b);assert.equal(v.game.lines.length,2);
    const gesture=see(s,shift(b,{e1:".",e8:".",d5:"K",e4:"k"}));
    const held=take(s.advance(gesture.at+1200));
    if(ms===null){
      assert.equal(held.decision,null);
      take(s.decide(held.revision,{action:"end",declaration:{result:"1-0",reason:"kings",through:0}}));
    }
    assert.ok(s.view().signature?.incomplete);
    assert.ok(s.pgn().includes('[RookScore "partial"]'));again(s);
  }
});

test("Restore on the board and play a different line without touching the recorder",()=>{
  for(const mode of ["casual","tournament"]as const){
    const s=open(mode);
    see(s,after("e4 e5"));see(s,after("e4 e5 Nf3"));see(s,after("e4 e5 Nf3 Nc6"));
    const rewind=see(s,after("e4"));
    assert.equal(rewind.game.restore,3);
    see(s,shift(after("e4"),{c7:"."}));
    see(s,after("e4 c5"));see(s,after("e4 c5 Nc3"));
    const pg=new Chess();pg.loadPgn(s.pgn("live"));assert.deepEqual(pg.history(),["e4","c5","Nc3"]);
    assert.equal(s.trace().events.some(e=>e.kind==="decision"),false);
    again(s);
  }
});

test("A fresh landing selects the right turn after a hidden pawn advance on either side of a break",()=>{
  for(const firstGap of [false,true])for(const split of [false,true]){
    const s=open();
    if(firstGap)see(s,after("a4 a6"));
    take(s.interrupt());
    const mid=after(firstGap?"a4 a6 Nf3 Nc6":"a4 a6");
    see(s,mid);
    assert.equal(see(s,mid).game.confirmed,0);
    const ambiguous=s.view();
    assert.equal(ambiguous.game.lines.length,2);
    const expected=(split?"a3 a6 a4":"a4 a6")+
      (firstGap?(split?" Nc6 Nf3 e6":" Nf3 Nc6 e3"):(split?" e6":" e3"));
    const selected=see(s,after(expected));
    assert.equal(selected.game.lines.length,1);
    assert.equal(selected.game.lines[0]?.plies.map(p=>p.step.san).join(" "),expected);
    assert.equal(ambiguous.game.lines.length,2);
    again(s);
  }
});

test("A reconnect can recover a different line after a missed rollback, without revising an operator decision",()=>{
  for(const [moves,branch] of [
    ["e4 e5 Nf3 Nc6","e4 c5 Nc3"], // The home pawn is back. Both new landings arrived in one report.
    ["e4 d5 exd5 Qxd5","e4 d5 Nc3"] // A capture was restored without returning a pawn home.
  ] as const){
    for(const protectedLine of [false,true]){
      const s=open("tournament");
      const before=moves.split(" "),target=after(branch);
      for(let i=1;i<=before.length;i++)see(s,after(before.slice(0,i).join(" ")));
      if(protectedLine)take(s.decide(s.view().revision,{action:"confirm"},"arbiter"));
      take(s.interrupt());take(s.interrupt());
      see(s,target);see(s,target);
      const g=new Chess();g.loadPgn(s.pgn());
      assert.deepEqual(g.history(),protectedLine?before:branch.split(" "));
      assert.equal(s.view().game.stage==="ready",!protectedLine);
      again(s);
    }
  }
});

test("Knight retreats during a disconnect can be a rollback or three intervening turns",()=>{
  const s=open();
  for(const moves of ["Nf3","Nf3 Nf6","Nf3 Nf6 Nc3","Nf3 Nf6 Nc3 Nc6"])see(s,after(moves));
  take(s.interrupt());
  const next=after("Nf3 Nf6 d4");
  see(s,next);const v=see(s,next);
  const lines=v.game.lines.map(l=>l.plies.map(p=>p.step.san).join(" "));
  assert.ok(lines.includes("Nf3 Nf6 d4"));
  assert.ok(lines.includes("Nf3 Nf6 Nc3 Nc6 Nb1 Nb8 d4"));
  assert.equal(v.game.confirmed,2);
  again(s);
});

test("Arranging the kings cannot manufacture the last pair after a possible rewind",()=>{
  const root=take(position("8/8/8/8/8/8/4K1k1/5R2 w - - 0 1"));
  for(const first of ["d4","d5","e4","e5"]){
    const s=session(settings(root));
    see(s,root.board);
    const a=shift(root.board,{e2:".",e3:"K"});
    see(s,a);see(s,shift(a,{g2:".",g3:"k"}));
    const returned=see(s,root.board);
    assert.equal(returned.game.stage,"takeback");
    assert.equal(returned.game.possibleEnd.length,1);
    const one=shift(root.board,{e2:"."});see(s,one);
    const placed=shift(one,{[first]:"K"});see(s,placed);
    const lifted=shift(placed,{g2:"."});see(s,lifted);
    const gesture=see(s,shift(lifted,{[first==="e4"?"d4":"e4"]:"k"}));
    const signed=take(s.advance(gesture.at+3000));
    assert.equal(signed.decision?.through,0);
    assert.equal(signed.signature?.incomplete,true);
    assert.equal(signed.game.possibleEnd.length,1);
    assert.deepEqual(signed.game.possibleEnd[0]?.plies.map(p=>p.step.san),["Ke3","Kg3","Ke2","Kg2"]);
    again(s);
  }
});
test("A glance back cannot erase play, but holding the kings after a rollback signs the restored line",()=>{
  const s=open(),e4=after("e4"),all=after("e4 e5 Nf3");
  see(s,e4);see(s,after("e4 e5"));see(s,all);
  see(s,e4);see(s,all);
  assert.equal(s.view().game.common,3);
  see(s,e4);see(s,shift(e4,{e1:".",e8:".",d5:"K",e4:"k"}));
  assert.equal(take(s.advance(4000)).decision?.through,1);
  const g=new Chess();g.loadPgn(s.pgn());assert.deepEqual(g.history(),["e4"]);again(s);
});
test("A restored stream backfills a reply and a landing with no human recovery action",()=>{
  const s=open();see(s,after("e4"));take(s.interrupt());
  see(s,after("e4 c5 Nf3"));see(s,after("e4 c5 Nf3 Nc6"));
  assert.equal(s.view().game.common,4);assert.equal(s.view().game.gaps,1);
  again(s);
});

test("An unresolvable final position cannot demand a tap or create a loss on its own",()=>{
  for(const mode of ["casual","tournament"]as const){
    const s=open(mode),played=after("Nf3 Nc6");
    see(s,played);
    const disputed=shift(played,{a2:".",a5:"P"});
    see(s,disputed);
    assert.equal(take(s.advance(8000)).decision,null);
    const signal=shift(disputed,{e1:".",e8:".",d4:"K",e5:"k"});
    take(s.sample(signal,8200,"pro36"));
    const signed=take(s.advance(11200));
    assert.deepEqual(signed.decision,{reason:"kings",through:2,result:"0-1"});
    assert.equal(signed.signature?.incomplete,true);
    assert.match(s.pgn(),/\[RookScore "partial"\]/);
    assert.doesNotMatch(s.pgn(),/infraction|illegal|a5/);
    assert.ok(s.trace().events.every(e=>e.kind!=="decision"));again(s);
  }
});
test("After a rejected report only a fresh gesture can be attributed to the kings",()=>{
  const s=open();see(s,after("Nf3 Nc6"));see(s,whiteWin);
  const state=take(s.reject());
  assert.equal(s.decide(state.revision,{action:"end",declaration:{through:2,result:"1-0",reason:"kings"}}).kind,"invalid");
  assert.equal(s.view().decision,null);
});

test("Moving a king into the centre to sign can look exactly like the last legal move",()=>{
  for(const wait of [false,true]){
    const start=take(position("8/8/5k2/8/8/2K5/4P3/8 w - - 0 1"));
    const s=session(settings(start));see(s,start.board);
    const first=shift(start.board,{c3:".",d4:"K"});
    see(s,first);if(wait)see(s,first);
    assert.equal(s.view().game.common,1);
    const both=shift(first,{f6:".",e5:"k"});
    const placed=see(s,both);
    const signed=take(s.advance(placed.at+3000));
    assert.deepEqual(signed.decision,{result:"0-1",reason:"kings",through:0});
    assert.equal(signed.signature?.incomplete,true);
    assert.doesNotMatch(s.pgn(),/Kd4/);
    assert.match(s.pgn("estimate"),/\[RookEstimate /);
    const game=new Chess();game.loadPgn(s.pgn("estimate"));assert.deepEqual(game.history(),["Kd4"]);
    again(s);
  }
});
test("A real central king move stays in the score after a corroborating reply",()=>{
  const start=take(position("8/8/5k2/8/8/2K5/4P3/8 w - - 0 1"));
  const s=session(settings(start));see(s,start.board);
  const first=shift(start.board,{c3:".",d4:"K"});
  see(s,first);see(s,shift(first,{f6:".",g6:"k"}));
  const placed=see(s,shift(first,{f6:".",e5:"k"}));
  const signed=take(s.advance(placed.at+3000));
  assert.equal(signed.decision?.through,2);
  assert.equal(signed.signature?.incomplete,false);
  assert.match(s.pgn(),/Kd4 Kg6/);
  again(s);
});
test("Signing the slip leaves a disputed ending provisional in a separate estimate",()=>{
  const s=open();
  see(s,shift(after("e4"),{a8:"."}));
  const p=see(s,shift(after("e4 e5"),{a8:"."}));
  assert.equal(p.game.uncertainFrom,0);
  const gesture=see(s,shift(after("e4 e5"),{a8:".",e1:".",e8:".",d4:"k",d5:"K"}));
  const signed=take(s.advance(gesture.at+3000));
  assert.deepEqual(signed.decision,{result:"1/2-1/2",reason:"kings",through:0});
  assert.ok(signed.signature?.incomplete);
  assert.doesNotMatch(s.pgn(),/1\. e4/);
  assert.match(s.pgn("estimate"),/1\. e4/);again(s);
});

test("A king signature never certifies an unseen capture pair",()=>{
  const root=take(position("4k3/p7/1p6/2P5/8/8/5P2/4K3 w - - 0 1"));
  const s=session(settings(root));
  see(s,root.board);
  const lifted=shift(root.board,{c5:".",a7:"."});
  see(s,lifted);see(s,shift(lifted,{e1:"."}));
  const gesture=see(s,shift(lifted,{e1:".",e8:".",d4:"K",d5:"k"}));
  const signed=take(s.advance(gesture.at+3000));
  assert.ok(signed.signature?.incomplete);
  assert.equal(signed.decision?.through,0);assert.doesNotMatch(s.pgn(),/cxb6/);
  assert.match(s.pgn("estimate"),/cxb6 .*axb6/);
  again(s);
});

test("A physical rewind works on either side of an unresolved order, without taps",()=>{
  for(const mode of ["casual","tournament"] as const){
    const s=open(mode);
    const fork=after("e4 e5 Nf3");
    assert.equal(see(s,fork).game.lines.length,2);
    see(s,after("e4 e5 Nf3 Nc6"));see(s,after("e4 e5 Nf3 Nc6 Bb5"));
    assert.equal(see(s,fork).game.stage,"takeback");
    see(s,shift(fork,{d7:"."}));
    const played=see(s,after("e4 e5 Nf3 d6"));
    // Both original orders permit the physical rewind, and both also
    // permit ...Nb8 Bf1 if the board missed the intervening position.
    assert.deepEqual(played.game.lines.map(l=>l.plies.map(p=>p.step.san).join(" ")).sort(),[
      "Nf3 e5 e4 Nc6 Bb5 Nb8 Bf1 d6","Nf3 e5 e4 d6",
      "e4 e5 Nf3 Nc6 Bb5 Nb8 Bf1 d6","e4 e5 Nf3 d6"
    ]);
    assert.equal(played.game.confirmed,0);
    assert.equal(see(s,start.board).game.stage,"takeback");
    const next=see(s,after("d4"));
    assert.equal(next.game.lines.length,1);
    see(s,after("d4 d5"));see(s,after("d4 d5"));
    assert.match(s.pgn(),/1\. d4 .*d5/);
    assert.ok(s.trace().events.every(e=>e.kind!=="decision"));again(s);
  }
});

test("A lifted king taken to the centre to sign cannot rewrite its previous landing",()=>{
  for(const [fen,last,lift,first,other,both,san]of [
    ["8/8/4K1k1/8/8/8/5P2/8 w - - 0 1",{e6:".",d6:"K"},{d6:"."},{d5:"K"},{g6:"."},{e4:"k"},"Kd6"],
    ["8/8/4k3/8/3K4/8/5P2/8 w - - 0 1",{d4:".",e4:"K"},{e4:"."},{d4:"K"},{e6:"."},{e4:"k"},"Ke4"],
  ]as const){
    const start=take(position(fen)),s=session(settings(start));see(s,start.board);
    const end=shift(start.board,last);see(s,end);see(s,end);
    const lifted=shift(end,lift);see(s,lifted);
    const arrival=shift(lifted,first);see(s,arrival);
    const second=shift(arrival,other);see(s,second);
    const signal=see(s,shift(second,both));
    const signed=take(s.advance(signal.at+3000));
    assert.equal(signed.decision?.through,1);
    assert.equal(signed.game.lines[0]!.plies[0]!.step.san,san);
    const score=new Chess();score.loadPgn(s.pgn());assert.deepEqual(score.history(),[san]);
    again(s);
  }
});

test("A king lifted to sign cannot retroactively change a reply to a check",()=>{
  // The black king can reach d5 in one step from e6 but not f7. The
  // observed Qxe7+ was played against Kf7, not against an invented Ke6.
  const root=take(position("8/4qk2/6p1/3Q3p/5P1P/2K3P1/8/8 b - - 0 1"));
  for(const lift of [true,false]){
    const s=session(settings(root)),g=new Chess(root.fen);
    see(s,root.board);
    for(const m of ["Kf6","Qg5","Kf7","Qxe7+"]){
      g.move(m);
      see(s,take(position(g.fen())).board);
    }
    const played=take(position(g.fen())).board;
    see(s,played);
    const carried=shift(played,{f7:"."});
    if(lift)see(s,carried);
    const first=shift(carried,{d5:"k"});
    see(s,first);see(s,first);
    const lifted=shift(first,{c3:"."});see(s,lifted);
    const signal=see(s,shift(lifted,{e4:"K"}));
    const signed=take(s.advance(signal.at+3000));
    const score=new Chess();score.loadPgn(s.pgn());
    assert.deepEqual(score.history(),g.history());
    assert.deepEqual(signed.decision,{result:"1-0",reason:"kings",through:4});
    assert.equal(signed.signature?.incomplete,false);
    again(s);
  }
});
