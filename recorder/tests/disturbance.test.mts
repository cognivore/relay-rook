import {test} from "node:test";
import assert from "node:assert/strict";
import {discrepancies} from "../src/disturbance.mts";
import {current} from "../src/recorder.mts";
import {trial,shift,take} from "./trial.mts";

test("A missing rook stays visible while three moves land. Restoration overlaps the next lift",()=>{
  const {read,score,verify}=trial(),missing={a1:"."};
  read("",missing);
  for(const [i,m]of ["e4","e5","Nf3"].entries()){
    const v=read(m,missing);
    assert.equal(v.common,i+1);
    assert.deepEqual(discrepancies(current(v).board,v.board),[{square:"a1",expected:"R",reported:"."}]);
    assert.deepEqual(score(),[]);
  }
  assert.equal(read("",{b8:"."}).stage,"moving");
  read("Nc6");verify();
});
test("A fallen king or a rook over its neighbour does not pause unrelated play",()=>{
  for(const noise of [{a8:".",b8:"r"},{e1:"."},{a1:".",a8:".",e8:"."},{a8:".",a7:"r",a6:"p"}] as const){
    const {read,verify}=trial();
    read("",noise);
    for(const [i,m]of ["e4","e5"].entries()){
      const view=read(m,noise);
      assert.equal(view.common,i+1);
      assert.equal(view.confirmed,0);
    }
    read("Nf3");verify();
  }
});
test("A missing pair of moves can be backfilled around a persistent dropout",()=>{
  const {read,verify}=trial(),noise={a1:"."};
  read("",noise);
  read("e4",noise,true);
  const v=read("e5",noise);
  assert.equal(v.common,2);assert.equal(v.gaps,1);assert.equal(v.confirmed,0);
  read("Nf3");verify();
});
test("A pawn accidentally nudged to a legal square yields to later evidence, including the player's next landing",()=>{
  const {read,verify,score}=trial(),noise={e2:".",e3:"P"};
  assert.equal(read("",noise).common,1);
  read("d4",noise);
  const v=read("d5",noise);
  assert.equal(v.uncertainFrom,0);assert.deepEqual(score(),[]);
  assert.equal(read("",noise).version,v.version);
  const fix=read("Nf3");
  assert.equal(fix.revisions,1);assert.equal(fix.reviewFrom,null);
  read("Nf6");verify();
});
test("A piece can move from a square that has already stopped reporting",()=>{
  const {read,verify}=trial();
  read("",{g1:"."});read("e4",{g1:"."});read("e5",{g1:"."});read("Nf3");verify();
});
test("A castling move remains legal across an unrelated missing piece",()=>{
  const {read,verify}=trial("4k3/p7/8/8/8/8/8/4K2R w K - 0 1");
  read("",{a7:"."});assert.equal(read("O-O",{a7:"."}).common,1);read("Kd7");verify();
});

test("A bumped piece and a genuine move by the same player can arrive in either order",()=>{
  const fen="4k2r/8/8/8/8/8/3P1P2/4K2R w Kk - 0 1";
  for(const early of [true,false]){
    const {read,verify}=trial(fen);
    const shifted={h1:".",g1:"R"};
    if(early)read("",shifted);
    read("d3",early?shifted:{});
    if(!early)read("",shifted);
    read("Kd7",shifted);read("f4",shifted);
    read("Kc6");verify();
  }
});
test("An ordinary legal return after a slide must not erase the outward move",()=>{
  for(const reply of [false,true]){
    const {s,read,verify,score}=trial("4k3/8/8/8/8/8/8/4K2R w - - 0 1");
    read("",{h1:".",g1:"R"});read("Rf1");read("Kd7");
    const back=read("Rg1");
    assert.deepEqual(score("live"),["Rf1","Kd7","Rg1"]);
    read();
    assert.deepEqual(score("live"),["Rf1","Kd7","Rg1"]);
    assert.deepEqual(score(),["Rf1","Kd7"]);
    if(reply){
      read("Kc6");
      assert.deepEqual(score(),["Rf1","Kd7","Rg1"]);
    }else{
      take(s.observe(back.board!,back.at+499));
      assert.deepEqual(score(),["Rf1","Kd7"]);
      take(s.observe(back.board!,back.at+500));
      assert.deepEqual(score(),["Rf1","Kd7","Rg1"]);
    }
    verify();
  }
});

test("A rook nudged back along its own path doesn't overwrite a corroborated score",()=>{
  const {read,verify,score}=trial("4k2r/8/8/8/8/8/5P2/4K3 b - - 0 1");
  read("Rf8");const displaced={f8:".",g8:"r"};
  read("",displaced);read("",displaced);
  assert.deepEqual(score(),[]);
  read("f3",displaced);read("Kd7",displaced);
  assert.deepEqual(score(),[]);
  read("Kd2");verify();
});

test("A lift during repair must not turn a displaced rook into a fresh landing",()=>{
  const {read,score,verify}=trial("r3k3/p5p1/8/8/8/8/4PPP1/R3K3 w - - 0 1");
  const displaced={a8:".",b8:"r"};
  read("",displaced);read("Rb1",displaced);read("g6",displaced);read("f4",displaced);
  read("",{...displaced,a7:"."});
  assert.deepEqual(score("live"),["Rb1","g6","f4"]);
  read("a6",{b1:"."});read("Rb5",{a8:"."});read("Rb8");verify();
});

test("A rook moved back along its path can return while a third hand lifts a pawn",()=>{
  const {read,score,verify}=trial("2k4r/8/4p3/1R3p2/8/7P/8/4K3 b - - 0 1");
  read("Rf8");
  const shifted={f8:".",g8:"r"};
  read("",shifted);
  read("Rb3",shifted);read("Kd7",shifted);read("Ra3",shifted);
  read("",{...shifted,e6:"."});
  read("e5",{h3:"."});
  assert.equal(score("live")[0],"Rf8");
  read("h4",{f8:"."});read("Rd8");verify();
});

test("Passing the same square on the way back to answer check is not a repair",()=>{
  const {read,verify,score}=trial("8/k7/8/8/8/8/7r/2K2B2 w - - 0 1");
  read("",{f1:".",g2:"B"});
  read("Bh3");read("Rh1+");
  const crossing=read("",{h3:".",g2:"B"});
  assert.equal(crossing.stage,"moving");
  assert.deepEqual(score("live"),["Bh3","Rh1+"]);
  read("Bf1");verify();
});

test("A pawn pushed one square too far returns while the next piece is in the air",()=>{
  const {read,s,score,verify}=trial();
  read("c3");
  const displaced={c3:".",c4:"P"};
  const prior=s.view();
  take(s.observe(shift(prior.board!,displaced),prior.at+130));
  for(const san of ["h5","h4","d5","Rh3"]){
    const view=read(san,displaced);
    take(s.observe(view.board!,view.at+480));
    assert.deepEqual(score(),[]);
  }
  read("",{...displaced,c8:"."});
  assert.equal(read("",{c8:"."}).stage,"moving");
  assert.equal(score("live")[0],"c3");
  read("Bf5");verify();
});

test("Two apparent moves by White can be a real move then a bump in either file",()=>{
  for(const noisyFile of ["c","g"]){
    const {read,verify}=trial();
    const san=noisyFile==="c"?"g3":"c3";
    read("b4");read("b6");read("a4");read("c5");read(san);
    const noise={[noisyFile+"2"]:".",[noisyFile+"3"]:"P"};
    read("",noise);
    read("cxb4",noise);read("h4",noise);read("f5",noise);read("Rh2",noise);
    read("",{...noise,a7:"."});read("",{a7:"."});
    read("a5");verify();
  }
});

test("Earlier ambiguous move orders survive a legal-looking bump followed by a repair",()=>{
  const {read,s}=trial();
  read("Nf3",{},true);read("d5",{},true);
  assert.equal(read("e4").lines.length,2);
  const shift={h7:".",h6:"p"};
  read("",shift);read("Nc6",shift);
  read("",{...shift,d2:"."});read("",{d2:"."});
  const next=read("d4");
  assert.equal(next.stage,"ready");
  assert.equal(next.confirmed,0);
  assert.deepEqual(s.view().lines.map(l=>l.plies.map(p=>p.step.san).join(" ")).sort(),
    ["Nf3 d5 e4 Nc6 d4","e4 d5 Nf3 Nc6 d4"]);
});

test("A prior lift decides which of two apparent return trips actually happened",()=>{
  const {read,verify}=trial("4k3/8/8/8/8/8/8/R2QK3 w - - 0 1");
  const noise={d1:".",d2:"Q"};
  read("Ra2");read("",noise);read("Kf7",noise);
  read("",{...noise,a2:"."});
  read("Ra1");verify();
});

test("An actual repair during a lift outranks an invented return of a second piece",()=>{
  const {read,verify}=trial("8/8/4k2r/8/4p3/8/8/4K3 b - - 0 1");
  const noise={h6:".",h7:"r"};
  read("",noise);read("Kd7",noise);read("Kd2",noise);
  read("",{...noise,e4:"."});
  assert.equal(read("",{e4:"."}).stage,"moving");
  read("e3+");verify();
});
