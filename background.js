/**
 * Email Clean — Background Service Worker (Manifest V3)
 *
 * Handles:
 *  - Message passing from content script / popup / options
 *  - chrome.storage for categories, user confirmations, activity log
 *  - Alarms for the day-29 trash reminder (wired up in Phase 4)
 */

const STORAGE_KEYS = {
  CATEGORIES: 'email_clean_categories',
  CONFIRMED: 'email_clean_confirmed',
  ACTIVITY: 'email_clean_activity',
  SETTINGS: 'email_clean_settings',
};

// Default settings
const DEFAULT_SETTINGS = {
  useLocalAI: false,
  deletionSensitivity: 'medium', // low | medium | high
  reminderEnabled: true,
};

// Initialize default settings on install
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  if (!existing[STORAGE_KEYS.SETTINGS]) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
  console.log('[Email Clean] Background service worker started.');
});

// Listen for messages from content script, popup, or options
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, payload } = message;

  switch (type) {
    case 'GET_SETTINGS':
      chrome.storage.local.get(STORAGE_KEYS.SETTINGS).then((result) => {
        sendResponse(result[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS);
      });
      return true; // async response

    case 'SAVE_SETTINGS':
      chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: payload }).then(() => {
        sendResponse({ ok: true });
      });
      return true;

    case 'GET_CONFIRMED':
      chrome.storage.local.get(STORAGE_KEYS.CONFIRMED).then((result) => {
        sendResponse(result[STORAGE_KEYS.CONFIRMED] || {});
      });
      return true;

    case 'SAVE_CONFIRMED':
      chrome.storage.local.set({ [STORAGE_KEYS.CONFIRMED]: payload }).then(() => {
        sendResponse({ ok: true });
      });
      return true;

    case 'LOG_ACTIVITY':
      // payload: { emailId, action: 'open' | 'archive' | 'delete' | 'trash', timestamp }
      chrome.storage.local.get(STORAGE_KEYS.ACTIVITY).then((result) => {
        const activity = result[STORAGE_KEYS.ACTIVITY] || [];
        activity.push(payload);
        // Keep only the last 500 entries
        if (activity.length > 500) activity.splice(0, activity.length - 500);
        chrome.storage.local.set({ [STORAGE_KEYS.ACTIVITY]: activity }).then(() => {
          sendResponse({ ok: true });
        });
      });
      return true;

    default:
      sendResponse({ error: `Unknown message type: ${type}` });
  }
});

// Alarm handler — fires daily to check trash (Phase 4)
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'trash_reminder_daily') {
    console.log('[Email Clean] Daily trash-reminder alarm fired.');
    chrome.storage.local.get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.CONFIRMED]).then(async (result) => {
      const settings = result[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;
      if (!settings.reminderEnabled) return;

      // In Phase 4 we will query Gmail trash and show a notification on day 29.
      // For now, log that the alarm infrastructure is in place.
      try {
        await chrome.notifications.create('email_clean_trash_reminder', {
          type: 'basic',
          iconUrl: 'icons/icon48.png',
          title: 'Email Clean',
          message: 'Trash reminder infrastructure is active. Day-29 logic comes in Phase 4.',
        });
      } catch (e) {
        // Notifications permission may not be granted yet.
        console.log('[Email Clean] Could not create notification:', e.message);
      }
    });
  }
});

console.log('[Email Clean] background.js loaded');
