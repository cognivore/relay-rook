"use strict";

importScripts("renderer.js");

// Relay-rook server endpoints. The server owns rollback detection now;
// we use its `rollback` flag to lock the physical board until it complies.

const DEFAULT_API_URL = "http://127.0.0.1:8674";
const POLL_MS = 500;

const BADGE_SYNCING = "#4CAF50";
const BADGE_IDLE = "#9E9E9E";
const BADGE_ERROR = "#F44336";

// Everything the bridge is told is echoed here, so `read_console_messages`
// (or the devtools console of the service worker) is a full record of what
// this extension believed and sent. Orientation bugs are invisible without
// it: the board silently does the wrong thing and nothing says why.
const log = (...args) => console.log("[relay-rook]", ...args);

const state = {
  enabled: true,
  apiUrl: DEFAULT_API_URL,
  orientationMode: "auto",
  lastFen: null,
  lastOrientation: null,
  lastSyncTime: null,
  boardPresent: false,
};

let chessableTabId = null;
let lessonDocument = null;
let pollTimer = null;

// Lock state: when the server flags a rollback (or we push a new FEN),
// don't echo the physical board back to chessable until it complies.
let lockFen = null;
let lastSentPlacement = null;

const setBadge = (text, color) => {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
};

async function loadConfig() {
  try {
    const cfg = await chrome.storage.sync.get({
      apiUrl: DEFAULT_API_URL,
      enabled: true,
      orientationMode: "auto",
    });
    state.apiUrl = cfg.apiUrl;
    state.enabled = cfg.enabled;
    state.orientationMode = cfg.orientationMode;
  } catch { /* keep defaults */ }
}

async function postFen(fen, force) {
  try {
    const resp = await fetch(`${state.apiUrl}/api/board/fen`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fen, force }),
    });
    if (!resp.ok) {
      console.warn("[relay-rook] post fen failed:", resp.status);
      setBadge("!", BADGE_ERROR);
      return null;
    }
    state.lastSyncTime = Date.now();
    setBadge("ON", BADGE_SYNCING);
    const result = await resp.json();
    log("fen ->", fen, "force:", force, "rollback:", result.rollback);
    return result;
  } catch (err) {
    console.warn("[relay-rook] post fen error:", err.message);
    setBadge("!", BADGE_ERROR);
    return null;
  }
}

async function postOrientation(orientation) {
  try {
    const resp = await fetch(`${state.apiUrl}/api/board/orientation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orientation }),
    });
    log("orientation ->", orientation, resp.ok ? "accepted" : `rejected ${resp.status}`);
  } catch (err) {
    log("orientation ->", orientation, "failed:", err.message);
  }
}

const startPoll = () => { stopPoll(); pollTimer = setInterval(pollPhysical, POLL_MS); };
const stopPoll  = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };

async function pollPhysical() {
  if (!state.enabled || !state.boardPresent || !state.lastFen || chessableTabId === null) return;
  const tab = chessableTabId, doc = lessonDocument, expected = state.lastFen;
  try {
    const resp = await fetch(`${state.apiUrl}/api/board/fen`, { signal: AbortSignal.timeout(2000) });
    if (!resp.ok) return;
    const data = await resp.json();
    const placement = data.fen ? data.fen.split(" ")[0] : null;
    if (!placement || !state.enabled || !state.boardPresent || doc !== lessonDocument || expected !== state.lastFen) return;

    if (lockFen !== null) {
      if (placement === lockFen) lockFen = null; // physical complied
      return;
    }
    if (placement === state.lastFen) { lastSentPlacement = null; return; }
    if (placement === lastSentPlacement) return;

    lastSentPlacement = placement;
    log("physical board moved:", placement);
    const reply = await chrome.tabs.sendMessage(tab, {type:"PHYSICAL_FEN",placement,expected}, {documentId:doc});
    if (!reply?.ok && doc===lessonDocument && lastSentPlacement===placement) lastSentPlacement = null;
  } catch { /* poll failure, ignore */ }
}

function relayRequest(msg, sender, sendResponse) {
  if (msg.type === "GM3_LOAD" || msg.type === "GM3_STATUS") {
    rendererRequest(msg.type, sender).then(sendResponse, error => {
      console.warn("[relay-rook] Could not start the local renderer. Chessable pieces remain visible.", error);
      sendResponse({ ready: false });
    });
    return true;
  }
  if (!state.enabled && msg.type !== "GET_STATE" && msg.type !== "SET_CONFIG") {
    sendResponse({ ok: false, reason: "disabled" });
    return false;
  }

  switch (msg.type) {
    case "HEARTBEAT":
      if (sender.documentId === lessonDocument && state.boardPresent && state.lastFen) {
        if (!pollTimer) startPoll();
        sendResponse({ok:true});
        return false;
      }
      // A worker restart lost its in-memory owner. Resume without pushing.
    case "RESUME_BOARD":
      chessableTabId = sender.tab.id;
      lessonDocument = sender.documentId;
      state.lastFen = lockFen = msg.fen;
      state.boardPresent = true;
      if (state.orientationMode==="auto") state.lastOrientation = msg.orientation;
      lastSentPlacement = null;
      setBadge("ON", BADGE_SYNCING);
      startPoll();
      sendResponse({ok:true});
      return false;

    case "FEN_UPDATE": {
      chessableTabId = sender.tab.id;
      lessonDocument = sender.documentId;
      const tasks = [];
      if (msg.fenChanged) {
        state.lastFen = msg.fen;
        const fromPhysical = msg.fen === lastSentPlacement;
        if (!fromPhysical) {
          lockFen = msg.fen;
          tasks.push(postFen(msg.fen, true));
        }
      }
      if (!state.boardPresent) {
        state.boardPresent = true;
        setBadge("ON", BADGE_SYNCING);
        startPoll();
      }
      if (state.orientationMode === "auto"
          && msg.orientation
          && msg.orientation !== state.lastOrientation) {
        log("chessable orientation changed:", state.lastOrientation, "->", msg.orientation);
        state.lastOrientation = msg.orientation;
        tasks.push(postOrientation(msg.orientation));
      }
      Promise.all(tasks).then(() => sendResponse({ ok: true }));
      return true;
    }

    case "BOARD_FOUND":
      chessableTabId = sender.tab.id;
      lessonDocument = sender.documentId;
      state.boardPresent = true;
      setBadge("ON", BADGE_SYNCING);
      startPoll();
      sendResponse({ ok: true });
      return false;

    case "BOARD_LOST":
      if (sender.documentId !== lessonDocument) { sendResponse({ok:false}); return false; }
      lessonDocument = chessableTabId = null;
      state.boardPresent = false;
      state.lastFen = null;
      lockFen = null;
      lastSentPlacement = null;
      stopPoll();
      setBadge("", BADGE_IDLE);
      sendResponse({ ok: true });
      return false;

    case "RECONNECT":
      lockFen = null;
      lastSentPlacement = null;
      stopPoll();
      if (chessableTabId !== null) {
        chrome.tabs.sendMessage(chessableTabId, { type: "RECONNECT" }, {documentId:lessonDocument}, (r) =>
          sendResponse(r || { ok: false }));
        return true;
      }
      sendResponse({ ok: false, reason: "no tab" });
      return false;

    case "GET_STATE":
      sendResponse({ ...state, waitingForMatch:lockFen!==null });
      return false;

    case "SET_CONFIG":
      if (msg.apiUrl !== undefined) state.apiUrl = msg.apiUrl.replace(/\/+$/, "");
      if (msg.enabled !== undefined) state.enabled = msg.enabled;
      if (msg.orientationMode !== undefined) {
        state.orientationMode = msg.orientationMode;
        const target = msg.orientationMode === "auto"
          ? state.lastOrientation
          : msg.orientationMode;
        if (target) {
          state.lastOrientation = target;
          postOrientation(target);
        }
      }
      chrome.storage.sync.set({
        apiUrl: state.apiUrl,
        enabled: state.enabled,
        orientationMode: state.orientationMode,
      });
      setBadge(
        !state.enabled ? "OFF" : state.boardPresent ? "ON" : "",
        state.enabled && state.boardPresent ? BADGE_SYNCING : BADGE_IDLE,
      );
      sendResponse({ ok: true });
      return false;

    default:
      sendResponse({ ok: false, reason: "unknown message type" });
      return false;
  }
}

const ready = loadConfig().then(() => setBadge(state.enabled ? "" : "OFF", BADGE_IDLE));
chrome.runtime.onMessage.addListener((msg,sender,respond) => {
  ready.then(() => relayRequest(msg,sender,respond)).catch(error => {
    console.warn("[relay-rook] Could not handle the board update. Reconnect to retry.",error);
    respond({ok:false});
  });
  return true;
});
