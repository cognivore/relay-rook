import {initial,position,type Placement} from "../src/board.mts";
import {display} from "./board.mts";
import {label,glyph} from "../src/diagram.mts";
import {discrepancies} from "../src/disturbance.mts";
import {current,type Ply} from "../src/recorder.mts";
import {explanation} from "../src/ranking.mts";
import {notation} from "../src/score.mts";
import type {Advice} from "../src/uci.mts";
import type {Session} from "../src/session.mts";
import {settings,validHold,type Start} from "../src/trace.mts";
import type {Result} from "../src/result.mts";

export const el=(id:string)=>{
  const node=document.getElementById(id);
  if(!node)throw new Error("App layout is incomplete. Missing control "+id+". Reopen a complete build.");
  return node;
};
export const input=(id:string)=>el(id) as HTMLInputElement;
export const dialog=(id:string)=>el(id) as HTMLDialogElement;
export const list=(selector:string)=>[...document.querySelectorAll<HTMLButtonElement>(selector)];
export const show=(id:string,visible:boolean)=>{el(id).hidden=!visible};
export const text=(id:string,s:string)=>{const node=el(id);if(node.textContent!==s)node.textContent=s};
export const disable=(id:string,flag:boolean)=>{(el(id) as HTMLButtonElement).disabled=flag};
export function button(title:string,fn:()=>void){
  const b=document.createElement("button");b.type="button";b.textContent=title;b.onclick=fn;
  return b;
}
export function addChoice(id:string,value:string,title:string){
  const o=document.createElement("option");o.value=value;o.text=title;el(id).append(o);
}
export const title=(result:Result)=>result==="1-0"?"White wins":result==="0-1"?"Black wins":"Draw";
export function ask(question:string,details:string,fn:()=>void){
  const d=dialog("confirm");text("question",question);text("consequence",details);
  el("yes").onclick=()=>{d.close();fn()};
  el("no").onclick=()=>d.close();d.showModal();
}
export function drawSettings(config:Start){
  input("fen").value=config.start.fen;
  input("bottom").value=config.bottom;input("rule").value=config.mode;
  input("automatic").checked=config.holdMs!==null;
  input("seconds").value=String((config.holdMs??3000)/1000);
  input("seconds").disabled=config.holdMs===null;
  el("standard").onclick=()=>{input("fen").value=initial};
  input("automatic").onchange=()=>{input("seconds").disabled=!input("automatic").checked};
  el("signs").innerHTML=[["White wins",0,3],["Draw",0,2],["Black wins",1,2]].map(([name,dark,light])=>
    `<figure><svg aria-hidden="true" viewBox="0 0 128 128"><path fill="#e4e3d3" d="M0 0H128V128H0Z"/><path fill="#729188" d="M64 0h64v64H64ZM0 64h64v64H0Z"/>`+
    [dark,light].map((i,j)=>`<g transform="translate(${(Number(i)%2)*64} ${(Number(i)>>1)*64})">${glyph(j?"K":"k")}</g>`).join("")+
    `</svg><figcaption>${name}</figcaption></figure>`).join("");
}
export function readSettings(){
  const mode=input("rule").value,bottom=input("bottom").value;
  const hold=input("automatic").checked?Math.round(input("seconds").valueAsNumber*1000):null;
  const p=position(input("fen").value.trim());
  if(p.kind==="invalid")return p.reason;
  if(!validHold(hold))return "Choose a hold time from 0.25 to 60 seconds or turn automatic signing off.";
  if((mode!=="casual"&&mode!=="tournament")||(bottom!=="black"&&bottom!=="white"))return "Check the mode and orientation.";
  return settings(p.value,mode,bottom,hold);
}

function moves(line:readonly Ply[],confirmed:number){
  const target=el("moveList");
  const follow=target.scrollHeight-target.clientHeight-target.scrollTop<55;
  const rows=document.createDocumentFragment();
  let row:HTMLElement|undefined;
  for(const [i,p]of line.entries()){
    if(!row||p.step.before.turn==="w"){
      row=document.createElement("div");row.className="mv";
      const n=document.createElement("span");n.className="digits";n.textContent=p.step.before.number+".";
      row.append(n);if(p.step.before.turn==="b")row.append(document.createElement("span"));
      rows.append(row);
    }
    const square=document.createElement("span");square.textContent=p.step.san;
    if(i>=confirmed)square.className="guess";
    if(p.origin!=="seen"){
      const kind=document.createElement("small");
      kind.textContent=({gap:"inferred",overlap:"overlap",selected:"reviewed",disturbed:"displaced",corrected:"revised",restored:"restored"})[p.origin];
      square.append(kind);
    }
    row.append(square);
  }
  target.replaceChildren(rows);
  if(follow)target.scrollTop=target.scrollHeight;
}
export type Comparison=Exclude<Advice,{kind:"cancelled"}>|Readonly<{kind:"pending"}>|null;
export type Screen=Readonly<{comparison:Comparison;playback:boolean;example:boolean;status:string;connected:boolean;clock:number;bench:boolean;allowResume:boolean}>;
export function view(){
  const {render:board,flip,connectPreferences}=display(el);
  let prior:Comparison=null;
  let raw=false,previous="",drawn:Session|undefined,revision=-1,previousBoard:Placement|null=null;
  function render(s:Session,x:Screen,choose:(i:number)=>void){
    const status=s.view(),v=status.game,line=v.lines[0]!.plies,p=current(v);
    const started=v.stage!=="waiting",signed=status.decision,live=!x.playback;
    const locked=live&&s.config.mode==="tournament"&&started&&!signed;
    const sensor=raw&&!!v.board;
    const comparison=x.comparison,pending=comparison?.kind==="pending";
    const ranking=comparison&&!pending?comparison.ranking:undefined;
    const visibleLine=ranking?.line.plies??(signed?line.slice(0,signed.through):line);
    const physical=v.board??p.board;
    const review=signed?(visibleLine.at(-1)?.step.after??v.start):p;
    const logical=review.board;
    const focus=sensor?physical:logical;
    const d=discrepancies(logical,v.board);
    const toast=x.playback?x.example?"Practice":"Replay":x.status;
    text("mode",x.playback?"Playback":s.config.mode);text("channel",toast);
    el("lamp").className=x.playback?"practice":x.connected?"on":"";
    text("gameTitle",signed?title(signed.result)+" · "+signed.result:x.playback?"Game replay":status.signal?"Signing result":
      !started?x.connected?"Set up the board":"Ready to record":locked?"Recording":"Game in progress");
    show("demo",live&&!started&&!x.connected&&!x.bench);show("back",!live);show("resume",x.allowResume&&!live&&!x.example&&!signed);
    const offer=live&&started&&!signed&&!x.bench;
    const signing=offer&&!!status.signal;
    show("sign",offer&&!signing);
    show("signKings",signing);show("explainSign",signing);
    el("game").classList.toggle("signing",signing);
    text("signKings",status.signal?"Sign "+status.signal.result:"Sign now");
    el("liveNote").classList.toggle("warn",false);
    show("finish",!!signed);show("reopen",!!signed&&live);
    show("player",x.playback);
    if(signed&&status.signature){
      const sig=status.signature;
      text("signed",sig.method==="gesture"?"Signed by centre kings · "+((sig.heldMs??0)/1000).toFixed(2)+" s":"Signed · "+sig.method);
      text("outcome",signed.reason==="kings"||signed.reason==="declared"?"Result recorded":signed.reason[0]!.toUpperCase()+signed.reason.slice(1));
      const pick=ranking?.choices[0];
      text("slipNote",pending?"Comparing possible move orders on this device…":pick?
        v.lines.length+" histories fit. "+(pick.selected?explanation(pick)+" at ply "+(pick.ply+1)+
        ". Also possible "+pick.other.join(", ")+".":"Kept the shorter line. Play may have continued with "+pick.other.join(", ")+"."):sig.incomplete?"Some moves remain unresolved. Save the trace alongside the result.":live?"Set up the next game to begin automatically.":"This result is saved in the trace.");
    }
    if(status.signal&&!signed){
      const hold=status.signal;
      const ms=Math.max(0,x.clock-hold.since);
      text("flag",title(hold.result)+" · "+hold.result);
      text("reason",hold.due===null?"Manual signing is on. Tap Sign to finish.":"Keep the kings in place. Signing in "+(Math.max(0,hold.due-x.clock)/1000).toFixed(1)+" s.");
      show("hold",hold.due!==null);
      const progress=el("hold")as HTMLProgressElement;progress.max=s.config.holdMs??1;progress.value=ms;
    }else{
      show("hold",false);
      const warn=!signed&&started&&!["ready","moving"].includes(v.stage);
      text("flag",signed?"Game recorded":!started?"Chessnut Pro":locked?"Tournament mode":
        v.lines.length>1?v.lines.length+" possible lines":v.stage==="moving"?"Reading the move":
        v.stage==="disturbed"?"Pieces out of place":v.stage==="takeback"?"Position restored":
        v.stage==="reconnect"?"Link interrupted":v.stage==="limit"||v.stage==="unmatched"?"Waiting for evidence":
        v.revisions?"Live score · "+v.revisions+" revised":"Live score");
      text("reason",signed?"The original readings remain available with this game.":x.bench?"Sensor test active. Return to Test board to finish.":
        !started?x.connected?"Match the starting position. The first matching report starts the game.":"Connect the Pro and set up the board. Moves record automatically.":
        locked?"Keep playing. Place both kings in the centre to sign the result.":v.note);
      el("liveNote").classList.toggle("warn",warn&&!locked);
    }
    const visibility=locked?"private":String(sensor);
    if(drawn===s&&revision===status.revision&&previousBoard===v.board&&previous===visibility&&prior===comparison)return;
    prior=comparison;
    show("confirmedPGN",!!comparison);
    text("pgn",comparison?"Save annotated PGN":"Save PGN");
    disable("pgn",pending);
    show("livePGN",!comparison);
    show("estimate",!comparison);
    const reset=drawn!==s;
    drawn=s;previous=visibility;revision=status.revision;previousBoard=v.board;
    show("board",!locked);show("showRaw",!locked);show("showScore",!locked);show("flip",!locked);
    el("showScore").setAttribute("aria-pressed",String(!sensor));el("showRaw").setAttribute("aria-pressed",String(sensor));
    disable("showRaw",!v.board);
    board(locked?undefined:focus,{compare:v.board?(sensor?logical:physical):null,review:locked?undefined:review,
      ...(!locked&&!sensor?{step:visibleLine.at(-1)?.step,line:visibleLine.map(p=>p.step.uci).join(" ")}:{})});
    text("turn",locked?"Recording privately":ranking?"Estimated position":signed?"Final position":!started?"Starting position":p.turn==="w"?"White to move":"Black to move");
    text("observed",locked||status.signal?"":d.slice(0,5).map(e=>e.square+" reads "+label(e.reported)+", expected "+label(e.expected)).join(" · ")+(d.length>5?" · "+(d.length-5)+" more":""));
    show("exports",!locked&&!!v.frames);show("moveList",!locked);show("legend",!locked);
    const confirmed=signed?signed.through:v.confirmed;
    text("count",locked?"Screen hidden":visibleLine.length?confirmed+" of "+visibleLine.length+" confirmed":signed?"0 confirmed":"Waiting");
    moves(locked?[]:visibleLine,confirmed);
    text("legend",locked?"":ranking?(comparison?.kind==="fallback"?comparison.issue.message+" ":"")+
      "Dotted moves are estimates. Only the result is signed. The annotated PGN lists alternatives.":v.possibleEnd.length?
      "A hidden pair of moves may fit. Best estimate preserves it separately.":signed&&status.signature?.incomplete?"Only the agreed portion is shown.":v.lines.length>1?
      "Dotted moves show one possible line. Save PGN keeps the confirmed moves. Signing will mark any remaining choices.":visibleLine.length>confirmed?
      "Dotted moves are provisional. Later reports can revise them.":visibleLine.length?"All shown moves are in the confirmed score.":"");
    show("review",!locked&&started);
    const editable=live&&!signed&&started;
    show("undo",editable&&v.stage==="takeback");show("manual",editable);
    show("accept",editable&&v.stage==="ready"&&v.lines.length===1);
    text("reviewNote",comparison?"Other histories are preserved in the trace.":x.playback?"Replay is read-only. Export a copy of the shared line or a marked estimate.":s.config.mode==="tournament"?
      "Only enter corrections confirmed by the arbiter.":"The game can continue without review. Use this only when the record needs a correction.");
    el("options").replaceChildren();
    if(comparison)for(const l of v.lines){
      const row=document.createElement("p");
      row.textContent=(l===ranking?.line?"Estimate · ":"")+(notation(l.plies.slice(v.common))||"No further moves");
      el("options").append(row);
    }
    if(v.lines.length>1&&editable)for(const [i,l]of v.lines.entries()){
      const b=button(notation(l.plies.slice(v.common)),()=>choose(i));
      b.disabled=!(v.stage==="ready"||v.stage==="signal");el("options").append(b);
    }
    input("prefix").max=String(v.common);
    if(reset){input("prefix").value=String(v.confirmed);input("sequence").value="";(el("review")as HTMLDetailsElement).open=false}
  }
  // Keep one board, style and camera for live play, replays and sensor checks.
  // Detach the renderer before moving its card so a retired GPU context is never reused.
  function locate(testing:boolean){
    const destination=el(testing?"probe":"gameBoard");
    const card=el("surface");
    if(card.parentElement===destination)return;
    board(undefined,{});drawn=undefined;
    destination.replaceChildren(card);
    show("positionMode",!testing);show("positionInfo",!testing);
    if(testing){show("board",true);show("flip",false)}
  }
  function inspect(position:Placement,mark:number|undefined){
    board(position,{mark:mark===undefined?[]:[mark]});
  }
  return Object.freeze({render,locate,inspect,connectPreferences,toggle:flip,mode:(isRaw:boolean)=>{raw=isRaw}});
}
