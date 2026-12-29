import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {initial,placement,position,continuations,type Placement} from "../src/board.mts";
import {engine,standard} from "../src/search.mts";
import {recorder} from "../src/recorder.mts";
import {take} from "./trial.mts";

const start=take(position(initial)),solver=engine(),paths=new Map<Placement,Set<string>>();
const fast=process.argv.includes("--counts");
let count=0,withShorter=0,limited=0,failed=0;
const learned=new Map<string,number>();
const latent=new Map<string,number>();
let followUps=0,carried=0;
// The independent reference also fixes the ordering of reviewed lines.
function children(fen:string){
  const expected=new Chess(fen).moves({verbose:true});
  const actual=continuations(take(position(fen)));
  assert.deepEqual(actual.map(m=>[m.uci,m.san,m.after.fen]),expected.map(m=>[m.lan,m.san,m.after]),fen);
  return Object.freeze(expected.map(m=>Object.freeze({lan:m.lan,after:m.after})));
}
for(const a of children(initial)){
  for(const b of children(a.after)){
    for(const c of children(b.after)){
      const board=take(placement(c.after.split(" ")[0])),existing=paths.get(board)??new Set<string>();
      existing.add(a.lan+" "+b.lan+" "+c.lan);
      paths.set(board,existing);count++;
    }
  }
}
assert.equal(count,8902);
let retained=0,unique=0,ambiguous=0;
for(const [target,truth]of paths){
  const result=solver.gap(start,target,3,standard);
  const routes=result.routes.map(t=>t.map(m=>m.uci).join(" "));
  if(result.limited)limited++;
  if(!result.limited&&(routes.length!==truth.size||routes.some(r=>!truth.has(r)))){
    if(failed<3)console.log("Omission",truth,routes);
    failed++;
  }
  if(fast)continue;
  const short=solver.gap(start,target,2).routes;
  if(short.length)withShorter+=truth.size;
  const s=recorder(start);
  take(s.observe(start.board,0));
  const view=take(s.observe(target,90));
  const captured=view.lines.map(l=>l.plies.map(p=>p.step.uci).join(" ")).filter(p=>truth.has(p)).length;
  if(captured<truth.size){
    const key=view.stage+" "+(short.length?"shorter":"none");
    learned.set(key,(learned.get(key)??0)+truth.size-captured);
    for(const path of truth){
      const g=new Chess();
      for(const word of path.split(" "))g.move(word);
      for(const m of g.moves({verbose:true})){
        const trial=recorder(start);
        take(trial.observe(start.board,0));take(trial.observe(target,90));
        const out=take(trial.observe(take(placement(m.after.split(" ")[0])),160));
        followUps++;
        if(out.lines.some(l=>l.plies.map(p=>p.step.uci).join(" ")===path+" "+m.lan))carried++;
        else {
          const miss=key+" "+out.stage;
          latent.set(miss,(latent.get(miss)??0)+1);
          if(process.argv.includes("--issues")&&latent.get(miss)!<3)console.log(miss,path,m.lan,out.note);
        }
      }
    }
    if(process.argv.includes("--issues")&&learned.get(key)!<5)console.log(key,truth,view.note);
  }
  retained+=captured;
  if(view.lines.length===1)unique+=captured;else ambiguous+=captured;
}
console.log(JSON.stringify({count,placements:paths.size,limited,failed,withShorter,retained,unique,ambiguous,missed:Object.fromEntries(learned),followUps,carried,omissions:Object.fromEntries(latent)}));
assert.equal(failed,0);
assert.equal(limited,0);

if(!fast){
  assert.equal(paths.size,5362);
  assert.ok(retained>=8710,"Do not lose a previously recoverable opening when the board skips intermediate reports.");
  assert.equal(carried,followUps,"One legal reply must recover each delayed path or retain it as an alternative.");
}
