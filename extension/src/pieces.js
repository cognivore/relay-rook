"use strict";

(() => {
  const site = location.hostname;
  if (location.protocol !== "https:" || (site !== "chessable.com" && !site.endsWith(".chessable.com"))) return;
  const installed = Symbol.for("relay-rook.pieces");
  if (globalThis[installed]) return;
  const {find,hint} = globalThis[Symbol.for("relay-rook.grid")];
  const {modal} = globalThis[Symbol.for("relay-rook.input")];
  const {read,create} = globalThis[Symbol.for("relay-rook.lesson")];
  globalThis[installed] = true;
  const factory = Symbol.for("gm3.lesson");
  const native = "[data-square]";
  let board, layer, current, loading, candidate, camera, viewSetting;
  // Temporary lifts, duplicates and incomplete grids must never replace a
  // completed frame. A single-square edit can be a genuine setup after rest.
  const transitionMs = 520;
  let enabled = false, failed = false, pending = 0, settle = 0;
  const resize = new ResizeObserver(schedule);
  const observe = new MutationObserver(schedule);
  function clearSettle() {
    clearTimeout(settle);
    candidate = undefined;
    settle = 0;
  }
  function clear() {
    clearSettle();
    const prior = layer;
    layer = current = undefined;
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
      if (board.querySelector(modal)) {
        clear(); return;
      }
      const view = read(board);
      if (!view) {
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
      if (!layer) layer = create(board,view,camera,fallback,viewSetting);
      else layer.layout(view);
      if (!layer) { fallback(); return; }
      if (current && current.raw!==view.raw && current.side===view.side &&
          !hint(current,view) && (!force || candidate!==view.raw)) {
        let changes = 0;
        for (let i=0; i<64; i++) if (current.raw[i]!==view.raw[i]) changes++;
        if (changes===1 || !view.raw.replaceAll(".","")) { defer(view.raw); return; }
      }
      clearSettle();
      if (!layer.accept(view)) { fallback(); return; }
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

  function attach() {
    const next = enabled ? find() : null;
    if (next===board) return;
    observe.disconnect();
    resize.disconnect();
    if (next && current && layer?.retarget(next)) clearSettle();
    else clear();
    board = next;
    if (!board) return;
    failed = false;
    // Chrome can leave old content-script DOM behind when reloading an
    // unpacked extension. Remove just the display owned by this integration.
    if (!layer) {
      board.querySelectorAll("canvas[data-rook-layer]").forEach(c=>c.remove());
      board.parentElement?.querySelectorAll(":scope > [data-rook-stage]").forEach(s=>s.remove());
      board.removeAttribute("data-rook-gm3");
      board.removeAttribute("data-rook-plane");
      board.removeAttribute("data-rook-base");
      board.removeAttribute("data-rook-positioned");
      board.parentElement?.style.removeProperty("--rook-plane");
      board.parentElement?.removeAttribute("data-rook-turn");
    }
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
    attach();
  }
  function activate(value) {
    stop();
    if (value !== "gm3") return;
    enabled = true; failed = false; loading = undefined;
    pages.observe(document.documentElement,{subtree:true,childList:true});
    attach();
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type !== "GM3_DISPLAY" || sender.id !== chrome.runtime.id) return;
    if (message.boardOnly && !board) return;
    if (message.retry && failed) activate("gm3");
    respond({active:!!current,count:current?.raw.replaceAll(".","").length,failed,
      board:!!board,squares:board?.querySelectorAll(native).length,
      pieces:board?.querySelectorAll("[data-piece]").length});
  });
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== "local") return;
    if (changes.rookCamera) camera=changes.rookCamera.newValue;
    if (changes.rookView) {
      viewSetting=changes.rookView.newValue;
      layer?.restore(viewSetting);
    }
    if (changes.chessmen) activate(changes.chessmen.newValue);
  });
  chrome.storage.local.get({chessmen:"gm3",rookCamera:"perspective",rookView:null}).then(settings => {
    camera = settings.rookCamera;
    viewSetting = settings.rookView;
    activate(settings.chessmen);
  });
})();
