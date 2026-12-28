"use strict";

(() => {
  const site = location.hostname;
  if (location.protocol !== "https:" || (site !== "chessable.com" && !site.endsWith(".chessable.com"))) return;
  const installed = Symbol.for("relay-rook.pieces");
  if (globalThis[installed]) return;
  const {find,hint,indexOf,validKey} = globalThis[Symbol.for("relay-rook.grid")];
  const {read,create} = globalThis[Symbol.for("relay-rook.lesson")];
  globalThis[installed] = true;
  const factory = Symbol.for("gm3.lesson");
  const native = "[data-square]";
  let board, layer, current, loading, pointer, candidate, camera;
  // Temporary lifts, duplicates and incomplete grids must never replace a
  // completed frame. A single-square edit can be a genuine setup after rest.
  const transitionMs = 520;
  let enabled = false, failed = false, pending = 0, release = 0, settle = 0;
  const resize = new ResizeObserver(schedule);
  const observe = new MutationObserver(schedule);
  function clear() {
    clearTimeout(settle); clearTimeout(release);
    candidate = undefined;
    settle = release = 0;
    const prior = layer;
    layer = current = pointer = undefined;
    prior?.dispose();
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
      if (layer && !layer.stage.isConnected) clear();
      // These are host interactions, including the choice of promotion.
      if (board.querySelector('[role="dialog"],[data-testid*="promotion" i],[data-promotion]')) {
        clear(); return;
      }
      const view = read(board);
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
      if (!layer) layer = create(board,view,camera,fallback);
      else layer.layout(view);
      if (!layer) { fallback(); return; }
      if (current && current.side===view.side && current.raw===view.raw) {
        clearTimeout(settle); settle = 0; candidate = undefined;
        if (current.marks!==view.marks && !layer.annotate(view.marks)) { fallback(); return; }
        current=view;
        return;
      }
      if (pointer?.drag) return;
      const move = hint(current,view);
      if (!move && current && current.side===view.side && (!force || candidate!==view.raw)) {
        let changes = 0;
        for (let i=0; i<64; i++) if (current.raw[i]!==view.raw[i]) changes++;
        if (changes===1 || !view.raw.replaceAll(".","")) { defer(view.raw); return; }
      }
      clearTimeout(settle); clearTimeout(release);
      candidate = undefined;
      settle = release = 0;
      if (!layer.show(view.raw,view.side,move,view.marks)) { fallback(); return; }
      current=view;
      board.setAttribute("data-rook-plane","");
      board.setAttribute("data-rook-gm3","active");
    } catch (error) {
      fallback();
      console.warn("[relay-rook] GM3 stopped drawing. Chessable restored.",error);
    }
  }
  function defer(raw) {
    if (settle && candidate===raw) return;
    clearTimeout(settle);
    candidate = raw;
    settle = setTimeout(() => { settle = 0; sync(true); },transitionMs);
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
    const rect = layer.canvas.getBoundingClientRect();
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
    if (next===board) return;
    observe.disconnect();
    resize.disconnect();
    clear();
    board = next;
    if (!board) return;
    failed = false;
    // Chrome can leave old content-script DOM behind when reloading an
    // unpacked extension. Remove just the display owned by this integration.
    board.querySelectorAll("canvas[data-rook-layer]").forEach(c=>c.remove());
    board.parentElement?.querySelectorAll(":scope > [data-rook-stage]").forEach(s=>s.remove());
    board.removeAttribute("data-rook-gm3");
    board.removeAttribute("data-rook-plane");
    board.removeAttribute("data-rook-positioned");
    observe.observe(board,{childList:true,subtree:true,attributes:true,
      attributeFilter:["data-square","data-piece","style","class","data-promotion","data-testid","role"]});
    resize.observe(board);
    schedule();
  }
  const pages = new MutationObserver(() => {
    if (!chrome.runtime?.id) { stop(); return; }
    if (!board?.isConnected || board!==find()) attach();
    else if (layer && !layer.stage.isConnected) schedule();
  });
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
    respond({active:!!current,count:current?.raw.replaceAll(".","").length,failed,
      board:!!board,squares:board?.querySelectorAll(native).length,
      pieces:board?.querySelectorAll("[data-piece]").length});
  });
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== "local") return;
    if (changes.rookCamera) camera=changes.rookCamera.newValue;
    if (changes.chessmen) activate(changes.chessmen.newValue);
  });
  chrome.storage.local.get({chessmen:"gm3",rookCamera:"perspective"}).then(settings => {
    camera = settings.rookCamera;
    activate(settings.chessmen);
  });
})();
