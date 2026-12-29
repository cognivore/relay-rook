import { Chess,DEFAULT_POSITION,validateFen,type Square } from 'chess.js';
import {Chess as Rules,castlingSide} from "chessops/chess";
import {makeFen,parseFen} from "chessops/fen";
import {makeSanAndPlay} from "chessops/san";
import {kingCastlesTo,makeUci,opposite} from "chessops/util";

declare const placementBrand:unique symbol;
declare const positionBrand:unique symbol;
export type Placement=string & {readonly [placementBrand]:true};
export type Position=Readonly<{fen:string;board:Placement;turn:'w'|'b';number:number;readonly [positionBrand]:true}>;
export type Bad=Readonly<{kind:"invalid";reason:string}>;
export type Parsed<A>=Readonly<{kind:"ok";value:A}>|Bad;
export const invalid=(reason:string):Bad=>Object.freeze({kind:"invalid",reason});
export const ok=<T,>(value:T):Readonly<{kind:"ok";value:T}>=>Object.freeze({kind:"ok",value});
export const initial=DEFAULT_POSITION;
export const files="abcdefgh";
export const squares:readonly Square[]=Object.freeze(Array.from({length:64},(_,i)=>
  (files.charAt(i%8)+String(8-Math.floor(i/8))) as Square));
export const index=(sq:Square)=>(8-Number(sq.charAt(1)))*8+files.indexOf(sq.charAt(0));
export function side(piece:string){
  if(piece===".")return null;
  return piece<"a"?"w":"b";
}
export function cells(s:unknown):Parsed<Placement>{
  return typeof s==="string"&&s.length===64&&/^[.prnbqkPRNBQK]{64}$/.test(s)?
    ok(s as Placement):invalid("A board report requires exactly 64 pieces or empty cells in a8 to h1 order.");
}
// Partial positions, including lifted kings, are legitimate observations.
export function placement(s:unknown):Parsed<Placement>{
  if(typeof s!=="string"||s.length>71||s.length<15||!/^[1-8prnbqkPRNBQK/]+$/.test(s))
    return invalid("Expected only the eight ranks of a FEN position.");
  const ranks=s.split("/");
  if(ranks.length!==8)return invalid("A position requires eight ranks, separated by slashes.");
  let result="";
  for(const [i,rank] of ranks.entries()){
    if(/\d\d/.test(rank))return invalid("Combine adjacent empty squares in rank "+(8-i)+".");
    const expanded=rank.replace(/[1-8]/g,d=>".".repeat(Number(d)));
    if(expanded.length!==8)return invalid("Rank "+(8-i)+" needs eight squares. Counted "+expanded.length+".");
    result+=expanded;
  }
  return cells(result);
}
export function compress(board:Placement):string{
  const ranks:string[]=[];
  for(let i=0;i<64;i+=8)ranks.push(board.slice(i,i+8).replace(/[.]+/g,s=>String(s.length)));
  return ranks.join("/");
}
export const reverse=(p:Placement)=>p.split("").reverse().join("") as Placement;
export function differences(x:Placement,y:Placement){
  const result:number[]=[];
  for(let i=0;i<64;i++)if(x[i]!==y[i])result.push(i);
  return Object.freeze(result);
}
export function position(input:unknown):Parsed<Position>{
  if(typeof input!=="string"||input.length>128||!/^([1-8prnbqkPRNBQK/]+) [wb] (?:-|K?Q?k?q?) (?:-|[a-h][36]) (?:0|[1-9][0-9]{0,5}) [1-9][0-9]{0,5}$/.test(input))
    return invalid("Enter a complete six-field FEN including turn, castling, en passant and both counters.");
  const [ranks,turn,rights,ep,half]=input.split(" ");
  const layout=placement(ranks);
  if(layout.kind==="invalid")return layout;
  if(!rights||!validateFen(input).ok)return invalid("This starting FEN fails standard chess checks. Check both kings, pawns, turn and counters.");
  const board=layout.value;
  for(const [right,king,rook,k,r] of [["K",60,63,"K","R"],["Q",60,56,"K","R"],["k",4,7,"k","r"],["q",4,0,"k","r"]] as const){
    if(rights.includes(right)&&(board[king]!==k||board[rook]!==r))return invalid("The stated castling rights require the matching king and rook at home.");
  }
  if(ep&&ep!=="-"){
    const at=index(ep as Square),offset=turn==="w"?8:-8;
    if(board[at]!=="."||board[at+offset]!== (turn==="w"?"p":"P")||board[at-offset]!=="."||half!=="0")
      return invalid("The en passant field requires a just-advanced pawn, empty crossing and origin squares and a reset halfmove counter.");
  }
  for(const colour of ["w","b"] as const){
    const occupied=board.split("").filter(c=>side(c)===colour);
    if(occupied.length>16||occupied.filter(c=>c.toLowerCase()==="p").length>8)
      return invalid("A standard starting position can have at most sixteen pieces and eight pawns per side.");
  }
  const game=new Chess(input),active=game.turn();
  const opposite=squares[board.indexOf(active==="w"?"k":"K")]!;
  if(game.isAttacked(opposite,active))return invalid("The player who just moved cannot have left their king in check.");
  return ok(trusted(game.fen()));
}
// Only for FEN produced by a legal move or a checked start.
function trusted(fen:string):Position{
  const fields=fen.split(" ");
  const placed=placement(fields[0]),turn=fields[1],number=Number(fields[5]);
  if(placed.kind!=="ok"||(turn!=="b"&&turn!=="w")||!Number.isSafeInteger(number)||number<1)
    throw new Error("The chess engine returned an incomplete position. Keep the last accepted score and replay the trace.");
  return Object.freeze({board:placed.value,fen,turn,number}) as Position;
}

export type Step=Readonly<{from:number;to:number;san:string;uci:string;before:Position;after:Position;
  capture:boolean;castle:boolean;promotion:boolean;changed:readonly number[]}>;
const promotions=Object.freeze(["knight","bishop","rook","queen"] as const);
const ordinary=Object.freeze([undefined]);
// Earlier traces identify a reviewed line by index and by its moves. Keep
// chess.js 1.4 ordering, including promotions and the two castles, when
// several legal histories tie. This key never decides move legality.
const rays=Object.freeze([-9,-8,-7,1,9,8,7,-1]);
const jumps=Object.freeze([-10,-17,-15,-6,10,17,15,6]);
function order(step:Step){
  const {from,to,before}=step;
  if(step.castle)return 8192+Number(to<from);
  const dx=to%8-from%8,dy=(to>>3)-(from>>3);
  const tag=before.board[from]!.toLowerCase();
  const rank=tag==="p"?dx===0?Math.abs(dy):4+(before.turn==="w"?dx:-dx):
    tag==="n"?jumps.indexOf(to-from):
    rays.indexOf(8*Math.sign(dy)+Math.sign(dx))*8+Math.max(Math.abs(dx),Math.abs(dy));
  return from*128+rank;
}
export function continuations(p:Position,origin?:Square):readonly Step[]{
  // The sensor and score use a8 first. chessops numbers from a1.
  // Parse just the position fields. These recordings support longer
  // move counters than the library's normalised FEN representation.
  const fields=p.fen.split(" ");
  const parsed=parseFen(fields.slice(0,4).join(" "));
  if(!parsed.isOk)throw new Error("The generator could not read the four position fields of a checked board. Keep the last score and trace.",{cause:parsed.error});
  const legal=Rules.fromSetup(parsed.value);
  if(!legal.isOk)throw new Error("The generator rejected a previously checked position. Keep the last score and trace.",{cause:legal.error});
  const pos=legal.value;
  pos.halfmoves=Number(fields[4]);
  pos.fullmoves=p.number;
  const ctx=pos.ctx(),steps:Step[]=[];
  const origins=origin===undefined?pos.board[pos.turn]:[index(origin)^56];
  for(const from of origins)for(const to of pos.dests(from,ctx)){
    const pawn=pos.board.pawn.has(from);
    const capture=pos.board[opposite(pos.turn)].has(to)||pawn&&to===pos.epSquare;
    for(const promotion of pawn&&(to<8||to>=56)?promotions:ordinary){
      const move=promotion?{from,to,promotion}:{from,to};
      // Lichess encodes castling as king to rook. Use the king's actual
      // landing square for standard UCI, the board and saved decisions.
      const castle=castlingSide(pos,move);
      const dest=castle?kingCastlesTo(pos.turn,castle):to;
      const uci=makeUci(castle?{from,to:dest}:move);
      const child=pos.clone(),san=makeSanAndPlay(child,move);
      const after=trusted(makeFen(child.toSetup(),{epd:true})+" "+child.halfmoves+" "+child.fullmoves);
      steps.push(Object.freeze({from:from^56,to:dest^56,san,uci,before:p,after,capture,
        castle:!!castle,promotion:!!promotion,changed:differences(p.board,after.board)}));
    }
  }
  return Object.freeze(steps.sort((a,b)=>order(a)-order(b)));
}
