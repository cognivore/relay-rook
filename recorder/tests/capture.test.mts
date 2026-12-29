import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:net";
import {join} from "node:path";
import {mkdtemp,readFile,readdir,rm,stat,writeFile} from "node:fs/promises";
import {once} from "node:events";
import {Chess} from "chess.js";
import {capture,options} from "../capture.mts";
import {lesson,synthetic} from "../src/examples.mts";
import {parseTrace} from "../src/trace.mts";
import {replay} from "../src/session.mts";
import {take} from "./trial.mts";

test("Real socket transport writes only status, frames arbitrary chunks and preserves earlier scores",async t=>{
  const root=await mkdtemp("/tmp/rook-"),socket=join(root,"test.sock");
  const demo=lesson("bishop").trace;
  let outbound="";
  const record=(x:unknown)=>JSON.stringify(x)+"\n";
  const server=createServer(client=>{
    client.setEncoding("utf8");
    client.on("data",(chunk:string)=>{
      outbound+=chunk;
      if(!outbound.endsWith("\n"))return;
      const notify=demo.events.map(e=>{
        assert.equal(e.kind,"sample");
        return record({event:"notification",characteristic:"fen",data:Buffer.from(synthetic(e.board,true).buffer).toString("base64")});
      }).join("");
      const feed=record({event:"status",connected:true})+record({event:"latest_fen",data:"stale"})+
        record({event:"notification",characteristic:"cmd",data:"ignore"})+"a".repeat(4096)+"\n"+notify+
        record({event:"disconnected"})+"{";
      client.write(feed.slice(0,30));client.write(feed.slice(30,4444));client.end(feed.slice(4444));
    });
  });
  t.after(async()=>{server.close();await rm(root,{force:true,recursive:true})});
  server.listen(socket);await once(server,"listening");
  const conf=take(options(["--socket",socket,"--out",root],"default"));
  const signal=new AbortController().signal;
  const status=take(await capture(conf,()=>{},signal));
  assert.equal(outbound,'{"op":"status"}\n');
  assert.equal(status.reports,demo.events.length);assert.equal(status.rejected,2);assert.equal(status.cuts,1);
  const folder=join(root,(await readdir(root)).find(f=>f.startsWith("RookScore-"))!);
  assert.equal((await stat(folder)).mode&0o077,0);
  const trace=join(folder,"trace.rook");
  const s=take(replay(take(parseTrace(await readFile(trace,"utf8")))));
  for(const name of ["live","confirmed","estimate"]as const)assert.equal(await readFile(join(folder,name+".pgn"),"utf8"),s.pgn(name));
  const reloaded=take(await capture(take(options(["--replay",trace,"--out",root],socket)),()=>{},signal));
  assert.deepEqual(status,reloaded);
  assert.equal((await readdir(root)).filter(f=>f.startsWith("RookScore-")).length,2);
  await writeFile(join(root,"wrong.rook"),new Uint8Array([255,1]));
  assert.equal((await capture(take(options(["--replay",join(root,"wrong.rook"),"--out",root],socket)),()=>{},signal)).kind,"invalid");
  assert.equal((await readdir(root)).filter(f=>f.startsWith("RookScore-")).length,2);
});
test("The timer signs a quiet board over the relay and the reset remains a separate game",async t=>{
  const root=await mkdtemp("/tmp/rook-"),socket=join(root,"quiet.sock");
  const demo=lesson("gesture").trace.events;
  const server=createServer(client=>{
    client.once("data",()=>{
      const notify=(i:number)=>{
        const e=demo.at(i)!;assert.equal(e.kind,"sample");
        client.write(JSON.stringify({event:"notification",characteristic:"fen",data:Buffer.from(synthetic(e.board).buffer).toString("base64")})+"\n");
      };
      for(const i of [0,1,2,-1])notify(i);
      setTimeout(()=>{notify(0);notify(1);client.end()},500);
    });
  });
  t.after(async()=>{server.close();await rm(root,{force:true,recursive:true})});
  server.listen(socket);await once(server,"listening");
  const conf=take(options(["--hold-ms","250","--out",root],socket));
  const last=take(await capture(conf,()=>{},new AbortController().signal));
  assert.equal(last.game.common,1);assert.equal(last.decision,null);
  const dirs=(await readdir(root)).filter(f=>f.startsWith("RookScore-"));
  assert.equal(dirs.length,2);
  const files=await Promise.all(dirs.map(d=>readFile(join(root,d,"confirmed.pgn"),"utf8")));
  assert.equal(files.filter(f=>f.includes('[RookSignedBy "gesture"]')).length,1);
});
test("A signed replay reports the same confirmed count as its saved PGN",async t=>{
  const root=await mkdtemp("/tmp/rook-");
  t.after(()=>rm(root,{force:true,recursive:true}));
  const messages:string[]=[];
  const conf=take(options(["--replay","samples/rook-capture-d2.rook","--out",root],"default"));
  const status=take(await capture(conf,message=>{messages.push(message)},new AbortController().signal));
  const [folder]=await readdir(root);
  assert.ok(folder);
  const saved=new Chess();
  saved.loadPgn(await readFile(join(root,folder,"confirmed.pgn"),"utf8"),{strict:true});
  assert.deepEqual(saved.history(),["Qd2","Rxd2","e3","Rd6"]);
  assert.equal(status.decision?.through,saved.history().length);
  assert.ok(messages.some(message=>message.includes("Signed 1/2-1/2 · 4 confirmed")),messages.join("\n"));
});
test("Capture rejects absent and contradictory controls before opening the relay",async()=>{
  for(const args of [["--hold-ms","-1"],["--hold-ms","500000"],["--fen","bad"],["--out"],["--black","--black"],
    ["--socket","a","--replay","b"],["--socket","--black"]])assert.equal(options(args,"unknown").kind,"invalid");
  await assert.rejects(capture(take(options([],"/tmp/missing-rook-score-test-1.sock")),()=>{},new AbortController().signal),{code:"ENOENT"});
});
