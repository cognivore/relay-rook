// Slow, exhaustive opening test. The sender knows the line. The
// receiver sees synthetic Pro notifications and a generation change.
import assert from "node:assert/strict";
import {Chess,type Move} from "chess.js";
import {cells,index,initial,placement,position,squares,type Placement} from "../src/board.mts";
import {laboratory} from "../src/lab.mts";
import type {Injection} from "../src/faults.mts";
import {settings} from "../src/trace.mts";
import {take} from "./trial.mts";

const config=settings(take(position(initial)));
const board=(m:Move)=>take(placement(m.after.split(" ")[0]));
const moveTag=(p:Placement,from:number,to:number|null)=>{
  const q=p.split("");
  if(to!==null){
    assert.equal(q[to],".");
    q[to]=p[from]!;
  }
  q[from]=".";
  return take(cells(q.join("")));
};
const stats={pairs:0,runs:0,complete:0,partial:0,retained:0,wrong:0,wrongLive:0,unmarked:0};
const failures:string[]=[];
function run(a:Move,b:Move,reply:Move,next:Move,from:number,to:number|null,overlap:boolean){
  const line=[a,b,reply,next].map(m=>m.lan);
  const desk=laboratory(config);
  let tick=0,wrongLive=false;
  function send(action:Injection["action"],p:Placement,ply:number){
    const event=Object.freeze({action,board:p,index:tick,visible:true,why:"",at:tick*40});
    tick++;
    const {outcome,status}=desk.inject(event);
    assert.equal(outcome,action==="stale"?"stale":"accepted");
    const v=status.game;
    if(v.confirmed>ply||v.lines[0]!.plies.slice(0,v.confirmed).some((p,i)=>p.step.uci!==line[i]))wrongLive=true;
    return status;
  }
  const start=config.start.board,after=board(b),slip=moveTag(after,from,to);
  send("data",start,0);
  send("lost",start,0);send("restart",start,2);send("stale",board(a),2);
  send("data",slip,2);send("data",slip,2);
  if(overlap)send("data",moveTag(after,index(reply.from),null),2);
  send("data",board(reply),3);
  const last=board(next);
  send("data",last,4);
  const result=send("data",last,4);
  const held=moveTag(moveTag(last,60,null),4,null);
  const keys=held.split("");
  keys[27]="K";keys[36]="k";
  const signal=take(cells(keys.join("")));
  send("data",signal,4);
  tick+=74;
  const slipOut=send("tick",signal,4);
  assert.equal(slipOut.decision?.result,"1-0");
  const n=slipOut.decision.through;
  const signed=slipOut.game.lines[0]!.plies.slice(0,n);
  const exported=new Chess();
  exported.loadPgn(desk.session().pgn());
  assert.deepEqual(exported.history({verbose:true}).map(m=>m.lan),signed.map(p=>p.step.uci));
  assert.equal(exported.getHeaders().RookScore==="partial",slipOut.signature?.incomplete);
  const wrong=signed.some((p,i)=>p.step.uci!==line[i]);
  const short=n!==line.length;
  const unmarked=short&&!slipOut.signature?.incomplete;
  stats.runs++;stats.wrongLive+=Number(wrongLive);stats.wrong+=Number(wrong);
  stats.partial+=Number(short);stats.complete+=Number(!wrong&&!short);stats.unmarked+=Number(unmarked);
  stats.retained+=Number(result.game.lines.some(l=>l.plies.length===line.length&&l.plies.every((p,i)=>p.step.uci===line[i])));
  if((wrong||unmarked||wrongLive)&&failures.length<16)
    failures.push([line.join(" "),squares[from],to===null?"missing":squares[to],overlap?"lift":"landing",
      wrong?"wrong":unmarked?"unmarked":"live",signed.map(p=>p.step.uci).join(" ")].join(" / "));
}
for(const a of new Chess().moves({verbose:true})){
  for(const b of new Chess(a.after).moves({verbose:true})){
    stats.pairs++;
    // Use untouched knights, so neither the repair nor the following
    // replies can capture or move the disputed piece.
    const knight=(m:Move)=>m.piece==="n"&&m.from[1]===String(m.color==="w"?1:8)&&!m.captured;
    const reply=new Chess(b.after).moves({verbose:true}).find(knight)!;
    const next=new Chess(reply.after).moves({verbose:true}).find(knight)!;
    const p=board(b);
    for(const from of [index(a.to),index(b.to)]){
      for(const to of [null,...Array.from({length:64},(_,i)=>i)]){
        if(to!==null&&(p[to]!=="."||Math.abs(to%8-from%8)>1||Math.abs((to>>3)-(from>>3))>1))continue;
        for(const overlap of [true,false])run(a,b,reply,next,from,to,overlap);
      }
    }
  }
}
console.log(JSON.stringify({stats,failures}));
assert.equal(stats.pairs,400);
assert.equal(stats.runs,10952);
assert.equal(stats.retained,stats.runs,"The played opening must be available on replay even when the exact order is ambiguous.");
assert.equal(stats.wrong+stats.wrongLive+stats.unmarked,0,"Inspect the first disputed reconnects above. A legal PGN is insufficient.");
