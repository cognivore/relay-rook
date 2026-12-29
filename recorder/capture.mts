import {appendFile,mkdtemp,open,rename,writeFile} from "node:fs/promises";
import {createConnection} from "node:net";
import {join} from "node:path";
import {initial,invalid,ok,position,type Parsed} from "./src/board.mts";
import {relay} from "./src/chessnut.mts";
import {table,type Input} from "./src/table.mts";
import {replay,type Session} from "./src/session.mts";
import {defaultHold,header,maxChars,parseTrace,settings,validHold,type Start} from "./src/trace.mts";

export type Options=Readonly<{config:Start;parent:string;source:Readonly<{kind:"relay"|"replay";path:string}>}>;
export function options(args:readonly string[],socket:string):Parsed<Options>{
  let parent=".",fen=initial,device=socket,trace="",hold:number|null=defaultHold;
  const seen=new Set<string>();
  for(let i=0;i<args.length;i++){
    const option=args[i]!;
    if(seen.has(option))return invalid("Specify each recording option once.");
    seen.add(option);
    if(option==="--black"||option==="--tournament")continue;
    if(!["--fen","--out","--socket","--replay","--hold-ms"].includes(option))
      return invalid("Unknown option. Run with --help to list the recording options.");
    const v=args[++i];
    if(!v||v.startsWith("--"))return invalid("Supply a value after "+option+".");
    if(option==="--fen")fen=v;
    else if(option==="--out")parent=v;
    else if(option==="--socket")device=v;
    else if(option==="--replay")trace=v;
    else{
      if(v!=="manual"&&!/^[0-9]{3,5}$/.test(v))return invalid("Choose a whole number of milliseconds or manual.");
      hold=v==="manual"?null:Number(v);
    }
  }
  if(trace&&[...seen].some(k=>!["--replay","--out"].includes(k)))return invalid("A replay uses its saved settings. Only --out can accompany --replay.");
  if(!validHold(hold))return invalid("Choose 250 to 60,000 milliseconds, or manual.");
  const p=position(fen);
  if(p.kind==="invalid")return p;
  const config=settings(p.value,seen.has("--tournament")?"tournament":"casual",seen.has("--black")?"black":"white",hold);
  return ok(Object.freeze({config,parent,source:Object.freeze(trace?{kind:"replay" as const,path:trace}:{kind:"relay" as const,path:device})}));
}

type Report=(message:string)=>void;
async function snapshot(dir:string,name:string,text:string){
  const path=join(dir,name);
  await writeFile(path+".part",text,{mode:0o600,flush:true});
  await rename(path+".part",path);
}
async function createArchive(parent:string,game:Session,report:Report){
  const dir=await mkdtemp(join(parent,"RookScore-"));
  const file=join(dir,"trace.rook");
  await writeFile(file,header(game.config)+"\n",{mode:0o600,flag:"wx",flush:true});
  report("Recording in "+dir);
  let saved=0,revision=-1;
  async function flush(){
    const {events,cuts,revision:rev,decision,game:v}=game.view();
    const scores=rev===revision?null:[game.pgn(),game.pgn("live"),game.pgn("estimate")] as const;
    const update:string[]=[];
    for(let i=saved;i<events;i++){
      const entry=game.event(i);
      if(!entry)throw new Error("The session lost an accepted report before publication. Preserve the last trace.");
      update.push(JSON.stringify(entry));
    }
    if(update.length)await appendFile(file,update.join("\n")+"\n",{flush:true});
    saved=events;
    if(scores){
      await snapshot(dir,"confirmed.pgn",scores[0]);
      await snapshot(dir,"live.pgn",scores[1]);
      await snapshot(dir,"estimate.pgn",scores[2]);
      revision=rev;
      report((decision?"Signed "+decision.result:v.stage)+" · "+(decision?.through??v.confirmed)+" confirmed · "+v.common+" shared · "+cuts+" breaks");
    }
  }
  return {flush,pending:()=>game.view().events-saved};
}

async function imported(path:string):Promise<Parsed<Session>>{
  const file=await open(path,"r");
  try{
    const meta=await file.stat();
    if(!meta.isFile()||meta.size>maxChars)return invalid("Choose a regular .rook trace up to 32 MiB.");
    const bytes=Buffer.alloc(meta.size+1);
    let n=0;
    while(n<bytes.length){
      const {bytesRead}=await file.read(bytes,n,bytes.length-n,n);
      if(!bytesRead)break;
      n+=bytesRead;
    }
    if(n!==meta.size)return invalid("The recording changed while it was being read. Replay a stable copy.");
    let raw="";
    try{raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,n))}
    catch(cause){if(!(cause instanceof TypeError))throw cause;return invalid("The recording needs UTF-8 text. Export a fresh trace.")}
    const parsed=parseTrace(raw);
    return parsed.kind==="ok"?replay(parsed.value):parsed;
  }finally{await file.close()}
}

export async function capture(opts:Options,report:Report,stop:AbortSignal){
  if(opts.source.kind==="replay"){
    const result=await imported(opts.source.path);
    if(result.kind==="invalid")return result;
    const writer=await createArchive(opts.parent,result.value,report);
    await writer.flush();
    return ok(result.value.view());
  }
  const desk=table(opts.config);
  const source=createConnection({path:opts.source.path});
  const since=performance.now();
  let last:Session|undefined,writer:Awaited<ReturnType<typeof createArchive>>|undefined;
  let saving:Promise<void>|undefined,failure:unknown,closed=false;
  let buf="",discard=false;
  function fail(cause:unknown){
    if(!failure)failure=cause;
    source.destroy();
  }
  const games:Session[]=[];
  async function drain(){
    while(games.length){
      const s=games[0]!;
      if(!writer||last!==s){
        writer=await createArchive(opts.parent,s,report);last=s;
      }
      if(writer.pending())await writer.flush();
      if(writer.pending())continue;
      if(games.length>1)games.shift();
      else return;
    }
  }
  function publish(){
    const s=desk.current();
    if(games.at(-1)!==s)games.push(s);
    if(games.length>64||games.reduce((n,g)=>n+(g===last&&writer?writer.pending():g.view().events),0)>2048){
      fail(new Error("Storage cannot keep up with the live reports. Capture stopped. Check free space and preserve the trace."));return;
    }
    if(!saving&&!failure)saving=drain().catch(fail).finally(()=>{saving=undefined});
  }
  function offer(input:Input){
    const result=desk.offer(input,performance.now()-since);
    if(result.kind==="invalid"){
      if("board" in input){
        report(result.reason);
        const rejected=desk.offer({kind:"rejected"},performance.now()-since);
        if(rejected.kind==="ok"){publish();return}
      }
      fail(new Error(result.reason));return;
    }
    if(result.value.events&&(last!==desk.current()||writer?.pending()))publish();
  }
  function read(line:string){
    const r=relay(line);
    if(r.kind==="invalid"){offer({kind:"rejected"});return}
    const signal=r.value;
    if(signal.event==="frame")offer(signal.frame);
    else if(signal.event==="fault"||signal.event==="disconnect"||signal.event==="idle"){
      offer({kind:"disconnect"});
      report(signal.event==="fault"?"Relay error. Waiting for a fresh report.":"Waiting for the board.");
    }
  }
  const end=()=>{source.end();source.destroy()};
  if(stop.aborted)end();else stop.addEventListener("abort",end,{once:true});
  source.on("error",fail);
  source.once("connect",()=>{
    // The only outbound relay operation. Never initialise, drive or disconnect the user's board.
    source.write('{"op":"status"}\n');
    report("Listening for live Relay Rook reports.");
  });
  source.setEncoding("utf8");
  source.on("data",(chunk:string)=>{
    try{
      for(let i=0;i<chunk.length;i++){
        const c=chunk[i]!;
        if(c==="\n"){
          if(discard)offer({kind:"rejected"});else read(buf);
          discard=false;buf="";
        }else if(buf.length>=2048)discard=true;
        else if(!discard)buf+=c;
        if(failure)break;
      }
    }catch(cause){fail(cause)}
  });
  const timer=setInterval(()=>{
    try{if(!closed&&desk.current().view().signal)offer({kind:"tick"})}catch(cause){fail(cause)}
  },25);
  await new Promise<void>(resolve=>source.once("close",()=>resolve()));
  closed=true;
  clearInterval(timer);stop.removeEventListener("abort",end);
  if(!failure){
    if(buf||discard)offer({kind:"rejected"});
    if(desk.connected())offer({kind:"disconnect"});
  }
  await saving;
  if(failure)throw failure;
  if(desk.current().view().events)await drain();
  return ok(desk.current().view());
}
