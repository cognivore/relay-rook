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
