/**
 * Email Clean — Content Script (Phase 2)
 * Runs in the context of mail.google.com (isolated world).
 *
 * Responsibilities:
 *  - Detect Gmail inbox
 *  * Extract email metadata (sender, subject, snippet, date, unread)
 *  - Inject the classification panel (iframe) so the user can confirm/reject suggestions
 *  - Report page state to background / popup
 */

const HOST = 'mail.google.com';

function isGmail() {
  return location.hostname.endsWith(HOST);
}

if (!isGmail()) {
  console.log('[Email Clean] Content script: not on Gmail. Exiting.');
}

const PANEL_URL = chrome.runtime.getURL('classify-panel.html');
let panelInjected = false;

// --- Gmail email extraction ---

function extractEmails() {
  const emails = [];
  const seen = new Set();

  // Gmail uses dynamic class names. Try multiple selectors for conversation rows.
  const rowSelectors = ['tr.zA', 'tr.zE', 'div.zA', 'div.yK', 'tr[role="row"]'];

  for (const sel of rowSelectors) {
    const rows = document.querySelectorAll(sel);
    for (const row of rows) {
      const email = parseEmailRow(row);
      if (email && !seen.has(email.id)) {
        seen.add(email.id);
        emails.push(email);
      }
    }
    if (emails.length > 0) break; // first selector that yields results wins
  }

  return emails;
}

function parseEmailRow(row) {
  try {
    const id = row.getAttribute('id') || row.dataset.legacyMessageId || Math.random().toString(36).slice(2);

    // Sender: look for email address pattern
    let sender = '';
    const textContent = row.textContent || '';
    const emailMatch = textContent.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) sender = emailMatch[0];
    else {
      const lines = textContent.split('\n').map((l) => l.trim()).filter(Boolean);
      sender = lines[0] || 'Unknown';
    }

    // Subject
    let subject = '';
    const subjectEl = row.querySelector('.y6, .bog') || row.querySelector('span');
    if (subjectEl) subject = subjectEl.textContent.trim();

    // Snippet
    let snippet = '';
    const snippetEl = row.querySelector('.y2, .xT');
    if (snippetEl) snippet = snippetEl.textContent.trim();

    // Date
    let date = null;
    const dateEl = row.querySelector('.yP, .Wq, [data-timestamp]');
    if (dateEl) {
      const ts = dateEl.getAttribute('data-timestamp');
      if (ts) date = parseInt(ts, 10);
    }

    // Read/unread heuristic
    const unread = !row.classList.contains('zA') && row.querySelector('.wZ') === null;

    return { id, sender, subject, snippet, date, unread };
  } catch (e) {
    return null;
  }
}

// --- Panel injection ---

function injectPanel() {
  if (panelInjected) return;
  const existing = document.getElementById('email-clean-panel-frame');
  if (existing) {
    panelInjected = true;
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.id = 'email-clean-panel-frame';
  iframe.src = PANEL_URL;
  iframe.style.cssText = `
    position: fixed;
    top: 60px;
    right: 20px;
    width: 440px;
    height: 70vh;
    max-height: 700px;
    border: none;
    border-radius: 12px;
    box-shadow: 0 8px 32px rgba(0,0,0,0.25);
    z-index: 2147483647;
    background: #fff;
  `;

  // Allow the iframe to use chrome APIs (it loads as an extension page)
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');

  document.body.appendChild(iframe);
  panelInjected = true;

  console.log('[Email Clean] Classification panel injected');

  iframe.addEventListener('load', () => {
    console.log('[Email Clean] Panel iframe loaded');
  });
}

function removePanel() {
  const frame = document.getElementById('email-clean-panel-frame');
  if (frame) {
    frame.remove();
    panelInjected = false;
  }
}

// --- Page state reporting ---

function reportState() {
  const emails = extractEmails();
  const state = {
    url: location.href,
    inboxDetected: !!document.querySelector('div[role="main"]'),
    visibleEmailRows: emails.length,
    emails,
    timestamp: Date.now(),
  };

  chrome.runtime.sendMessage({ type: 'PAGE_STATE', payload: state }).catch(() => {
    // Background not ready yet
  });

  console.log('[Email Clean] Page state:', { url: state.url, inboxDetected: state.inboxDetected, emailCount: state.visibleEmailRows });
  return state;
}

// --- Main ---

reportState();

// Inject panel once Gmail inbox is present
function ensurePanel() {
  if (document.querySelector('div[role="main"]')) {
    injectPanel();
  }
}
ensurePanel();

// Re-scan when Gmail navigates between views (SPA)
const observer = new MutationObserver(() => {
  const inbox = document.querySelector('div[role="main"]');
  if (inbox && !panelInjected) {
    injectPanel();
    reportState();
  }
  if (!inbox && panelInjected) {
    removePanel();
  }
});

observer.observe(document.documentElement, { childList: true, subtree: true });

// Respond to popup / options requests
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_PAGE_STATE') {
    sendResponse(reportState());
  }
});

console.log('[Email Clean] content.js loaded on Gmail');
