"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {setup,until,frames,initialFen}=require("./fixture.cjs");

for (const asset of ["missing","wrong"]) test("Keep Chessable playable with a "+asset+" local renderer", async t=>{
  const {page,popup,posts,ready}=await setup(t,{asset,enabled:true});
  assert.equal(ready,false);
  await until(()=>posts.some(p=>p.fen===initialFen),"the original position on the relay");
  assert.ok(await popup.locator('[data-chessmen="gm3"]').isDisabled());
  assert.equal(await page.locator("canvas").count(),0);
  assert.equal(await page.locator("[data-piece]").first().evaluate(el=>getComputedStyle(el).opacity),"1");
});

test("Camera changes never reverse the robot. A physical move reaches the lesson once.", async t=>{
  const {page,posts,robot,ready}=await setup(t,{enabled:true});
  await until(()=>posts.some(p=>p.fen===initialFen)&&posts.some(p=>p.orientation==="white"),"initial position and orientation");
  if (ready) {
    await page.getByRole("button",{name:"Rotate"}).click();
    const canvas=page.locator("[data-rook-layer]");
    for (let i=0;i<18;i++) await canvas.press("ArrowRight");
    await page.getByRole("button",{name:"Done"}).click();
    await frames(page);
  }
  await page.evaluate(()=>{
    window.received=[];
    document.querySelector("#board").addEventListener("click",e=>{
      const key=e.target.closest("[data-square]").dataset.square;
      window.received.push(key);
      if (key==="f5") {
        const from=document.querySelector('[data-square="f7"]');
        e.target.closest("[data-square]").append(from.querySelector("[data-piece]"));
      }
    });
    document.querySelector('[data-square="b2"]').style.outline="2px solid red";
  });
  robot.fen=initialFen;
  const reads=robot.reads;
  await until(()=>robot.reads>=reads+2,"the bridge to match the physical board");
  robot.fen="rnbqkbnr/ppppp1pp/8/5p2/3P4/8/PPP1PPPP/RNBQKBNR";
  await page.waitForFunction(()=>window.received.length>=2);
  await until(()=>robot.reads>=reads+5,"the move to settle");
  assert.deepEqual(await page.evaluate(()=>window.received),["f7","f5"]);
  assert.deepEqual(posts.filter(p=>p.fen).map(p=>p.fen),[initialFen]);
  assert.deepEqual(posts.filter(p=>p.orientation).map(p=>p.orientation),["white"]);
  await page.evaluate(()=>{
    const orig=document.querySelector("#board");
    const next=orig.cloneNode(true);
    next.removeAttribute("data-rook-plane");
    next.removeAttribute("data-rook-gm3");
    orig.replaceWith(next);
  });
  await frames(page);
  await page.evaluate(()=>{
    const square=key=>document.querySelector('[data-square="'+key+'"]');
    square("f3").append(square("g1").querySelector("[data-piece]"));
  });
  await until(()=>posts.some(p=>p.fen==="rnbqkbnr/ppppp1pp/8/5p2/3P4/5N2/PPP1PPPP/RNBQKB1R"),"a lesson move after replacing the grid");
  assert.equal(posts.filter(p=>p.fen).length,2);
});

test("Reattach to a live lesson without refreshing it or issuing a robot command",async t=>{
  const {page,popup,posts,robot,service,ready,active}=await setup(t,{enabled:true,late:true});
  const start=await page.evaluate(()=>{
    window.clickCount=0;
    document.querySelector("#board").onclick=()=>window.clickCount++;
    return performance.timeOrigin;
  });
  robot.fen="rnbqkbnr/ppppp1pp/8/5p2/3P4/8/PPP1PPPP/RNBQKBNR";
  const previous=await page.locator("#board").elementHandle();
  await service.evaluate(()=>attachOpenLessons());
  if (ready) await active.waitFor({state:"attached"});
  await service.evaluate(()=>attachOpenLessons());
  await until(()=>robot.reads>=2,"physical position checks after reattaching");
  assert.equal(await page.locator("canvas[data-rook-layer]").count(),ready?1:0);
  assert.equal(await previous.evaluate(el=>el.isConnected),true);
  assert.deepEqual(await page.evaluate(()=>[performance.timeOrigin,window.clickCount]),[start,0]);
  const state=await popup.evaluate(()=>chrome.runtime.sendMessage({type:"GET_STATE"}));
  assert.equal(state.boardPresent,true);
  assert.equal(state.lastFen,initialFen);
  assert.equal(state.waitingForMatch,true);
  assert.equal(posts.length,0);
  await page.evaluate(()=>{
    const locate=s=>document.querySelector('[data-square="'+s+'"]');
    locate("c6").append(locate("b8").querySelector("[data-piece]"));
  });
  await until(()=>posts.some(p=>p.fen?.startsWith("r1bqkbnr/pppppppp/2n5/")),"first move after extension update");
  assert.equal(posts.filter(p=>p.fen).length,1);
});

test("The popup's visible physical sync switch works by mouse and preserves GM3", async t=>{
  const {page,popup,ready}=await setup(t,{enabled:true});
  const toggle=popup.getByRole("checkbox",{name:"Sync physical board"});
  const switchFace=popup.locator(".slider");
  await switchFace.click();
  await popup.waitForFunction(()=>document.querySelector("#status-text").textContent==="Sync disabled");
  assert.equal(await toggle.isChecked(),false);
  await switchFace.click();
  await popup.waitForFunction(()=>document.querySelector("#toggle-label").textContent==="ON");
  assert.equal(await toggle.isChecked(),true);
  assert.equal(await page.locator("canvas[data-rook-layer]").count(),ready?1:0);
});
