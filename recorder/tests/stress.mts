import {Chess} from "chess.js";
import assert from "node:assert/strict";
import {cells,initial,position,type Placement} from "../src/board.mts";
import {select,tournament,turn,type Turn,type Match} from "./broadcast.mts";
import {settings} from "../src/trace.mts";
import {decode} from "../src/chessnut.mts";
import {synthetic} from "../src/examples.mts";
import {session} from "../src/session.mts";
import {results} from "../src/result.mts";
import {discrepancies} from "../src/disturbance.mts";
import {summary} from "../src/metrics.mts";
import {take} from "./trial.mts";

const root=take(position(initial));
const modes=Object.freeze(["direct","capture","handoff","missing","offset","pairs","sliding","mixed","variable"] as const);
function initialSeed(){
  const arg=process.argv.find(v=>v.startsWith("--seed="))?.slice(7);
  if(arg===undefined)return 0x989311;
  if(!/^\d{1,10}$/.test(arg)||Number(arg)>0xffffffff)throw new Error("Supply an unsigned 32-bit decimal seed for reproducible tests.");
  return Number(arg);
}
const seedInput=initialSeed();
type Mode=typeof modes[number];
const change=(board:Placement,k:number,v=".")=>take(cells(board.slice(0,k)+v+board.slice(k+1)));
function games(count:number){
  let seed=seedInput;
  const sample=(n:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n};
  const all:Turn[][]=[];
  for(let n=0;n<count;n++){
    const g=new Chess(),game:Turn[]=[];
    for(let j=0;j<80&&!g.isGameOver();j++){
      const choices=g.moves({verbose:true});
      const castles=choices.filter(m=>m.isKingsideCastle()||m.isQueensideCastle());
      const captures=choices.filter(m=>!!m.captured);
      const pool=castles.length?castles:captures.length&&sample(3)===0?captures:choices;
      const m=pool[sample(pool.length)]!;
      g.move(m.san);
      game.push(turn(m));
    }
    all.push(game);
  }
  return Object.freeze(all.map((g,id)=>Object.freeze({id,line:Object.freeze(g),result:results[id%3]!})));
}
function noise(value:number){
  let state=value>>>0||1;
  return (n:number)=>{
    state^=state<<13;state^=state>>>17;state^=state<<5;
    return Math.floor((state>>>0)/4294967296*n);
  };
}

function variable(line:readonly Turn[],choose:(width:number)=>number,send:(b:Placement,i:number,landed?:boolean)=>void){
  for(let i=0;i<line.length;){
    const first=line[i]!,k=choose(10),remaining=line.length-i;
    if(k<3&&remaining>=3){
      const steps=Math.min(1+choose(4),remaining-1),span=line.slice(i,i+steps+1);
      const options:Readonly<{from:number;to:number}>[]=[];
      for(let from=0;from<64;from++){
        const piece=first.before[from]!;
        if(piece==="."||piece.toLowerCase()==="k"||!span.every(m=>m.after[from]===piece))continue;
        if(k===0){options.push(Object.freeze({from,to:-1}));continue}
        for(const delta of [-9,-8,-7,-1,1,7,8,9]){
          const to=from+delta;
          if(Math.abs(to%8-from%8)<=1&&first.before[to]==="."&&span.every(m=>m.after[to]==="."))
            options.push(Object.freeze({from,to}));
        }
      }
      const option=options[choose(options.length)];
      if(option){
        const {from,to}=option;
        const misplaced=(board:Placement)=>to<0?change(board,from):change(change(board,from),to,board[from]!);
        send(misplaced(first.before),i);
        for(const m of span.slice(0,-1))send(misplaced(m.after),++i,true);
        const reply=span.at(-1)!;
        send(change(misplaced(reply.before),reply.from),i);
        if(choose(2))send(change(reply.before,reply.from),i);
        send(reply.after,++i,true);
        continue;
      }
    }
    if(k===3&&remaining>=2){i+=2;send(line[i-1]!.after,i,true);continue}
    if(k===4&&remaining>=2){
      const run=Math.min(2+choose(4),remaining);
      for(let j=1;j<run;j++){
        const m=line[i++]!;
        send(change(m.after,line[i]!.from),i,true);
      }
      send(line[i]!.after,++i,true);continue;
    }
    if(k<8){
      const victim=choose(2)&&first.victim!==null?first.victim:null;
      const ahead=victim===null?first.before:change(first.before,victim);
      if(victim!==null)send(ahead,i);
      const carried=change(ahead,first.from);send(carried,i);
      if(victim===null&&first.victim!==null)send(change(carried,first.victim),i);
    }
    send(first.after,++i,true);
  }
}
function output(line:readonly Turn[],mode:Mode,n:number){
  const samples:Array<Readonly<{board:Placement;ply:number;landed:boolean}>>=[];
  const send=(board:Placement,ply:number,landed=false)=>samples.push(Object.freeze({board,ply,landed}));
  send(root.board,0);
  if(mode==="variable")variable(line,noise(seedInput^Math.imul(n+1,0x5bd1e995)),send);
  else for(const [i,m]of line.entries()){
    const next=line[i+1];
    if(mode==="mixed"&&next){
      // The scorekeeper sees no clean position between turns. A stationary
      // tag is knocked out for three plies. A reply starts before it returns.
      const phase=i%12;
      const span=line.slice(i-phase,i-phase+5),first=span[0]!.before;
      const k=first.split("").findIndex((c,k)=>c!=="."&&c.toLowerCase()!=="k"&&
        span.every(t=>t.after[k]===c)&&k%8!==7&&first[k+1]==="."&&span.every(t=>t.after[k+1]==="."));
      if(phase<3&&k>=0){
        const moved=(b:Placement)=>i%24<12?change(b,k):change(change(b,k),k+1,b[k]!);
        if(!phase)send(moved(m.before),i);
        send(moved(m.after),i+1,true);
        if(phase===2)send(change(moved(m.after),next.from),i+1);
        continue;
      }
      if(phase===3||phase===4||phase===9){
        send(change(m.after,next.from),i+1,true);continue;
      }
      if(phase===6)continue;
      if(phase===10){
        if(m.victim!==null)send(change(m.before,m.victim),i);
        send(change(m.before,m.from),i);
      }
    }
    if(mode==="capture"){
      let held=m.before;
      if(m.victim!==null&&i%2===0){held=change(held,m.victim);send(held,i)}
      held=change(held,m.from);send(held,i);
      if(m.victim!==null&&i%2===1)send(change(held,m.victim),i);
    }
    if(mode==="pairs"&&i%2===0&&next)continue;
    if(mode==="handoff"&&next){
      send(change(m.after,next.from),i+1,true);continue;
    }
    if((mode==="missing"||mode==="offset")&&i%8<4&&next){
      const span=line.slice(i-i%8,i-i%8+5),first=span[0]!.before;
      const stationary=first.split("").findIndex((c,k)=>c!=="."&&span.every(t=>t.after[k]===c)&&
        (mode==="missing"||(k%8!==7&&first[k+1]==="."&&span.every(t=>t.after[k+1]==="."))));
      if(stationary>=0){
        const disturb=(b:Placement)=>mode==="missing"?change(b,stationary):
          change(change(b,stationary),stationary+1,b[stationary]!);
        if(i%8===0)send(disturb(m.before),i);
        send(disturb(m.after),i+1,true);continue;
      }
    }
    if(mode==="sliding"){
      const dx=m.to%8-m.from%8,dy=(m.to>>3)-(m.from>>3),steps=Math.max(Math.abs(dx),Math.abs(dy));
      if(steps>1&&(dx===0||dy===0||Math.abs(dx)===Math.abs(dy))){
        const via=m.to-Math.sign(dx)-8*Math.sign(dy);
        if(m.before[via]===".")send(change(change(m.before,m.from),via,m.before[m.from]!),i);
      }
    }
    send(m.after,i+1,true);
  }
  const end=line.at(-1)!.after;
  send(end,line.length);send(end,line.length);
  return Object.freeze(samples);
}
const size=process.argv.includes("--long")?120:12;
const failed=process.argv.includes("--issues");
const detail=process.argv.find(v=>v.startsWith("--case="))?.slice(7);
const limited=detail?.match(/:(\d{1,4})$/);
const focus=limited?Number(limited[1]):undefined;
const selection=select(process.argv.find(v=>v.startsWith("--blitz="))?.slice(8),process.argv.find(v=>v.startsWith("--split="))?.slice(8));
if(detail&&!modes.some(m=>detail===m||detail===m+":"+focus))throw new Error("Choose a known test and optional zero-based game number.");
if(!selection&&focus!==undefined&&focus>=120)throw new Error("A synthetic batch has up to 120 games. Select 0 to 119.");
const issued=selection?await tournament(selection,focus):null;
const corpus:readonly Match[]=issued?.games??games(focus!==undefined?focus+1:size);
const records=[];
for(const mode of modes){
  let plies=0,landings=0,correctNow=0,wrongCommitted=0,exact=0,retained=0,bad=0,late=0,estimate=0;
  let signedExact=0,signedWrong=0,flagged=0,wrongUnmarked=0,unmarkedShort=0;
  const faults:Readonly<{game:number;ply:number;at:number;phase:"read"|"sign"|"final"|"short"}>[]=[];
  const times:number[]=[];
  for(const {id:n,line,result}of corpus){
    if(detail&&detail!==mode&&detail!==mode+":"+n)continue;
    const s=session(settings(root)),truth=line.map(m=>m.uci);
    let warned=false,tracked=false;
    plies+=truth.length;
    const stream=output(line,mode,n);
    let at=0;
    const wait=noise(seedInput+31*n);
    for(const [i,f]of stream.entries()){
      at+=mode==="variable"?8+wait(26)+(stream[i-1]?.landed?50+wait(730):0):12;
      if(i===stream.length-1)at+=1500;
      const packet=mode==="variable"?synthetic(f.board):undefined;
      const begin=performance.now();
      const board=packet?take(decode(packet)).board:f.board;
      const status=take(s.sample(board,at,"simulation"));
      times.push(performance.now()-begin);
      assert.equal(board,f.board);
      const v=status.game;
      if(detail&&detail!==mode){
        const truthBoard=line[f.ply-1]?.after??root.board;
        const noise=discrepancies(truthBoard,f.board).map(d=>d.square+d.expected+">"+d.reported).join(" ");
        const steps=v.lines[0]!.plies;
        const first=steps.findIndex((p,j)=>p.step.uci!==truth[j]);
        console.log(f.ply,f.landed?"land":"touch",truth[f.ply-1],"[" +noise+"]",v.stage,v.common,v.confirmed,
          first<0?"-":first+1,steps.slice(-3).map(p=>p.step.uci).join(" "),v.lines.length,"r"+v.restore,"tail"+v.possibleEnd.map(l=>l.plies.length).join("/"),v.note);
      }
      if(f.landed){
        landings++;
        const steps=v.lines[0]!.plies;
        const good=v.common===f.ply&&steps.slice(0,v.common).every((p,j)=>p.step.uci===truth[j]);
        const wrong=v.confirmed>f.ply||steps.slice(0,v.confirmed).some((p,j)=>p.step.uci!==truth[j]);
        if(failed&&wrong&&detail===mode&&!warned){
          const k=steps.findIndex((p,j)=>p.step.uci!==truth[j]);
          console.log(mode,n,f.ply,k+1,line[k]?.uci,steps[k]?.step.uci,steps[k]?.origin,v.stage);
          warned=true;
        }
        if(wrong){
          wrongCommitted++;
          if(!tracked){
            const first=steps.slice(0,v.confirmed).findIndex((p,j)=>j>=f.ply||p.step.uci!==truth[j]);
            faults.push(Object.freeze({game:n,ply:first+1,at:f.ply,phase:"read"}));tracked=true;
          }
        }
        if(good)correctNow++;
        if(failed&&!good&&!warned){
          warned=true;
          if(n<5)console.log(mode,n,f.ply,v.stage,truth.slice(Math.max(0,f.ply-5),f.ply).join(" "),steps.slice(-5).map(x=>x.step.uci).join(" "),v.lines.length,"r"+v.restore,"tail"+v.possibleEnd.map(l=>l.plies.length).join("/"),v.note);
        }
      }
    }
    const v=s.view().game;
    const fits=[...v.lines,...v.possibleEnd].some(l=>l.plies.length===truth.length&&l.plies.every((p,i)=>p.step.uci===truth[i]));
    if(fits)retained++;
    const tentative=new Chess();tentative.loadPgn(s.pgn("estimate"));
    const estimated=tentative.history({verbose:true});
    if(estimated.length===truth.length&&estimated.every((m,i)=>m.lan===truth[i]))estimate++;
    if(v.confirmed===truth.length&&v.lines[0]!.plies.slice(0,v.confirmed).every((p,i)=>p.step.uci===truth[i]))exact++;
    else if(v.confirmed&&v.lines[0]!.plies.slice(0,v.confirmed).some((p,j)=>p.step.uci!==truth[j]))bad++;
    else late++;
    if(failed&&fits&&v.confirmed!==truth.length)console.log("Pending",mode,n,v.stage,v.confirmed,v.lines.length,v.reviewFrom,v.uncertainFrom,v.note);
    if(failed&&!fits)console.log("Diverged",mode,n,v.stage,v.confirmed,v.lines[0]!.plies.findIndex((p,j)=>p.step.uci!==truth[j])+1);
    const pg=new Chess();pg.loadPgn(s.pgn());
    assert.deepEqual(pg.history({verbose:true}).map(m=>m.lan),v.lines[0]!.plies.slice(0,v.confirmed).map(p=>p.step.uci));
    const wrong=v.lines[0]!.plies.slice(0,v.confirmed).findIndex((p,i)=>p.step.uci!==truth[i]);
    if(wrong>=0)faults.push(Object.freeze({game:n,ply:wrong+1,at:truth.length,phase:"final"}));
    const pair=results.indexOf(result);
    const sites=pair===0?[27,36]:pair===1?[28,35]:issued?[[35,36],[27,28],[27,35],[28,36]][n%4]!:[35,36];
    const white=sites[issued?n%2:0]!,black=sites[issued?1-n%2:1]!;
    const final=line.at(-1)!.after;
    const centre=final.replace(/[kK]/g,".").split("");
    centre[white]="K";centre[black]="k";
    let clock=v.at;
    if(issued){
      const first=n%4<2?"K":"k",other=first==="K"?"k":"K";
      const one=change(final,final.indexOf(first));
      const both=change(one,one.indexOf(other));
      const place=first==="K"?white:black;
      const readings=n%3===0?[one,both,change(both,place,first)]:
        n%3===1?[one,change(one,place,first),change(both,place,first)]:[];
      for(const b of readings){
        const next=take(s.sample(take(decode(synthetic(b))).board,clock+=60,"simulation")).game;
        if(focus!==undefined)console.log("Arrange",next.stage,next.common,next.confirmed,next.lines[0]!.plies.at(-1)?.step.uci,next.note);
      }
    }
    const placed=take(s.sample(take(cells(centre.join(""))),clock+12,"simulation"));
    assert.equal(take(s.advance(placed.at+2999)).decision,null);
    const signed=take(s.advance(placed.at+3000));
    assert.equal(signed.decision?.result,result);
    assert.equal(signed.signature?.heldMs,3000);
    if(signed.signature?.incomplete)flagged++;
    const selected=signed.game.lines[0]!.plies.slice(0,signed.decision!.through);
    const incorrect=selected.findIndex((p,i)=>p.step.uci!==truth[i]);
    if(issued){
      const slip=new Chess();slip.loadPgn(s.pgn());
      assert.equal(slip.getHeaders().Result,result);
      assert.deepEqual(slip.history({verbose:true}).map(m=>m.lan),selected.map(p=>p.step.uci));
    }
    if((failed||focus!==undefined)&&(selected.length!==truth.length||incorrect>=0||signed.signature?.incomplete))
      console.log("Signature",n,truth.length,selected.length,incorrect+1,signed.signature?.incomplete,truth.slice(-3).join(" "),selected.slice(-3).map(p=>p.step.uci).join(" "),signed.game.note);
    if(incorrect>=0){
      if(!signed.signature?.incomplete)wrongUnmarked++;
      faults.push(Object.freeze({game:n,ply:incorrect+1,at:truth.length,phase:"sign"}));signedWrong++;
    }else if(selected.length===truth.length)signedExact++;
    else if(!signed.signature?.incomplete){
      faults.push(Object.freeze({game:n,ply:selected.length+1,at:truth.length,phase:"short"}));
      unmarkedShort++;
    }
  }
  if(detail&&detail!==mode&&detail!==mode+":"+focus)continue;
  const t=summary(times)!;
  const fixed=(x:number)=>Number(x.toFixed(4));
  records.push({mode,games:focus===undefined?corpus.length:1,plies,landings,correctNow,wrongCommitted,exact,retained,bad,late,estimate,
    signedExact,signedWrong,flagged,wrongUnmarked,unmarkedShort,faults,reports:times.length,p50:fixed(t.p50),p95:fixed(t.p95),p99:fixed(t.p99),max:fixed(t.maximum)});
}
console.log(JSON.stringify({seed:seedInput,node:process.version,source:issued?.source,records},null,2));
