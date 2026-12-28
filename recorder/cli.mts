import {homedir} from "node:os";
import {join} from "node:path";
import {capture,options} from "./capture.mts";

const usage=`Rook Score  ·  local recorder
  npm run record -- [--socket PATH] [--out DIRECTORY] [--black] [--tournament]
                    [--hold-ms 3000|manual] [--fen "FULL FEN"]
  npm run record -- --replay GAME.rook [--out DIRECTORY]

Use an existing Relay Rook connection configured for your board. Only the
status request goes to the relay. The first new report must match the start.
A fresh private directory is created for each game. Stop with Ctrl+C.`;
const args=process.argv.slice(2);
if(args.length===1&&args[0]==="--help")console.log(usage);
else{
  const socket=process.env.RELAY_ROOK_BLE_SOCKET||join(homedir(),".local/state/relay-rook/ble.sock");
  const opts=options(args,socket);
  if(opts.kind==="invalid"){
    process.stderr.write(opts.reason+"\n");process.exitCode=2;
  }else{
    const stop=new AbortController();
    process.once("SIGINT",()=>stop.abort());process.once("SIGTERM",()=>stop.abort());
    try{
      const result=await capture(opts.value,text=>process.stdout.write(text+"\n"),stop.signal);
      if(result.kind==="invalid"){process.stderr.write(result.reason+"\n");process.exitCode=2}
      else process.stdout.write("Stopped after "+result.value.reports+" reports in the last game. Rejected packets "+result.value.rejected+".\n");
    }catch(cause){
      const code=cause instanceof Error&&"code" in cause&&typeof cause.code==="string"&&/^[A-Z0-9_]{2,36}$/.test(cause.code)?cause.code:"UNKNOWN";
      const action=opts.value.source.kind==="relay"?"Check the local BLE socket, the relay and output permissions.":"Check the trace file and output permissions.";
      process.stderr.write("Capture stopped ("+code+"). New data may be incomplete. Keep existing traces. "+action+"\n");
      process.exitCode=1;
    }
  }
}
