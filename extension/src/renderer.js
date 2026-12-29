"use strict";

// The private renderer stays outside Git and outside the page's JS world.
const GM3_SHA256 = "33363336497de3f9a104e13615c722bb01c3cb215208a7124b435272dd41bfe5";
const GM3_FILE = "src/gm3.local.js";
let checkedRenderer;

async function localRenderer() {
  let response;
  try {
    response = await fetch(chrome.runtime.getURL(GM3_FILE));
  } catch {
    return false; // A checkout without the optional local asset.
  }
  if (!response.ok) return false;
  const data = await response.arrayBuffer();
  if (!data.byteLength || data.byteLength > 1750000) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") === GM3_SHA256;
}

async function rendererRequest(type, sender) {
  if (sender.id !== chrome.runtime.id) return { ready: false };
  checkedRenderer ??= localRenderer();
  if (!await checkedRenderer) return { ready: false };
  if (type === "GM3_STATUS") return { ready: true };
  if (!sender.tab || !sender.documentId || !sender.url) return { ready: false };
  const { protocol, hostname } = new URL(sender.url);
  if (protocol !== "https:" || !(hostname === "chessable.com" || hostname.endsWith(".chessable.com")))
    return { ready: false };
  const target = { tabId: sender.tab.id, documentIds: [sender.documentId] };
  await chrome.scripting.executeScript({ target, files: [GM3_FILE], world: "ISOLATED" });
  await chrome.scripting.insertCSS({ target, files: ["src/pieces.css"], origin:"USER" });
  return { ready: true };
}

// Restore both listeners to an open document. The relay resumes read-only
// until the position changes, the user reconnects or the two boards match.
async function attachOpenLessons() {
  const tabs = await chrome.tabs.query({ url: "https://*.chessable.com/*" });
  for (const tab of tabs) {
    if (!tab.id || tab.discarded) continue;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ["src/boardParser.js","src/content.js","src/broker.js","src/input.js","src/lesson.js","src/pieces.js"], world:"ISOLATED"
      });
    } catch (error) {
      console.warn("[relay-rook] Could not attach to an open lesson. Reopen it to retry.", error);
    }
  }
}
chrome.runtime.onInstalled.addListener(attachOpenLessons);
