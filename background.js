/**
 * Email Clean — Background Service Worker (Manifest V3)
 *
 * Handles:
 *  - Message passing from content script / popup / options
 *  - browser storage for categories, confirmations, activity, AI cache, trash
 *  - Local AI classification via Ollama (Phase 3)
 *  - Day-29 trash reminder via browser alarms + notifications (Phase 4)
 *
 * Runs as a Chrome/Edge service worker and as a Firefox background page.
 */

// Firefox exposes Promise-based APIs under `browser`; Chromium exposes them
// under `chrome`. Using whichever exists keeps one codebase for all browsers.
const ecApi = globalThis.browser || globalThis.chrome;

const STORAGE_KEYS = {
  CATEGORIES: 'email_clean_categories',
  CONFIRMED: 'email_clean_confirmed',
  ACTIVITY: 'email_clean_activity',
  SETTINGS: 'email_clean_settings',
  AI_CACHE: 'email_clean_ai_cache_v7',
  TRASH: 'email_clean_trash',
};

const OLLAMA_URLS = [
  'http://127.0.0.1:11434/api/generate',
  'http://localhost:11434/api/generate',
];
const OLLAMA_MODEL = 'qwen2.5:0.5b';

const TRASH_ALARM = 'trash_reminder_daily';
const TRASH_LIFETIME_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_SETTINGS = {
  useLocalAI: false,
  deletionSensitivity: 'medium', // low | medium | high
  reminderEnabled: true,
  aiModel: 'qwen2.5:0.5b',
};

// --- Ollama Origin fix ---
// Ollama rejects requests whose Origin is chrome-extension://… with HTTP 403.
// Rewrite the Origin header on requests to Ollama to an origin it accepts.
const OLLAMA_RULE_IDS = [9101, 9102];

async function installOllamaOriginRule() {
  // Firefox does not apply DNR header rewrites to extension-originated fetches.
  // Its local-AI path relies on the user starting Ollama with OLLAMA_ORIGINS set.
  if (isFirefox() || !ecApi.declarativeNetRequest) return;
  const makeRule = (id, urlFilter) => ({
    id,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'origin', operation: 'set', value: 'http://localhost' },
      ],
    },
    condition: {
      urlFilter,
      resourceTypes: ['xmlhttprequest', 'other'],
    },
  });

  try {
    await ecApi.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: OLLAMA_RULE_IDS,
      addRules: [
        makeRule(9101, '127.0.0.1:11434'),
        makeRule(9102, 'localhost:11434'),
      ],
    });
    console.log('[Email Clean] Ollama Origin-header rule installed.');
  } catch (e) {
    console.log('[Email Clean] Could not install Ollama header rule:', e.message);
  }
}

installOllamaOriginRule();


// --- Alarm setup ---

function ensureTrashAlarm() {
  ecApi.alarms.get(TRASH_ALARM).then((existing) => {
    if (!existing) {
      ecApi.alarms.create(TRASH_ALARM, { periodInMinutes: 1440, delayInMinutes: 1 });
      console.log('[Email Clean] Trash reminder alarm scheduled.');
    }
  });
}

ecApi.runtime.onInstalled.addListener(async () => {
  const existing = await ecApi.storage.local.get(STORAGE_KEYS.SETTINGS);
  if (!existing[STORAGE_KEYS.SETTINGS]) {
    await ecApi.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
  ensureTrashAlarm();
  installOllamaOriginRule();
  console.log('[Email Clean] Background service worker started.');
});

ecApi.runtime.onStartup.addListener(() => {
  ensureTrashAlarm();
  installOllamaOriginRule();
});

// --- AI Classification via Ollama ---

// Firefox requires explicit consent before an extension may transmit email
// content to an external process (including local Ollama). The options page
// requests these optional permissions when AI is enabled; this is a guard in
// case they were revoked later.
const AI_DATA_TYPES = ['personalCommunications', 'websiteContent'];

function isFirefox() {
  return typeof ecApi.runtime.getBrowserInfo === 'function';
}

async function hasAIDataConsent() {
  if (!isFirefox()) return true;
  if (!ecApi.permissions || !ecApi.permissions.contains) return false;
  try {
    return await ecApi.permissions.contains({ data_collection: AI_DATA_TYPES });
  } catch (e) {
    console.log('[Email Clean] Could not check Firefox data consent:', e.message);
    return false;
  }
}

const CATEGORY_ID_MAP = {
  receipts: { name: 'Receipts & Invoices', ruleId: 'ai_receipts' },
  shipping: { name: 'Shipping & Delivery', ruleId: 'ai_shipping' },
  newsletters: { name: 'Newsletters & Promotions', ruleId: 'ai_newsletters' },
  social: { name: 'Social & Networking', ruleId: 'ai_social' },
  updates: { name: 'Account & Security Updates', ruleId: 'ai_updates' },
  personal: { name: 'Personal & Academic', ruleId: 'ai_personal' },
};

// Robust parser: the small model often emits synonyms or invents labels.
// Map anything recognizable onto our real categories.
function parseAIResponse(raw) {
  const lower = (raw || '').toLowerCase().trim();
  if (!lower) return null;

  if (/(personal|academic|professor|faculty|assignment|thesis|dissertation|coursework)/.test(lower)) return 'personal';

  // Order matters: most specific first.
  if (/(shipping|delivery|delivered|shipped|tracking|package|parcel|courier|dispatch)/.test(lower)) return 'shipping';
  if (/(receipt|invoice|bill|payment|purchase|order|billing|subscription|transaction|refund|paid|money)/.test(lower)) return 'receipts';
  if (/(social|networking|mention|connection|community|forum|comment|follow|invite|discord|linkedin|twitter|facebook|instagram)/.test(lower)) return 'social';
  if (/(account|security|notification|update|alert|verification|verify|sign.?in|login|password|code)/.test(lower)) return 'updates';
  if (/(newsletter|promotion|offer|sale|discount|deal|coupon|marketing|course|education|learning|job|career|hiring|internship|opportunity|competition|prize|digest)/.test(lower)) return 'newsletters';

  return null;
}

// When the model says "Other", make a best-effort guess from the email text.
function fallbackCategory(email) {
  const sender = (email.sender || '').toLowerCase();
  const addr = (email.senderEmail || '').toLowerCase();
  const domain = addr.includes('@') ? addr.split('@')[1] : '';
  const text = `${email.sender || ''} ${email.subject || ''} ${email.snippet || ''}`.toLowerCase();

  if (/(tracking|shipped|shipment|delivery|package|parcel|courier|dispatch)/.test(text)) return 'shipping';
  if (/(receipt|invoice|payment received|billing|order confirmation|purchase|subscription|refund|amount paid)/.test(text)) return 'receipts';
  if (/(verification code|verify|sign-?in|password|security alert|account alert|two-factor|2fa)/.test(text)) return 'updates';

  // Personal / academic signals come before newsletter keywords so a
  // professor's project email isn't treated as a promotion.
  if (/(\.edu|\.ac\.[a-z]{2}|\.edu\.[a-z]{2})$/.test(domain)) return 'personal';
  if (/(professor|faculty|assignment|project evaluation|evaluation|course project|thesis|dissertation|semester|exam\b|marks|grade|invigilat|viva)/.test(text)) return 'personal';

  if (/(mentioned you|connection request|new message|replied|commented|followed|community|forum)/.test(text)) return 'social';
  if (/(sale|discount|offer|deal|coupon|unsubscribe|newsletter|webinar|job alert|hiring|internship|competition|cash prize|opportunity)/.test(text)) return 'newsletters';

  // Sender-based hints for common services.
  if (/(discord|linkedin|twitter|facebook|instagram|reddit)/.test(sender)) return 'social';
  if (/(github|gitlab|google|microsoft|apple)/.test(sender)) return 'updates';
  if (/(naukri|indeed|unstop|glassdoor|internshala)/.test(sender)) return 'newsletters';
  if (/(bank|sbi|hdfc|icici|paytm|phonepe|razorpay)/.test(sender)) return 'receipts';
  return null;
}

// --- Serialize Ollama calls: one at a time to avoid flooding the small model ---
let aiChain = Promise.resolve();
function enqueueAI(task) {
  const run = aiChain.then(() => task());
  aiChain = run.then(() => {}, () => {});
  return run;
}

// Try each endpoint with a timeout so one hung request can't stall the queue.
async function fetchOllama(body, timeoutMs = 30000) {
  let lastError = null;
  for (const url of OLLAMA_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      return response;
    } catch (e) {
      clearTimeout(timer);
      lastError = e;
      console.log(`[Email Clean] Ollama fetch failed at ${url}:`, e.message);
    }
  }
  throw lastError || new Error('Could not reach Ollama');
}

function formatOllamaError(e) {
  const message = e && e.message ? e.message : String(e);
  if (isFirefox() && /NetworkError|Failed to fetch|Network request failed/i.test(message)) {
    return 'Firefox could not reach Ollama. Set OLLAMA_ORIGINS=moz-extension://*, fully quit and reopen Ollama, then try again.';
  }
  return message;
}

// De-duplicate concurrent requests for the same email.
const aiInflight = new Map();

async function classifyWithAI(email) {
  const settings = await ecApi.storage.local.get(STORAGE_KEYS.SETTINGS);
  const s = settings[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;
  if (!s.useLocalAI) return { suggestion: null, status: 'disabled' };
  if (!(await hasAIDataConsent())) return { suggestion: null, status: 'consent' };

  const model = (s.aiModel || OLLAMA_MODEL).trim() || OLLAMA_MODEL;
  // Include the model in the cache key so switching models re-classifies.
  const cacheKey = `${model}::${email.id}`;

  const cache = await ecApi.storage.local.get(STORAGE_KEYS.AI_CACHE);
  const aiCache = cache[STORAGE_KEYS.AI_CACHE] || {};
  if (cacheKey in aiCache) {
    return { suggestion: aiCache[cacheKey], status: aiCache[cacheKey] ? 'cached' : 'cached-null' };
  }

  if (aiInflight.has(cacheKey)) return aiInflight.get(cacheKey);

  const from = email.senderEmail ? `${email.sender} <${email.senderEmail}>` : email.sender;
  const prompt = `Classify this email into exactly one category: Receipts & Invoices, Shipping & Delivery, Newsletters & Promotions, Social & Networking, Account & Security Updates, Personal & Academic, or Other. Reply with ONLY the category name.

From: ${from}
Subject: ${email.subject}
Snippet: ${email.snippet}
Category:`;

  const promise = enqueueAI(async () => {
    try {
      const response = await fetchOllama({
        model,
        prompt,
        stream: false,
        temperature: 0.1,
      });

      if (!response.ok) {
        return { suggestion: null, status: 'http', message: String(response.status) };
      }

      const data = await response.json();
      const raw = (data.response || '').trim();
      const categoryId = parseAIResponse(raw);

      if (!categoryId) {
        // Model said "Other"/unknown — try a keyword-based best guess.
        const fbId = fallbackCategory(email);
        if (fbId) {
          const fbSuggestion = {
            categoryId: fbId,
            categoryName: CATEGORY_ID_MAP[fbId].name,
            confidence: 0.4,
            ruleId: CATEGORY_ID_MAP[fbId].ruleId,
            fromAI: true,
          };
          aiCache[cacheKey] = fbSuggestion;
          await ecApi.storage.local.set({ [STORAGE_KEYS.AI_CACHE]: aiCache });
          console.log(`[Email Clean] AI fallback: ${email.sender} → ${fbId}`);
          return { suggestion: fbSuggestion, status: 'fallback', raw };
        }
        aiCache[cacheKey] = null;
        await ecApi.storage.local.set({ [STORAGE_KEYS.AI_CACHE]: aiCache });
        return { suggestion: null, status: 'other', raw };
      }

      const suggestion = {
        categoryId,
        categoryName: CATEGORY_ID_MAP[categoryId].name,
        confidence: 0.7,
        ruleId: CATEGORY_ID_MAP[categoryId].ruleId,
        fromAI: true,
      };

      aiCache[cacheKey] = suggestion;
      await ecApi.storage.local.set({ [STORAGE_KEYS.AI_CACHE]: aiCache });
      console.log(`[Email Clean] AI classified: ${email.sender} → ${categoryId}`);
      return { suggestion, status: 'ok', raw };
    } catch (e) {
      console.log('[Email Clean] Ollama not reachable (is it running?):', e.message);
      return { suggestion: null, status: 'error', message: formatOllamaError(e) };
    }
  });

  aiInflight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    aiInflight.delete(cacheKey);
  }
}

// Lightweight health check used by the options page "Test AI" button.
async function pingAI() {
  try {
    const stored = await ecApi.storage.local.get(STORAGE_KEYS.SETTINGS);
    const s = stored[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;
    const model = (s.aiModel || OLLAMA_MODEL).trim() || OLLAMA_MODEL;
    const response = await fetchOllama(
      { model, prompt: 'Reply with exactly: OK', stream: false, temperature: 0 },
      15000
    );
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    const data = await response.json();
    return { ok: true, raw: (data.response || '').trim(), model };
  } catch (e) {
    return { ok: false, error: formatOllamaError(e) };
  }
}

// --- Trash reminder check (Phase 4) ---

async function checkTrashReminders() {
  const data = await ecApi.storage.local.get([STORAGE_KEYS.TRASH, STORAGE_KEYS.SETTINGS]);
  const settings = data[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;
  if (!settings.reminderEnabled) return;

  const trash = data[STORAGE_KEYS.TRASH] || {};
  const now = Date.now();
  let dueCount = 0;

  for (const id of Object.keys(trash)) {
    const item = trash[id];
    if (!item || !item.trashedAt || item.reminded) continue;
    const ageDays = (now - item.trashedAt) / DAY_MS;
    const daysLeft = TRASH_LIFETIME_DAYS - ageDays;
    // Remind when 1 day (or less) remains — i.e. on/after day 29
    if (daysLeft <= 1) {
      item.reminded = true;
      dueCount++;
    }
  }

  if (dueCount > 0) {
    await ecApi.storage.local.set({ [STORAGE_KEYS.TRASH]: trash });
    try {
      await ecApi.notifications.create(`email_clean_trash_${Date.now()}`, {
        type: 'basic',
        iconUrl: 'icons/icon48.png',
        title: 'Email Clean — Trash check',
        message: `${dueCount} email${dueCount !== 1 ? 's' : ''} in Trash will be permanently deleted tomorrow. Take a quick look in case anything important is there.`,
        priority: 2,
      });
      console.log('[Email Clean] Trash reminder shown for', dueCount, 'item(s).');
    } catch (e) {
      console.log('[Email Clean] Notification failed:', e.message);
    }
  }
}

// --- Message handling ---

ecApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { type, payload } = message;

  switch (type) {
    case 'GET_SETTINGS':
      ecApi.storage.local.get(STORAGE_KEYS.SETTINGS).then((result) => {
        sendResponse(result[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS);
      });
      return true;

    case 'OPEN_OPTIONS':
      ecApi.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return true;

    case 'SAVE_SETTINGS':
      ecApi.storage.local.set({ [STORAGE_KEYS.SETTINGS]: payload }).then(() => {
        sendResponse({ ok: true });
      });
      return true;

    case 'GET_CONFIRMED':
      ecApi.storage.local.get(STORAGE_KEYS.CONFIRMED).then((result) => {
        sendResponse(result[STORAGE_KEYS.CONFIRMED] || {});
      });
      return true;

    case 'SAVE_CONFIRMED':
      ecApi.storage.local.set({ [STORAGE_KEYS.CONFIRMED]: payload }).then(() => {
        sendResponse({ ok: true });
      });
      return true;

    case 'LOG_ACTIVITY':
      ecApi.storage.local.get(STORAGE_KEYS.ACTIVITY).then((result) => {
        const activity = result[STORAGE_KEYS.ACTIVITY] || [];
        activity.push(payload);
        if (activity.length > 500) activity.splice(0, activity.length - 500);
        ecApi.storage.local.set({ [STORAGE_KEYS.ACTIVITY]: activity }).then(() => {
          sendResponse({ ok: true });
        });
      });
      return true;

    case 'GET_TRASH':
      ecApi.storage.local.get(STORAGE_KEYS.TRASH).then((result) => {
        sendResponse(result[STORAGE_KEYS.TRASH] || {});
      });
      return true;

    case 'SAVE_TRASH':
      ecApi.storage.local.set({ [STORAGE_KEYS.TRASH]: payload }).then(() => {
        ensureTrashAlarm();
        sendResponse({ ok: true });
      });
      return true;

    case 'CLASSIFY_WITH_AI':
      classifyWithAI(payload)
        .then((result) => sendResponse(result))
        .catch((e) => sendResponse({ suggestion: null, status: 'error', message: String(e) }));
      return true;

    case 'PING_AI':
      pingAI().then((result) => sendResponse(result));
      return true;

    case 'CHECK_TRASH_NOW':
      checkTrashReminders().then(() => sendResponse({ ok: true }));
      return true;

    default:
      sendResponse({ error: `Unknown message type: ${type}` });
  }
});

ecApi.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TRASH_ALARM) {
    console.log('[Email Clean] Daily trash-reminder alarm fired.');
    checkTrashReminders();
  }
});

console.log('[Email Clean] background.js loaded');
