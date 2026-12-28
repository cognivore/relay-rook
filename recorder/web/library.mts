import {header,maxChars,maxEvents,parseTrace,type Trace} from "../src/trace.mts";
import type {Session} from "../src/session.mts";
import {invalid,type Parsed} from "../src/board.mts";
import {results} from "../src/result.mts";

type Item=Readonly<{id:number;date:number;count:number;start:string;common:number;result:string;closed:boolean;copying:boolean}>;
type Receipt=Readonly<{id:number;count:number;date:number}>;
type Stored=Readonly<{meta:Item;trace:Trace}>;
function db(retire:()=>void){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const r=indexedDB.open("rook-score",1);
    r.onupgradeneeded=()=>{
      const d=r.result;
      d.createObjectStore("games",{autoIncrement:true});
      d.createObjectStore("changes");
    };
    let blocked=false;
    r.onblocked=()=>{blocked=true;reject(new DOMException("Another window has the archive open. Close it and retry.","InvalidStateError"))};
    r.onerror=()=>reject(r.error);
    r.onsuccess=()=>{
      const connection=r.result;
      if(blocked){connection.close();return}
      connection.onversionchange=()=>{retire();connection.close()};
      connection.onclose=retire;
      resolve(connection);
    };
  });
}
function request<T>(r:IDBRequest<T>){
  return new Promise<T>((resolve,reject)=>{
    r.onerror=()=>reject(r.error);
    r.onsuccess=()=>resolve(r.result);
  });
}
function complete(tx:IDBTransaction){
  return new Promise<void>((resolve,reject)=>{
    tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error??new DOMException("The local save did not complete.","AbortError"));
  });
}
function meta(id:IDBValidKey,raw:unknown):Item{
  if(typeof id==="number"&&Number.isSafeInteger(id)&&id>0&&raw&&typeof raw==="object"){
    const {date,start,common,count,result,closed,copying=false}=raw as Record<string,unknown>;
    if(typeof date==="number"&&Number.isSafeInteger(date)&&date>0&&date<9e13&&typeof start==="string"&&start.length<4096&&
      typeof count==="number"&&Number.isInteger(count)&&count>=0&&count<=maxEvents&&typeof common==="number"&&
      Number.isInteger(common)&&common>=0&&common<=1024&&typeof closed==="boolean"&&
      typeof copying==="boolean"&&(!copying||(!closed&&common===0))&&
      (closed?results.some(x=>x===result):result==="*")&&typeof result==="string")
      return Object.freeze({id,date,start,common,count,result,closed,copying});
  }
  throw new Error("The local archive index is incomplete. Keep the original game files.");
}
export function library(){
  let opening:Promise<IDBDatabase>|undefined;
  function source(){
    if(opening)return opening;
    const attempt=db(()=>{if(opening===attempt)opening=undefined});
    opening=attempt;
    void attempt.catch(()=>{if(opening===attempt)opening=undefined});
    return attempt;
  }
  const receipts=new WeakMap<Session,Receipt>();
  async function index(before?:number){
    const d=await source(),store=d.transaction("games").objectStore("games");
    const games:Item[]=[];
    let olderThan:number|undefined;
    await new Promise<void>((done,fail)=>{
      const r=store.openCursor(before===undefined?null:IDBKeyRange.upperBound(before,true),"prev");
      r.onerror=()=>fail(r.error);
      r.onsuccess=()=>{
        try{
          const c=r.result;
          if(c&&games.length<40){games.push(meta(c.key,c.value));c.continue()}
          else {if(c)olderThan=games.at(-1)!.id;done()}
        }catch(e){fail(e)}
      };
    });
    return Object.freeze({games:Object.freeze(games),olderThan});
  }
  async function save(s:Session,started:number){
    const d=await source(),was=receipts.get(s);
    const v=s.view(),at=was?.count??0;
    if(at===v.events)return;
    const takeThrough=Math.min(v.events,at+512),date=was?.date??started;
    const chunk:string[]=[];
    for(let i=at;i<takeThrough;i++){
      const e=s.event(i);
      if(!e)throw new Error("A recorded event disappeared before local save. Export the trace.");
      chunk.push(JSON.stringify(e));
    }
    const tx=d.transaction(["games","changes"],"readwrite");
    const finished=complete(tx);
    const stores=tx.objectStore("games"),changes=tx.objectStore("changes");
    try{
      // A burst can span transactions. Never advertise a signature or
      // a move count that depends on a chunk we have not committed yet.
      const copying=takeThrough<v.events;
      const fields={date,count:takeThrough,start:header(s.config),copying,
        common:copying?0:v.decision?.through??v.game.common,
        result:copying?"*":v.decision?.result??"*",closed:!copying&&!!v.decision};
      let key:IDBValidKey;
      if(was){
        key=was.id;
        const old=meta(key,await request(stores.get(key)));
        if(old.count!==at||old.date!==date||old.start!==fields.start)throw new Error("A newer game is already stored here. Save this trace separately.");
        stores.put(fields,key);
      }else key=await request(stores.add(fields));
      const saved=meta(key,fields);
      changes.add(chunk.join("\n")+"\n",[key,at]);
      await finished;
      receipts.set(s,Object.freeze({id:saved.id,count:saved.count,date}));
    }catch(error){
      try{tx.abort()}catch(abort){if(!(abort instanceof DOMException&&abort.name==="InvalidStateError"))throw new AggregateError([error,abort],"Failed to close a local archive transaction.")}
      await finished.catch(()=>undefined);
      throw error;
    }
  }
  async function load(id:number):Promise<Parsed<Stored>>{
    if(!Number.isSafeInteger(id)||id<1)return invalid("Select a game from this device.");
    const d=await source(),tx=d.transaction(["games","changes"],"readonly");
    const item=meta(id,await request(tx.objectStore("games").get(id)));
    const pieces=[item.start+"\n"];
    let length=pieces[0]!.length,index=0;
    await new Promise<void>((done,fail)=>{
      const r=tx.objectStore("changes").openCursor(IDBKeyRange.bound([id,0],[id,maxEvents]));
      r.onerror=()=>fail(r.error);
      r.onsuccess=()=>{
        const c=r.result;
        if(!c){done();return}
        const raw:unknown=c.value;
        if(typeof raw!=="string"||!raw.endsWith("\n")||!Array.isArray(c.key)||c.key[1]!==index||(length+=raw.length)>maxChars)
          return fail(new Error("A saved trace is truncated or out of sequence. Keep its exported copy."));
        index+=raw.split("\n").length-1;
        pieces.push(raw);c.continue();
      };
    });
    if(item.count!==index)return invalid("The saved recording is incomplete. Open a previously exported trace instead.");
    const parsed=parseTrace(pieces.join(""));
    return parsed.kind==="invalid"?parsed:Object.freeze({kind:"ok",value:Object.freeze({meta:item,trace:parsed.value})});
  }
  // A failed write stays here across automatic game changes. A live
  // session remains owned by the table until admitted. Issued handles are
  // local to this instance and never expose the writable session.
  const waiting=new Map<Session,Readonly<{key:number;date:number}>>();
  const full=()=>waiting.size>=8;
  let sequence=0;
  function enqueue(s:Session){
    if((receipts.get(s)?.count??0)===s.view().events||waiting.has(s))return true;
    if(full())return false;
    waiting.set(s,Object.freeze({key:++sequence,date:Date.now()}));
    return true;
  }
  function pending(){
    return Object.freeze([...waiting.values()].map(v=>v.key));
  }
  function backup(key:number){
    for(const [s,entry] of waiting)if(entry.key===key)return s.trace();
    return null;
  }
  async function flush(){
    while(waiting.size){
      const [s,entry]=waiting.entries().next().value!;
      await save(s,entry.date);
      if(receipts.get(s)?.count===s.view().events)waiting.delete(s);
    }
  }
  return Object.freeze({index,load,enqueue,flush,full,pending,backup,hasPending:()=>waiting.size>0,
    date:(s:Session)=>receipts.get(s)?.date??waiting.get(s)?.date,
    recorded:(s:Session)=>receipts.get(s)?.count??0});
}
