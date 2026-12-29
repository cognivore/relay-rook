import {centre,central,qualifier,type Declaration} from "./result.mts";
import {Chess} from "chess.js";
import {initial,type Position} from "./board.mts";
import {ambiguous,applies,explanation,portable,type Ranking} from "./ranking.mts";
import type {Ply,View} from "./recorder.mts";

const draw="1/2-1/2";
const automaticCache=new Map<string,boolean>();
function dead(end:Position){
  const known=automaticCache.get(end.fen);
  if(known!==undefined)return known;
  const g=new Chess(end.fen),done=g.isStalemate()||g.isInsufficientMaterial();
  if(automaticCache.size>256)automaticCache.clear();
  automaticCache.set(end.fen,done);return done;
}
const key=(fen:string)=>fen.slice(0,fen.lastIndexOf(" ",fen.lastIndexOf(" ")-1));
export function outcome(start:Position,line:readonly Ply[]){
  const last=line.at(-1)?.step,end=last?.after??start;
  if(last?.san.endsWith("#")||(!last&&new Chess(end.fen).isCheckmate()))return end.turn==="w"?"0-1":"1-0";
  if(dead(end)||Number(end.fen.split(" ")[4])>=150)return draw;
  if(line.length>=16){
    const id=key(end.fen);
    let same=Number(key(start.fen)===id);
    for(const m of line)if(key(m.step.after.fen)===id&&++same>=5)return draw;
  }
  return "*";
}
export function notation(plies:readonly Ply[],marked=false,ranking?:Ranking){
  const choices=new Map(ranking?.choices.map(c=>[c.ply,c]));
  const tokens:string[]=[];
  for(const [i,p] of plies.entries()){
    const step=p.step;
    if(step.before.turn==="w")tokens.push(step.before.number+".");
    else if(i===0)tokens.push(step.before.number+"...");
    tokens.push(step.san);
    const pick=choices.get(i);
    if(pick?.selected)tokens.push("{Ambiguous at ply "+(i+1)+". "+explanation(pick)+
      ". Also possible "+pick.other.join(", ")+". The board did not decide.}");
    if(marked&&p.origin!=="seen"){
      tokens.push(p.origin==="gap"?"{inferred from later board}":p.origin==="overlap"?"{overlapping lift}":p.origin==="disturbed"?"{other pieces displaced}":
        p.origin==="selected"?"{reviewed by operator}":p.origin==="restored"?"{continued from restored board}":"{revised from later report}");
    }
  }
  const stop=choices.get(plies.length);
  if(stop)tokens.push("{Ambiguous ending. Kept the shorter score. A further move could be "+stop.other.join(", ")+".}");
  return tokens.join(" ");
}
export type Players=Readonly<{white:string;black:string;date:string;event:string}>;
export const anonymous:Players=Object.freeze({white:"?",black:"?",date:"????.??.??",event:"Chessnut Pro"});
const tag=(s:string)=>s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu," ").trim().slice(0,80).replace(/\\/g,"\\\\").replace(/"/g,'\\"')||"?";
const wrap=(s:string)=>{
  let result="",column=0;
  for(const token of s.split(/(\{[^}]*\}|\S+)/g)){
    const word=token.trim();
    if(!word)continue;
    if(column&&column+word.length>=80){result+="\n";column=0}
    if(column){result+=" ";column++}
    result+=word;column+=word.length;
  }
  return result;
};
// A declaration fixes the outcome. It cannot settle the order of disputed moves.
// One of the moves into the centre may itself have started the signature.
export function supported(view:View){
  const bound=Math.min(view.common-view.restore,view.reviewFrom??Infinity,view.uncertainFrom??Infinity,
    view.pendingCastle?view.confirmed:Infinity);
  const tail=view.lines[0]!.plies.at(-1);
  // A result cannot confirm the provisional contact left behind by
  // an unresolved slide. Kings on the centre squares may displace
  // pieces, so only use a missing landing outside those four cells.
  if(tail&&bound>view.confirmed&&bound===view.lines[0]!.plies.length&&view.board&&
     tail.origin!=="selected"&&!central(tail.step.to)&&tail.step.after.board[tail.step.to]!.toLowerCase()!=="k"&&
     view.board[tail.step.to]!==tail.step.after.board[tail.step.to])return view.confirmed;
  if(bound>0&&tail&&bound===view.lines[0]!.plies.length&&view.board&&centre(view.board)){
    const last=tail.step,man=last.before.board[last.from]!;
    if(man.toLowerCase()==="k"&&view.board[last.to]===man&&tail.origin!=="selected"&&!last.san.endsWith("#"))
      return bound-1;
  }
  return bound;
}
export type Export="live"|"confirmed"|"estimate";
export function rankable(view:View,declared:Declaration|null){
  return ambiguous(view)&&(!declared||declared.through===supported(view));
}
export function pgn(view:View,which:Export="confirmed",players:Players=anonymous,declared:Declaration|null=null,choice?:Ranking){
  const ranking=which==="estimate"&&rankable(view,declared)?(applies(view,choice)?choice:portable(view)):undefined;
  const pair=which==="estimate"&&!ranking?view.possibleEnd[0]:undefined;
  const estimate=(!!pair||which==="estimate"&&!view.restore&&(view.lines.length>1||!!declared&&declared.through<view.common))&&
    (!declared||declared.through===supported(view));
  const basis=ranking?.line.plies??(estimate&&pair?pair.plies:view.lines[0]!.plies);
  const length=estimate?basis.length:declared?.through??(which==="confirmed"?view.confirmed:view.common);
  const moves=basis.slice(0,length),result=declared?.result??outcome(view.start,moves);
  const headers=[["Event",players.event],["Site","?"],["Date",/^\d{4}\.\d\d\.\d\d$/.test(players.date)?players.date:"????.??.??"],
    ["Round","?"],["White",players.white],["Black",players.black],["Result",result]] as const;
  const tags=headers.map(([k,v])=>'['+k+' "'+tag(v)+'"]');
  if(view.start.fen!==initial)tags.push('[SetUp "1"]','[FEN "'+view.start.fen+'"]');
  if(estimate)tags.push(pair?'[RookEstimate "unconfirmed final pair"]':view.lines.length>1?'[RookEstimate "one of '+view.lines.length+' histories"]':'[RookEstimate "uncertain ending"]');
  if(ranking?.method==="Recorder")tags.push('[RookSelection "Recorder"]');
  else if(ranking?.method)tags.push('[RookEngine "'+ranking.method+'"]');
  if(ranking)tags.push('[RookConfirmedPly "'+(declared?.through??view.confirmed)+'"]');
  if(declared){
    const kind=qualifier(declared);
    if(kind)tags.push('[Termination "'+kind+'"]');
    tags.push('[RookDecision "'+declared.reason+'"]');
  }
  const body=notation(moves,true,ranking);
  const warning=ambiguous(view)&&!estimate?"{Ambiguous from ply "+(view.common+1)+". "+view.lines.length+" legal histories fit. No engine choice included.} ":"";
  const pending=estimate?"{estimated order from ply "+((declared?.through??(view.common-view.restore))+1)+"} ":declared?"":which!=="confirmed"&&length>view.confirmed?"{provisional from ply "+(view.confirmed+1)+"} ":view.lines.length>1&&!warning?"{unresolved continuation} ":"";
  return tags.join("\n")+"\n\n"+wrap(((body?body+" ":"")+pending+warning+result).replace(/\.\}\s+\{/g,". ").replace(/\}\s+\{/g,", "))+"\n";
}
