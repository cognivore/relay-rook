"use strict";

const assert=require("node:assert/strict");
const {test}=require("node:test");
const {existsSync}=require("node:fs");
const {join}=require("node:path");
const {PNG}=require("pngjs");
const {setup,frames,extension,until,initialFen}=require("./fixture.cjs");

const withGM3=existsSync(join(extension,"src/gm3.local.js"))?{}:{skip:"Install the reviewed local GM3 board for WebGL integration checks."};
const canvas="canvas[data-rook-layer]";
// Project using the SVG annotation plane, independently of the 3D raycast.
async function centres(page) {
  return page.evaluate(()=>{
    const board=document.querySelector("#board"), box=board.getBoundingClientRect();
    const stage=document.querySelector("[data-rook-stage]");
    const origin=stage?.getBoundingClientRect() ?? box;
    const matrix=stage?new DOMMatrix(getComputedStyle(stage.querySelector("[data-rook-ink]")).transform):new DOMMatrix();
    const result={};
    for(const el of board.querySelectorAll("[data-square]")){
      const r=el.getBoundingClientRect();
      const p=new DOMPoint(r.x+r.width/2-box.x,r.y+r.height/2-box.y).matrixTransform(matrix);
      const x=origin.left+p.x/p.w, y=origin.top+p.y/p.w;
      const top=document.elementFromPoint(x,y);
      result[el.dataset.square]={x,y,ok:stage?top===stage.querySelector("canvas"):top?.closest("[data-square]")===el};
    }
    return result;
  });
}
async function centre(page,key) {
  const {x,y,ok}=(await centres(page))[key];
  assert.ok(ok,"The current renderer must own "+key);
  return [x,y];
}
async function expectSquares(page) {
  const points=Object.entries(await centres(page));
  assert.equal(points.length,64);
  assert.deepEqual(points.filter(([,p])=>!p.ok),[],"Every square must reach the active board.");
}

test("A single visible board owns all projected square targets and SVG hints through a turn",withGM3,async t=>{
  const {page,ready}=await setup(t);
  assert.ok(ready);
  assert.equal(await page.evaluate(()=>typeof globalThis[Symbol.for("gm3.lesson")]),"undefined");
  const arrows=await page.evaluate(()=>{
    const board=document.querySelector("#board");
    if (getComputedStyle(board).opacity!=="0") return false;
    board.insertAdjacentHTML("beforeend",'<svg viewBox="0 0 800 800" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none"><path d="M 150,750 L 250,550" fill="none" stroke="#fd2156" stroke-width="19" /><circle cx="250" cy="550" r="40" fill="none" stroke="#fd2156" stroke-width="10" /></svg>');
    return true;
  });
  assert.ok(arrows);
  await page.locator("[data-rook-ink] use").waitFor({state:"attached"});
  async function verifyArrow() {
    const [cx,cy]=await centre(page,"c3");
    const {data,width}=PNG.sync.read(await page.screenshot());
    let ink=0;
    for(let y=Math.round(cy)-5;y<=cy+5;y++)for(let x=Math.round(cx)-5;x<=cx+5;x++){
      const i=4*(y*width+x);
      if(data[i]>220&&data[i+1]<75&&data[i+2]<115)ink++;
    }
    assert.ok(ink>5,"The projected arrow must still end at c3.");
  }
  await verifyArrow();
  await page.getByRole("button",{name:"Rotate"}).click();
  await page.mouse.move(320,370);
  await page.mouse.down();
  await page.mouse.move(605,465,{steps:16});
  await page.mouse.up();
  await page.getByRole("button",{name:"Done"}).click();
  await page.locator(canvas+"[data-rook-moving]").waitFor({state:"detached"});
  await expectSquares(page);
  await verifyArrow();
  await page.evaluate(()=>document.querySelector("#board svg").remove());
  await frames(page);
  assert.equal(await page.locator("[data-rook-ink] use").count(),0);
  for(const size of [760,320])for(const camera of ["overhead","isometric","perspective"])for(const flip of [true,false]){
    await page.selectOption("select[aria-label='GM3 camera']",camera);
    await page.evaluate(({flip,size})=>{
      const host=document.querySelector("#board");
      host.style.width=host.style.height=size+"px";
      for(const sq of host.querySelectorAll("[data-square]")){
        const key=sq.dataset.square,file=key.charCodeAt(0)-97,row=8-Number(key[1]);
        sq.style.left=(flip?7-file:file)*12.5+"%";
        sq.style.top=(flip?7-row:row)*12.5+"%";
      }
    },{flip,size});
    await page.waitForFunction(size=>Math.abs(document.querySelector("canvas").clientWidth-size)<2,size);
    await frames(page);
    await expectSquares(page);
  }
});

test("The saved camera belongs to the viewer. Host clicks and artwork remain in host coordinates",withGM3,async t=>{
  const {page,popup,active,posts}=await setup(t,{touch:true,width:880});
  const control=name=>page.getByRole("button",{name,exact:true});
  const pose=()=>popup.evaluate(async()=>(await chrome.storage.local.get("rookView")).rookView);
  await page.getByLabel("GM3 camera").selectOption("overhead");
  await control("Rotate").click();
  await page.getByLabel("GM3 bottom side").selectOption("black");
  await page.getByLabel("GM3 drag axis").selectOption("tilt");
  await page.locator(canvas).press("ArrowRight");
  await page.locator(canvas).press("ArrowUp");
  await control("Zoom out").click();
  await control("Done").click();
  await popup.waitForFunction(async()=>(await chrome.storage.local.get("rookView")).rookView?.bottom==="black");
  const saved=await pose();
  assert.equal(saved.axis,"tilt");
  assert.equal(saved.pose.yaw,0);
  assert.equal(saved.pose.zoom,.9);
  assert.notEqual(saved.pose.tilt,24);
  await page.locator(canvas+"[data-rook-moving]").waitFor({state:"detached"});
  const original=await centres(page);
  assert.ok(original.a1.x>original.h1.x);
  await page.reload();
  await active.waitFor({state:"attached"});
  await frames(page);
  await expectSquares(page);
  const again=await centres(page);
  assert.ok(Math.abs(original.a1.x-again.a1.x)<1&&Math.abs(original.a1.y-again.a1.y)<1);
  assert.match(await page.getAttribute(canvas,"aria-label"),/Black at bottom/);
  await trainer(page);
  for(const key of ["b1","c3"])await page.touchscreen.tap(...await centre(page,key));
  await page.locator("[data-rook-proposal=c3]").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),[]);
  await page.touchscreen.tap(...await centre(page,"a3"));
  assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),[]);
  await page.touchscreen.tap(...await centre(page,"c3"));
  await page.locator("[data-rook-proposal=c3]").waitFor();
  await page.touchscreen.tap(...await centre(page,"c3"));
  await page.waitForFunction(()=>window.trainer.clicks.length===2);
  assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),["b1","c3"]);
  assert.equal(posts.filter(p=>p.fen).length,0);
  await popup.evaluate(async()=>chrome.storage.local.set({rookView:{v:1,axis:"tilt",bottom:"black",pose:{zoom:Infinity}}}));
  await page.reload();await active.waitFor({state:"attached"});
  await expectSquares(page);
  assert.match(await page.getAttribute(canvas,"aria-label"),/White at bottom/);
});

test("A transient lift, detached sprite and duplicate do not flash the 2D set or reset WebGL",withGM3,async t=>{
  const {page,posts,ready}=await setup(t);
  assert.ok(ready);
  const result=await page.evaluate(async()=>{
    const board=document.querySelector("#board"),first=document.querySelector("canvas[data-rook-layer]");
    const at=s=>document.querySelector('[data-square="'+s+'"]');
    const original=at("f7").querySelector("[data-piece]");
    const go=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    let lost=0,swapped=0,visible=0,frames=0,moving=0,done=false;
    function check(){
      frames++;
      if (!board.hasAttribute("data-rook-gm3")) lost++;
      if (document.querySelector("canvas[data-rook-layer]")!==first) swapped++;
      if (getComputedStyle(board).opacity!=="0") visible++;
      if (first.hasAttribute("data-rook-moving")) moving++;
      if (!done) requestAnimationFrame(check);
    }
    const floating=original.cloneNode(true);
    board.appendChild(floating); original.remove(); check();
    await go(230);
    at("f5").appendChild(original); floating.remove();
    await go(260);
    const duplicate=original.cloneNode(true);
    at("f5").appendChild(duplicate);
    await go(210); duplicate.remove();
    await go(500); done=true;
    return {frames,lost,swapped,visible,moving};
  });
  assert.equal(result.lost+result.swapped+result.visible,0);
  assert.ok(result.frames>8 && result.moving>1 && result.moving<result.frames);
  assert.equal(posts.length,0,"Visual motion must not activate disabled BLE.");
  await page.emulateMedia({reducedMotion:"reduce"});
  const motion=await page.evaluate(async()=>{
    const root=document.querySelector("#board");
    const at=s=>root.querySelector('[data-square="'+s+'"]');
    const piece=at("g1").querySelector("[data-piece]");
    const layer=document.querySelector("[data-rook-layer]");
    function settle(){return new Promise(resolve=>requestAnimationFrame(resolve));}
    at("f3").appendChild(piece);
    for(let i=0;i<12;i++){
      await settle();
      if(layer.hasAttribute("data-rook-moving"))return true;
    }
    return false;
  });
  assert.equal(motion,false);
});

test("Only the completed square pair reaches the lesson. Graphics failure, chooser and 2D restore host input.",withGM3,async t=>{
  const {page,active,popup,ready}=await setup(t);
  assert.ok(ready);
  await page.evaluate(()=>{
    window.inputs=[];
    for(const type of ["pointerdown","pointermove","pointerup","mousedown","mouseup","dragstart","click"])document.querySelector("#board").addEventListener(type,e=>{
      window.inputs.push([e.type,e.isTrusted,e.target.closest("[data-square]")?.dataset.square]);
    });
  });
  await page.mouse.move(...await centre(page,"b1"));
  await page.mouse.down();
  await page.mouse.move(...await centre(page,"c3"),{steps:9});
  assert.deepEqual(await page.evaluate(()=>window.inputs),[]);
  await page.mouse.up();
  await page.locator("[data-rook-proposal]").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.inputs),[]);
  await confirmAt(page,"c3");
  await page.waitForFunction(()=>window.inputs.length>=10);
  const pulse=key=>["pointerdown","mousedown","pointerup","mouseup","click"].map(type=>[type,false,key]);
  assert.deepEqual(await page.evaluate(()=>window.inputs),[...pulse("b1"),...pulse("c3")]);
  await page.evaluate(()=>document.querySelector("#board").insertAdjacentHTML("beforeend",'<aside role="dialog">Choose a piece</aside>'));
  await active.waitFor({state:"detached"});
  assert.equal(await page.locator("#board").evaluate(el=>getComputedStyle(el).opacity),"1");
  await page.evaluate(()=>document.querySelector("aside").remove());
  await active.waitFor({state:"attached"});
  await page.locator(canvas).evaluate(el=>el.dispatchEvent(new Event("webglcontextlost",{cancelable:true})));
  await active.waitFor({state:"detached"});
  assert.equal(await page.locator(canvas).count(),0);
  assert.equal(await page.locator("#board").evaluate(el=>getComputedStyle(el).opacity),"1");
  await popup.locator("[data-chessmen=gm3]").click();
  await active.waitFor({state:"attached"});
  await page.getByRole("button",{name:"2D"}).click();
  await active.waitFor({state:"detached"});
  await expectSquares(page);
  await popup.locator("[data-chessmen=gm3]").click();
  await active.waitFor({state:"attached"});
  assert.equal(await page.locator(canvas).count(),1);
  assert.equal(await page.locator("[data-piece]").count(),32);
});

// A native drag can mount a copy directly under body. Hiding #board cannot
// suppress this. Record even a transient mount between two sampled frames.
async function trainer(page) {
  await page.evaluate(()=>{
    const cell=k=>document.querySelector('[data-square="'+k+'"]');
    const board=document.querySelector("#board");
    window.trainer={clicks:[],presses:0,ghosts:0,replies:0,mode:"silent"};
    const report=window.trainer;
    let down, portal, from;
    board.addEventListener("pointerdown",event=>{
      if (event.isTrusted) report.presses++;
      down=event.target.closest("[data-square]")?.querySelector("[data-piece]");
    });
    window.addEventListener("pointermove",()=>{
      if (down && !portal) {
        portal=down.cloneNode(true);
        portal.id="native-floating-piece";
        document.body.appendChild(portal);
        report.ghosts++;
      }
    },true);
    window.addEventListener("pointerup",()=>{ down=null; portal?.remove(); portal=null; },true);
    // A click alone is insufficient on the real analysis board.
    let pressed, released;
    board.addEventListener("mousedown",e=>{ pressed=e.target.closest("[data-square]"); });
    board.addEventListener("mouseup",e=>{ released=e.target.closest("[data-square]"); });
    board.addEventListener("click",e=>{
      const square=e.target.closest("[data-square]");
      if (pressed!==square || released!==square) return;
      pressed=released=null;
      if (!square) return; // A native cross-square drag may click the common ancestor.
      report.clicks.push(square.dataset.square);
      if (!from) { from=square.dataset.square; return; }
      const source=cell(from), piece=source.querySelector("[data-piece]");
      from=null;
      const target=square.querySelector("[data-piece]");
      const mode=report.mode;
      if (mode==="silent") { report.replies++; return; }
      target?.remove();
      square.appendChild(piece);
      function undo() {
        source.appendChild(piece);
        if (target) square.appendChild(target);
        report.replies++;
      }
      if (mode==="instant") undo();
      else if (mode==="accept") report.replies++;
      else setTimeout(undo,mode);
    });
  });
}
async function drag(page,from,to,stop=false) {
  const start=await centre(page,from), end=await centre(page,to);
  await page.mouse.move(...start);
  await page.mouse.down();
  await page.mouse.move(...end,{steps:8});
  if (!stop) await page.mouse.up();
}
async function confirmAt(page,key) {
  const pending=page.locator("[data-rook-proposal]");
  await pending.waitFor();
  assert.match(await pending.innerText(),new RegExp("Tap "+key+" again"));
  await page.mouse.click(...await centre(page,key));
}
async function settled(page) {
  await page.locator(canvas+'[data-rook-input="ready"]:not([data-rook-moving])').waitFor();
  await frames(page);
}
async function imageOfBoard(page) {
  return PNG.sync.read(await page.locator(canvas).screenshot()).data;
}
function changed(before,after) {
  assert.equal(before.length,after.length);
  let pixels=0;
  for(let i=0;i<before.length;i+=4)
    if (Math.abs(before[i]-after[i])+Math.abs(before[i+1]-after[i+1])+Math.abs(before[i+2]-after[i+2])>12) pixels++;
  return pixels;
}

test("A real pointer never starts a native portal. Rejected answers always restore the rendered position.",withGM3,async t=>{
  const {page,posts}=await setup(t,{enabled:true});
  await trainer(page);
  await settled(page);
  const before=await imageOfBoard(page);
  const clicks=[];
  let replies=0;
  for (const [from,to,mode] of [["b1","c3","silent"],["e2","e4","instant"],["g1","f3",56],["f7","f5",235]]){
    await page.evaluate(mode=>window.trainer.mode=mode,mode);
    await drag(page,from,to,true);
    assert.equal(await page.locator(canvas).getAttribute("data-rook-input"),"drag");
    assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),clicks);
    assert.ok(changed(before,await imageOfBoard(page))>200,"The GM3 piece must leave its source during drag.");
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),clicks);
    await confirmAt(page,to);
    clicks.push(from,to);
    await page.waitForFunction(n=>window.trainer.replies===n,++replies);
    await settled(page);
    const report=await page.evaluate(()=>window.trainer);
    assert.deepEqual(report.clicks,clicks);
    assert.equal(report.ghosts+report.presses,0);
    const different=changed(before,await imageOfBoard(page));
    assert.ok(different<40,"Rejected "+from+to+" left "+different+" pixels changed.");
  }
  assert.equal(posts.filter(p=>p.fen).length,1,"No preview or short rejection can drive the robot.");
  // A positive control proves that the native portal detector actually fires.
  await page.getByRole("button",{name:"2D"}).click();
  await page.locator("[data-rook-stage]").waitFor({state:"detached"});
  await drag(page,"b1","c3",true);
  assert.equal(await page.locator("#native-floating-piece").count(),1);
  await page.mouse.up();
});

test("A wrong capture restores both pieces. A correct tap attempt immediately afterwards survives.",withGM3,async t=>{
  const {page}=await setup(t);
  await trainer(page);
  await page.evaluate(()=>{
    const at=k=>document.querySelector('[data-square="'+k+'"]');
    at("e5").append(at("e7").querySelector("[data-piece]"));
    window.trainer.mode=167;
  });
  await frames(page); await settled(page);
  const before=await imageOfBoard(page);
  await drag(page,"d4","e5");
  await confirmAt(page,"e5");
  await page.waitForFunction(()=>window.trainer.replies===1);
  await settled(page);
  assert.ok(changed(before,await imageOfBoard(page))<40);
  await page.evaluate(()=>window.trainer.mode="accept");
  await page.mouse.click(...await centre(page,"d4"));
  assert.equal(await page.locator(canvas).getAttribute("data-rook-input"),"selected");
  assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),["d4","e5"]);
  await page.mouse.click(...await centre(page,"d5"));
  await confirmAt(page,"d5");
  await page.waitForFunction(()=>window.trainer.replies===2);
  await settled(page);
  assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),["d4","e5","d4","d5"]);
  assert.equal(await page.locator('[data-square="d5"] [data-piece="wP"]').count(),1);
  assert.ok(changed(before,await imageOfBoard(page))>200);
});

test("Cancellation, capture loss, lesson changes, and dropping off the board cannot strand the king",withGM3,async t=>{
  const {page}=await setup(t);
  await trainer(page);
  await settled(page);
  const before=await imageOfBoard(page);
  for(const reason of ["outside","blur","capture","escape","cancel","camera"]) {
    await drag(page,"e1","c5",true);
    if (reason==="outside") await page.mouse.move(779,779);
    if (reason==="blur") await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
    if (reason==="capture") await page.locator(canvas).evaluate(el=>el.releasePointerCapture(1));
    if (reason==="escape") await page.keyboard.press("Escape");
    if (reason==="cancel") await page.locator(canvas).evaluate(el=>el.dispatchEvent(new PointerEvent("pointercancel",{pointerId:1})));
    if (reason==="camera") await page.getByRole("button",{name:"Rotate"}).evaluate(el=>el.click());
    await page.mouse.up();
    if (reason==="camera") await page.getByRole("button",{name:"Done"}).click();
    await settled(page);
    assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),[]);
    const different=changed(before,await imageOfBoard(page));
    assert.ok(different<40,reason+" left "+different+" pixels changed.");
  }
  await drag(page,"g1","f3",true);
  await page.evaluate(()=>{
    const cell=k=>document.querySelector('[data-square="'+k+'"]');
    cell("e5").append(cell("e7").firstElementChild);
  });
  await frames(page);
  await page.mouse.up();
  await settled(page);
  assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),[]);
  await page.evaluate(()=>{
    const cell=k=>document.querySelector('[data-square="'+k+'"]');
    cell("e7").append(cell("e5").firstElementChild);
  });
  await frames(page); await settled(page);
  assert.ok(changed(before,await imageOfBoard(page))<40);
});

test("Sprites created after drop cannot paint above the board or enter the arrow layer",withGM3,async t=>{
  const {page}=await setup(t);
  await trainer(page);
  await page.evaluate(()=>{
    window.trainer.mode="accept";
    const root=document.querySelector("#board");
    root.addEventListener("click",e=>{
      if (e.target.closest("[data-square]")?.dataset.square!=="c3") return;
      // Site animation mounted *after* click, outside the hidden chessboard.
      // Also mount a detached vector piece, without its data-piece wrapper.
      const native=document.createElement("div");
      native.id="released-sprite";
      native.style.cssText="position:fixed;left:308px;top:300px;width:92px;height:92px;z-index:2147483647;background:rgb(255,0,254);pointer-events:none";
      const drawing='<svg viewBox="0 0 92 92" style="position:absolute;left:12%;top:44%;width:92px;height:92px"><path fill="#ff00fe" d="M0 0H92V92H0Z"/></svg>';
      requestAnimationFrame(()=>{
        document.body.append(native);
        root.insertAdjacentHTML("beforeend",drawing);
      });
    });
  });
  await drag(page,"b1","c3");
  await confirmAt(page,"c3");
  await page.locator("#released-sprite").waitFor({state:"attached"});
  await frames(page);
  const shot=await imageOfBoard(page);
  let leaks=0;
  for(let i=0;i<shot.length;i+=4) if (shot[i]>245 && shot[i+1]<8 && shot[i+2]>245) leaks++;
  assert.equal(leaks,0,"Native sprite pixels on top of GM3 after release");
  assert.equal(await page.locator("[data-rook-ink] use").count(),0);
  assert.equal(await page.locator("#released-sprite").count(),1,"The site's animation must finish on its own.");
  await settled(page);
  assert.deepEqual(await page.evaluate(()=>window.trainer.clicks),["b1","c3"]);
});

for (const [touch,width] of [[true,1050],[false,880],[false,1366]]) test(touch?"A finger cannot confirm its own move":"A mouse needs a fresh destination click at "+width,withGM3,async t=>{
  const {page}=await setup(t,{touch,width});
  await trainer(page);
  const click=async key=>{
    const [x,y]=await centre(page,key);
    if (touch) await page.touchscreen.tap(x,y);
    else await page.mouse.click(x,y);
  };
  const choice=page.locator("[data-rook-proposal]");
  const delivered=()=>page.evaluate(()=>window.trainer.clicks);
  await page.evaluate(()=>window.trainer.mode="accept");
  await click("b1"); await click("c3");
  await choice.waitFor();
  assert.match(await choice.innerText(),/Tap c3 again to play Nc3/);
  assert.equal(await page.locator('[data-square="b1"] [data-piece="wN"]').count(),1);
  assert.deepEqual(await delivered(),[]);
  const stale=await page.getByRole("button",{name:"Cancel"}).elementHandle();
  await click("e4");
  await choice.waitFor({state:"detached"});
  assert.equal(await page.locator(canvas).getAttribute("data-rook-input"),"selected");
  await click("c3");
  await stale.evaluate(el=>el.click());
  assert.deepEqual(await delivered(),[]);
  assert.equal(await choice.count(),1);
  await page.getByRole("button",{name:"Cancel"}).click();
  await choice.waitFor({state:"detached"});
  await click("c3"); await click("c3");
  await page.waitForFunction(()=>window.trainer.replies===1);
  await settled(page);
  assert.deepEqual(await delivered(),["b1","c3"]);
  assert.equal(await page.locator('[data-square="c3"] [data-piece="wN"]').count(),1);
  await drag(page,"e7","e5");
  await choice.waitFor();
  assert.deepEqual(await delivered(),["b1","c3"]);
  await page.keyboard.press("Escape");
  await choice.waitFor({state:"detached"});
  await click("e5");
  await choice.waitFor();
  const press=await centre(page,"e5");
  await page.mouse.move(...press); await page.mouse.down();
  await page.evaluate(()=>{
    const at=s=>document.querySelector('[data-square="'+s+'"]');
    at("a5").append(at("a7").firstElementChild);
  });
  await frames(page);
  await page.mouse.up();
  await settled(page);
  assert.deepEqual(await delivered(),["b1","c3"],"A release from a retired proposal must do nothing.");
});

test("A replacement between activations retires the destination without touching the new board",withGM3,async t=>{
  const {page}=await setup(t);
  await page.evaluate(()=>{
    window.inputs=[];
    document.addEventListener("click",e=>{
      const key=e.target.closest("[data-square]")?.dataset.square;
      if (!key) return;
      window.inputs.push(key);
      const board=document.querySelector("#board");
      if (key==="b1") board.replaceWith(board.cloneNode(true));
    });
  });
  await drag(page,"b1","c3");
  await confirmAt(page,"c3");
  await page.waitForFunction(()=>window.inputs.length>0);
  await new Promise(resolve=>setTimeout(resolve,210));
  await settled(page);
  assert.deepEqual(await page.evaluate(()=>window.inputs),["b1"]);
  assert.equal(await page.locator(canvas).count(),1);
});

test("The board remains anchored during layout changes and leaves neighboring controls accessible",withGM3,async t=>{
  const {page}=await setup(t);
  await page.evaluate(()=>{
    const root=document.querySelector("#board");
    root.parentElement.style.height="2100px";
    const gap=document.createElement("div");
    gap.style.height="350px";
    document.body.prepend(gap);
    const nearby=document.createElement("button");
    nearby.style.cssText="position:fixed;top:230px;left:840px;";
    nearby.textContent="Other control";
    nearby.addEventListener("click",()=>nearby.textContent="Worked");
    document.body.appendChild(nearby);
    window.scrollTo(0,350);
  });
  await frames(page);
  const offsets=await page.evaluate(()=>{
    const a=document.querySelector("#board").getBoundingClientRect();
    const b=document.querySelector("[data-rook-stage]").getBoundingClientRect();
    return ["top","left","width","height"].map(k=>Math.abs(a[k]-b[k]));
  });
  assert.ok(offsets.every(n=>n<1));
  await expectSquares(page);
  await page.getByText("Other control").click();
  await page.getByText("Worked").waitFor();
});

test("Rebuilding the square grid during release keeps one canvas and never exposes the flat pieces",withGM3,async t=>{
  const {page}=await setup(t);
  await settled(page);
  await page.getByRole("button",{name:"Rotate"}).click();
  await page.locator(canvas).press("ArrowRight");
  await page.getByRole("button",{name:"Done"}).click();
  await settled(page);
  await page.evaluate(()=>{
    const original=document.querySelector("#board");
    const screen=document.querySelector("[data-rook-layer]");
    const angle=()=>getComputedStyle(document.querySelector("[data-rook-ink]")).transform;
    const initial=angle();
    const report=window.rebuild={keys:[],frames:0,missing:0,flat:0,complete:false,reset:false};
    document.addEventListener("click",e=>{
      const key=e.target.closest("[data-square]")?.dataset.square;
      if (!key) return;
      report.keys.push(key);
      if (key!=="c3") return;
      const grid=original.cloneNode(true);
      for (const key of ["data-rook-plane","data-rook-base","data-rook-gm3"]) grid.removeAttribute(key);
      const cell=k=>grid.querySelector('[data-square="'+k+'"]');
      cell("c3").appendChild(cell("b1").firstElementChild);
      const rank=[...grid.children].slice(0,8);
      for(const cell of rank) cell.remove();
      original.replaceWith(grid);
      function frame(){
        report.frames++;
        if (!screen.isConnected || screen!==document.querySelector("[data-rook-layer]")) report.missing++;
        if (getComputedStyle(grid).opacity!=="0") report.flat++;
        if (report.frames===4) grid.prepend(...rank);
        if (report.frames<13) requestAnimationFrame(frame);
        else {
          report.reset=!document.querySelector("[data-rook-ink]") || angle()!==initial;
          report.complete=true;
        }
      }
      requestAnimationFrame(frame);
    });
  });
  await drag(page,"b1","c3");
  await confirmAt(page,"c3");
  await page.waitForFunction(()=>window.rebuild.complete);
  await settled(page);
  const report=await page.evaluate(()=>window.rebuild);
  assert.deepEqual(report.keys,["b1","c3"]);
  assert.deepEqual([report.missing,report.flat,report.reset],[0,0,false],"The new grid flashed the native set or reset the GM3 camera");
  await expectSquares(page);
  await page.mouse.click(...await centre(page,"c3"));
  assert.match(await page.locator(canvas).getAttribute("aria-label"),/c3 white knight selected/);
});

test("An unfinished replacement expires to 2D, then reattaches to a complete position",withGM3,async t=>{
  const {page,active}=await setup(t);
  await settled(page);
  await page.evaluate(()=>{
    const board=document.querySelector("#board");
    const partial=board.cloneNode(true);
    window.lastSquare=partial.lastElementChild;
    window.lastSquare.remove();
    board.replaceWith(partial);
  });
  await page.locator(canvas+'[data-rook-input="waiting"]').waitFor({state:"attached"});
  await page.locator(canvas).waitFor({state:"detached"});
  assert.equal(await page.locator("#board").evaluate(el=>getComputedStyle(el).opacity),"1");
  assert.equal(await page.locator("[data-rook-base]").count(),0);
  await page.evaluate(()=>document.querySelector("#board").appendChild(window.lastSquare));
  await active.waitFor({state:"attached"});
  await settled(page);
  await expectSquares(page);
});

test("The popup recognises the analysis iframe without handing it physical board control",withGM3,async t=>{
  const {page,popup,posts}=await setup(t,{enabled:true});
  const relay=()=>popup.evaluate(()=>chrome.runtime.sendMessage({type:"GET_STATE"}));
  await until(()=>posts.some(p=>p.fen===initialFen),"the initial main lesson");
  const count=posts.length;
  const status=async()=>popup.evaluate(async()=>{
    await displayState();
    return document.querySelector("#chessmen-status").textContent;
  });
  await page.evaluate(()=>document.querySelector("#board").remove());
  await page.locator(canvas).waitFor({state:"detached"});
  await until(async()=>!(await relay()).boardPresent,"release of the main lesson");
  assert.equal(await status(),"Waiting for a Chessable board.");
  await page.evaluate(()=>{
    const frame=document.createElement("iframe");
    frame.width=800;frame.height=800;
    frame.src="/analysis-frame";
    document.body.append(frame);
  });
  const analysis=page.frameLocator("iframe");
  await analysis.locator(canvas).waitFor();
  assert.equal(await status(),"GM3 active · 32 pieces");
  assert.equal((await relay()).boardPresent,false);
  assert.equal(posts.length,count);
});
