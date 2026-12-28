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
