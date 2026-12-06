/**
 * Email Clean — Content Script (Phase 2 + Phase 3)
 * Runs in the context of mail.google.com (isolated world).
 *
 * Responsibilities:
 *  - Detect Gmail inbox
 *  - Extract email metadata with STABLE IDs
 *  - Classify emails via rules (Phase 2) + local Qwen2.5-0.5B via Ollama (Phase 3)
 *  - Inject the classification panel directly into the page
 *  - Handle confirm/reject via chrome.storage
 *  - Report page state to background / popup
 *
 * Phase 2 only CLASSIFIES emails. Trash/deletion comes in Phase 4.
 */

const HOST = 'mail.google.com';
const OLLAMA_URL = 'http://localhost:11434/api/generate';
const OLLAMA_MODEL = 'qwen2.5:0.5b';

const STORAGE_KEYS = {
  CONFIRMED: 'email_clean_confirmed',
  AI_CACHE: 'email_clean_ai_cache',
  SETTINGS: 'email_clean_settings',
};

function isGmail() {
  return location.hostname.endsWith(HOST);
}

if (!isGmail()) {
  console.log('[Email Clean] Content script: not on Gmail. Exiting.');
}

let panelInjected = false;
let panelMinimized = false;
let confirmed = {};
let aiCache = {};
let settings = { useLocalAI: false };
let currentUrl = location.href;

// --- Stable email ID ---
function stableId(sender, subject, date) {
  const raw = (sender || '') + '||' + (subject || '') + '||' + (date || 0);
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  }
  return 'ec_' + Math.abs(hash).toString(36);
}

// --- Gmail email extraction ---

function extractEmails() {
  const emails = [];
  const seen = new Set();

  const rowSelectors = [
    'tr.zA', 'tr.zE', 'div.zA', 'div.yK',
    'tr[role="row"]', 'div[role="row"]',
    'table tr', '.zA', '.zE',
  ];

  for (const sel of rowSelectors) {
    try {
      const rows = document.querySelectorAll(sel);
      for (const row of rows) {
        const email = parseEmailRow(row);
        if (email && !seen.has(email.id)) {
          seen.add(email.id);
          emails.push(email);
        }
      }
      if (emails.length > 0) break;
    } catch (e) {
      // try next selector
    }
  }

  return emails;
}

function parseEmailRow(row) {
  try {
    let id = row.getAttribute('id') || row.dataset.legacyMessageId;

    const textContent = row.textContent || '';

    let sender = '';
    const emailMatch = textContent.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) {
      sender = emailMatch[0];
    } else {
      const lines = textContent.split('\n').map((l) => l.trim()).filter(Boolean);
      sender = lines[0] || 'Unknown';
    }

    let subject = '';
    const subjectEl = row.querySelector('.y6, .bog') || row.querySelector('span');
    if (subjectEl) subject = subjectEl.textContent.trim();

    let snippet = '';
    const snippetEl = row.querySelector('.y2, .xT');
    if (snippetEl) snippet = snippetEl.textContent.trim();

    let date = null;
    const dateEl = row.querySelector('.yP, .Wq, [data-timestamp]');
    if (dateEl) {
      const ts = dateEl.getAttribute('data-timestamp');
      if (ts) date = parseInt(ts, 10);
    }

    const unread = !row.classList.contains('zA') && row.querySelector('.wZ') === null;

    if (!id) {
      id = stableId(sender, subject, date);
    }

    return { id, sender, subject, snippet, date, unread };
  } catch (e) {
    return null;
  }
}

// --- AI Classification (Phase 3) ---

async function loadAICache() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.AI_CACHE);
  aiCache = result[STORAGE_KEYS.AI_CACHE] || {};
}

async function saveAICache() {
  await chrome.storage.local.set({ [STORAGE_KEYS.AI_CACHE]: aiCache });
}

async function classifyWithAI(email) {
  if (!settings.useLocalAI) return null;

  // Check cache first
  if (aiCache[email.id]) {
    return aiCache[email.id];
  }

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

    // Map Qwen's response to our category IDs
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
      // Qwen returned something unexpected — treat as "Other" / no match
      aiCache[email.id] = null;
      await saveAICache();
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
    await saveAICache();
    console.log(`[Email Clean] AI classified: ${email.sender} → ${categoryName}`);
    return suggestion;
  } catch (e) {
    console.log('[Email Clean] Ollama not reachable (is it running?):', e.message);
    return null;
  }
}

// --- Classification rules (Phase 2) ---

const CATEGORY_MAP = {
  receipts: 'Receipts & Invoices',
  shipping: 'Shipping & Delivery',
  newsletters: 'Newsletters & Promotions',
  social: 'Social & Networking',
  updates: 'Account & Security Updates',
};

function classifyRules(email) {
  const text = (email.subject + ' ' + email.sender + ' ' + email.snippet).toLowerCase();
  const rules = [
    { id: 'receipts', k: ['invoice','receipt','order confirmation','payment received','billing','tax invoice'] },
    { id: 'shipping', k: ['tracking','shipment','delivered','out for delivery','package','shipping confirmation'] },
    { id: 'newsletters', k: ['unsubscribe','newsletter','sale','discount','promo','coupon'] },
    { id: 'social', k: ['linkedin','twitter','facebook','instagram','connection request'] },
    { id: 'updates', k: ['password reset','security alert','sign-in','account verification'] },
  ];
  for (const r of rules) {
    if (r.k.some((key) => text.includes(key))) {
      return { categoryId: r.id, categoryName: CATEGORY_MAP[r.id], confidence: 0.8, ruleId: r.id, fromAI: false };
    }
  }
  return null;
}

async function classifyEmail(email) {
  // 1. Try rules first
  const ruleResult = classifyRules(email);
  if (ruleResult) return ruleResult;

  // 2. Fall back to local AI (Qwen via Ollama)
  if (settings.useLocalAI) {
    const aiResult = await classifyWithAI(email);
    if (aiResult) return aiResult;
  }

  return null;
}

// --- Panel DOM ---

function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function injectPanel() {
  if (panelInjected) return;
  const existing = document.getElementById('email-clean-panel');
  if (existing) {
    panelInjected = true;
    existing.remove();
  }

  const panel = document.createElement('div');
  panel.id = 'email-clean-panel';
  panel.style.cssText = `
    position: fixed;
    top: 80px;
    right: 20px;
    width: 440px;
    max-height: 75vh;
    background: #fff;
    border: 1px solid #dadce0;
    border-radius: 12px;
    box-shadow: 0 8px 32px rgba(0,0,0,0.25);
    z-index: 2147483647;
    display: flex;
    flex-direction: column;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  `;

  panel.innerHTML = `
    <div style="padding: 16px; border-bottom: 1px solid #dadce0; display: flex; justify-content: space-between; align-items: center;">
      <div>
        <div style="font-size: 16px; font-weight: 600;">Email Clean</div>
        <div id="ec-count" style="font-size: 13px; color: #5f6368;">0 emails to classify</div>
      </div>
      <div style="display: flex; gap: 4px;">
        <button id="ec-minimize" style="background: none; border: none; font-size: 18px; cursor: pointer; color: #5f6368; line-height: 1; padding: 0 4px;">—</button>
        <button id="ec-close" style="background: none; border: none; font-size: 20px; cursor: pointer; color: #5f6368; line-height: 1; padding: 0 4px;">×</button>
      </div>
    </div>
    <div id="ec-body" style="padding: 12px 16px;">
      <div style="font-size: 13px; color: #5f6368; margin-bottom: 8px;">
        Review and confirm suggested categories before they're applied.
      </div>
      <div id="ec-list" style="padding: 0 0 12px; overflow-y: auto; max-height: 400px;"></div>
      <div id="ec-actions" style="display: none; padding: 12px 0 0; border-top: 1px solid #dadce0; display: flex; gap: 8px; justify-content: flex-end;">
        <button id="ec-confirm-all">Confirm All</button>
        <button id="ec-reject-all">Reject All</button>
      </div>
      <div style="padding: 12px 0 0; font-size: 12px; color: #5f6368; border-top: 1px solid #dadce0;">
        Categories are applied only after you confirm. Trash/deletion comes in Phase 4.
      </div>
    </div>
  `;

  document.body.appendChild(panel);
  panelInjected = true;

  const style = document.createElement('style');
  style.textContent = `
    #email-clean-panel .email-card {
      border: 1px solid #dadce0;
      border-radius: 8px;
      padding: 12px;
      margin-bottom: 10px;
      background: #f8f9fa;
      display: flex;
      gap: 10px;
      align-items: flex-start;
    }
    #email-clean-panel .email-meta { flex: 1; }
    #email-clean-panel .sender { font-weight: 600; font-size: 14px; color: #202124; }
    #email-clean-panel .subject { font-size: 13px; color: #3c4043; margin: 2px 0 4px; }
    #email-clean-panel .snippet { font-size: 12px; color: #5f6368; margin-bottom: 6px; }
    #email-clean-panel .date { font-size: 11px; color: #9aa0a6; }
    #email-clean-panel .category-badge {
      display: inline-block;
      padding: 4px 8px;
      border-radius: 12px;
      font-size: 11px;
      font-weight: 600;
      margin-bottom: 6px;
    }
    #email-clean-panel .category-badge.rule {
      background: #e8f0fe;
      color: #1a73e8;
    }
    #email-clean-panel .category-badge.ai {
      background: #e1f3e1;
      color: #1e8e3e;
    }
    #email-clean-panel .category-badge.nomatch {
      background: #ececec;
      color: #5f6368;
    }
    #email-clean-panel .ai-tag {
      font-size: 10px;
      color: #1e8e3e;
      font-weight: 600;
      margin-left: 4px;
    }
    #email-clean-panel .email-actions { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
    #email-clean-panel .btn-group { display: flex; gap: 6px; }
    #email-clean-panel button {
      padding: 6px 12px;
      border: 1px solid #dadce0;
      border-radius: 6px;
      background: #fff;
      color: #202124;
      font-size: 12px;
      cursor: pointer;
      min-width: 70px;
    }
    #email-clean-panel button:hover { background: #f8f9fa; border-color: #ccc; }
    #email-clean-panel button.confirm {
      background: #1a73e8;
      color: #fff;
      border-color: #1a73e8;
    }
    #email-clean-panel button.confirm:hover { background: #1557b0; }
    #email-clean-panel button.confirm:disabled { background: #e8eaed; color: #9aa0a6; border-color: #dadce0; cursor: not-allowed; }
    #email-clean-panel button.reject { color: #d93025; }
    #email-clean-panel button.reject:hover { background: #fce8e6; }
    #email-clean-panel button.reject:disabled { background: #f1f3f4; color: #9aa0a6; border-color: #dadce0; cursor: not-allowed; }
    #email-clean-panel .empty { text-align: center; color: #5f6368; padding: 20px; font-size: 14px; }
  `;
  document.head.appendChild(style);

  document.getElementById('ec-close').addEventListener('click', removePanel);
  document.getElementById('ec-minimize').addEventListener('click', minimizePanel);
  document.getElementById('ec-confirm-all').addEventListener('click', handleConfirmAll);
  document.getElementById('ec-reject-all').addEventListener('click', handleRejectAll);

  console.log('[Email Clean] Classification panel injected');
}

function minimizePanel() {
  const panel = document.getElementById('email-clean-panel');
  const body = document.getElementById('ec-body');
  if (!panel || !body) return;

  panelMinimized = true;
  body.style.display = 'none';

  panel.style.cssText = `
    position: fixed;
    top: 80px;
    right: 20px;
    width: 44px;
    height: 44px;
    background: #1a73e8;
    border-radius: 12px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.25);
    z-index: 2147483647;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    overflow: hidden;
  `;
  panel.innerHTML = `
    <div id="ec-restore" style="font-size: 16px; color: #fff; font-weight: 700;">EC</div>
  `;
  document.getElementById('ec-restore').addEventListener('click', restorePanel);
}

function restorePanel() {
  const panel = document.getElementById('email-clean-panel');
  const body = document.getElementById('ec-body');
  if (!panel || !body) return;

  panelMinimized = false;
  body.style.display = 'block';

  panel.style.cssText = `
    position: fixed;
    top: 80px;
    right: 20px;
    width: 440px;
    max-height: 75vh;
    background: #fff;
    border: 1px solid #dadce0;
    border-radius: 12px;
    box-shadow: 0 8px 32px rgba(0,0,0,0.25);
    z-index: 2147483647;
    display: flex;
    flex-direction: column;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  `;

  panel.innerHTML = `
    <div style="padding: 16px; border-bottom: 1px solid #dadce0; display: flex; justify-content: space-between; align-items: center;">
      <div>
        <div style="font-size: 16px; font-weight: 600;">Email Clean</div>
        <div id="ec-count" style="font-size: 13px; color: #5f6368;">0 emails to classify</div>
      </div>
      <div style="display: flex; gap: 4px;">
        <button id="ec-minimize" style="background: none; border: none; font-size: 18px; cursor: pointer; color: #5f6368; line-height: 1; padding: 0 4px;">—</button>
        <button id="ec-close" style="background: none; border: none; font-size: 20px; cursor: pointer; color: #5f6368; line-height: 1; padding: 0 4px;">×</button>
      </div>
    </div>
    <div id="ec-body" style="padding: 12px 16px;">
      <div style="font-size: 13px; color: #5f6368; margin-bottom: 8px;">
        Review and confirm suggested categories before they're applied.
      </div>
      <div id="ec-list" style="padding: 0 0 12px; overflow-y: auto; max-height: 400px;"></div>
      <div id="ec-actions" style="display: none; padding: 12px 0 0; border-top: 1px solid #dadce0; display: flex; gap: 8px; justify-content: flex-end;">
        <button id="ec-confirm-all">Confirm All</button>
        <button id="ec-reject-all">Reject All</button>
      </div>
      <div style="padding: 12px 0 0; font-size: 12px; color: #5f6368; border-top: 1px solid #dadce0;">
        Categories are applied only after you confirm. Trash/deletion comes in Phase 4.
      </div>
    </div>
  `;

  document.getElementById('ec-close').addEventListener('click', removePanel);
  document.getElementById('ec-minimize').addEventListener('click', minimizePanel);
  document.getElementById('ec-confirm-all').addEventListener('click', handleConfirmAll);
  document.getElementById('ec-reject-all').addEventListener('click', handleRejectAll);

  renderPanel();
}

function removePanel() {
  const panel = document.getElementById('email-clean-panel');
  if (panel) {
    panel.remove();
    panelInjected = false;
    panelMinimized = false;
  }
  const style = document.querySelector('style');
  if (style && style.textContent && style.textContent.includes('email-clean-panel .email-card')) {
    style.remove();
  }
}

async function loadConfirmed() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.CONFIRMED);
  confirmed = result[STORAGE_KEYS.CONFIRMED] || {};
}

async function saveConfirmed() {
  await chrome.storage.local.set({ [STORAGE_KEYS.CONFIRMED]: confirmed });
}

async function loadSettings() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  settings = result[STORAGE_KEYS.SETTINGS] || { useLocalAI: false };
}

async function confirmEmail(emailId, suggestion) {
  confirmed[emailId] = {
    categoryId: suggestion.categoryId,
    categoryName: suggestion.categoryName,
    ruleId: suggestion.ruleId,
    confirmedAt: Date.now(),
    action: 'classified',
    fromAI: suggestion.fromAI || false,
  };
  await saveConfirmed();
  renderPanel();
}

async function rejectEmail(emailId) {
  if (!confirmed[emailId]) {
    confirmed[emailId] = { rejected: true, rejectedAt: Date.now(), action: 'rejected' };
    await saveConfirmed();
  }
  renderPanel();
}

async function handleConfirmAll() {
  await loadConfirmed();
  await loadAICache();
  const emails = extractEmails().filter((e) => !confirmed[e.id]);
  for (const email of emails) {
    const suggestion = await classifyEmail(email);
    if (suggestion) await confirmEmail(email.id, suggestion);
  }
  renderPanel();
}

async function handleRejectAll() {
  await loadConfirmed();
  const emails = extractEmails().filter((e) => !confirmed[e.id]);
  for (const email of emails) {
    await rejectEmail(email.id);
  }
  renderPanel();
}

function renderPanel() {
  if (panelMinimized) return;
  const list = document.getElementById('ec-list');
  const countEl = document.getElementById('ec-count');
  const actions = document.getElementById('ec-actions');

  if (!list) return;

  const emails = extractEmails();
  const pending = emails.filter((e) => !confirmed[e.id]);

  if (pending.length === 0) {
    list.innerHTML = '<div class="empty">No emails pending classification.</div>';
    countEl.textContent = 'All caught up';
    actions.style.display = 'none';
    return;
  }

  countEl.textContent = `${pending.length} email${pending.length !== 1 ? 's' : ''} to classify`;
  actions.style.display = 'flex';
  list.innerHTML = '';

  pending.forEach(async (email) => {
    const suggestion = await classifyEmail(email);
    const card = document.createElement('div');
    card.className = 'email-card';
    card.dataset.emailId = email.id;

    const isConfirmed = !!confirmed[email.id];
    const isAI = suggestion && suggestion.fromAI;
    const badgeClass = isAI ? 'ai' : suggestion ? 'rule' : 'nomatch';
    const badgeText = suggestion ? suggestion.categoryName : 'No match';
    const aiTag = isAI ? '<span class="ai-tag">AI</span>' : '';

    card.innerHTML = `
      <div class="email-meta">
        <div class="sender">${escapeHtml(email.sender)}</div>
        <div class="subject">${escapeHtml(email.subject)}</div>
        <div class="snippet">${escapeHtml(email.snippet)}</div>
        <div class="date">${formatDate(email.date)}</div>
      </div>
      <div class="email-actions">
        <span class="category-badge ${badgeClass}">${escapeHtml(badgeText)}${aiTag}</span>
        <div class="btn-group">
          ${isConfirmed
            ? `<button class="confirm" disabled>Confirmed</button>`
            : suggestion
              ? `<button class="confirm" data-action="confirm" data-id="${email.id}">Confirm</button>
                 <button class="reject" data-action="reject" data-id="${email.id}">Reject</button>`
              : `<button class="reject" disabled>No suggestion</button>`}
        </div>
      </div>
    `;

    const btnGroup = card.querySelector('.btn-group');
    btnGroup.addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;
      if (action === 'confirm' && id) {
        const suggestion = await classifyEmail(email);
        if (suggestion) await confirmEmail(id, suggestion);
      } else if (action === 'reject' && id) {
        await rejectEmail(id);
      }
    });

    list.appendChild(card);
  });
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

  chrome.runtime.sendMessage({ type: 'PAGE_STATE', payload: state }).catch(() => {});
  return state;
}

// --- Main ---

async function init() {
  await loadConfirmed();
  await loadAICache();
  await loadSettings();
  currentUrl = location.href;
  reportState();

  const inbox = document.querySelector('div[role="main"]');
  if (inbox && !panelInjected) {
    injectPanel();
    renderPanel();
  }
}

init();

// Re-inject panel only when Gmail navigates to a new URL (inbox <-> sent <-> drafts, etc.)
// NOT on every DOM mutation — Gmail's DOM changes constantly and would re-inject the panel
const observer = new MutationObserver(() => {
  if (location.href !== currentUrl) {
    currentUrl = location.href;
    const inbox = document.querySelector('div[role="main"]');
    if (inbox && !panelInjected) {
      if (panelMinimized) {
        minimizePanel();
      } else {
        injectPanel();
        renderPanel();
      }
      reportState();
    }
    if (!inbox && panelInjected) {
      removePanel();
    }
  }
});

observer.observe(document.documentElement, { childList: true, subtree: true });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_PAGE_STATE') {
    sendResponse(reportState());
  }
});

console.log('[Email Clean] content.js loaded on Gmail');
