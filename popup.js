/**
 * Email Clean — Popup
 * Shows quick status and actions.
 */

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
function refreshStatus() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab || !tab.id) {
      setStatus(false, 'No active tab.');
      return;
    }

    // If not on Gmail, tell the user to open Gmail
    if (!tab.url || !tab.url.includes('mail.google.com')) {
      setStatus(false, 'Open Gmail to begin.');
      return;
    }

    chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_STATE' }, (response) => {
      if (chrome.runtime.lastError || !response) {
        setStatus(false, 'Content script not ready. Reload Gmail.');
        return;
      }

      if (response.inboxDetected) {
        setStatus(true, `Gmail inbox detected — ${response.visibleEmailRows} email rows visible.`);
      } else {
        setStatus(false, 'On Gmail, but inbox not detected yet.');
      }
    });
  });
}

btnOpenGmail.addEventListener('click', () => {
  chrome.tabs.create({ url: GMAIL_URL });
});

btnOptions.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

// Refresh on open and whenever Gmail navigates
refreshStatus();
chrome.tabs.onActivated.addListener(refreshStatus);
chrome.tabs.onUpdated.addListener(refreshStatus);
