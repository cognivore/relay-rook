import source from "stockfish/bin/stockfish-19-lite-single.js" with {type:"text"};
import image from "stockfish/bin/stockfish-19-lite-single.wasm";
import type {Open} from "../src/uci.mts";

const bootstrap=`// Feed the pinned worker only the local WASM payload. Network access stays disabled.
const bytes = new Promise(resolve => self.addEventListener("message", e => {
  e.stopImmediatePropagation();
  resolve(e.data);
}, {once:true}));
const fetch = async () => new Response(await bytes,{headers:{"Content-Type":"application/wasm"}});
`;

// No fetch from file:// or a network origin. The first message transfers
// the packaged WASM image into the worker, followed by plain UCI commands.
export const stockfish:Open=(receive,failed)=>{
  const binary=atob(image),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  const url=URL.createObjectURL(new Blob([bootstrap,source],{type:"application/javascript"}));
  let worker:Worker|undefined;
  function close(){
    worker?.terminate();
    URL.revokeObjectURL(url);
  }
  try{
    const engine=worker=new Worker(url);
    engine.onerror=e=>{e.preventDefault();failed()};
    engine.onmessageerror=failed;
    engine.onmessage=({data})=>receive(data);
    engine.postMessage(bytes.buffer,[bytes.buffer]);
    return Object.freeze({send:(command:string)=>engine.postMessage(command),close});
  }catch(cause){
    close();
    throw cause;
  }
};
