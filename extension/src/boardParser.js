"use strict";

(() => {
  const slot = Symbol.for("relay-rook.grid");
  if (globalThis[slot]) return;
  // Chessable data-piece codes -> FEN characters
  const PIECE_TO_FEN = Object.freeze({
    wK: "K", wQ: "Q", wR: "R", wB: "B", wN: "N", wP: "P",
    bK: "k", bQ: "q", bR: "r", bB: "b", bN: "n", bP: "p",
  });

  const FILES = "abcdefgh";

  /**
   * Which side of the board the viewer is sitting on.
   *
   * Geometry, not DOM order: Chessable positions squares absolutely and
   * re-orders them freely, so "the first [data-square] in the document"
   * says nothing reliable about perspective — that guess is what made a
   * black-side lesson report "white". Compare where a1 and h8 actually
   * render instead. a1 below-left of h8 means the white pieces are
   * nearest the viewer.
   *
   * Falls back to the sign of the rank sequence in DOM order when the
   * board has no layout yet (offscreen, display:none, a test harness),
   * because getBoundingClientRect is all zeroes in that case.
   *
   * @param {Element} boardEl
   * @param {NodeListOf<Element>} squareEls
   * @returns {"white" | "black"}
   */
  function detectOrientation(boardEl, squareEls) {
    const a1 = boardEl.querySelector('[data-square="a1"]');
    const h8 = boardEl.querySelector('[data-square="h8"]');
    if (a1 && h8) {
      const ra = a1.getBoundingClientRect();
      const rh = h8.getBoundingClientRect();
      const dy = ra.top - rh.top;
      const dx = ra.left - rh.left;
      // Either axis settles it; y is the one a flipped board always moves.
      if (Math.abs(dy) > 1) return dy > 0 ? "white" : "black";
      if (Math.abs(dx) > 1) return dx < 0 ? "white" : "black";
    }

    // No usable geometry: fall back to DOM order, reading the rank of the
    // first and last squares rather than trusting a single one.
    const first = squareEls[0].dataset.square;
    const last = squareEls[squareEls.length - 1].dataset.square;
    if (first && last && first[1] !== last[1]) {
      return first[1] > last[1] ? "white" : "black";
    }
    return first && first[1] === "1" ? "black" : "white";
  }

  const keyAt = i => FILES[i % 8] + (8 - (i >> 3));
  const indexOf = key => (8 - Number(key[1])) * 8 + key.charCodeAt(0) - 97;
  const validKey = key => typeof key === "string" && /^[a-h][1-8]$/.test(key);
  const find = () => document.querySelector("#board") || document.querySelector('[data-testid="boardContainer"]');

  // React listens for the complete activation. Both the physical board and
  // GM3 finish each press on the same cell, synchronously, without holding
  // a button across frames or sending a native pointer move.
  function centerOf(el) {
    const r = el.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  }

  function activate(el) {
    const c = centerOf(el);
    const opts = { bubbles: true, cancelable: true, view: window, button: 0, ...c };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
  }

  // Both consumers use the same complete reading. During a transition
  // there may be two pieces on a square or two copies of a whole rank.
  function position(board, squares = board.querySelectorAll("[data-square]")) {
    if (squares.length !== 64) return null;
    const cells = new Array(64);
    for (const square of squares) {
      const key = square.dataset.square;
      if (!validKey(key)) return null;
      const i = indexOf(key);
      if (cells[i] !== undefined) return null;
      const pieces = square.querySelectorAll("[data-piece]");
      if (pieces.length > 1) return null;
      const code = pieces[0]?.dataset.piece;
      if (code !== undefined && !Object.hasOwn(PIECE_TO_FEN,code)) return null;
      cells[i] = code === undefined ? "." : PIECE_TO_FEN[code];
    }
    const side = detectOrientation(board,squares);
    return Object.freeze({raw:cells.join(""),side});
  }

  function parseChessableBoard(board) {
    const view = position(board);
    if (!view) return null;
    const ranks = [];
    for (let i=0; i<64; i+=8) ranks.push(view.raw.slice(i,i+8).replace(/\.+/g,v=>String(v.length)));
    return Object.freeze({fen:ranks.join("/"),orientation:view.side});
  }

  // Only animate a single displacement. A chapter jump or a flip is a cut.
  // This is a display hint, never a move to forward to the physical board.
  function hint(before, after) {
    if (!before || before.side !== after.side) return null;
    const a = before.raw, b = after.raw, out = [], into = [];
    for (let i = 0; i < 64; i++) {
      if (a[i] === b[i]) continue;
      if (b[i] === ".") out.push(i);
      else into.push(i);
    }
    if (out.length === 2 && into.length === 2) {
      for (const [king, rook, home] of [["K","R",60],["k","r",4]]) {
        for (const dir of [-1,1]) {
          const corner = home + (dir === 1 ? 3 : -4), end = home + dir * 2;
          if (a[home] === king && a[corner] === rook && out.includes(home) && out.includes(corner) &&
              into.includes(end) && into.includes(home + dir) && b[end] === king && b[home + dir] === rook)
            return keyAt(home) + " " + keyAt(end);
        }
      }
    }
    if (into.length !== 1 || out.length > 2) return null;
    const to = into[0], piece = b[to], white = piece === piece.toUpperCase();
    const from = out.find(i => a[i] === piece || (a[i] === (white ? "P" : "p") &&
      (to >> 3) === (white ? 0 : 7) && /[qrbn]/i.test(piece)));
    if (from === undefined || (a[to] !== "." && (a[to] === a[to].toUpperCase()) === white)) return null;
    const x = Math.abs(to % 8 - from % 8), y = (to >> 3) - (from >> 3), dy = Math.abs(y);
    const pawn = a[from].toLowerCase() === "p", step = white ? -1 : 1;
    if (out.length === 2 && !(pawn && x === 1 && y === step && a[to] === "." &&
        out.includes(to - 8 * step) && a[to - 8 * step] === (white ? "p" : "P"))) return null;
    const straight = x === 0 || dy === 0;
    switch (a[from].toLowerCase()) {
      case "p":
        if (!(y === step && (x === 0 ? a[to] === "." : x === 1 && (a[to] !== "." || out.length === 2)) ||
            y === 2 * step && x === 0 && (from >> 3) === (white ? 6 : 1) && a[to] === "." &&
            a[from + step * 8] === ".")) return null;
        break;
      case "n": if (x * dy !== 2) return null; break;
      case "k": if (Math.max(x, dy) !== 1) return null; break;
      case "b": if (x !== dy) return null; break;
      case "r": if (!straight) return null; break;
      case "q": if (!straight && x !== dy) return null; break;
    }
    return keyAt(from) + " " + keyAt(to);
  }

  function placementToMap(placement) {
    const map = {};
    const ranks = placement.split("/");
    for (let r = 0; r < ranks.length; r++) {
      let f = 0;
      for (const ch of ranks[r]) {
        if (ch >= "1" && ch <= "8") {
          f += parseInt(ch);
        } else {
          map[FILES[f] + (8 - r)] = ch;
          f++;
        }
      }
    }
    return map;
  }

  /**
   * Diff two FEN placement strings → { from, to, promotion? } or null.
   * Prioritises king moves so castling returns the king pair.
   */
  function fenDiff(oldPlacement, newPlacement) {
    if (oldPlacement === newPlacement) return null;
    const oldMap = placementToMap(oldPlacement);
    const newMap = placementToMap(newPlacement);

    const vacated = [];
    const occupied = [];
    for (let rank = 1; rank <= 8; rank++) {
      for (let f = 0; f < 8; f++) {
        const sq = FILES[f] + rank;
        const oldP = oldMap[sq] || null;
        const newP = newMap[sq] || null;
        if (oldP !== newP) {
          if (oldP) vacated.push({ sq, piece: oldP });
          if (newP) occupied.push({ sq, piece: newP });
        }
      }
    }

    for (const v of vacated) {
      if (v.piece === "K" || v.piece === "k") {
        const d = occupied.find((o) => o.piece === v.piece);
        if (d) return { from: v.sq, to: d.sq };
      }
    }
    for (const v of vacated) {
      const d = occupied.find((o) => o.piece === v.piece);
      if (d) return { from: v.sq, to: d.sq };
    }
    for (const v of vacated) {
      if (v.piece === "P" || v.piece === "p") {
        const lastRank = v.piece === "P" ? "8" : "1";
        const d = occupied.find((o) => o.sq[1] === lastRank);
        if (d) return { from: v.sq, to: d.sq, promotion: d.piece.toLowerCase() };
      }
    }
    return null;
  }
  Object.defineProperty(globalThis,slot,{value:Object.freeze({
    find,activate,position,parseChessableBoard,fenDiff,hint,keyAt,indexOf,validKey
  })});
})();
