import {Chess} from "chess.js";
import {cells,initial,placement,position,squares,type Parsed,type Placement} from "./board.mts";
import {decode} from "./chessnut.mts";
import {settings,type Event,type Trace} from "./trace.mts";

export const examples=Object.freeze([
  {id:"bishop",title:"The bishop that stopped short",hint:"The board reports Bd3. Bxf7+ later forces Bc4, even with Black’s reply already in the record."},
  {id:"drag",title:"Overshoot and slide back",hint:"White slides a rook past a5, then pulls it back as Black lifts a pawn. The capture crosses six more sensors in 150 ms."},
  {id:"repair",title:"Three hands on the board",hint:"A rook disappears, a second piece slips sideways and the knight is already airborne as the rook comes back."},
  {id:"loss",title:"Two turns in one report",hint:"No stable position survives between the moves in each pair. Watch both moves appear at once."},
  {id:"undo",title:"Play on after a takeback",hint:"The players rewind three half-moves and play the Sicilian. Both lines survive in the trace."},
  {id:"turn",title:"The reply reveals a missing turn",hint:"Two pawns seem to have moved. Black’s next move reveals that White used two turns to reach a4."},
  {id:"rights",title:"En passant settles a tie",hint:"Two move orders give exactly the same squares. Only one allows the next capture."},
  {id:"castle",title:"Rook arrives first",hint:"The rook lands on f1 before the king moves. The rest of the gesture changes the score to castling."},
  {id:"gesture",title:"Signing the slip",hint:"The first placement lasts two seconds. A longer hold is needed with the default setting."},
  {id:"ruling",title:"Result after a disputed move",hint:"A pawn appears three squares ahead. The players give Black the win by placing the kings. The cause stays open."},
  {id:"pawn",title:"A pawn on the wrong sensor",hint:"A pawn appears on f3 while both sides keep playing. A later advance to e5 reveals where it started."},
  {id:"unknown",title:"An unresolved order",hint:"Either white move could have come first. The score names the uncertainty even when the players signal a draw."},
] as const);
for(const e of examples)Object.freeze(e);
export type Example=(typeof examples)[number]["id"];
export type Lesson=Readonly<{trace:Trace;notes:readonly string[];truth:readonly string[]}>;
const known=<T,>(v:Parsed<T>)=>{
  if(v.kind!=="ok")throw new Error("The built-in test position could not be constructed. "+v.reason);
  return v.value;
};
// Fixture encoder for notification tests. It produces no commands and has no device handle.
export function synthetic(board:Placement,relay=false){
  const codes=".qkbpnRPrBNQK";
  const data=new Uint8Array(relay?38:36);
  data.set([1,relay?36:34]);
  for(let row=0;row<8;row++)for(let i=0;i<4;i++){
    const high=row*8+6-2*i;
    data[2+4*row+i]=codes.indexOf(board.charAt(high))*16+codes.indexOf(board.charAt(high+1));
  }
  return new DataView(data.buffer);
}
export function lesson(id:Example):Lesson{
  const fen=id==="rights"?"4k3/8/8/8/3p4/8/4P3/4K1N1 w - - 0 1":
    id==="drag"?"7k/7p/8/8/8/8/8/R5K1 w - - 0 1":
    id==="pawn"?"rnbqk1nr/p1pp1ppp/1p2p3/8/1bPP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 4":
    id==="castle"?"4k3/4p3/8/8/8/8/8/R3K2R w KQ - 0 1":initial;
  const config=settings(known(position(fen)));
  const g=new Chess(fen);
  const events:Event[]=[],notes:string[]=[];
  let at=0;
  const board=()=>known(placement(g.fen().split(" ")[0]));
  function show(note:string,patch:Readonly<Record<string,string>>={},ms=80){
    const raw=board().split("");
    for(const [sq,value]of Object.entries(patch)){
      const i=squares.findIndex(x=>x===sq);
      if(i<0)throw new Error("Invalid square in sample game. Review "+id+".");
      raw[i]=value;
    }
    const report=known(decode(synthetic(known(cells(raw.join(""))))));
    at+=ms;events.push(Object.freeze({at,kind:"sample",format:"simulation",board:report.board}));notes.push(note);
  }
  function play(move:string,note:string,patch:Readonly<Record<string,string>>={}){
    g.move(move);show(note,patch);
  }
  show("Starting position matched.",{},0);
  switch(id){
    case "bishop":{
      play("e4","White advances the king’s pawn.");
      play("e5","Black replies immediately.");
      const wrong={c4:".",d3:"B"};
      play("Bc4","The tag reads d3, one square short.",wrong);
      show("The reading repeats. Bd3 is legal here.",wrong);
      play("Nc6","The knight lands. The bishop still reads d3.",wrong);
      play("Bxf7+","A bishop on d3 could never reach f7. The earlier landing is revised to c4.");
      play("Kxf7","Replay the reply on the corrected board.");break;
    }
    case "drag":{
      for(const square of ["a2","a3","a4","a5","a6"]){
        const patch={a1:".",[square]:"R"};
        show(square==="a6"?"The rook overshoots a5 by one square.":"The rook slides across "+square+".",patch,120);
        if(square==="a2")show("A second reading catches the rook on a2.",patch,20);
      }
      play("Ra5","White slides back to a5 as Black lifts the h-pawn.",{h7:"."});
      play("h5","The pawn lands on h5.");
      show("White removes the pawn before moving the rook.",{h5:"."});
      for(const square of ["b5","c5","d5","e5","f5","g5"])
        show("The rook passes "+square+" on its way to h5.",{a5:".",h5:".",[square]:"R"},25);
      play("Rxh5+","White completes the capture with check.");break;
    }
    case "repair":{
      show("The rook drops off a1.",{a1:"."});
      play("e4","White plays before the rook returns.",{a1:"."});
      play("e5","Black’s rook also slips from a8 over b8.",{a1:".",a8:".",b8:"r"});
      play("Nf3","Black fixes the rook as White lands the knight.",{a1:"."});
      show("The a1 rook returns as Black lifts the knight.",{b8:"."});
      play("Nc6","Both the physical and reconstructed board now match.");break;
    }
    case "loss":{
      for(const [a,b]of [["e4","c5"],["Nf3","d6"],["d4","cxd4"],["Nxd4","Nf6"],["Nc3","a6"]] as const){
        g.move(a);play(b,"A single report covers "+a+" and "+b+".");
      }
      break;
    }
    case "undo":{
      for(const move of ["e4","e5","Nf3","Nc6"])play(move,"First line, "+move+".");
      g.undo();g.undo();g.undo();
      show("The players return to the board after e4.");
      show("Black lifts a different pawn.",{c7:"."});
      play("c5","The game continues on the new line. No screen tap.");
      play("Nc3","The earlier sequence is still in the trace.");break;
    }
    case "turn":
      g.move("a3");g.move("a6");
      play("a4","The first report is consistent with a4 and a6. White could also have used two turns.");
      play("Nc6","Black moves again. White must have played a3 and then a4.");
      play("Nf3","The new line fits the next landing.");break;
    case "rights":
      g.move("Nf3");g.move("Kd7");
      play("e4","The knight and pawn could have moved in either order.");
      play("dxe3","An immediate en passant capture requires e4 to have come last.");break;
    case "castle":
      show("The rook leaves h1.",{h1:"."});
      show("Rf1 looks legal. The king could still follow.",{h1:".",f1:"R"});
      show("A second report reads the same position.",{h1:".",f1:"R"});
      play("O-O","The king arrives and completes the castle.");
      play("Kd7","Black replies to the castle.");break;
    case "ruling":{
      play("Nf3","White’s knight lands.");
      play("Nc6","Black replies.");
      const odd={a2:".",a5:"P"};
      show("The position suggests a three-square pawn move. Play is never stopped by the recorder.",odd);
      const signal={...odd,e1:".",e8:".",d4:"K",e5:"k"};
      show("Both kings are on dark centre squares. The players signal a Black win.",signal,2400);
      show("Three seconds have elapsed. The last supported move is Nc6. The cause stays open.",signal,3000);
      return Object.freeze({trace:Object.freeze({config,events:Object.freeze(events)}),notes:Object.freeze(notes),truth:Object.freeze(g.history())});
    }
    case "unknown":
      g.move("e4");g.move("e5");
      play("Nf3","Both Nf3 first and e4 first fit. No turn order is invented.");break;
    case "pawn":{
      play("e4","White advances two squares.");
      const drift={e4:".",f3:"P"};
      play("Bb7","Black replies. The e-pawn has slipped over f3, a square it could not reach.",drift);
      play("Qc2","The queen moves while the pawn still reads on f3.",drift);
      play("Qh4","Black replies before the players straighten the pawn.",drift);
      show("White lifts the bishop while the pawn is still out of place.",{...drift,f1:"."});
      show("The pawn is back on e4. White is still holding the bishop.",{f1:"."});
      play("Bd3","The bishop lands. Play never stopped.");
      play("f5","Black advances the f-pawn.");
      play("Nf3","The knight lands on the square the pawn used to cover.");
      play("Qh6","The queen moves away from the knight.");
      play("e5","Only a pawn on e4 could advance to e5 in one turn.");
      play("Ne7","Black replies. Check the recovered move order against the score.");
      const signal={e1:".",e8:".",d5:"K",e4:"k"};
      show("The players signal a White win.",signal);
      show("The kings have stayed on d5 and e4 for three seconds.",signal,3000);
      return Object.freeze({trace:Object.freeze({config,events:Object.freeze(events)}),notes:Object.freeze(notes),truth:Object.freeze(g.history())});
    }
    case "gesture":
      play("Nf3","White’s knight lands.");
      play("Nc6","Black replies.");
      show("A possible White win appears.",{e1:".",e8:".",d5:"K",e4:"k"});
      show("A king moves after two seconds. Any unfinished hold cancels.",{e1:".",e8:".",d5:"K"},2000);
      show("The players return to the game.");break;
  }
  show("The same position is read again.");
  if(id==="gesture"||id==="unknown"){
    const marked={e1:".",e8:".",d4:"K",d5:"k"};
    show("One light and one dark square signal a draw.",marked);
    show("Still held for two seconds.",marked,2000);
    show("Three seconds. Both kings stayed put.",marked,1000);
  }
  return Object.freeze({trace:Object.freeze({config,events:Object.freeze(events)}),notes:Object.freeze(notes),truth:Object.freeze(g.history())});
}
