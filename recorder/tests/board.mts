import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright-core";
import {lesson} from "../src/examples.mts";
import {protocol} from "../src/port.mts";

const url=pathToFileURL(resolve("native-generated/ui/index.html")).href;
const browser=await chromium.launch({
  executablePath:process.env.CHROME??"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless:true,args:["--use-angle=swiftshader","--enable-unsafe-swiftshader"]
});
try{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
  const page=await context.newPage();
  const errors:string[]=[],external:string[]=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(!r.url().startsWith(new URL(".",url).href))external.push("unexpected resource")});
  await page.goto(url);
  assert.ok(await page.isVisible("#solid"),"Prepare a build with the optional board before running this test.");
  const flat=async()=>{
    assert.equal(await page.locator("#board svg").count(),1);
    assert.equal(await page.locator("gm3-board,#board canvas").count(),0);
    assert.equal(await page.locator("#camera").isVisible(),false);
  };
  const model=page.locator("gm3-board");
  async function solid(choose=true){
    if(choose)await page.click("#solid");
    await page.locator("gm3-board[ready]").waitFor({timeout:25000});
    assert.equal(await page.locator("#board svg").count(),0);
    assert.equal(await page.locator("#board canvas").count(),1);
  }
  await solid(false);
  assert.equal(await page.getAttribute("#solid","aria-pressed"),"true");
  const view=page.getByRole("combobox",{name:"Camera view"});
  assert.equal(await view.inputValue(),"overhead");
  const initial=lesson("bishop").trace.config.start.board;
  assert.equal(await model.getAttribute("position"),initial);
  for(const width of [320,375,412,768,1366]){
    await page.setViewportSize({width,height:840});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Layout overflow at "+width);
  }
  const b=await model.boundingBox();assert.ok(b);
  await page.touchscreen.tap(b.x+b.width*.557,b.y+b.height*.773);
  assert.match(await page.innerText("#squareDetail"),/e2 · White pawn/);
  assert.deepEqual((await model.getAttribute("targets"))?.split(" ").sort(),["e3","e4"]);
  await page.click("#flat");await flat();
  assert.equal(await page.locator("#board [data-target]").count(),2);
  await page.locator('#board [data-square="g1"]').tap();
  assert.deepEqual(await page.locator("#board [data-target]").evaluateAll(els=>els.map(e=>e.getAttribute("data-target")).sort()),["f3","h3"]);
  await page.locator('#board [data-square="e2"]').tap();
  await solid();assert.equal(await model.getAttribute("position"),initial);
  for(const projection of ["isometric","perspective"]){
    await view.selectOption(projection);
    assert.equal(await model.getAttribute("projection"),projection);
    assert.equal(await model.getAttribute("position"),initial);
    assert.equal(await model.getAttribute("rotating"),null);
    assert.match(await page.innerText("#squareDetail"),/e2 · White pawn/);
    await page.setViewportSize({width:320,height:745});
    await page.click("#rotate");
    assert.ok(await model.evaluate(n=>n.hasAttribute("rotating")));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.click("#rotate");
    await page.setViewportSize({width:390,height:844});
  }
  await page.click("#rotate");
  assert.ok(await model.evaluate(n=>n.hasAttribute("rotating")));
  await page.click("#homeView");
  await page.click("#flip");
  assert.equal(await model.getAttribute("orientation"),"black");
  await page.click("#rotate");
  await model.locator("canvas").press("ArrowUp");
  await page.click("#rotate");
  const pose=()=>model.evaluate(el=>Reflect.get(el,"cameraView") as unknown);
  const saved=await pose();
  await page.reload();await solid(false);
  assert.equal(await model.getAttribute("orientation"),"black");
  assert.deepEqual(await pose(),saved);
  assert.equal(await view.inputValue(),"perspective");
  await page.click("#demo");await page.click("#last");
  await page.locator("#moveList").filter({hasText:"Bxf7+"}).waitFor();
  const final=await model.getAttribute("position");
  const line=await model.getAttribute("line");
  assert.match(line??"",/f1c4 .*c4f7/,"The path to the diagram must include the corrected bishop move.");
  assert.notEqual(final,initial);
  await page.click("#flat");await flat();
  const listed=await page.innerText("#moveList");
  await solid();
  assert.equal(await model.getAttribute("position"),final);
  assert.equal(await model.getAttribute("line"),line);
  assert.equal(await model.getAttribute("projection"),"perspective");
  assert.equal(await page.innerText("#moveList"),listed);
  await model.locator("canvas").evaluate(c=>c.dispatchEvent(new Event("webglcontextlost",{cancelable:true})));
  await flat();assert.ok(await page.isVisible("#boardFailure"));
  await solid();
  assert.equal(await model.getAttribute("position"),final);
  await page.click("#flat");
  await page.reload();await page.waitForSelector("#board svg");await flat();
  // Simulate the packaged smoke test in the same storage partition as
  // a player who last chose 2D. Its camera and view changes stay local.
  const savedView=()=>page.evaluate(()=>localStorage.getItem("gm3:board:v1"));
  const beforeCheck=await savedView();
  assert.ok(beforeCheck);
  const trial=await context.newPage();
  trial.on("pageerror",e=>errors.push(e.message));
  await trial.addInitScript(v=>{
    window.RookNative={postMessage(raw){
      if(JSON.parse(raw).op==="hello")
        window.rookReceive?.(JSON.stringify({v,kind:"ready",run:0,at:0,test:true}));
    }};
  },protocol);
  await trial.goto(url);
  await trial.waitForSelector("#board svg,gm3-board[ready]");
  assert.equal(await trial.locator("gm3-board[ready]").count(),1,"The native self-test inherited the saved flat board.");
  await trial.selectOption("#projection","isometric");
  await trial.click("#flip");await trial.click("#flat");
  await trial.close();
  assert.equal(await savedView(),beforeCheck,"Self-test controls changed the player's saved camera.");
  await flat();
  await solid();
  assert.equal(await model.getAttribute("orientation"),"black");
  assert.deepEqual(await pose(),saved);
  await page.click('[data-page="bench"]');
  await page.waitForSelector("#probe gm3-board[ready]");
  assert.equal(await page.locator("gm3-board").count(),1);
  assert.equal(await page.locator("#gameBoard canvas,#board svg").count(),0);
  await page.click("#beginTest");
  assert.equal(await model.getAttribute("last"),"a1");
  assert.equal(await model.getAttribute("orientation"),"black");
  assert.deepEqual(await pose(),saved);
  assert.equal(await model.getAttribute("targets"),"");
  await page.click("#flat");await flat();
  await page.click('[data-page="game"]');await flat();
  await solid();assert.equal(await model.getAttribute("position"),initial);
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,"getContext",{value:function(type:string,...args:unknown[]){
      return type==="webgl2"?null:Reflect.apply(get,this,[type,...args]);
    }});
  });
  await page.reload();await page.locator("#boardFailure").waitFor();await flat();
  await page.click("#demo");await page.click("#last");
  await page.locator("#moveList").filter({hasText:"Bxf7+"}).waitFor();
  await flat();
  await page.evaluate(({v})=>window.rookReceive?.(JSON.stringify({v,kind:"ready",run:0,at:0,test:false})),{v:protocol});
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log("One active board, handset taps, rotation, replay, context loss, recovery and offline assets passed.");
}finally{await browser.close()}
