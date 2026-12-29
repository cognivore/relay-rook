// Slow test. The source supplies only legal moves and a result. The board
// interpreter receives timed placements, never the oracle or intended move.
import assert from "node:assert/strict";
import {Chess} from "chess.js";
import {cells,initial,position,squares,type Placement} from "../src/board.mts";
import {settings,type Sample} from "../src/trace.mts";
import {scans,transmit,type Injection} from "../src/faults.mts";
import {sweep} from "../src/latency.mts";
import {laboratory} from "../src/lab.mts";
import {warning} from "../src/warning.mts";
import {summary} from "../src/metrics.mts";
import {select,tournament,type Match} from "./broadcast.mts";
import {take} from "./trial.mts";
import {rated} from "./ratings.mts";
import {ending,evaluate} from "./adjudicate.mts";
import {detour} from "./off-axis.mts";

const modes=Object.freeze(["slide","overshoot","knight","asymmetric","sweep","burst","freeze","combined","detour"] as const);
type Mode=typeof modes[number];
const config=settings(take(position(initial)));
function random(seed:number){
  let x=seed>>>0||1;
  return (n:number)=>{
    x^=x<<13;x^=x>>>17;x^=x<<5;
    return Math.floor((x>>>0)/4294967296*n);
  };
}
function physical(game:Match,mode:Mode,seed:number){
  const pick=random(seed);
  const bend=random(seed^0x2c9e17);
  const reports:Sample[]=[];
  let at=0,crossings=0,overshoots=0;
  function show(board:Placement,ms:number){
    at+=ms;
    reports.push(Object.freeze({at,board,kind:"sample",format:"simulation"}));
  }
  show(config.start.board,0);
  for(const m of game.line){
    const tag=m.before[m.from]!,piece=tag.toLowerCase();
    const dx=m.to%8-m.from%8,dy=(m.to>>3)-(m.from>>3);
    const unit=Math.sign(dx)+8*Math.sign(dy);
    const distance=Math.max(Math.abs(dx),Math.abs(dy));
    const slide="rbqp".includes(piece)&&m.uci.length===4;
    const path:number[]=[];
    if(slide)for(let n=1;n<distance;n++)path.push(m.from+unit*n);
    if((mode==="knight"||mode==="combined")&&piece==="n"){
      const a=m.from+unit,b=m.from+(Math.abs(dx)===2?Math.sign(dx):8*Math.sign(dy));
      if(m.before[a]===".")path.push(a);
      else if(m.before[b]===".")path.push(b);
    }
    const beyond=m.to+unit;
    const drift=slide&&mode!=="slide"&&mode!=="knight"&&mode!=="detour"&&
      Math.abs(beyond%8-m.to%8)<=1&&beyond>=0&&beyond<64&&m.before[beyond]==="."&&pick(3)===0;
    if(drift){path.push(m.to,beyond);overshoots++}
    const wait=80+pick(390),pace=pick(4)===0?98+pick(210):11+pick(54);
    let delay=wait;
    const carried=m.before.split("");
    if(m.victim!==null){
      carried[m.victim]=".";
      show(take(cells(carried.join(""))),delay);
      delay=10+pick(70);
    }
    carried[m.from]=".";
    const route=mode==="detour"?detour(m,path,bend):path;
    if(!slide&&!route.length&&pick(2)===1){
      show(take(cells(carried.join(""))),delay);delay=10+pick(90);
    }
    for(const via of route){
      assert.equal(carried[via],".",m.uci+" passed through an occupied square");
      carried[via]=tag;
      const passed=take(cells(carried.join("")));
      show(passed,delay);crossings++;
      if(pick(3)===0)show(passed,5+pick(13));
      carried[via]=".";delay=pace;
    }
    show(m.after,delay);
  }
  const final=game.line.at(-1)!.after;
  show(final,650);
  const centre=final.replace(/[kK]/g,".").split("");
  const [i,j]=game.result==="1-0"?[27,36]:game.result==="0-1"?[28,35]:[27,28];
  centre[i]=game.id%2===0?"K":"k";centre[j]=game.id%2===0?"k":"K";
  show(take(cells(centre.join(""))),1350);
  return Object.freeze({reports:Object.freeze(reports),overshoots,crossings});
}
async function trial(game:Match,mode:Mode,seed:number,detail:boolean,compare:boolean){
  const {reports,overshoots,crossings}=physical(game,mode,seed);
  const pick=random(seed^0x63d21);
  const scan=mode==="sweep"||mode==="combined";
  const stagger=mode==="asymmetric"||mode==="combined";
  const period=scan?30+pick(80):0;
  const place=stagger?pick(85):0,clear=stagger?pick(90):0;
  const delay=stagger?80+pick(421):0;
  const frames=scan?sweep(reports,period,place,clear,seed):scans(reports,period,place,clear);
  const desk=laboratory(config),w=warning();
  const profile=mode==="combined"?(pick(2)===0?"burst":"freeze"):mode==="burst"||mode==="freeze"?mode:"clean";
  const times:number[]=[];
  let wrongLive=0,beeps=0;
  let last=config.start.board;
  function send(e:Injection){
    const at=e.at+delay;
    if(w.tick(at-1,at-1)==="warn")beeps++;
    const start=performance.now();
    const {status:v,outcome}=desk.inject(Object.freeze({...e,at}));
    times.push(performance.now()-start);
    assert.equal(outcome,"accepted");
    if(e.action==="data")w.sample(v,at,at);
    const line=v.game.lines[0]!.plies;
    if(!wrongLive){
      const first=line.findIndex((p,k)=>k<v.game.confirmed&&p.step.uci!==game.line[k]?.uci);
      if(first>=0)wrongLive=first+1;
    }
    if(detail&&e.action==="data"&&e.board!==last){
      const changes=squares.flatMap((s,i)=>last[i]===e.board[i]?[]:[s+e.board[i]]).join(" ");
      console.error(at,changes,v.game.stage,v.game.confirmed,line.length,line.slice(-5).map(p=>p.step.uci).join(" "),v.game.note);
    }
    last=e.board;
  }
  transmit(frames,profile,seed,3000,Object.freeze({send}));
  const due=desk.session().view().signal?.due;
  assert.ok(due!=null,mode+" game "+game.id+" did not see the players' king gesture");
  const {status}=desk.inject(Object.freeze({action:"tick",at:due,board:last,index:frames.length,visible:true,why:""}));
  assert.equal(status.decision?.result,game.result,mode+" game "+game.id+" signed the wrong result");
  const pgn=new Chess();
  pgn.loadPgn(desk.session().pgn());
  const line=pgn.history({verbose:true}).map(m=>m.lan),truth=game.line.map(m=>m.uci);
  assert.equal(pgn.getHeaders().Result,game.result);
  assert.equal(status.decision?.through,line.length);
  const first=line.findIndex((m,i)=>m!==truth[i]);
  const wrong=first>=0,short=!wrong&&line.length<truth.length;
  if(detail)console.error("Played",truth.join(" "),"Signed",line.join(" "));
  const focus=wrong?first:short?line.length:Math.max(0,wrongLive-1);
  const ranking=compare?await evaluate(desk.session(),truth):null;
  // On an undisputed score the estimate and signed line are identical.
  const estimate=compare?ranking?.estimate??(status.signature?.incomplete?ending(desk.session(),truth):
    wrong?"wrong":short?"short":"correct"):null;
  return Object.freeze({id:game.id,crossings,overshoots,ranking,estimate,times:Object.freeze(times),wrong,short,wrongLive,beeps,
    unmarked:(wrong||short)&&!status.signature?.incomplete,ply:focus+1,actual:line[focus]??null,expected:truth[focus]??null});
}

function arg(key:string){return process.argv.find(x=>x.startsWith("--"+key+"="))?.slice(key.length+3)}
function integer(label:string,value:string,maximum:number){
  if(!/^\d{1,10}$/.test(value)||Number(value)>maximum)
    throw new RangeError("Choose a whole "+label+" from 0 to "+maximum+" to reproduce a handling test.");
  return Number(value);
}
const seed=integer("seed",arg("seed")??"39247",0xffffffff);
const target=arg("game"),id=target===undefined?undefined:integer("game number",target,9999);
const mode=arg("mode");
if(mode&&!modes.some(m=>mode===m))throw new Error("Choose a handling test from "+modes.join(", ")+".");
const level=arg("rated");
if(level!==undefined&&arg("blitz")!==undefined)throw new Error("Choose one of --rated and --blitz so a sample has a single source.");
const {source,games}=level!==undefined?await rated(level,arg("split"),id):await tournament(select(arg("blitz")??"2024",arg("split"))!,id);
const compare=level!==undefined||process.argv.includes("--compare");
const records=[];
for(const name of modes){
  // Keep the default handling sweep and its Rust worker output compatible.
  if(mode?name!==mode:name==="detour")continue;
  const times:number[]=[],issues=[];
  let short=0,wrong=0,live=0,beeps=0,unmarked=0,crossings=0,overshoots=0;
  const rankings=[];
  const estimates=compare?{correct:0,wrong:0,short:0}:null;
  for(const game of games){
    const {times:elapsed,...r}=await trial(game,name,(seed^Math.imul(game.id+1,0x5bd1e995))>>>0,id!==undefined,compare);
    if(r.ranking)rankings.push(r.ranking);
    if(estimates){
      assert.ok(r.estimate);
      estimates[r.estimate]++;
    }
    for(const t of elapsed)times.push(t);
    if(r.wrong||r.short||r.wrongLive||r.beeps)issues.push(r);
    short+=Number(r.short);wrong+=Number(r.wrong);live+=Number(!!r.wrongLive);
    beeps+=r.beeps;unmarked+=Number(r.unmarked);crossings+=r.crossings;overshoots+=r.overshoots;
  }
  records.push({mode:name,games:games.length,correct:games.length-short-wrong,wrong,short,unmarked,live,beeps,crossings,overshoots,timing:summary(times),rankings,estimates,issues});
}
const passed=!records.some(r=>r.wrong||r.unmarked||r.beeps);
console.log(JSON.stringify({seed,node:process.version,source,records,passed}));
// Keep completed partitions with their measurement failures for diagnosis.
// Crashes, invalid outcomes, and incomplete input always stop the worker.
if(!passed&&!process.argv.includes("--measure"))process.exitCode=1;
