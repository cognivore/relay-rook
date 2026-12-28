import {cells,initial,position,type Parsed,type Placement} from "../src/board.mts";
import {diagram,label} from "../src/diagram.mts";
import {bench,cycleCSV,ready,sequence,tag,type Cycle} from "../src/bench.mts";
import {meter} from "../src/metrics.mts";
import {examples,lesson,synthetic} from "../src/examples.mts";
import {decode} from "../src/chessnut.mts";
import {replay,type Session} from "../src/session.mts";
import {table,type Ticket} from "../src/table.mts";
import {reasons,results,type Result} from "../src/result.mts";
import {encode,header,maxChars,parseTrace,settings,startLine,type Control,type Start} from "../src/trace.mts";
import type {Message,Phase} from "../src/port.mts";
import {anonymous,supported,type Export} from "../src/score.mts";
import {library} from "./library.mts";
import {link} from "./link.mts";
import {player} from "./player.mts";
import {el,list,input,dialog,text,show,button,ask,addChoice,title,disable,drawSettings,readSettings,view} from "./ui.mts";

const requireValue=<T,>(v:Parsed<T>):T=>{
  if(v.kind==="invalid")throw new Error(v.reason);
  return v.value;
};
const empty=requireValue(cells(".".repeat(64)));
const defaults=settings(requireValue(position(initial)));
const phases:Readonly<Record<Phase,string>>=Object.freeze({searching:"Searching",connecting:"Connecting",online:"Connected",
  stopped:"Offline",lost:"Link lost",retrying:"Reconnecting",permission:"Permission needed",unavailable:"Bluetooth unavailable",
  notfound:"No board found",failed:"Connection failed",overload:"Stream paused",paused:"Paused"});
const messages:Partial<Record<Phase,string>>=Object.freeze({
  permission:"Allow Bluetooth in device settings. The current score is intact. Then reconnect.",
  lost:"The board disconnected. Your moves are still here. Reconnect to continue.",
  retrying:"The board disconnected. Trying the same board again. The timer has stopped.",
  notfound:"No Chessnut Pro found. Check the board’s power and close any other board connection, then try again.",
  unavailable:"Bluetooth is unavailable here. Turn it on and use the installed app. You can still replay games.",
  failed:"The Pro did not finish connecting. Keep the board nearby, close other board apps and try again.",
  overload:"Too many Bluetooth reports were waiting. The trace retains accepted readings. Reconnect and check the score.",
  paused:"Recording paused. The hold has stopped. If the same board cannot reconnect, use Connect Pro."
});
let page="game",phase:Phase="stopped",clockBase=0,clock=0,dirty=0;
let writeFault=false,activeWrite:Promise<void>|undefined;
const savedKey="rook.score.settings.1";
function alertUser(reason:string){text("alert",reason);show("alert",true)}
let noticeTimer=0;
function notice(reason:string){
  text("notice",reason);show("notice",true);
  clearTimeout(noticeTimer);noticeTimer=window.setTimeout(()=>show("notice",false),5000);
}
function localError(action:string,e:unknown){
  const code=e instanceof DOMException&&/^[A-Za-z]+$/.test(e.name)?e.name:"unavailable";
  alertUser(action+" Your live score stays in memory. Save the trace before closing the app. ("+code+")");
}
function stored(){
  try{
    const raw=localStorage.getItem(savedKey);
    if(raw===null)return defaults;
    const saved=startLine(raw);
    if(saved.kind==="ok")return saved.value;
    alertUser("These settings cannot be read. Standard chess and a three-second hold are active. Check Settings.");
  }catch{alertUser("Settings storage is unavailable. This window is using the defaults.")}
  return defaults;
}
let config=stored(),desk=table(config);
const shelf=library(),screen=view();
const connected=()=>["connecting","online","retrying","searching"].includes(phase);
const live=()=>desk.current(),fresh=()=>!live().view().reports||!!live().view().decision;
const source=()=>playback.view()??live();
const playback=player(draw,alertUser);
let probe:Cycle|null=null,testing=false,lastBench:Placement|null=null;
let loadGeneration=0;
let arrival=meter(),processing=meter(),previousAt:number|null=null,seen=0,rejected=0,lastMetrics=-1;
let manualTicket:Ticket|null=null,slipTicket:Ticket|null=null,selected:Result|null=null;
function clearMetrics(){arrival=meter();processing=meter();previousAt=null;seen=0;rejected=0;lastMetrics=-1}
function metrics(){
  if(lastMetrics===seen+rejected)return;
  lastMetrics=seen+rejected;
  const t=arrival.summary(),cpu=processing.summary();
  const time=(v?:number)=>v===undefined?"—":v.toFixed(v<10?2:1)+" ms";
  const items=[["Reports",String(seen)],["Rejected",String(rejected)],["Median interval",time(t?.p50)],["95th interval",time(t?.p95)],
    ["99th interval",time(t?.p99)],["Longest",time(t?.maximum)],["Resolver p95",time(cpu?.p95)],["Resolver p99",time(cpu?.p99)]];
  el("readings").replaceChildren();
  for(const [name,value]of items){
    const block=document.createElement("div"),dt=document.createElement("small"),dd=document.createElement("b");
    dt.textContent=name!;dd.textContent=value!;block.append(dt,dd);el("readings").append(block);
  }
}
function paintBench(){
  metrics();
  const k=sequence[probe?.index??64];
  el("probe").innerHTML=diagram(testing?lastBench??empty:live().view().latest??empty,{mark:k===undefined?[]:[k]});
  show("closeTest",testing);show("beginTest",!testing);show("saveTest",!!probe);
  if(!probe)return;
  const square=k===undefined?"":String.fromCharCode(97+k%8)+(8-(k>>3));
  text("probeNote",!testing?probe.index+" of 64 recorded.":phase!=="online"?"Connect your board to continue.":
    probe.stage==="clear"?"Clear the board.":probe.stage==="place"?"Place the "+label(probe.tag)+" on "+square+".":
    probe.stage==="lift"?"Read "+square+". Lift the piece.":probe.stage==="done"?"All 64 squares recorded.":"Error log full. Save the CSV.");
  (el("coverage")as HTMLProgressElement).value=probe.index;
  const last=probe.errors.at(-1);
  text("probeErrors",last?probe.errors.length+" issues. Last at "+last.square+" · "+last.problem+".":"No errors recorded.");
}
function save(s:Session){
  if(writeFault||s.view().events===shelf.recorded(s))return;
  const task=shelf.sync(s);
  if(activeWrite===task)return;
  activeWrite=task;
  void task.then(()=>{if(activeWrite===task){activeWrite=undefined;schedule()}},e=>{
    writeFault=true;activeWrite=undefined;localError("The game archive could not be updated.",e);schedule();
  });
}
function schedule(){
  if(!dirty)dirty=requestAnimationFrame(()=>{dirty=0;draw()});
}
function draw(){
  const s=source(),v=s.view(),online=phase==="online",playing=!!playback.view();
  text("connectLabel",online?"Disconnect":connected()?"Cancel":"Connect Pro");
  show("devices",phase==="searching"&&el("choices").childElementCount>0);
  if(page==="bench"){paintBench();return}
  if(page!=="game")return;
  const ticket=desk.ticket();
  screen.render(s,{playback:playing,example:playback.isExample(),status:phases[phase],connected:online,bench:testing,
    clock:playing?v.at:desk.elapsed(),allowResume:!connected()&&fresh()&&!testing&&!!v.events},i=>review({action:"choose",index:i},ticket));
  el("signKings").onclick=()=>{
    if(!playing&&v.signal)decide({action:"end",declaration:{reason:"kings",result:v.signal.result,through:supported(v.game)}},ticket);
  };
  text("received",v.reports.toLocaleString()+" reports");
  text("storage",playing?"Playback · live recording is separate":writeFault?"Save the trace before closing.":!v.events?"Games are saved on this device.":
    "On this device · "+shelf.recorded(s).toLocaleString()+" of "+v.events.toLocaleString()+" entries saved"+(v.rejected?" · "+v.rejected+" unreadable":""));
  if(v.decision&&dialog("slip").open)dialog("slip").close();
}
function navigate(name:string){
  loadGeneration++;
  if(name!=="game")playback.pause();
  for(const button of list("nav button")){
    const active=button.dataset.page===name;
    show(button.dataset.page!,active);
    if(active)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");
  }
  page=name;window.scrollTo(0,0);
  if(name==="games")void archive(loadGeneration);
  if(name==="setup")drawSettings(config);
  draw();
}
function decide(cmd:Control,ticket:Ticket){
  const result=desk.decide(ticket,cmd,config.mode==="tournament"&&cmd.action!=="end"?"arbiter":"player");
  if(result.kind==="invalid"){alertUser(result.reason);return false}
  manualTicket=null;show("alert",false);save(live());draw();return true;
}
function review(cmd:Control,ticket:Ticket){
  if(config.mode==="tournament")ask("Record the arbiter’s correction?","Only use this control to enter a decision that has already been made.",()=>decide(cmd,ticket));
  else decide(cmd,ticket);
}

function observe(input:Parameters<typeof desk.offer>[0],at:number){
  const old=live(),events=old.view().events;
  const result=desk.offer(input,at);
  if(result.kind==="invalid"){
    if("board" in input){
      const rejected=desk.offer({kind:"rejected"},at);
      if(rejected.kind==="ok"){save(live());alertUser(result.reason);schedule();return}
    }
    disconnect(result.reason);return;
  }
  if(old!==live()){
    save(old);manualTicket=null;slipTicket=null;
    if(dialog("slip").open)dialog("slip").close();
    if(dialog("confirm").open)dialog("confirm").close();
    notice("Previous game stored separately. Recording the new game.");
  }
  if(result.value.events!==events||old!==live())save(live());
}
function disconnect(reason?:string){
  channel.stop();
  phase="stopped";
  if(!testing&&desk.connected()){
    const stopped=desk.offer({kind:"disconnect"},clock);
    if(stopped.kind==="invalid")alertUser(stopped.reason);else save(live());
  }
  if(testing&&probe)probe=requireValue(bench(probe,null,clock));
  previousAt=null;
  if(reason)alertUser(reason);
  schedule();
}
function chooseDevice(slot:number,pro:boolean,strength:number){
  const next=button((pro?"Chessnut Pro":"Chessnut")+" "+(slot+1)+" · "+strength+" dBm",()=>{
    if(phase!=="searching")return;
    if(!pro)ask("Is this your Chessnut Pro?","This board advertises only the family name. Connect only if it is a Pro.",()=>channel.choose(slot));
    else channel.choose(slot);
  });
  el("choices").append(next);
}
let nativeCheck:ReturnType<typeof table>|undefined,earlyTickChecked=false;
function ingest(msg:Message){
  if(msg.kind==="ready"){
    if(msg.test)nativeCheck=table(defaults);
    return;
  }
  if(nativeCheck){
    if(msg.kind!=="data"&&msg.kind!=="tick")throw new Error("Expected the bundled radio test sequence.");
    const check=requireValue(nativeCheck.offer(msg.kind==="data"?msg.frame:msg,msg.at));
    if(msg.kind==="tick"){
      if(msg.at===3199&&check.signal&&check.decision===null){earlyTickChecked=true;return}
      if(!earlyTickChecked||msg.at!==3200||check.signature?.heldMs!==3000||check.decision?.result!=="1-0"||
        check.game.lines[0]?.plies.map(p=>p.step.san).join(" ")!=="Nf3 Nc6")
        throw new Error("The receiver did not backfill two plies and sign the timed test result.");
      nativeCheck=undefined;
      void selfTest();
    }
    return;
  }
  if(msg.kind==="saved"){
    if(msg.outcome==="failed")alertUser("The file could not be saved. The game is intact. Choose another location.");
    else if(msg.outcome==="saved")notice("File saved.");
    return;
  }
  if(msg.kind==="choice"){
    if(phase==="searching")chooseDevice(msg.slot,msg.pro,msg.strength);schedule();return;
  }
  clock=clockBase+msg.at;
  if(msg.kind==="state"){
    phase=msg.state;
    if(phase==="online"&&!writeFault)show("alert",false);
    if(!["searching","connecting","online"].includes(phase)){
      if(testing&&probe)probe=requireValue(bench(probe,null,clock));
      else if(desk.connected())observe({kind:"disconnect"},clock);
      previousAt=null;
    }
    const problem=messages[phase];
    if(problem)alertUser(problem+(msg.code!==null?" Device status "+msg.code+".":""));
    schedule();return;
  }
  if(phase!=="online"&&phase!=="connecting")return;
  if(msg.kind==="tick"){
    if(live().view().signal&&!testing){observe({kind:"tick"},clock);schedule()}
    return;
  }
  if(msg.kind==="rejected"){
    rejected++;alertUser(msg.reason);
    if(testing&&probe)probe=requireValue(bench(probe,null,clock));
    else observe({kind:"rejected"},clock);
    schedule();return;
  }
  const begin=performance.now();
  seen++;
  if(previousAt!==null)arrival.add(msg.at-previousAt);
  previousAt=msg.at;
  if(testing&&probe){
    lastBench=msg.frame.board;
    const updated=bench(probe,lastBench,clock);
    if(updated.kind==="invalid"){disconnect(updated.reason);return}
    probe=updated.value;
  }else{
    observe(msg.frame,clock);processing.add(performance.now()-begin);
  }
  schedule();
}
const channel=link(ingest,disconnect);
function connect(){
  if(connected()){disconnect();return}
  clockBase=clock;
  el("choices").replaceChildren();show("alert",false);previousAt=null;
  phase="searching";channel.scan();schedule();
}
function replace(next:Start,recording?:Session){
  if(connected())disconnect();
  save(live());
  if(recording)recording.interrupt();
  config=next;desk=table(next,recording);clockBase=0;clock=0;probe=null;testing=false;
  playback.close();manualTicket=null;slipTicket=null;clearMetrics();
  if(recording)save(recording);
  navigate("game");
}
function example(id:(typeof examples)[number]["id"]){
  playback.example(id);navigate("game");
}
async function archive(token:number,before?:number){
  text("recent","Opening archive…");
  try{
    const {games,olderThan}=await shelf.index(before);
    if(token!==loadGeneration)return;
    const target=el("recent");target.replaceChildren();
    if(!games.length){text("recent","No games yet. Your recordings will appear here.");return}
    if(before!==undefined)target.append(button("Newest games",()=>navigate("games")));
    for(const item of games){
      const b=button("",()=>void open(item.id));
      const caption=document.createElement("span"),info=document.createElement("small"),outcome=document.createElement("b");
      caption.textContent=new Date(item.date).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
      info.textContent=item.common+" half-moves · "+item.count.toLocaleString()+" entries";
      caption.append(info);outcome.textContent=item.closed?item.result:"Open";b.append(caption,outcome);target.append(b);
    }
    if(olderThan!==undefined)target.append(button("Older games",()=>{
      window.scrollTo(0,0);void archive(++loadGeneration,olderThan);
    }));
  }catch(e){if(token===loadGeneration){text("recent","Archive unavailable.");localError("The archive could not be opened.",e)}}
}
async function open(id:number){
  const token=++loadGeneration;
  try{
    const local=await shelf.load(id);
    if(token!==loadGeneration)return;
    if(local.kind==="invalid"){alertUser(local.reason);return}
    if(await playback.load(local.value.trace,local.value.meta.date)&&token===loadGeneration)navigate("game");
  }catch(e){localError("The local recording could not be replayed.",e)}
}
async function importGame(file:File){
  if(file.size>maxChars||file.size===0){alertUser("Choose a non-empty .rook file up to 32 MiB. Your current recording is unchanged.");return}
  const token=++loadGeneration;
  try{
    const bytes=await file.arrayBuffer();
    if(bytes.byteLength!==file.size||token!==loadGeneration)return;
    const trace=parseTrace(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(trace.kind==="invalid"){alertUser(trace.reason);return}
    if(await playback.load(trace.value)&&token===loadGeneration)navigate("game");
  }catch(e){localError("Unable to replay this recording.",e)}
}
function savePGN(which:Export){
  const s=source();
  const stamp=playback.view()?playback.date():shelf.date(s);
  const recorded=stamp===undefined?null:new Date(stamp);
  const date=recorded?[recorded.getFullYear(),recorded.getMonth()+1,recorded.getDate()].map(n=>String(n).padStart(2,"0")).join("."):anonymous.date;
  channel.save("pgn",s.pgn(which,Object.freeze({...anonymous,date})),"RookScore-"+which);
}
function selectResult(result:Result|null){
  selected=result;
  for(const b of list("[data-result]"))b.setAttribute("aria-pressed",String(b.dataset.result===selected));
  disable("signNow",!selected);text("slipDetail",selected?title(selected)+" · "+selected+". The trace keeps all readings.":"Select the result agreed at the board.");
}
function setup(){
  drawSettings(config);
  for(const b of list("nav button"))b.onclick=()=>navigate(b.dataset.page!);
  for(const e of examples){
    const b=button(e.title,()=>example(e.id)),small=document.createElement("small");small.textContent=e.hint;b.append(small);el("lessons").append(b);
  }
  for(const b of list("[data-result]"))b.onclick=()=>selectResult(results.find(v=>v===b.dataset.result)??null);
  for(const code of "KQRBNPkqrbnp")addChoice("testTag",code,label(code));
  el("connect").onclick=connect;
  el("demo").onclick=()=>example("bishop");
  el("flip").onclick=()=>{screen.toggle();draw()};
  el("showRaw").onclick=()=>{screen.mode(true);draw()};
  el("showScore").onclick=()=>{screen.mode(false);draw()};
  el("back").onclick=()=>{playback.close();draw()};
  el("resume").onclick=()=>{
    const game=playback.view();
    if(!game||connected()||testing||!fresh()||game.view().decision||playback.isExample())return;
    if(game.view().format==="simulation"){alertUser("Simulated reports stay separate from live games. Open a recording made with a board.");return}
    ask("Continue from this position?","This creates a new recording from the selected point. The original stays intact. Connect the same board and match this position.",()=>{
      if(!connected()&&fresh()&&playback.view()===game)replace(game.config,game);
    });
  };
  el("pgn").onclick=()=>savePGN("confirmed");
  el("livePGN").onclick=()=>savePGN("live");
  el("estimate").onclick=()=>savePGN("estimate");
  el("trace").onclick=()=>channel.save("rook",encode(playback.trace()??live().trace()),"RookScore");
  input("import").onchange=()=>{
    const f=input("import").files?.[0];input("import").value="";
    if(f)void importGame(f);
  };
  el("sign").onclick=el("explainSign").onclick=()=>{
    slipTicket=desk.ticket();
    selectResult(live().view().signal?.result??null);
    input("reasonSelect").value="declared";dialog("slip").showModal();
  };
  el("cancel").onclick=()=>dialog("slip").close();
  el("signNow").onclick=()=>{
    const v=live().view();
    dialog("slip").close();
    const reason=reasons.find(x=>x===input("reasonSelect").value);
    if(!slipTicket||!selected||!reason)return;
    decide({action:"end",declaration:{reason:reason==="declared"&&v.signal?.result===selected?"kings":reason,
      result:selected,through:supported(v.game)}},slipTicket);
  };
  el("reopen").onclick=()=>{
    const ticket=desk.ticket();
    ask("Reopen this result?","The signed slip stays in the trace. Restore the position to resume recording.",()=>review({action:"reopen"},ticket));
  };
  el("accept").onclick=()=>review({action:"confirm"},desk.ticket());
  el("undo").onclick=()=>review({action:"takeback"},desk.ticket());
  for(const id of ["prefix","sequence"])input(id).onfocus=()=>{manualTicket??=desk.ticket()};
  el("amend").onclick=()=>{
    const ticket=manualTicket??desk.ticket();manualTicket=null;
    review({action:"amend",from:input("prefix").valueAsNumber,moves:input("sequence").value},ticket);
  };
  el("settingsSave").onclick=()=>{
    const next=readSettings();
    if(typeof next==="string"){alertUser(next);return}
    if(!fresh()||connected()||testing){alertUser("Finish the game and disconnect first. Use New recording to keep an unfinished game and change settings.");return}
    try{localStorage.setItem(savedKey,header(next))}catch(e){localError("Settings will apply only in this window.",e)}
    replace(next);notice("Table settings applied.");
  };
  el("fresh").onclick=()=>{
    const next=readSettings();
    if(typeof next==="string"){alertUser(next);return}
    ask("Set up another recording?","This disconnects the board. Save any unfinished trace and sensor CSV first.",()=>{
      if(writeFault&&live().view().events){alertUser("Export the current trace before replacing this recording. Local autosave is unavailable.");return}
      replace(next);
    });
  };
  el("beginTest").onclick=()=>{
    if(!fresh()){alertUser("Finish the open game or start a new recording in Settings before clearing the board.");return}
    probe=ready(requireValue(tag(input("testTag").value)));testing=true;lastBench=null;disable("testTag",true);clearMetrics();draw();
  };
  el("saveTest").onclick=()=>{if(probe)channel.save("csv",cycleCSV(probe),"RookScore-sensor")};
  el("closeTest").onclick=()=>{testing=false;disable("testTag",false);clearMetrics();draw()};
  window.addEventListener("pagehide",()=>{if(connected())disconnect()});
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden){playback.pause();if(connected()&&!channel.native)disconnect("Recording paused. Return to the board and reconnect.")}
  });
  window.addEventListener("error",()=>alertUser("An app error interrupted this action. Keep the trace and reopen the app."));
  window.addEventListener("unhandledrejection",()=>alertUser("An operation did not finish. Preserve the trace and retry."));
  channel.open();draw();
}

async function selfTest(){
  for(const e of examples){
    const l=lesson(e.id),s=requireValue(replay(l.trace));
    if(e.id!=="unknown"&&s.view().game.common!==l.truth.length)throw new Error("The bundled replay did not match its move count.");
    if(e.id==="gesture"&&s.view().signature?.method!=="gesture")throw new Error("The bundled signature test failed.");
  }
  const board=defaults.start.board;
  if(requireValue(decode(synthetic(board))).board!==board)throw new Error("The bundled board reader failed.");
  await shelf.index();
  example("bishop");
  if(!await playback.end())throw new Error("The packaged replay did not finish.");
  if(!source().pgn().includes("Bc4"))throw new Error("The bishop correction is absent from the score.");
  if(customElements.get("gm3-board")){
    draw();
    el("solid").click();
    const host=el("board"),node=host.querySelector("gm3-board");
    if(!node||host.querySelector("svg"))throw new Error("Switching to the 3D board must replace the default diagram.");
    await new Promise<void>((resolve,reject)=>{
      node.addEventListener("gm3-ready",()=>resolve(),{once:true});
      node.addEventListener("gm3-unavailable",()=>reject(new Error("The packaged 3D board could not render the game.")),{once:true});
    });
    if(node.getAttribute("position")!==source().view().game.lines[0]?.plies.at(-1)?.step.after.board)
      throw new Error("The 3D board must show the corrected bishop replay.");
    el("flat").click();
    if(!host.querySelector("svg")||host.querySelector("gm3-board"))throw new Error("Default must remove the 3D board.");
  }
  channel.tested();
}
setup();
