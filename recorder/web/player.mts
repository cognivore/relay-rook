import {session,type Session} from "../src/session.mts";
import {examples,lesson,type Example} from "../src/examples.mts";
import type {Trace} from "../src/trace.mts";
import {el,addChoice,show,input,text,disable} from "./ui.mts";

export function player(render:()=>void,failure:(reason:string)=>void){
  type Movie=Readonly<{trace:Trace;notes:readonly string[];sample:boolean;date?:number|undefined}>;
  let movie:Movie|undefined,visible:Session|undefined,generation=0,handle=0;
  const chooser=input("fixture");
  for(const e of examples)addChoice("fixture",e.id,e.title);
  function pause(){
    clearTimeout(handle);handle=0;generation++;text("run","Play");
  }
  function update(){
    if(!movie||!visible)return;
    const i=visible.view().events,n=movie.trace.events.length;
    input("seek").max=String(n);input("seek").value=String(i);
    text("cursor",i+" / "+n+" · "+(visible.view().at/1000).toFixed(2)+" s");
    disable("frameBack",i<=1);disable("frameNext",i===n);disable("last",i===n);
    const hint=movie.notes[i-1];show("story",!!hint);text("story",hint??"");
    show("fixture",movie.sample);
    render();
  }
  async function seek(next:Movie,target:number,token:number){
    const count=Math.min(next.trace.events.length,Math.max(1,target));
    const cursor=visible?.view().events??0;
    const contiguous=movie===next&&visible&&cursor<=count&&count-cursor<32;
    const s=contiguous?visible!:session(next.trace.config);
    let start=performance.now();
    for(let i=s.view().events;i<count;i++){
      if(generation!==token)return false;
      const step=s.replay(next.trace.events[i]!);
      if(step.kind==="invalid"){pause();failure("Replay stopped at event "+(i+1)+". "+step.reason);return false}
      if(i+1<count&&performance.now()-start>12){
        text("cursor","Loading "+Math.round(i/count*100)+"%");
        await new Promise<void>(done=>window.setTimeout(done,0));start=performance.now();
      }
    }
    if(token!==generation)return false;
    movie=next;visible=s;update();return true;
  }
  function go(to:number){
    pause();return movie?seek(movie,to,generation):Promise.resolve(false);
  }
  async function play(){
    if(handle){pause();return}
    pause();if(!movie||!visible)return;
    const current=movie,token=generation;
    if(visible.view().events===current.trace.events.length&&!await seek(current,1,token))return;
    if(token!==generation)return;
    const offset=performance.now()-visible.view().at;
    async function step(){
      if(!visible||token!==generation)return;
      const n=visible.view().events,events=current.trace.events;
      if(n>=events.length){pause();return}
      const delay=current.sample?800:Math.min(2500,Math.max(1,offset+events[n]!.at-performance.now()));
      text("run","Pause");
      handle=window.setTimeout(()=>{
        void seek(current,n+1,token).then(ok=>{if(ok)void step()});
      },delay);
    }
    await step();
  }
  function example(id:Example){
    pause();
    const demo=lesson(id);
    chooser.value=id;
    const m=Object.freeze({trace:demo.trace,notes:demo.notes,sample:true});
    void seek(m,1,generation);
  }
  el("frameBack").onclick=()=>go((visible?.view().events??0)-1);
  el("frameNext").onclick=()=>go((visible?.view().events??0)+1);
  el("run").onclick=()=>void play();
  const end=()=>go(movie?.trace.events.length??0);
  el("last").onclick=()=>void end();
  input("seek").oninput=()=>go(input("seek").valueAsNumber);
  chooser.onchange=()=>{const entry=examples.find(x=>x.id===chooser.value);if(entry)example(entry.id)};
  return Object.freeze({
    example,end,view:()=>visible,pause,close:()=>{pause();movie=undefined;visible=undefined},
    date:()=>movie?.date,trace:()=>movie?.trace,isExample:()=>movie?.sample??false,
    load(trace:Trace,date?:number){
      pause();return seek(Object.freeze({trace,date,notes:Object.freeze([]),sample:false}),trace.events.length,generation);
    }
  });
}
