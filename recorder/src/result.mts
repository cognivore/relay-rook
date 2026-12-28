import type {Placement} from "./board.mts";
export const results=Object.freeze(["1-0","0-1","1/2-1/2"] as const);
export type Result=(typeof results)[number];
export const reasons=Object.freeze(["declared","kings","resignation","agreement","time","illegal move","arbiter"] as const);
export type Reason=(typeof reasons)[number];
export type Declaration=Readonly<{result:Result;reason:Reason;through:number}>;

// A physical gesture carries the result only. It says nothing about clocks or wrongdoing.
// Require both kings, once each. Anyone can repair a stray reading simply by playing on.
export const central=(i:number)=>i===27||i===28||i===35||i===36;
export function centre(board:Placement|null):Result|null{
  if(!board)return null;
  const a=board.indexOf("K"),b=board.indexOf("k");
  if(a<0||b<0||board.lastIndexOf("K")!==a||board.lastIndexOf("k")!==b)return null;
  const low=Math.min(a,b),high=Math.max(a,b);
  if(low===27&&high===36)return "1-0";  // d5, e4
  if(low===28&&high===35)return "0-1";  // e5, d4
  if(central(low)&&central(high))return "1/2-1/2";
  return null;
}
export function qualifier(decision:Declaration){
  switch(decision.reason){
    case "time":return "time forfeit";
    case "arbiter":return "adjudication";
    case "illegal move":return "rules infraction";
    case "resignation":
    case "agreement":return "normal";
    default:return null;
  }
}

export type Signal=Readonly<{result:Result;white:number;black:number;since:number;due:number|null}>;
export function hold(previous:Signal|null,board:Placement,at:number,delay:number|null):Signal|null{
  const result=centre(board);
  if(!result)return null;
  const white=board.indexOf("K"),black=board.indexOf("k");
  if(previous?.white===white&&previous.black===black)return previous;
  return Object.freeze({result,white,black,since:at,due:delay===null?null:at+delay});
}
