/**
 * Email Clean — Popup
 * Shows quick status and actions.
 */

// Firefox exposes Promise-based APIs under `browser`; Chromium uses `chrome`.
const ecApi = globalThis.browser || globalThis.chrome;

const GMAIL_URL = 'https://mail.google.com/mail';

const statusDot = document.getElementById('dot');
const statusMessage = document.getElementById('message');
const btnOpenGmail = document.getElementById('btnOpenGmail');
const btnOptions = document.getElementById('btnOptions');

function setStatus(ok, text) {
  statusDot.textContent = ok ? '●' : '●';
  statusDot.className = ok ? 'ok' : 'warn';
  statusMessage.textContent = text;
}

// Query the content script for current Gmail page state
async function refreshStatus() {
  try {
    const [tab] = await ecApi.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      setStatus(false, 'No active tab.');
      return;
    }

    // If not on Gmail, tell the user to open Gmail
    if (!tab.url || !tab.url.includes('mail.google.com')) {
      setStatus(false, 'Open Gmail to begin.');
      return;
    }

    const response = await ecApi.tabs.sendMessage(tab.id, { type: 'GET_PAGE_STATE' });
    if (!response) {
      setStatus(false, 'Content script not ready. Reload Gmail.');
      return;
    }

    if (response.inboxDetected) {
      setStatus(true, `Gmail inbox detected — ${response.visibleEmailRows} email rows visible.`);
    } else {
      setStatus(false, 'On Gmail, but inbox not detected yet.');
    }
  } catch (e) {
    setStatus(false, 'Content script not ready. Reload Gmail.');
  }
}

btnOpenGmail.addEventListener('click', () => {
  ecApi.tabs.create({ url: GMAIL_URL });
});

btnOptions.addEventListener('click', () => {
  ecApi.runtime.openOptionsPage();
});

// Refresh on open and whenever Gmail navigates
refreshStatus();
ecApi.tabs.onActivated.addListener(refreshStatus);
ecApi.tabs.onUpdated.addListener(refreshStatus);
