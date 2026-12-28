import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {chromium,type Page} from "playwright-core";
import {AxeBuilder} from "@axe-core/playwright";
import {lesson,synthetic} from "../src/examples.mts";
import {protocol} from "../src/port.mts";
import {encode} from "../src/trace.mts";
import {cells} from "../src/board.mts";
import {shift,take} from "./trial.mts";

type Logs=Readonly<{run:number;op:string;contents?:string;ext?:string;reference?:number}>;
declare global{interface Window{calls:Logs[]}}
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
  await page.click("#back");
  await page.click("#connect");
  await host(page,[{kind:"state",state:"searching",at:0},{kind:"choice",slot:0,strength:-30,pro:true}]);
  await page.click("#choices button");
  assert.deepEqual((await readCalls(page)).map(x=>x.op),["hello","stop","scan","connect"]);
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
  await page.click('[data-page="setup"]');await checks(page,"Settings");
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
