"use strict";

const assert = require("node:assert/strict");
const {once} = require("node:events");
const {cp, mkdtemp, readFile, rm, writeFile} = require("node:fs/promises");
const {createServer} = require("node:http");
const {tmpdir} = require("node:os");
const {join, resolve} = require("node:path");
const {setTimeout:delay} = require("node:timers/promises");
const {chromium} = require("playwright-core");

const extension = resolve(__dirname, "../../extension");
const initial = "rnbqkbnrpppppppp"+".".repeat(19)+"P"+".".repeat(12)+"PPP.PPPPRNBQKBNR";
const initialFen = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR";
const fixture = "https://www.chessable.com/rook-fixture/";

function lesson() {
  const grid = initial.split("").map((x,i)=>{
    const s = "abcdefgh"[i%8]+(8-(i>>3));
    const fill = ["d2","d4"].includes(s) ? "#989565" : (i%8+(i>>3))%2===0 ? "#eed9b5" : "#b18b6a";
    const code = (x===x.toLowerCase() ? "b" : "w")+x.toUpperCase();
    const piece = x==="." ? "" : '<span data-piece="'+code+'">'+x+'</span>';
    return '<div data-square="'+s+'" style="left:'+i%8*12.5+'%;top:'+(i>>3)*12.5+'%;background:'+fill+'">'+piece+'</div>';
  }).join("");
  return '<!doctype html><style>*{box-sizing:border-box} body{background:#f4f4f4;margin:10px}'+
    '#board{width:760px;height:760px;position:relative;border:2px solid #434343}'+
    '[data-square]{width:12.5%;height:12.5%;position:absolute;display:grid;place-items:center;font-size:36px}'+
    '</style><main id="board">'+grid+'</main>';
}

async function until(predicate, description, timeout=4500) {
  const end = performance.now()+timeout;
  do {
    if (await predicate()) return;
    await delay(25);
  } while (performance.now()<end);
  assert.fail("Timed out waiting for "+description);
}

// No login, real lesson or local robot is involved. The real Manifest V3
// worker, browser hit-testing, storage, popup, renderer and BLE HTTP client run.
async function setup(t,{asset="installed",enabled=false,late=false,touch=false,width=1040}={}) {
  const posts = [], errors = [], robot = {fen:null, reads:0};
  const server = createServer(async (request,response)=>{
    let body="";
    for await (const data of request) body+=data;
    if (request.method==="POST") posts.push({path:request.url,...JSON.parse(body)});
    else robot.reads++;
    response.writeHead(200,{"Content-Type":"application/json"});
    response.end(JSON.stringify({fen:robot.fen,rollback:false}));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const apiUrl="http://127.0.0.1:"+server.address().port;
  const root = await mkdtemp(join(tmpdir(),"rook-board-"));
  const dir = join(root,"extension");
  let ctx;
  t.after(async()=>{
    try { await ctx?.close(); }
    finally {
      server.closeAllConnections();
      server.close();
      await rm(root,{recursive:true,force:true});
    }
    assert.deepEqual(errors,[]);
  });
  await cp(extension,dir,{recursive:true,filter:file=>asset==="installed" || !file.endsWith("gm3.local.js")});
  if (asset==="wrong") await writeFile(join(dir,"src/gm3.local.js"),'throw new Error("An unreviewed renderer ran.");');
  if (late) {
    // This document predates content-script registration. Exercise the same
    // attachment callback Chrome runs on update, with no declarative injection.
    const path=join(dir,"manifest.json");
    const manifest=JSON.parse(await readFile(path,"utf8"));
    delete manifest.content_scripts;
    await writeFile(path,JSON.stringify(manifest));
  }
  ctx=await chromium.launchPersistentContext("",{
    executablePath:process.env.BROWSER_BIN,headless:true,channel:"chromium",hasTouch:touch,
    args:["--disable-extensions-except="+dir,"--load-extension="+dir,"--disable-background-networking"]
  });
  ctx.setDefaultTimeout(7500);
  const service = ctx.serviceWorkers()[0]??await ctx.waitForEvent("serviceworker");
  const popupURL = "chrome-extension://"+new URL(service.url()).host+"/popup/popup.html";
  async function panel() {
    const popup=await ctx.newPage();
    await popup.goto(popupURL);
    return popup;
  }
  const popup=await panel();
  const ready=await popup.evaluate(()=>chrome.runtime.sendMessage({type:"GM3_STATUS"}));
  const result=await popup.evaluate(({apiUrl,enabled})=>
    chrome.runtime.sendMessage({type:"SET_CONFIG",apiUrl,enabled}),{apiUrl,enabled});
  assert.equal(result.ok,true);
  await popup.waitForFunction(async url=>(await chrome.storage.sync.get("apiUrl")).apiUrl===url,apiUrl);
  const page=ctx.pages()[0];
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",route=>new URL(route.request().url()).origin===new URL(fixture).origin?
    route.fulfill({contentType:"text/html",body:lesson()}):route.abort());
  await page.setViewportSize({width,height:780});
  await page.bringToFront();
  await page.goto(fixture);
  const active=page.locator("[data-rook-plane]");
  if (ready.ready && !late) await active.waitFor({state:"attached"});
  return {page,popup,service,panel,active,ready:ready.ready,posts,robot};
}

async function frames(page) {
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}

module.exports={setup,until,frames,initialFen,extension};
