/**
 * Email Clean — Content Script
 * Runs in the context of mail.google.com (isolated world).
 *
 * Phase 1: Detects that we are on Gmail, reports the inbox state to the
 * background service worker, and exposes a message channel so the popup/
 * options can request the current page state.
 */

const HOST = 'mail.google.com';

function isGmail() {
  return location.hostname.endsWith(HOST);
}

if (!isGmail()) {
  console.log('[Email Clean] Content script: not on Gmail. Exiting.');
}

// Best-effort Gmail inbox selectors. Gmail's DOM changes often, so these
// are defensive and we log what we find rather than hard-failing.
const INBOX_SELECTORS = [
  'div[role="main"]',
  '.aH4',              // classic inbox container
  '[gh="i"]',          // inbox view attribute
  'table.F',           // message list table
];

function findInbox() {
  for (const sel of INBOX_SELECTORS) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}

function countVisibleEmailRows() {
  // Gmail renders each conversation as a row; try a few common selectors.
  const selectors = ['tr.zA', 'tr.zE', 'div.zA', 'div.yK'];
  for (const sel of selectors) {
    const nodes = document.querySelectorAll(sel);
    if (nodes.length > 0) return nodes.length;
  }
  return 0;
}

function reportState() {
  const inbox = findInbox();
  const rowCount = countVisibleEmailRows();
  const state = {
    url: location.href,
    inboxDetected: !!inbox,
    visibleEmailRows: rowCount,
    timestamp: Date.now(),
  };

  // Send state to background (fire-and-forget; background may not be ready yet)
  chrome.runtime.sendMessage({ type: 'PAGE_STATE', payload: state }).catch(() => {
    // Background not ready — that's fine on first load.
  });

  console.log('[Email Clean] Page state:', state);
  return state;
}

// Run once on load, then re-check periodically as Gmail navigates between views
// without a full page reload (it's a SPA).
reportState();

const observer = new MutationObserver(() => {
  // Throttle: only re-report when the inbox element appears/disappears
  const inbox = findInbox();
  if (inbox && !window._emailCleanReported) {
    window._emailCleanReported = true;
    reportState();
  } else if (!inbox && window._emailCleanReported) {
    window._emailCleanReported = false;
    reportState();
  }
});

observer.observe(document.documentElement, {
  childList: true,
  subtree: true,
});

// Respond to requests from popup / options
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_PAGE_STATE') {
    sendResponse(reportState());
  }
});

console.log('[Email Clean] content.js loaded on Gmail');
