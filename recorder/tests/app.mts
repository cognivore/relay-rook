import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {chromium,type Page} from "playwright-core";
import {Chess} from "chess.js";
import {AxeBuilder} from "@axe-core/playwright";
import {lesson,synthetic} from "../src/examples.mts";
import {protocol} from "../src/port.mts";
import {encode,parseTrace} from "../src/trace.mts";
import {replay} from "../src/session.mts";
import {cells} from "../src/board.mts";
import {shift,take} from "./trial.mts";

type Logs=Readonly<{run:number;op:string;contents?:string;ext?:string;reference?:number}>;
declare global{interface Window{
  calls:Logs[];
  tones:number[];
  archiveTrial:{fault:"normal"|"aborted"|"quota";at:number;writes:number};
}}
const browser=await chromium.launch({executablePath:process.env.CHROME??"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true});
const errors:string[]=[],url="https://rook.local.test/";
const notification=(board:string)=>({kind:"data",data:Buffer.from(synthetic(take(cells(board))).buffer).toString("base64")});
async function host(page:Page,events:readonly object[],run=1){
  await page.evaluate(({events,run,v})=>{
    for(const e of events)window.rookReceive?.(JSON.stringify({v,run,at:1,...e}));
  },{events,run,v:protocol});
}
async function checks(page:Page,view:string){
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
  assert.ok(overflow<=1,view+" overflows by "+overflow);
  const issues=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  for(const v of issues.violations)errors.push(view+" "+v.id+" "+v.nodes.slice(0,2).map(x=>x.target.join(",")+" "+x.failureSummary).join("\n"));
}
const readCalls=(page:Page)=>page.evaluate(()=>window.calls);
try{
  const ctx=await browser.newContext({viewport:{width:390,height:844}});
  const page=await ctx.newPage();
  page.setDefaultTimeout(4500);
  page.on("pageerror",e=>errors.push(e.message));
  await ctx.route("**/*",async route=>{
    const req=route.request().url();
    const file=req===url?"index.html":req.slice(url.length);
    if(!req.startsWith(url)||!["index.html","rook.svg","theme.css","rook.js"].includes(file)){
      if(!req.startsWith("file://"))errors.push("Unexpected request outside the app");
      return route.abort();
    }
    return route.fulfill({path:resolve("app",file)});
  });
  await page.addInitScript(()=>{
    window.calls=[];
    window.RookNative={postMessage(raw){
      const msg=JSON.parse(raw);window.calls.push(msg);
      if(msg.op==="hello")window.rookReceive?.(JSON.stringify({v:"rook/1",run:msg.run,kind:"ready",at:0,test:false}));
      if(msg.op==="save")window.rookReceive?.(JSON.stringify({v:"rook/1",run:msg.run,kind:"saved",at:0,outcome:"saved",reference:msg.reference}));
    }};
  });
  await page.goto(url);
  await checks(page,"Home");
  await page.click("#demo");await page.click("#last");
  await page.locator("#moveList").filter({hasText:"Bc4"}).waitFor();await checks(page,"Practice");
  await page.selectOption("#fixture","gesture");await page.click("#last");await page.locator("#finish").waitFor();
  assert.match(await page.innerText("#signed"),/3\.00 s/i);
  await page.selectOption("#fixture","unknown");await page.click("#last");
  await page.locator("#slipNote").filter({hasText:"Stockfish 19 Lite chose"}).waitFor();
  await checks(page,"Silent choice");
  await page.click("#pgn");
  const marked=(await readCalls(page)).at(-1)?.contents??"";
  assert.match(marked,/Stockfish 19 Lite chose/);
  const exportedChoice=new Chess();exportedChoice.loadPgn(marked,{strict:true});
  assert.equal(exportedChoice.history().length,3);
  await page.click("#confirmedPGN");
  const confirmed=(await readCalls(page)).at(-1)?.contents??"";
  assert.match(confirmed,/Ambiguous from ply 1/);assert.doesNotMatch(confirmed,/Stockfish/);
  const shared=new Chess();shared.loadPgn(confirmed,{strict:true});
  assert.equal(shared.history().length,0);
  await page.click("#frameBack");await page.locator("#confirmedPGN").waitFor({state:"hidden"});
  await page.click("#last");await page.click("#back");
  assert.equal(await page.isVisible("#confirmedPGN"),false);
  await page.click("#connect");
  await host(page,[{kind:"state",state:"searching",at:0},{kind:"choice",slot:0,strength:-30,pro:true}]);
  await page.click("#choices button");
  assert.deepEqual((await readCalls(page)).map(x=>x.op).filter(op=>op!=="save"),["hello","stop","scan","connect"]);
  const fixture=lesson("bishop").trace;
  const frames=fixture.events.map(e=>{
    assert.equal(e.kind,"sample");return {...notification(e.board),at:e.at+100};
  });
  await host(page,[{kind:"state",state:"connecting",at:50},{kind:"state",state:"online",at:99},...frames]);
  await page.getByText("Bc4",{exact:false}).first().waitFor();
  await page.locator("#storage").filter({hasText:"9 of 9"}).waitFor();
  assert.doesNotMatch(await page.innerText("#moveList"),/Bd3/);
  await page.click("#pgn");
  assert.match((await readCalls(page)).at(-1)?.contents??"",/Bc4/);
  assert.match((await readCalls(page)).at(-1)?.contents??"",/\[Date "\d{4}\.\d\d\.\d\d"\]/);
  await page.click("#trace");const exported=(await readCalls(page)).at(-1)?.contents??"";
  assert.match(exported,/"at":100,/);
  assert.match(exported,/pro36/);assert.doesNotMatch(exported,/strength|address|synthetic/i);
  await host(page,[{kind:"state",state:"lost",at:900}],0);
  assert.equal(await page.innerText("#connectLabel"),"Disconnect");
  const win=lesson("gesture").trace.events.at(-1)!;assert.equal(win.kind,"sample");
  const final=fixture.events.at(-1)!;assert.equal(final.kind,"sample");
  const d=notification(shift(final.board,{e1:".",f7:".",d4:"K",d5:"k"}));
  await host(page,[{...d,at:1000},{kind:"tick",at:3999}]);
  await page.locator("#hold").waitFor();
  assert.equal(await page.locator("#finish").isVisible(),false);
  await host(page,[{kind:"tick",at:4000}]);
  await page.locator("#finish").waitFor();
  assert.match(await page.innerText("#signed"),/3\.00 s/i);await checks(page,"Result");
  await host(page,[{...frames[0],at:4100}]);
  await page.locator("#storage").filter({hasText:"1 of 1"}).waitFor();
  await page.click("#connect");
  await page.reload();
  await page.click('[data-page="games"]');
  await page.locator("#recent button").nth(1).waitFor();await checks(page,"Archive");
  await page.locator("#recent button").nth(1).click();
  await page.locator("#finish").waitFor();assert.match(await page.innerText("#moveList"),/Bc4/);
  const file=(s:string)=>({name:"Demo.rook",mimeType:"text/plain",buffer:Buffer.from(s)});
  await page.click('[data-page="games"]');
  await page.setInputFiles("#import",file('{"schema":"rook/2"}'));
  await page.locator("#alert").waitFor();assert.ok(await page.locator("#games").isVisible());
  await page.setInputFiles("#import",file(encode(lesson("undo").trace)));
  await page.locator("#moveList").filter({hasText:"c5"}).waitFor();
  await page.click("#back");
  // Both files begin with the same fourteen observations. A later
  // landing decides which square belongs in the exported exchange.
  for(const target of ["d2","d3"]){
    await page.click('[data-page="games"]');
    await page.setInputFiles("#import","samples/rook-capture-"+target+".rook");
    await page.locator("#finish").waitFor();
    await page.click("#pgn");
    const exported=new Chess();
    exported.loadPgn((await readCalls(page)).at(-1)?.contents??"",{strict:true});
    assert.deepEqual(exported.history(),["Q"+target,"Rx"+target,"e3","Rd6"]);
    assert.equal(exported.getHeaders().Result,"1/2-1/2");
    assert.equal(exported.getHeaders().RookScore,undefined);
    await page.click("#back");
  }
  await page.click('[data-page="setup"]');await checks(page,"Settings");
  assert.equal(await page.textContent("#rulesLicence"),await readFile("node_modules/chessops/LICENSE.txt","utf8"));
  assert.equal(await page.textContent("#resultLicence"),await readFile("node_modules/@badrap/result/LICENSE","utf8"));
  await page.selectOption("#rule","tournament");await page.fill("#seconds","0.5");await page.click("#settingsSave");
  await page.click("#connect");await host(page,[{kind:"state",state:"online"},...frames]);
  await page.getByText("Recording privately").waitFor();
  assert.equal(await page.locator("#moveList").isVisible(),false);
  await host(page,[{...d,at:1000},{kind:"tick",at:1500}]);await page.locator("#finish").waitFor();
  await page.click('[data-page="bench"]');await page.selectOption("#testTag","N");await page.click("#beginTest");
  const empty=take(cells(".".repeat(64)));
  await host(page,[empty,shift(empty,{a1:"N"}),empty].map((b,i)=>({...notification(b),at:2000+20*i})));
  await page.locator("#probeNote").filter({hasText:"b1"}).waitFor();
  await page.click("#saveTest");assert.match((await readCalls(page)).at(-1)?.contents??"",/a1,N,N/);
  await checks(page,"Board test");
  await page.click("#closeTest");await page.click("#connect");
  for(const width of [320,375,768,1024,1366]){
    await page.setViewportSize({width,height:818});
    for(const id of ["game","games","bench","setup"]){
      await page.click('[data-page="'+id+'"]');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),id+" at "+width);
    }
  }
  await page.reload();
  await page.click('[data-page="setup"]');await page.uncheck("#automatic");await page.click("#settingsSave");
  await page.click("#connect");
  await host(page,[{kind:"state",state:"online"},...frames,{...d,at:1000},{kind:"tick",at:6270}]);
  await page.locator("#signKings").waitFor();
  assert.equal(await page.locator("#finish").isVisible(),false);
  assert.equal(await page.innerText("#signKings"),"Sign 1/2-1/2");
  await page.click("#signKings");
  await page.locator("#finish").waitFor();
  assert.equal(await page.locator("#slip").isVisible(),false);
  await page.click("#pgn");
  assert.match((await readCalls(page)).at(-1)?.contents??"",/\[RookSignedBy "player"\]/);
  await page.click("#connect");await page.reload();
  await page.click('[data-page="setup"]');await page.check("#automatic");await page.fill("#seconds","0.25");
  await page.click("#settingsSave");await page.click("#connect");
  await host(page,[{kind:"state",state:"online"}]);
  for(let k=0;k<44;k++){
    const start=1000*k+100;
    await host(page,[{...frames[0],at:start},{...d,at:start+110},{kind:"tick",at:start+360}]);
    await page.locator("#storage").filter({hasText:"3 of 3"}).waitFor();
    await page.waitForFunction(async k=>{
      const open=indexedDB.open("rook-score",1);
      return await new Promise<boolean>((done,fail)=>{
        open.onsuccess=()=>{
          const count=open.result.transaction("games").objectStore("games").count();
          count.onsuccess=()=>{open.result.close();done(count.result>=k+5)};
          count.onerror=()=>fail(count.error);
        };
      });
    },k);
  }
  await page.click("#connect");await page.click('[data-page="games"]');
  await page.getByRole("button",{name:"Older games"}).click();
  await page.getByRole("button",{name:"Newest games"}).waitFor();
  await page.locator("#recent button").last().click();await page.locator("#finish").waitFor();
  assert.match(await page.innerText("#moveList"),/Bc4/);
  // Fail the real archive transaction *after* its index request to
  // verify index and chunk publication are atomic on the recovery path.
  await page.addInitScript(()=>{
    const add=IDBObjectStore.prototype.add;
    window.archiveTrial={fault:"aborted",at:1,writes:0};
    IDBObjectStore.prototype.add=function(value:unknown,key?:IDBValidKey){
      const t=window.archiveTrial;
      if(this.name==="changes"&&++t.writes>=t.at){
        if(t.fault==="aborted"){
          t.fault="normal";
          throw new DOMException("Private transaction detail","AbortError");
        }
        if(t.fault==="quota")throw new DOMException("Private device detail","QuotaExceededError");
      }
      return key===undefined?add.call(this,value):add.call(this,value,key);
    };
  });
  await page.reload();
  await page.click("#connect");
  await host(page,[{kind:"state",state:"online"},...frames,{...d,at:1000},{kind:"tick",at:1250}]);
  await page.locator("#storage").filter({hasText:"11 of 11"}).waitFor();
  assert.equal(await page.evaluate(()=>window.archiveTrial.writes),2);
  assert.equal(await page.isVisible("#recovery"),false);
  await page.evaluate(()=>{window.archiveTrial={fault:"quota",at:2,writes:0}});
  const burst=Array.from({length:520},(_,i)=>({...frames[0],at:2000+i}));
  await host(page,[...burst,{...d,at:2600},{kind:"tick",at:2850}]);
  await page.locator("#storageWarning").filter({hasText:"out of space"}).waitFor();
  assert.doesNotMatch(await page.innerText("#storageWarning"),/Private/);
  await page.click('[data-page="games"]');
  await page.locator("#recent button").first().filter({hasText:"Partial"}).waitFor();
  assert.match(await page.locator("#recent button").first().innerText(),/512 entries/);
  await page.click('[data-page="game"]');
  await host(page,[...frames.map(f=>({...f,at:3000+f.at})),{...d,at:4000},{kind:"tick",at:4250}]);
  await page.locator("#backups button").nth(1).waitFor();
  assert.equal(await page.evaluate(()=>window.archiveTrial.writes),2,"A quota failure should not retry per packet.");
  await page.setViewportSize({width:320,height:774});
  await checks(page,"Archive recovery");
  for(const [i,n] of [522,11].entries()){
    await page.locator("#backups button").nth(i).click();
    const copy=(await readCalls(page)).at(-1)!;
    assert.equal(copy.ext,"rook");
    const restored=take(replay(take(parseTrace(copy.contents))));
    assert.equal(restored.view().events,n);
    assert.equal(restored.view().decision?.result,"1/2-1/2");
  }
  await page.evaluate(()=>{window.archiveTrial.fault="normal"});
  await page.click("#retryStorage");
  await page.locator("#recovery").waitFor({state:"hidden"});
  await page.click('[data-page="games"]');
  const stored=page.locator("#recent button");
  await stored.first().filter({hasText:"11 entries"}).waitFor();
  assert.match(await stored.nth(1).innerText(),/522 entries/);
  assert.match(await stored.nth(1).innerText(),/1\/2-1\/2/);
  await stored.nth(1).click();await page.locator("#finish").waitFor();
  await page.click("#back");
  await page.evaluate(()=>{window.archiveTrial={fault:"quota",at:1,writes:0}});
  for(let i=0;i<8;i++){
    const t=5000+i*1000;
    await host(page,[{...frames[0],at:t},{...d,at:t+200},{kind:"tick",at:t+450}]);
    if(!i)await page.locator("#recovery").waitFor();
  }
  await page.locator("#alert").filter({hasText:"Eight games"}).waitFor();
  assert.equal(await page.locator("#backups button").count(),8);
  await page.locator("#connectLabel").filter({hasText:"Connect Pro"}).waitFor();
  const writes=await readCalls(page);
  await page.click("#connect");
  assert.deepEqual(await readCalls(page),writes,"Keep the eight pending games until capacity is available.");
  await page.evaluate(()=>{window.archiveTrial.fault="normal"});
  await page.click("#retryStorage");
  await page.locator("#recovery").waitFor({state:"hidden"});
  assert.equal(await page.isVisible("#alert"),false);
  await page.click("#connect");
  assert.equal((await readCalls(page)).at(-1)!.op,"scan");
  // The browser's real Web Audio nodes run on a headless test host. Observe
  // the oscillator starts independently of the text and settings controls.
  await page.addInitScript(()=>{
    window.tones=[];
    const original=OscillatorNode.prototype.start;
    OscillatorNode.prototype.start=function(when){
      window.tones.push(this.frequency.value);
      return original.call(this,when);
    };
  });
  await page.reload();
  await page.click("#connect");
  const dispute=lesson("ruling").trace.events.map(e=>{
    assert.equal(e.kind,"sample");return {...notification(e.board),at:e.at+100};
  });
  const tones=()=>page.evaluate(()=>window.tones);
  const tick=async(at:number)=>host(page,[{kind:"tick",at}]);
  await host(page,[{kind:"state",state:"online"},...dispute.slice(0,4)]);
  await tick(3500);
  assert.equal(await page.isVisible("#checkBoard"),false,"An old batch must stay quiet on delivery");
  await page.waitForTimeout(2070);await tick(5600);
  assert.equal(await page.isVisible("#checkBoard"),true);
  await host(page,[{...dispute[3],at:5700}]);await tick(5800);
  assert.deepEqual(await tones(),[740]);
  await host(page,[{...dispute[2],at:5900}]);
  assert.equal(await page.isVisible("#checkBoard"),false);
  await page.click('[data-page="setup"]');await page.uncheck("#warnSound");
  await host(page,[{...dispute[3],at:6000}]);
  await page.waitForTimeout(2070);await tick(8100);
  assert.equal(await page.isVisible("#checkBoard"),true);
  assert.deepEqual(await tones(),[740],"Mute applies to the open game");
  await page.click("#connect");
  assert.equal(await page.isVisible("#checkBoard"),false);
  await page.reload();await page.click('[data-page="setup"]');
  assert.equal(await page.isChecked("#warnSound"),false);
  await page.click("#trySound");
  await page.waitForFunction(()=>window.tones.length===1);
  assert.equal(await page.isChecked("#warnSound"),false,"Preview never re-enables the warning");
  await ctx.close();
  const local=await browser.newPage();
  local.on("pageerror",e=>errors.push(e.message));
  await local.goto(pathToFileURL(resolve("app/index.html")).href);
  await local.click("#demo");await local.click("#last");
  await local.locator("#moveList").filter({hasText:"Bxf7+"}).waitFor();
  assert.doesNotMatch(await readFile("app/rook.js","utf8"),/E2E_PRIVATE_CANARY/);
  const trial=await browser.newPage();
  trial.on("pageerror",e=>errors.push(e.message));
  await trial.addInitScript(()=>{
    window.calls=[];
    window.RookNative={postMessage(raw){window.calls.push(JSON.parse(raw))}};
  });
  await trial.goto(pathToFileURL(resolve("app/index.html")).href);
  await host(trial,[{kind:"ready",test:true},
    {kind:"data",at:100,data:"ASJYIzGFRERERAAAAAAAAAAAAAAAAAAAAAB3d3d3psmbagAA"},
    {kind:"data",at:200,data:"ASJYIzGARERERAAAUAAAAAAAAAAAAAAKAAB3d3d3BsmbagAA"},
    {kind:"data",at:300,data:"ASJYAzGARERERAAAUAAAAAwAACAAAAAKAAB3d3d3BgmbagAA"},
    {kind:"tick",at:3299},{kind:"tick",at:3300}],0);
  await trial.waitForFunction(()=>window.calls.some(c=>c.op==="tested"),undefined,{timeout:3000});
  assert.deepEqual(errors,[]);
  console.log("Standalone UI passed offline, accessibility, adapter, private archive, signing, replay and handset checks.");
}finally{await browser.close()}
