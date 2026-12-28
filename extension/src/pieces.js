"use strict";

(() => {
  const site = location.hostname;
  if (location.protocol !== "https:" || (site !== "chessable.com" && !site.endsWith(".chessable.com"))) return;
  const installed = Symbol.for("relay-rook.pieces");
  if (globalThis[installed]) return;
  globalThis[installed] = true;
  const factory = Symbol.for("gm3.pieces");
  const keyAt = i => "abcdefgh"[i % 8] + (8 - (i >> 3));
  const indexOf = key => (8 - Number(key[1])) * 8 + key.charCodeAt(0) - 97;
  const validKey = key => /^[a-h][1-8]$/.test(key);
  const native = "[data-square]";
  const find = () => document.querySelector("#board") || document.querySelector('[data-testid="boardContainer"]');
  let board, canvas, layer, current, loading, pointer, candidate;
  // A drag, promotion or CSS animation can temporarily remove a man,
  // duplicate it, or leave two generations of the board in the DOM.
  const transitionMs = 520;
  let enabled = false, failed = false, pending = 0, release = 0, settle = 0;
  const resize = new ResizeObserver(schedule);
  const observe = new MutationObserver(records => {
    if (records.some(change => change.target !== canvas)) schedule();
  });

  function read() {
    const squares = board.querySelectorAll(native);
    if (squares.length !== 64) return null;
    const cells = new Array(64);
    let a1, h8;
    for (const square of squares) {
      const key = square.dataset.square;
      if (!validKey(key)) return null;
      const i = indexOf(key);
      if (cells[i] !== undefined) return null;
      const pieces = square.querySelectorAll("[data-piece]");
      if (pieces.length > 1) return null;
      const code = pieces[0]?.dataset.piece;
      if (code !== undefined && !/^[wb][KQRBNP]$/.test(code)) return null;
      cells[i] = !code ? "." : code[0] === "w" ? code[1] : code[1].toLowerCase();
      if (key === "a1") a1 = square.getBoundingClientRect();
      if (key === "h8") h8 = square.getBoundingClientRect();
    }
    const left = Math.min(a1.left, h8.left), top = Math.min(a1.top, h8.top);
    const width = Math.max(a1.right, h8.right) - left, height = Math.max(a1.bottom, h8.bottom) - top;
    if (!a1.width || !a1.height || Math.abs(width - a1.width * 8) > 3 ||
        Math.abs(height - a1.height * 8) > 3 || (a1.top > h8.top) !== (a1.left < h8.left)) return null;
    return Object.freeze({ raw: cells.join(""), side: a1.top > h8.top ? "white" : "black", left, top, width, height });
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

  function clear() {
    clearTimeout(settle); clearTimeout(release);
    candidate = undefined;
    settle = release = 0;
    if (board && (!board.querySelector("canvas[data-rook-layer]") || canvas?.parentNode === board)) {
      board.removeAttribute("data-rook-gm3");
      board.removeAttribute("data-rook-positioned");
    }
    canvas?.remove();
    layer?.dispose();
    layer = canvas = current = pointer = undefined;
  }
  function fallback() {
    failed = true;
    clear();
  }
  function schedule() {
    if (!chrome.runtime?.id) { stop(); return; }
    if (!pending && enabled) pending = requestAnimationFrame(() => { pending = 0; sync(false); });
  }
  function sync(force) {
    if (!enabled || !board?.isConnected || failed) return;
    try {
      if (canvas && !canvas.isConnected) clear();
      const view = read();
      if (!view) {
        if (pointer?.drag) return;
        if (current && (!force || candidate !== null)) { defer(null); return; }
        clear(); return;
      }
      if (!globalThis[factory]) {
        if (!loading) loading = chrome.runtime.sendMessage({ type: "GM3_LOAD" }).then(reply => {
          if (reply?.ready && globalThis[factory]) schedule();
          else fallback();
        }, fallback);
        return;
      }
      if (!canvas) {
        if (getComputedStyle(board).position === "static") board.setAttribute("data-rook-positioned", "");
        canvas = document.createElement("canvas");
        canvas.dataset.rookLayer = "";
        canvas.setAttribute("aria-hidden","true");
        canvas.inert = true;
        board.appendChild(canvas);
      }
      const rect = board.getBoundingClientRect();
      const sx = rect.width / board.offsetWidth, sy = rect.height / board.offsetHeight;
      if (!(sx > 0 && sy > 0)) { clear(); return; }
      const style = canvas.style;
      style.left = ((view.left - rect.left) / sx - board.clientLeft) + "px";
      style.top = ((view.top - rect.top) / sy - board.clientTop) + "px";
      style.width = view.width / sx + "px";
      style.height = view.height / sy + "px";
      if (!layer) layer = globalThis[factory](canvas, fallback);
      if (!layer) { fallback(); return; }
      if (current && current.side === view.side && current.raw === view.raw) {
        clearTimeout(settle); settle = 0; candidate = undefined;
        current = view; return;
      }
      if (pointer?.drag) return;
      const move = hint(current,view);
      if (!move && current && current.side === view.side && (!force || candidate !== view.raw)) {
        let changes = 0;
        for (let i=0; i<64; i++) if (current.raw[i] !== view.raw[i]) changes++;
        if (changes === 1 || !view.raw.replaceAll(".","")) { defer(view.raw); return; }
      }
      clearTimeout(settle); clearTimeout(release);
      candidate = undefined;
      settle = release = 0;
      if (!layer.show(view.raw, view.side, move)) { fallback(); return; }
      current = view;
      board.setAttribute("data-rook-gm3","active");
    } catch (error) {
      fallback();
      console.warn("[relay-rook] GM3 stopped drawing. Chessable pieces restored.", error);
    }
  }
  function defer(raw) {
    if (settle && candidate === raw) return;
    clearTimeout(settle);
    candidate = raw;
    settle = setTimeout(() => { settle = 0; sync(true); }, transitionMs);
  }

  function start(e) {
    if (!current || !e.isPrimary || e.button !== 0 || !board.contains(e.target)) return;
    const key = e.target.closest?.(native)?.dataset.square;
    if (!validKey(key) || current.raw[indexOf(key)] === ".") return;
    pointer = { id:e.pointerId, key, x:e.clientX, y:e.clientY, drag:false };
  }
  function drag(e) {
    if (!pointer || e.pointerId !== pointer.id || !layer) return;
    if (!pointer.drag && Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y) < 5) return;
    pointer.drag = true;
    const rect = canvas.getBoundingClientRect();
    if (rect.width && rect.height)
      layer.drag(pointer.key,(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height);
  }
  function end(e) {
    if (!pointer || (e.pointerId !== undefined && pointer.id !== e.pointerId)) return;
    const held = pointer.drag;
    pointer = undefined;
    if (held) {
      clearTimeout(release);
      release = setTimeout(() => { layer?.drag(null); release = 0; }, e.type === "pointerup" ? 280 : 0);
      schedule();
    }
  }
  const events = {pointerdown:start,pointermove:drag,pointerup:end,pointercancel:end,blur:end};
  function attach() {
    const next = enabled ? find() : null;
    if (next === board) return;
    observe.disconnect();
    resize.disconnect();
    clear();
    board = next;
    if (!board) return;
    failed = false;
    board.querySelectorAll("canvas[data-rook-layer]").forEach(c => c.remove());
    board.removeAttribute("data-rook-gm3");
    board.removeAttribute("data-rook-positioned");
    observe.observe(board,{childList:true,subtree:true,attributes:true,
      attributeFilter:["data-square","data-piece","style","class"]});
    resize.observe(board);
    schedule();
  }
  const pages = new MutationObserver(attach);
  function stop() {
    enabled = false;
    pages.disconnect();
    cancelAnimationFrame(pending); pending = 0;
    for (const [name,fn] of Object.entries(events)) window.removeEventListener(name,fn,true);
    attach();
  }
  function activate(value) {
    stop();
    if (value !== "gm3") return;
    enabled = true; failed = false; loading = undefined;
    for (const [name,fn] of Object.entries(events)) window.addEventListener(name,fn,{capture:true,passive:true});
    pages.observe(document.documentElement,{subtree:true,childList:true});
    attach();
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type !== "GM3_DISPLAY" || sender.id !== chrome.runtime.id) return;
    if (message.retry && failed) activate("gm3");
    respond({active:!!current, count:current?.raw.replaceAll(".","").length, failed,
      board:!!board, squares:board?.querySelectorAll(native).length,
      pieces:board?.querySelectorAll("[data-piece]").length});
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.chessmen) activate(changes.chessmen.newValue);
  });
  chrome.storage.local.get({chessmen:"gm3"}).then(({chessmen}) => activate(chessmen));
})();
