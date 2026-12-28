"use strict";

const assert=require("node:assert/strict");
const {test}=require("node:test");
require("../../extension/src/boardParser.js");
require("../../extension/src/broker.js");
const {keyAt,indexOf}=globalThis[Symbol.for("relay-rook.grid")];
const {same,initial,visible,propose,observe,expire,motion}=globalThis[Symbol.for("relay-rook.broker")];
function board(entries,side="white") {
  const data=Array(64).fill(".");
  for(const [key,man] of Object.entries(entries)) data[indexOf(key)]=man;
  return {raw:data.join(""),side};
}
test("Retractions are explicit inverse animations, including restores that are not legal moves",()=>{
  for (const [start,move,finish] of [
    [{d1:"Q",e2:"p"},"d1 e2",{e2:"Q"}],
    [{a2:"P"},"a2 a4",{a4:"P"}],
    [{f7:"p"},"f7 f5",{f5:"p"}],
    [{b1:"N"},"b1 c3",{c3:"N"}],
    [{e1:"K",h1:"R"},"e1 g1",{g1:"K",f1:"R"}],
    [{e8:"k",a8:"r"},"e8 c8",{c8:"k",d8:"r"}],
    [{d5:"p",e5:"P"},"e5 d6",{d6:"P"}],
    [{d4:"P",e4:"p"},"e4 d3",{d3:"p"}]
  ]) for (const orientation of ["white","black"]) {
    const before=board(start,orientation), after=board(finish,orientation);
    const base=initial(before), trial=propose(base,...move.split(" "));
    assert.ok(Object.isFrozen(trial.pending));
    assert.ok(Object.isFrozen(visible(trial)));
    assert.ok(same(visible(trial),after),move);
    assert.ok(same(trial.host,before));
    assert.equal(motion(base,trial),move);
    const shown=observe(trial,after);
    assert.equal(motion(trial,shown),null,"No second animation on acknowledgement");
    const back=move.split(" ").reverse().join(" ");
    assert.equal(motion(trial,expire(trial,trial.pending)),back);
    assert.equal(motion(shown,observe(shown,before)),back);
    assert.equal(expire(shown,trial.pending),shown,"A late timeout cannot undo host evidence");
    const retry=propose(expire(trial,trial.pending),...move.split(" "));
    assert.equal(expire(retry,trial.pending),retry,"A repeated answer has its own identity");
  }
});
test("A replacement lesson retires the attempt. Expiry of any previous answer is harmless.",()=>{
  const starting=board({e2:"P",f7:"p"});
  const first=initial(starting);
  const attempt=propose(first,"e2","e4");
  starting.raw=".".repeat(64);
  assert.equal(first.host.raw[indexOf("e2")],"P");
  for (const other of [board({a1:"K"}),board({e2:"P",f7:"p"},"black"),board({e4:"P",f5:"p"})]){
    const replacement=observe(attempt,other);
    assert.equal(replacement.pending,null);
    assert.equal(expire(replacement,attempt.pending),replacement);
    assert.ok(same(visible(replacement),other));
  }
  const promotion=observe(propose(initial(board({g7:"P"})),"g7","g8"),board({g8:"N"}));
  assert.equal(motion(promotion,observe(promotion,board({g7:"P"}))),"g8 g7");
});
test("A starting position admits precisely the 20 opening moves per colour from either side",()=>{
  const raw="rnbqkbnrpppppppp"+".".repeat(32)+"PPPPPPPPRNBQKBNR";
  for (const side of ["white","black"]) {
    const source=initial({raw,side});
    const allowed=[];
    for (let a=0;a<64;a++) for (let b=0;b<64;b++){
      const trial=propose(source,keyAt(a),keyAt(b));
      if (trial) allowed.push(keyAt(a)+keyAt(b));
    }
    const expected=["b1a3","b1c3","g1f3","g1h3","b8a6","b8c6","g8f6","g8h6"];
    for (const file of "abcdefgh") for (const ranks of ["23","24","76","75"])
      expected.push(file+ranks[0]+file+ranks[1]);
    assert.deepEqual(allowed.sort(),expected.sort());
    for(const invalid of ["a9","e2--","__proto__",{},null,0,""]) {
      assert.equal(propose(source,invalid,"e4"),null);
      assert.equal(propose(source,"e2",invalid),null);
    }
  }
});
test("Every short ordering of attempts, errors, timeouts, repeat reports and replies keeps one display owner",()=>{
  const views=[board({e2:"P",f7:"p"}),board({e4:"P",f7:"p"}),board({e4:"P",f5:"p"})];
  let cases=0;
  function walk(state,last,depth) {
    assert.ok(Object.isFrozen(state) && Object.isFrozen(state.host));
    if (!state.pending) assert.equal(visible(state),state.host);
    else {
      assert.equal(visible(state),state.pending.preview);
      assert.equal(propose(state,"f7","f5"),null);
      assert.equal(observe(state,state.host),state);
    }
    if (!depth) {cases++;return;}
    for (const view of views) {
      const next=observe(state,view);
      assert.ok(same(next.host,view));
      if (!same(state.host,view)) assert.equal(next.pending,null);
      walk(next,state.pending??last,depth-1);
    }
    if (last && last!==state.pending) assert.equal(expire(state,last),state);
    if (state.pending) {
      const next=expire(state,state.pending);
      assert.equal(visible(next),state.host);
      walk(next,state.pending,depth-1);
    } else for (const [from,to] of [["e2","e4"],["f7","f5"]]) {
      const next=propose(state,from,to);
      if (next) walk(next,last,depth-1);
    }
  }
  walk(initial(views[0]),null,7);
  assert.ok(cases>10000);
});
