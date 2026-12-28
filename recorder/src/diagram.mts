import type {Square} from "chess.js";
import {continuations,squares,type Placement,type Position,type Step} from "./board.mts";

const names=Object.freeze({k:"king",q:"queen",n:"knight",p:"pawn",b:"bishop",r:"rook"});
export const label=(tag:string)=>tag==="."?"empty":(tag<"a"?"White ":"Black ")+(names[tag.toLowerCase() as keyof typeof names]??"unknown");
const shapes=Object.freeze({
  p:'<path d="M21 45Q27 40 27 31Q22 31 22 28L25 26A10.5 10.5 0 1 1 39 26L42 28Q42 31 37 31Q37 40 43 45Z"/><path fill="none" d="M25 27Q32 30 39 27M26 32H38"/>',
  r:'<path d="M18 45Q24 37 23 24L17 20V8H24V14H29V8H35V14H40V8H47V20L41 24Q40 37 46 45Z"/><path fill="none" d="M18 20H46M23 24H41"/>',
  n:'<path d="M18 45Q17 39 22 34L32 25Q33 23 29 23L18 28Q14 28 13 25L12 21L17 16L21 11L25 10L24 5L32 8Q43 6 49 17L46 18L50 23L47 24L49 30L46 31Q44 39 46 45Z"/><path d="M28 14L27 8L33 12ZM33 23Q39 20 39 16M41 16Q47 27 39 38M15 24L20 23" fill="none"/><circle cx="24" cy="16" r="1.35" fill="currentColor" stroke="none"/>',
  b:'<path d="M20 45Q27 35 26 30Q20 30 21 27L25 24Q18 15 29 8Q27 3 32 3Q37 3 35 8Q46 15 39 24L43 27Q44 30 38 30Q37 35 44 45Z"/><path fill="none" d="M38 11L29 20M25 24Q32 27 39 24M23 29H41"/>',
  q:'<path d="M19 45Q26 38 26 28Q20 28 21 25L25 22L17 11L23 12L26 9L30 12L32 8L36 12L39 9L42 12L47 11L39 22L43 25Q44 28 38 28Q38 38 45 45Z"/><circle cx="32" cy="7" r="3.5"/><path fill="none" d="M25 21Q32 23 39 21M22 27H42M24 15L28 19M40 15L36 19"/>',
  k:'<path d="M19 45Q26 35 26 28Q18 27 21 24L25 21L20 13Q19 10 27 9L29 8L32 1L35 8L37 9Q45 10 44 13L39 21L43 24Q46 27 38 28Q38 35 45 45Z"/><path d="M21 13Q32 16 43 13M25 21H39M22 26H42" fill="none"/>'
});
export function glyph(tag:string){
  const symbol=shapes[tag.toLowerCase() as keyof typeof shapes];
  if(!symbol)return "";
  const light=tag<"a",fill=light?"#fffaf0":"#152521",stroke=light?"#152521":"#f9f4e3";
  return `<g fill="${fill}" color="${stroke}" stroke="${stroke}" stroke-linejoin="round" stroke-linecap="round" stroke-width="${light?2.15:1.55}">${symbol}<path d="M20 44Q13 46 13 51L10 55V59H54V55L51 51Q51 46 44 44Z"/><path fill="none" d="M14 51H50M12 55H52"/></g>`;
}
export type Style=Readonly<{compare?:Placement|null;step?:Step|undefined;flip?:boolean;mark?:readonly number[];
  review?:Position|undefined;selected?:Square|undefined}>;
// A readout alone has no side to move or special rights. Interpret only
// the score position that actually matches this surface.
export function destinations(board:Placement,style:Style):readonly Square[]{
  const {review,selected}=style;
  if(!selected||!review||review.board!==board)return Object.freeze([]);
  return Object.freeze([...new Set(continuations(review,selected).map(m=>squares[m.to]!))]);
}
export function diagram(board:Placement,style:Style={}){
  const targets=destinations(board,style);
  const cells:string[]=[],contents:string[]=[];
  for(let i=0;i<64;i++){
    const column=i%8,row=i>>3,index=style.flip?63-i:i;
    const code=board[index]!,square=squares[index]!,dark=(column+row)%2!==0;
    const changed=!!style.compare&&board[index]!==style.compare[index];
    const marked=style.step?.changed.includes(index)||style.mark?.includes(index);
    const colour=style.selected===square?"#64dfc5":marked?(dark?"#97b69d":"#d0dfad"):(dark?"#729188":"#e4e3d3");
    const icon=code==="."?"":`<g transform="translate(3 3) scale(.90625)">${glyph(code)}</g>`;
    const edges=changed?'<path d="M3 18V3H18M46 61H61V46M3 46V61H18M46 3H61V18" fill="none" stroke="#a63519" stroke-width="5"/>':"";
    const guide=targets.includes(square)?
      `<g data-target="${square}"><circle cx="32" cy="32" r="${icon?28:9}" fill="${icon?"none":"#005449"}" stroke="#fffdf1" stroke-width="${icon?7:3}"/>`+
      (icon?'<circle cx="32" cy="32" r="28" fill="none" stroke="#005449" stroke-width="4"/>':"")+"</g>":"";
    cells.push(`<g data-square="${square}" transform="translate(${column*64+16} ${row*64+4})"><rect width="64" height="64" fill="${colour}"/>${icon}${guide}${edges}`+
      (column===0?`<text x="-9" y="36">${square[1]}</text>`:"")+
      (row===7?`<text x="32" y="79">${square[0]}</text>`:"")+"</g>");
    if(code!==".")contents.push(square+" "+label(code));
  }
  if(style.selected)contents.push("Selected "+style.selected+(targets.length?". Destinations "+targets.join(", "):""));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 532 536" fill="currentColor" text-anchor="middle" font-family="monospace" font-size="13" role="img" aria-label="${contents.join(", ")||"Empty board"}">${cells.join("")}</svg>`;
}
