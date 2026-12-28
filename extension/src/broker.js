"use strict";

(() => {
  const slot = Symbol.for("relay-rook.broker");
  if (globalThis[slot]) return;
  const {hint,indexOf,validKey} = globalThis[Symbol.for("relay-rook.grid")];
  const same = (a,b) => !!a && !!b && a.raw===b.raw && a.side===b.side;
  const snapshot = ({raw,side}) => Object.freeze({raw,side});
  const white = code => code===code.toUpperCase();
  const piece = (board,key) => validKey(key) ? board.raw[indexOf(key)] : ".";
  const friendly = (a,b) => a!=="." && b!=="." && white(a)===white(b);
  const reverse = move => move.slice(3)+" "+move.slice(0,2);

  // This is a visual prediction, never an answer, a FEN for the robot or a
  // write to the lesson. The page alone knows check, rights and the course.
  function predict(board,from,to) {
    const man=piece(board,from), target=piece(board,to);
    if (man==="." || !validKey(to) || friendly(man,target) || /k/i.test(target)) return null;
    const cells=board.raw.split(""), a=indexOf(from), b=indexOf(to);
    const dx=b%8-a%8, dy=(b>>3)-(a>>3), role=man.toLowerCase();
    cells[a]=".";
    cells[b]=man;
    if (role==="k" && Math.abs(dx)===2 && !dy) {
      if (from!==(white(man)?"e1":"e8")) return null;
      const dir=Math.sign(dx), corner=a+(dir===1?3:-4);
      if (cells[corner] !== (white(man)?"R":"r") || target!=="." || cells[a+dir]!=="." ||
          (dir===-1 && cells[a-3]!==".")) return null;
      cells[a+dir]=cells[corner];
      cells[corner]=".";
    } else if (role==="p" && dx && target===".") {
      if (from[1] !== (white(man)?"5":"4") || cells[a+dx] !== (white(man)?"p":"P")) return null;
      cells[a+dx]=".";
    } else if ("qrb".includes(role)) {
      if (dx && dy && Math.abs(dx)!==Math.abs(dy)) return null;
      const step=Math.sign(dx)+8*Math.sign(dy);
      for (let i=a+step; i!==b; i+=step) if (cells[i]!==".") return null;
    }
    const next=snapshot({raw:cells.join(""),side:board.side});
    return hint(board,next)===from+" "+to ? next : null;
  }

  // A submitted answer and a host-confirmed position are distinct facts.
  // Keep one exact predecessor so that even an already displayed answer can
  // be retracted later. Reversing a capture is not itself a legal chess move.
  function initial(view) {
    return Object.freeze({host:snapshot(view),pending:null,undo:null});
  }
  const visible = state => state.pending?.preview ?? state.host;
  function propose(state,from,to) {
    if (state.pending) return null;
    const preview=predict(state.host,from,to);
    if (!preview) return null;
    const pending=Object.freeze({from,to,preview,move:from+" "+to});
    return Object.freeze({...state,pending});
  }
  function observe(state,view) {
    if (same(state.host,view)) return state;
    const host=snapshot(view);
    const forward=hint(state.host,host);
    const undo=forward ? Object.freeze({board:state.host,move:reverse(forward)}) : null;
    return Object.freeze({host,pending:null,undo});
  }
  function expire(state,attempt) {
    return attempt && state.pending===attempt ? Object.freeze({...state,pending:null}) : state;
  }
  function motion(before,after) {
    const prev=visible(before), next=visible(after);
    if (same(prev,next)) return null;
    if (before.pending && same(before.host,next)) return reverse(before.pending.move);
    if (!before.pending && same(before.undo?.board,next)) return before.undo.move;
    return hint(prev,next);
  }

  Object.defineProperty(globalThis,slot,{value:Object.freeze({
    same,piece,friendly,initial,visible,propose,observe,expire,motion
  })});
})();
