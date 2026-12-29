import {compare,portable,type Ranking} from "./ranking.mts";
import type {View} from "./recorder.mts";

// One worker per signed score. The transport carries no trace, names,
// result, clocks, or board connection. Ignore analysis and ponder lines.
type Port=Readonly<{send:(command:string)=>void;close:()=>void}>;
export type Open=(receive:(line:unknown)=>void,failed:()=>void)=>Port;
type Phase="opening"|"identity"|"ready"|"search";
const reasons=Object.freeze({
  launch:"The offline engine could not start.",
  worker:"The engine stopped responding to its worker channel.",
  identity:"The worker did not identify the expected Stockfish build.",
  protocol:"The engine returned an unexpected reply.",
  outside:"The engine returned a move outside the recorder’s candidates.",
  timeout:"The offline comparison exceeded its time limit.",
});
type Issue=Readonly<{kind:keyof typeof reasons;phase:Phase;ply:number;message:string}>;
export type Advice=Readonly<{kind:"ranked";ranking:Ranking}>|Readonly<{kind:"fallback";ranking:Ranking;issue:Issue}>|Readonly<{kind:"cancelled"}>;
export function advise(view:View,open:Open,signal:AbortSignal):Promise<Advice>{
  return new Promise((resolve,reject)=>{
    const questions=compare(view,"Stockfish 19 Lite");
    let cursor=questions.next(),phase:Phase="opening",identified=false,closed=false;
    let port:Port|undefined;
    function close(){
      closed=true;
      clearTimeout(limit);
      signal.removeEventListener("abort",cancel);
      port?.close();
    }
    function cancel(){
      if(closed)return;
      close();
      resolve(Object.freeze({kind:"cancelled"}));
    }
    function finish(ranking:Ranking){
      close();
      resolve(Object.freeze({kind:"ranked",ranking}));
    }
    function fail(kind:keyof typeof reasons){
      if(closed)return;
      close();
      const ply=(cursor.done?view.common:cursor.value.ply)+1;
      const issue=Object.freeze({kind,phase,ply,message:reasons[kind]+" Rook search ranked the same candidates. Confirmed moves are unchanged."});
      try{resolve(Object.freeze({kind:"fallback",ranking:portable(view),issue}))}
      catch(cause){reject(cause)}
    }
    const limit=setTimeout(()=>fail("timeout"),8000);
    if(signal.aborted){cancel();return}
    if(cursor.done){finish(cursor.value);return}
    signal.addEventListener("abort",cancel,{once:true});
    function send(command:string){
      if(closed)return;
      try{port!.send(command)}catch{fail("worker")}
    }
    function ready(){
      phase="ready";
      send("ucinewgame");
      send("isready");
    }
    function receive(line:unknown){
      if(closed||cursor.done)return;
      if(typeof line!=="string"||line.length>8192){fail("protocol");return}
      if(line.startsWith("info ")||line.startsWith("option ")||!line)return;
      if(phase==="identity"){
        if(line.startsWith("id name ")){
          if(line!=="id name Stockfish 19 Lite WASM"){fail("identity");return}
          identified=true;
        }else if(line==="uciok"){
          if(!identified){fail("identity");return}
          send("setoption name Hash value 8");
          ready();
        }else if(line.startsWith("bestmove")||line==="readyok")fail("protocol");
        return;
      }
      const {steps}=cursor.value;
      if(phase==="ready"&&line==="readyok"){
        phase="search";
        send("position fen "+steps[0]!.before.fen);
        send("go nodes 6000 searchmoves "+steps.map(m=>m.uci).join(" "));
        return;
      }
      const reply=phase==="search"&&/^bestmove ([a-h][1-8][a-h][1-8][qrbn]?)(?: ponder [a-h][1-8][a-h][1-8][qrbn]?)?$/.exec(line);
      if(!reply){fail("protocol");return}
      const move=steps.find(m=>m.uci===reply[1]);
      if(!move){fail("outside");return}
      try{cursor=questions.next(move)}
      catch(cause){close();reject(cause);return}
      if(cursor.done)finish(cursor.value);
      else ready();
    }
    try{
      port=open(receive,()=>fail("worker"));
      if(closed){port.close();return}
      phase="identity";
      send("uci");
    }catch{fail("launch")}
  });
}
