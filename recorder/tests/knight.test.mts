import {test} from "node:test";
import assert from "node:assert/strict";
import {trial} from "./trial.mts";

test("A knight leaving d2 can touch d3 without retroactively landing on e1",()=>{
  for(const via of ["d3","c3"])for(const capture of [true,false]){
    const {read,s,verify}=trial("7k/7p/8/8/"+(capture?"2p5":"8")+"/5N2/4P3/6K1 w - - 0 1");
    read("Nd2");read("h6");read("e4");read("h5");
    if(capture)read("",{c4:"."});
    const transit={c4:".",d2:".",[via]:"N"};
    for(let i=0;i<3;i++){
      const state=read("",transit);
      assert.equal(state.stage,"moving");
      assert.equal(state.lines[0]!.plies[0]?.step.uci,"f3d2");
      assert.equal(state.revisions,0);
    }
    read(capture?"Nxc4":"Nc4");
    verify();
    assert.equal(s.view().revisions,0);
  }
});
