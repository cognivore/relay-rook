// Fixed prefixes of the decompressed December 2025 Lichess rated standard PGN.
// Use only complete records wholly inside the prefix. The sample is
// chronological and stratified by online rating, not representative.
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {results} from "../src/result.mts";
import {moves,partitionOf,type Match} from "./broadcast.mts";

const original=Object.freeze({mib:128,file:"evidence/ratings.pgn",
  digest:"69d2e417cde6b7295c675430ee560807dfcbbf036e963b265f4bfb7c3a1868fa"});
const extended=Object.freeze({mib:384,file:"evidence/ratings-long.pgn",
  digest:"9d257c9a4bc572e827d96a5513bd9a19f026ac52dac2c271a041d6b433493ec2"});
const bands=Object.freeze(["under 1200","1200–1599","1600–1999","2000 and above"] as const);
// The 384 MiB prefix contains at least 9,616 eligible games in every band.
const fullSize=1024;
function band(elo:number){
  return elo<1200?0:elo<1600?1:elo<2000?2:3;
}
export function ratedScore(entry:string){
  if(!entry.startsWith('[Event "Rated Blitz game"]\n'))return null;
  const split=entry.indexOf("\n\n");
  if(split<0||entry.length>1_000_000)throw new Error("A rated game needs PGN tags and bounded movetext. Check the archive prefix.");
  const header=entry.slice(0,split);
  if(/^\[(?:FEN|SetUp) /m.test(header)||/^\[Variant (?!"Standard"\])/m.test(header))return null;
  const white=/^\[WhiteElo "(\d{3,4})"\]$/m.exec(header);
  const black=/^\[BlackElo "(\d{3,4})"\]$/m.exec(header);
  if(!white||!black||band(Number(white[1]))!==band(Number(black[1])))return null;
  const result=results.find(r=>header.includes('[Result "'+r+'"]'));
  const body=entry.slice(split+2).trim().replace(/\{[^{}]*\}/g," ").replace(/\s+/g," ");
  if(!result||body===result)return null;
  if(!body.startsWith("1.")||!body.endsWith(" "+result)||/[{}()\[\]]/.test(body))
    throw new Error("The selected blitz entry has an incomplete or branching score. Exclude the run and check the edition.");
  return Object.freeze({band:band(Number(white[1])),result,body});
}

export function sampleOf(level:string){
  const selected=/^([0-3])(?::([1-9]|10))?$/.exec(level);
  if(!selected)throw new Error("Choose a rating group from 0 to 3 and optionally a sample from 1 to 10, for example --rated=2:3.");
  const group=Number(selected[1]),sample=Number(selected[2]??1);
  const from=(sample-1)*fullSize;
  return Object.freeze({group,sample,from,until:from+(sample===10?400:fullSize)});
}
export function ratingSource(level:string,split?:string){
  const {part,parts}=partitionOf(split),{group,sample,from,until}=sampleOf(level);
  const {digest}=sample<=3?original:extended;
  return Object.freeze({group,sample,from,band:bands[group]!,part,parts,digest,count:until-from});
}
export async function rated(level:string,split:string|undefined,focus?:number){
  const source=ratingSource(level,split);
  const {part,parts,group,sample,from,digest,count}=source,until=from+count;
  const {file,mib}=sample<=3?original:extended;
  const hash=createHash("sha256");
  const games:Match[]=[];
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let pending="",seen=0;
  for await(const block of createReadStream(file,{end:mib*1024*1024-1})){
    if(!Buffer.isBuffer(block))throw new Error("The rated prefix must be PGN bytes.");
    hash.update(block);
    if(seen===until)continue;
    const entries=(pending+decoder.decode(block,{stream:true})).split(/\n(?=\[Event ")/);
    pending=entries.pop()!;
    if(pending.length>1_000_000)throw new Error("A PGN entry exceeded the one million character input limit.");
    for(const entry of entries){
      const score=ratedScore(entry);
      if(!score||score.band!==group)continue;
      const id=seen++-from;
      if(id<0)continue;
      if(id%parts===part&&(focus===undefined||focus===id))games.push(moves(id,score.result,score.body));
      if(seen===until)break;
    }
  }
  const actual=hash.digest("hex");
  if(actual!==digest)throw new Error("The "+mib+" MiB December 2025 PGN prefix in "+file+" must match "+digest+". Got "+actual+". No games selected.");
  if(seen!==until)throw new Error("Sample "+sample+" requires "+until+" complete same-band blitz games. Found "+seen+". Discard this batch.");
  if(!games.length)throw new Error("The requested game is outside the selected "+count+"-game group or partition.");
  return Object.freeze({source,games:Object.freeze(games)});
}
