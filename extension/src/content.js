"use strict";

(() => {
  if (window !== window.top) return;
  const installed = Symbol.for("relay-rook.sync");
  if (globalThis[installed]) return;
  globalThis[installed] = true;

  const DEBOUNCE_MS = 300;
  const SETTLE_MS = 300;

  let lastFen = null;
  let lastOrientation = null;
  let boardObserver = null;
  let observedBoard = null;
  let bodyObserver = null;
  let debounceTimer = null;
  let settleTimer = null;
  let awaitingSimResult = false;
  // Normal navigation runs at document_start. Late injection is a hot
  // update into a live lesson, which must not force an initial robot move.
  let resuming = document.readyState !== "loading";

  const {find:findBoard,parseChessableBoard,fenDiff} = globalThis[Symbol.for("relay-rook.grid")];

  function readAndRelay() {
    if (!chrome.runtime?.id || awaitingSimResult || document.hidden) return;
    const boardEl = findBoard();
    if (!boardEl) return;
    const result = parseChessableBoard(boardEl);
    if (!result) return;

    const fenChanged = result.fen !== lastFen;
    const orientationChanged = result.orientation !== lastOrientation;
    if (!fenChanged && !orientationChanged) return;

    lastFen = result.fen;
    lastOrientation = result.orientation;

    chrome.runtime.sendMessage({
      type: resuming ? "RESUME_BOARD" : "FEN_UPDATE",
      fen: result.fen,
      orientation: result.orientation,
      fenChanged,
      orientationChanged,
    });
    resuming = false;
  }

  function onBoardMutation() {
    if (awaitingSimResult) {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => { awaitingSimResult = false; readAndRelay(); }, SETTLE_MS);
      return;
    }
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(readAndRelay, DEBOUNCE_MS);
  }

  function attachBoardObserver(boardEl) {
    detachBoardObserver();
    observedBoard = boardEl;
    boardObserver = new MutationObserver(onBoardMutation);
    boardObserver.observe(boardEl, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-piece", "style"],
    });
    readAndRelay();
    if (!document.hidden && !lastFen) chrome.runtime.sendMessage({ type: "BOARD_FOUND" });
  }

  function detachBoardObserver() {
    observedBoard = null;
    if (boardObserver) { boardObserver.disconnect(); boardObserver = null; }
  }

  function tryAttach() {
    const boardEl = findBoard();
    if (boardEl) { attachBoardObserver(boardEl); return true; }
    return false;
  }

  function watchForBoard() {
    if (bodyObserver) bodyObserver.disconnect();
    bodyObserver = new MutationObserver(() => {
      if (!chrome.runtime?.id) { detachBoardObserver(); bodyObserver.disconnect(); return; }
      const boardEl = findBoard();
      if (boardEl === observedBoard) return;
      if (boardEl) {
        attachBoardObserver(boardEl);
      } else {
        detachBoardObserver();
        lastFen = null;
        lastOrientation = null;
        awaitingSimResult = false;
        clearTimeout(settleTimer);
        if (!document.hidden) chrome.runtime.sendMessage({ type: "BOARD_LOST" });
      }
    });
    bodyObserver.observe(document.body, { subtree: true, childList: true });
  }

  // --- Reverse sync: physical board -> chessable ---

  function centerOf(el) {
    const r = el.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  }

  function simulateClick(el) {
    const c = centerOf(el);
    const opts = { bubbles: true, cancelable: true, view: window, button: 0, ...c };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
  }

  function playMoveOnBoard(from, to) {
    const boardEl = findBoard();
    if (!boardEl) return false;
    const accepted=globalThis[Symbol.for("relay-rook.input")]?.physical(boardEl,from,to);
    if (accepted!==undefined) return accepted;
    const fromEl = boardEl.querySelector(`[data-square="${from}"]`);
    const toEl = boardEl.querySelector(`[data-square="${to}"]`);
    if (!fromEl || !toEl) return false;
    awaitingSimResult = true;
    simulateClick(fromEl);
    setTimeout(() => {
      if (chrome.runtime?.id && boardEl === findBoard() && boardEl.contains(toEl) && toEl.dataset.square === to) {
        simulateClick(toEl);
      }
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => { awaitingSimResult = false; readAndRelay(); }, SETTLE_MS);
    }, 100);
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "PHYSICAL_FEN" && lastFen) {
      const board = findBoard();
      const current = board && parseChessableBoard(board);
      const move = !document.hidden && !awaitingSimResult && lastFen===msg.expected &&
        current?.fen===lastFen && fenDiff(lastFen, msg.placement);
      sendResponse({ ok: !!move && playMoveOnBoard(move.from, move.to) });
    } else if (msg.type === "RECONNECT") {
      resuming = false;
      detachBoardObserver();
      lastFen = null;
      lastOrientation = null;
      awaitingSimResult = false;
      clearTimeout(settleTimer);
      clearTimeout(debounceTimer);
      sendResponse({ ok: tryAttach() });
    }
    return false;
  });

  // Heartbeat to recover the service worker if it was restarted.
  const heart = setInterval(() => {
    if (!chrome.runtime?.id) { clearInterval(heart); return; }
    if (boardObserver && !document.hidden && lastFen)
      chrome.runtime.sendMessage({ type:"HEARTBEAT",fen:lastFen,orientation:lastOrientation });
  }, 20000);

  function init() {
    tryAttach();
    watchForBoard();
    document.addEventListener("visibilitychange", () => {
      if (!chrome.runtime?.id || document.hidden || !observedBoard) return;
      if (lastFen) {
        lastFen = lastOrientation = null;
        resuming = true;
      }
      readAndRelay();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
