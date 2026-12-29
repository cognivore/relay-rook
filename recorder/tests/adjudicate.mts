import {createRequire} from "node:module";
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {advise,type Open} from "../src/uci.mts";
import {portable} from "../src/ranking.mts";
import {rankable} from "../src/score.mts";
import type {Session} from "../src/session.mts";

// Each test partition runs sequentially in its own Node process.
// Keep one WASM instance until that process exits. The app sends
// ucinewgame and waits for readyok before every restricted search.
type Native=Readonly<{processCommand:(line:string)=>void;terminate:()=>void}>;
type Start=(flavour:"lite-single",receive:(data:unknown)=>void)=>Native;
const load=createRequire(import.meta.url);
let engine:Native|undefined,active:((data:unknown)=>void)|undefined;
const open:Open=(receive,failed)=>{
  if(active)throw new Error("A measured search is still running. Exclude the overlapping partition.");
  if(!engine){
    const start:Start=load("stockfish");
    engine=start("lite-single",line=>active?.(line));
    process.once("beforeExit",()=>engine?.terminate());
  }
  active=receive;
  return Object.freeze({
    // The Node engine cannot accept reentrant commands in a callback.
    send:(line:string)=>{setImmediate(()=>{
      if(active===receive)try{engine!.processCommand(line)}catch{failed()}
    })},
    close:()=>{active=undefined},
  });
};

// Compare the exported continuation, including an uncertain ending
// that requires no engine. A legal shorter prefix is its own outcome.
export function projection(moves:readonly string[],truth:readonly string[]){
  return moves.some((m,i)=>m!==truth[i])?"wrong":moves.length===truth.length?"correct":"short";
}

export function ending(s:Session,truth:readonly string[]){
  const {decision}=s.view();
  assert.ok(decision,"Only evaluate the estimate after the game has a result.");
  const projected=new Chess();
  projected.loadPgn(s.pgn("estimate"),{strict:true});
  const line=projected.history({verbose:true}).map(m=>m.lan);
  const tags=projected.getHeaders();
  assert.equal(tags.Result,decision.result);
  if(line.length>decision.through)assert.ok(tags.RookEstimate,"Additional moves must be labelled in the estimate.");
  return projection(line,truth);
}

// The oracle is withheld throughout reconstruction and comparison.
export async function evaluate(s:Session,truth:readonly string[]){
  const {game,decision}=s.view();
  if(!decision||!rankable(game,decision))return null;
  const safe=s.pgn();
  const answer=await advise(game,open,new AbortController().signal);
  if(answer.kind!=="ranked")throw new Error(answer.kind==="fallback"?answer.issue.message:"The measured comparison was interrupted.");
  const choice=answer.ranking;
  assert.ok(game.lines.includes(choice.line));
  const projected=new Chess();
  projected.loadPgn(s.pgn("estimate",undefined,choice),{strict:true});
  assert.deepEqual(projected.history(),choice.line.plies.map(p=>p.step.san));
  assert.equal(projected.getHeaders().Result,decision.result);
  assert.equal(projected.getHeaders().RookConfirmedPly,String(decision.through));
  assert.ok(projected.getHeaders().RookEstimate);
  const estimate=projection(projected.history({verbose:true}).map(m=>m.lan),truth);
  assert.equal(safe,s.pgn());
  const exact=(l:typeof choice.line)=>l.plies.length===truth.length&&l.plies.every((m,i)=>m.step.uci===truth[i]);
  return Object.freeze({offered:game.lines.some(exact),first:exact(game.lines[0]!),portable:exact(portable(game).line),
    estimate,selected:estimate==="correct",considered:choice.method!==null,engine:choice.method==="Stockfish 19 Lite",branches:game.lines.length});
}
