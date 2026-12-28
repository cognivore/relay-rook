import {mkdirSync,writeFileSync} from "node:fs";
import {glyph,label} from "./src/diagram.mts";

// Reuse the score sheet's silhouettes in Lichess Chessground and promotion pickers.
export function pieceSheet():string{
  return Array.from("KQRBNPkqrbnp",tag=>{
    const [side,role]=label(tag).toLowerCase().split(" ");
    const drawing=glyph(tag);
    if(!side||!role||role==="unknown"||!drawing)throw new Error("Chessground needs a named drawing for "+tag+". Complete the Rook piece set before packaging it.");
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'+drawing+'</svg>';
    return `.cg-wrap piece.${role}.${side},.rook-figure.${role}.${side}{background-image:url('data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}')}\n`;
  }).join("");
}

if(import.meta.main){
  mkdirSync("dist",{recursive:true});
  writeFileSync("dist/rook-pieces.css",pieceSheet());
}
