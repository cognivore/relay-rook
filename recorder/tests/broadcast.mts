import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {Chess,type Move} from "chess.js";
import {results,type Result} from "../src/result.mts";
import {index,placement,type Placement} from "../src/board.mts";
import {take} from "./trial.mts";

// Lichess broadcast archives, CC BY-SA 4.0. Input stays in ignored evidence/.
// Public tournament scores supply the chess moves only. Nothing here is BLE data.
const editions=Object.freeze({
  2024:Object.freeze({digest:"2445640272fb2428659d20875b2686d6baeafc73056c36d06bbba66b10911556",
    open:"FIDE World Blitz Chess Championship 2024",women:"FIDE Women’s World Blitz Championships 2024"}),
  2025:Object.freeze({digest:"ac3af6c0fb8291a634be06afaeb7c83065e77286c1bb6415398813dc1d04e016",
    open:"World Blitz 2025 Open",women:"World Blitz 2025 Women"}),
});
type Year=keyof typeof editions;
export type Turn=Readonly<{before:Placement;after:Placement;uci:string;from:number;to:number;victim:number|null}>;
export type Match=Readonly<{id:number;line:readonly Turn[];result:Result}>;
type Selection=Readonly<{year:Year;part:number;parts:number}>;
export function select(edition:string|undefined,split:string|undefined):Selection|null{
  if(edition===undefined&&split===undefined)return null;
  if(edition!=="2024"&&edition!=="2025")throw new Error("Select --blitz=2024 or --blitz=2025 before splitting a tournament.");
  return Object.freeze({year:edition==="2024"?2024:2025,...partitionOf(split)});
}
export function partitionOf(split:string|undefined){
  const partition=/^([0-9]{1,2})\/([1-9][0-9]?)$/.exec(split??"0/1");
  if(!partition||Number(partition[2])>16||Number(partition[1])>=Number(partition[2]))
    throw new Error("Use --split=INDEX/COUNT with 1 to 16 partitions and a zero-based index below the count.");
  return Object.freeze({part:Number(partition[1]),parts:Number(partition[2])});
}
export function turn(m:Move):Turn{
  const from=index(m.from),to=index(m.to);
  const victim=!m.captured?null:m.isEnPassant()?(from&56)+(to&7):to;
  return Object.freeze({before:take(placement(m.before.split(" ")[0])),after:take(placement(m.after.split(" ")[0])),uci:m.lan,from,to,victim});
}
export function moves(id:number,result:Result,body:string):Match{
  const game=new Chess();
  try{
    game.loadPgn(body);
  }catch(cause){
    throw new Error("Game "+id+" failed chess replay. Exclude the entire batch and check its archive.",{cause});
  }
  const line=game.history({verbose:true}).map(turn);
  if(!line.length||line.length>1024||game.getHeaders().Result!==result)
    throw new Error("Game "+id+" needs 1–1,024 legal plies and a matching final result. Found "+line.length+" plies and result "+game.getHeaders().Result+".");
  return Object.freeze({id,line:Object.freeze(line),result});
}
type Score=Readonly<{id:number;result:Result;body:string}>;
type Section="open"|"women";
type Game=Readonly<{section:Section;record:Score|null}>;
export function extract(year:Year,id:number,text:string):Game|null{
  const spec=editions[year],event=text.slice(0,text.indexOf("\n"));
  const section=event==='[Event "'+spec.open+'"]'?"open":event==='[Event "'+spec.women+'"]'?"women":null;
  if(!section)return null;
  const split=text.indexOf("\n\n");
  const headers=text.slice(0,split);
  if(split<0||!/^\[Variant "Standard"\]$/m.test(headers)||/^\[(FEN|SetUp) /m.test(headers))
    throw new Error("World Blitz entry "+id+" lacks a standard initial position. Do not interpret it as an ordinary game.");
  const body=text.slice(split+2).trim();
  if(/^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(body))return Object.freeze({section,record:null});
  const result=results.find(r=>headers.includes('[Result "'+r+'"]'));
  if(!result||!body.startsWith("1.")||!body.endsWith(" "+result))
    throw new Error("Entry "+id+" lacks a complete main line with the stated result. Stop the experiment.");
  // The pinned editions have one line of movetext with clocks and optional engine comments.
  const stripped=body.replace(/\{[^{}]*\}/g," ").replace(/\s+/g," ");
  if(/[{}()\[\]]/.test(stripped))throw new Error("Entry "+id+" contains an unexpected annotation or variation. Check its main line.");
  return Object.freeze({section,record:Object.freeze({id,result,body:stripped})});
}
export async function tournament(selection:Selection,focus?:number){
  const {year,part,parts}=selection;
  const input=createReadStream("evidence/"+year+".pgn",{encoding:"utf8",end:192*1024*1024});
  const digest=createHash("sha256");
  const games:Score[]=[];
  const summary={open:0,women:0,withoutMoves:0};
  let pending="",id=0;
  function keep(entry:string){
    const match=extract(year,id,entry);
    if(!match)return;
    summary[match.section]++;
    if(!match.record)summary.withoutMoves++;
    else if(id%parts===part&&(focus===undefined||focus===id))games.push(match.record);
    id++;
  }
  for await(const chunk of input){
    if(typeof chunk!=="string")throw new Error("The PGN source must be UTF-8 text. Decompress the official month into evidence/.");
    digest.update(chunk);
    const entries=(pending+chunk).split(/\n(?=\[Event ")/);
    pending=entries.pop()!;
    if(pending.length>1024*1024)throw new Error("An archive game exceeded one million characters. No selection was published.");
    for(const entry of entries)keep(entry);
  }
  keep(pending);
  const actual=digest.digest("hex");
  if(actual!==editions[year].digest||!games.length)
    throw new Error("Expected the complete December "+year+" PGN with digest "+editions[year].digest+". Received "+actual+" with "+games.length+" selected games. Check the edition and game index.");
  return Object.freeze({source:Object.freeze({...selection,...summary,digest:actual}),
    games:Object.freeze(games.map(g=>moves(g.id,g.result,g.body)))});
}
