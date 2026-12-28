import assert from "node:assert/strict";
import {test} from "node:test";
import {pieceSheet} from "../pieces.mts";
import {glyph} from "../src/diagram.mts";

test("Each Chessground colour and role uses exactly its Rook Score drawing",()=>{
  const css=pieceSheet().trim().split("\n");
  assert.equal(css.length,12);
  const images=new Set<string>();
  for(const [i,role] of ["pawn","knight","bishop","rook","queen","king"].entries()){
    for(const side of ["white","black"]){
      const tag=(side==="white"?"PNBRQK":"pnbrqk")[i]!;
      const id=role+"."+side;
      const rule=css.find(line=>line.startsWith(".cg-wrap piece."+id+",.rook-figure."+id+"{"));
      assert.ok(rule,id);
      const data=rule.match(/;base64,([\w+/=]+)'/)?.[1];
      assert.ok(data,id);
      const svg=Buffer.from(data,"base64").toString();
      assert.ok(svg.includes(glyph(tag))&&glyph(tag).length>0,id);
      images.add(svg);
    }
  }
  assert.equal(images.size,12);
});
