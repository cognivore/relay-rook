"use strict";

const $ = (id) => document.getElementById(id);

const enabledToggle = $("enabled-toggle");
const toggleLabel = $("toggle-label");
const statusDot = $("status-dot");
const statusText = $("status-text");
const fenDisplay = $("fen-display");
const apiUrlInput = $("api-url");
const reconnectBtn = $("reconnect-btn");
const orientBtns = document.querySelectorAll("[data-orient]");
const chessmenBtns = document.querySelectorAll("[data-chessmen]");
const chessmenStatus = $("chessmen-status");

async function displayState(retry = false) {
  const { ready } = await chrome.runtime.sendMessage({ type: "GM3_STATUS" });
  const { chessmen } = await chrome.storage.local.get({ chessmen: "gm3" });
  const mode = ready && chessmen === "gm3" ? "gm3" : "native";
  for (const btn of chessmenBtns) {
    const active = btn.dataset.chessmen === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.disabled = btn.dataset.chessmen === "gm3" && !ready;
  }
  if (!ready) { chessmenStatus.textContent = "Local GM3 renderer missing or out of date."; return; }
  if (mode !== "gm3") { chessmenStatus.textContent = "Using the original Chessable board."; return; }
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true, url:"https://*.chessable.com/*"});
  if (!tab) { chessmenStatus.textContent = "GM3 ready for a Chessable lesson."; return; }
  try {
    if (retry) await chrome.scripting.executeScript({
      target:{tabId:tab.id,allFrames:true}, files:["src/boardParser.js","src/broker.js","src/input.js","src/lesson.js","src/pieces.js"], world:"ISOLATED"
    });
    const query={type:"GM3_DISPLAY",retry};
    const main=await chrome.tabs.sendMessage(tab.id,query,{frameId:0});
    // Analysis is embedded. The frame can report what it draws without
    // becoming the owner of physical sync, which stays in the main lesson.
    const state=main.board ? main :
      (await chrome.tabs.sendMessage(tab.id,{...query,boardOnly:true})) ?? main;
    chessmenStatus.textContent = state.active ? "GM3 active · " + state.count + " pieces" :
      state.failed ? "GM3 unavailable. Select GM3 to retry." :
      state.board ? "Waiting for board · " + state.squares + " squares, " + state.pieces + " pieces" :
      "Waiting for a Chessable board.";
  } catch {
    chessmenStatus.textContent = "Select GM3 to attach to this lesson.";
  }
}

chessmenBtns.forEach(btn => btn.addEventListener("click", async () => {
  await chrome.storage.local.set({chessmen:btn.dataset.chessmen});
  await displayState(true);
}));

const setStatus = (cls, text) => {
  statusDot.className = "dot " + cls;
  statusText.textContent = text;
};

function renderState(s) {
  enabledToggle.checked = s.enabled;
  toggleLabel.textContent = s.enabled ? "ON" : "OFF";
  apiUrlInput.value = s.apiUrl || "http://127.0.0.1:8674";
  const mode = s.orientationMode || "auto";
  orientBtns.forEach((btn) => btn.classList.toggle("active", btn.dataset.orient === mode));

  if (!s.enabled) { setStatus("gray", "Sync disabled"); fenDisplay.textContent = "--"; return; }
  if (s.boardPresent && s.lastFen) {
    const facing = s.lastOrientation ? `, ${s.lastOrientation} facing you` : "";
    if (s.waitingForMatch) setStatus("gray", "Waiting for physical board" + facing);
    else setStatus("green", "Syncing board" + facing);
    fenDisplay.textContent = s.lastFen;
  }
  else if (s.boardPresent) { setStatus("green", "Board detected, waiting..."); fenDisplay.textContent = "--"; }
  else { setStatus("gray", "No board found — open a Chessable lesson"); fenDisplay.textContent = "--"; }
}

const fetchState = () =>
  chrome.runtime.sendMessage({ type: "GET_STATE" }, (r) => r && renderState(r));

enabledToggle.addEventListener("change", () =>
  chrome.runtime.sendMessage({ type: "SET_CONFIG", enabled: enabledToggle.checked }, fetchState));

let urlTimer = null;
apiUrlInput.addEventListener("input", () => {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => {
    const apiUrl = apiUrlInput.value.replace(/\/+$/, "");
    chrome.runtime.sendMessage({ type: "SET_CONFIG", apiUrl }, fetchState);
  }, 500);
});

orientBtns.forEach((btn) =>
  btn.addEventListener("click", () =>
    chrome.runtime.sendMessage({ type: "SET_CONFIG", orientationMode: btn.dataset.orient }, fetchState)));

reconnectBtn.addEventListener("click", () => {
  reconnectBtn.textContent = "Reconnecting...";
  reconnectBtn.disabled = true;
  chrome.runtime.sendMessage({ type: "RECONNECT" }, () => {
    setTimeout(() => {
      reconnectBtn.textContent = "Reconnect";
      reconnectBtn.disabled = false;
      fetchState();
    }, 500);
  });
});

fetchState();
displayState();
setInterval(() => { fetchState(); displayState(); }, 2000);

