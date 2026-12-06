/**
 * Email Clean — Background Service Worker (Manifest V3)
 *
 * Handles:
 *  - Message passing from content script / popup / options
 *  - chrome.storage for categories, user confirmations, activity log, AI cache
 *  - Alarms for the day-29 trash reminder (Phase 4)
 *  - Local AI classification via Ollama (Phase 3) — runs here to avoid CORS
 */

const STORAGE_KEYS = {
  CATEGORIES: 'email_clean_categories',
  CONFIRMED: 'email_clean_confirmed',
  ACTIVITY: 'email_clean_activity',
  SETTINGS: 'email_clean_settings',
  AI_CACHE: 'email_clean_ai_cache',
};

const OLLAMA_URL = 'http://localhost:11434/api/generate';
const OLLAMA_MODEL = 'qwen2.5:0.5b';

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

// --- AI Classification via Ollama (runs in background to avoid CORS) ---

async function classifyWithAI(email) {
  const settings = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const s = settings[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;
  if (!s.useLocalAI) return null;

  // Check cache
  const cache = await chrome.storage.local.get(STORAGE_KEYS.AI_CACHE);
  const aiCache = cache[STORAGE_KEYS.AI_CACHE] || {};
  if (aiCache[email.id]) return aiCache[email.id];

  const prompt = `You are an email classifier. Classify the following email into exactly one of these categories:
- Receipts & Invoices
- Shipping & Delivery
- Newsletters & Promotions
- Social & Networking
- Account & Security Updates
- Other

Respond with ONLY the category name, nothing else.

From: ${email.sender}
Subject: ${email.subject}
Snippet: ${email.snippet}`;

  try {
    const response = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        prompt,
        stream: false,
        temperature: 0.1,
      }),
    });

    if (!response.ok) {
      console.log('[Email Clean] Ollama API returned', response.status);
      return null;
    }

    const data = await response.json();
    const raw = (data.response || '').trim();

    const categoryMap = {
      'receipts & invoices': 'receipts',
      'shipping & delivery': 'shipping',
      'newsletters & promotions': 'newsletters',
      'social & networking': 'social',
      'account & security updates': 'updates',
      'other': null,
    };

    const key = raw.toLowerCase();
    const categoryId = categoryMap[key];

    if (!categoryId) {
      aiCache[email.id] = null;
      await chrome.storage.local.set({ [STORAGE_KEYS.AI_CACHE]: aiCache });
      return null;
    }

    const ruleMap = {
      receipts: { name: 'Receipts & Invoices', ruleId: 'ai_receipts' },
      shipping: { name: 'Shipping & Delivery', ruleId: 'ai_shipping' },
      newsletters: { name: 'Newsletters & Promotions', ruleId: 'ai_newsletters' },
      social: { name: 'Social & Networking', ruleId: 'ai_social' },
      updates: { name: 'Account & Security Updates', ruleId: 'ai_updates' },
    };

    const suggestion = {
      categoryId,
      categoryName: ruleMap[categoryId].name,
      confidence: 0.7,
      ruleId: ruleMap[categoryId].ruleId,
      fromAI: true,
    };

    aiCache[email.id] = suggestion;
    await chrome.storage.local.set({ [STORAGE_KEYS.AI_CACHE]: aiCache });
    console.log(`[Email Clean] AI classified: ${email.sender} → ${categoryId}`);
    return suggestion;
  } catch (e) {
    console.log('[Email Clean] Ollama not reachable (is it running?):', e.message);
    return null;
  }
}

// --- Message handling ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, payload } = message;

  switch (type) {
    case 'GET_SETTINGS':
      chrome.storage.local.get(STORAGE_KEYS.SETTINGS).then((result) => {
        sendResponse(result[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS);
      });
      return true;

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
      chrome.storage.local.get(STORAGE_KEYS.ACTIVITY).then((result) => {
        const activity = result[STORAGE_KEYS.ACTIVITY] || [];
        activity.push(payload);
        if (activity.length > 500) activity.splice(0, activity.length - 500);
        chrome.storage.local.set({ [STORAGE_KEYS.ACTIVITY]: activity }).then(() => {
          sendResponse({ ok: true });
        });
      });
      return true;

    case 'CLASSIFY_WITH_AI':
      classifyWithAI(payload).then((result) => {
        sendResponse({ suggestion: result });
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

      try {
        await chrome.notifications.create('email_clean_trash_reminder', {
          type: 'basic',
          iconUrl: 'icons/icon48.png',
          title: 'Email Clean',
          message: 'Trash reminder infrastructure is active. Day-29 logic comes in Phase 4.',
        });
      } catch (e) {
        console.log('[Email Clean] Could not create notification:', e.message);
      }
    });
  }
});

console.log('[Email Clean] background.js loaded');
