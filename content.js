/**
 * Email Clean — Content Script (Phase 2 + 3 + 4)
 * Runs in the context of mail.google.com (isolated world).
 *
 * - Rules (Phase 2) + Ollama AI (Phase 3) classification
 * - Cleanup tab: age/category/activity-based deletion suggestions → move to Trash (Phase 4)
 * - Day-29 reminder bookkeeping (handled in background)
 *
 * Gmail renders its list lazily (virtualized). We accumulate emails as they render
 * so the panel fills up as you scroll, and we re-scan when the list changes.
 */

const HOST = 'mail.google.com';
const DAY = 24 * 60 * 60 * 1000;

// Firefox exposes Promise-based APIs under `browser`; Chromium uses `chrome`.
const ecApi = globalThis.browser || globalThis.chrome;

const STORAGE_KEYS = {
  CONFIRMED: 'email_clean_confirmed',
  TRASH: 'email_clean_trash',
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
let activeTab = 'classify';
let confirmed = {};
let trash = {};
let settings = { useLocalAI: false, deletionSensitivity: 'medium', reminderEnabled: true, aiModel: 'qwen2.5:0.5b' };
let currentUrl = location.href;

let rowMap = new Map();          // id -> Gmail row element (current DOM)
let collectedEmails = new Map(); // id -> email (accumulated across scrolls/rerenders)
let recentOpened = new Set();
let selectedForDelete = new Set();
let cleanupTestMode = false;
let currentCleanupCandidates = [];
let lastCollectedSize = -1;
let lastScanCount = -1;
let refreshTimer = null;
let aiCooldownUntil = 0;
let aiConsentMissing = false;
const aiLogged = new Set();
const aiMemo = new Map();      // id -> resolved suggestion/null (session cache)
const aiInflight = new Map();  // id -> promise (avoid duplicate requests)

// --- Helpers ---

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function stableId(sender, subject, date, snippet) {
  const raw = (sender || '') + '||' + (subject || '') + '||' + (date || 0) + '||' + (snippet || '').slice(0, 40);
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  }
  return 'ec_' + Math.abs(hash).toString(36);
}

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

function avatarHue(str) {
  let h = 0;
  const s = str || '';
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

function showToast(message, kind = '') {
  let el = document.getElementById('ec-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ec-toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = kind;
  el.style.display = 'block';
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.style.display = 'none'; }, 3500);
}

// --- Email extraction (accumulating) ---

const ROW_SELECTORS = [
  'tr.zA, tr.zE',
  'div[role="main"] tr',
  'div[role="main"] [role="row"]',
  'table.F tr',
  '[role="grid"] [role="row"]',
  'div.zA', 'div.yK',
];

function extractEmails() {
  const current = [];
  const seen = new Set();
  rowMap = new Map();

  const debugCounts = {};
  let rows = [];
  let usedSelector = null;

  for (const sel of ROW_SELECTORS) {
    let nodes = [];
    try { nodes = document.querySelectorAll(sel); } catch (e) { nodes = []; }
    debugCounts[sel] = nodes.length;
    if (nodes.length > 0 && rows.length === 0) {
      rows = nodes;
      usedSelector = sel;
    }
  }

  for (const row of rows) {
    const email = parseEmailRow(row);
    if (email && !seen.has(email.id)) {
      seen.add(email.id);
      current.push(email);
      rowMap.set(email.id, row);
      collectedEmails.set(email.id, email);
      try { row.dataset.ecId = email.id; } catch (e) { /* ignore */ }
    }
  }

  // Only log when the scan result changes, to avoid console flooding
  if (current.length !== lastScanCount) {
    console.log(
      `[Email Clean] Scan: ${current.length} rows via "${usedSelector || 'none'}" | known total ${collectedEmails.size}`,
      debugCounts
    );
    lastScanCount = current.length;
  }
  return current;
}

function parseEmailRow(row) {
  try {
    // --- Sender ---
    let senderName = '';
    let senderEmail = '';
    const senderEl = row.querySelector('span[email]');
    if (senderEl) {
      senderEmail = (senderEl.getAttribute('email') || '').trim();
      senderName = (senderEl.getAttribute('name') || '').trim() || senderEl.textContent.trim();
    }
    if (!senderName && !senderEmail) {
      const fallback = row.querySelector('.zF, .yW, .zW');
      if (fallback) senderName = fallback.textContent.trim();
    }
    const sender = senderName || senderEmail || 'Unknown';

    // --- Subject ---
    let subject = '';
    const subjectEl = row.querySelector('.bog');
    if (subjectEl) {
      subject = subjectEl.textContent.trim();
    } else {
      // Fallback: subject cell (.y6) but strip any leading sender text
      const subjCell = row.querySelector('.y6');
      if (subjCell) subject = subjCell.textContent.trim();
    }

    // --- Snippet ---
    let snippet = '';
    const snippetEl = row.querySelector('.y2');
    if (snippetEl) snippet = snippetEl.textContent.trim();

    // --- Date (from the title attribute, e.g. "Sat, Dec 6, 2025, 11:00 AM") ---
    let date = null;
    const dateEl = row.querySelector('.xW span[title], .xW[title], span[title]');
    if (dateEl) {
      const titleRaw = dateEl.getAttribute('title') || dateEl.textContent || '';
      const cleaned = titleRaw.replace(/\bat\b/gi, ' ').replace(/\s+/g, ' ').trim();
      const parsed = Date.parse(cleaned);
      if (!isNaN(parsed)) date = parsed;
    }

    // --- Read/unread: Gmail marks unread rows with class "zE" ---
    const unread = row.classList.contains('zE');

    const id = stableId(sender, subject, date, snippet);

    return { id, sender, senderEmail, subject, snippet, date, unread };
  } catch (e) {
    return null;
  }
}

// --- Classification ---

const CATEGORY_MAP = {
  receipts: 'Receipts & Invoices',
  shipping: 'Shipping & Delivery',
  newsletters: 'Newsletters & Promotions',
  social: 'Social & Networking',
  updates: 'Account & Security Updates',
  personal: 'Personal & Academic',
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

// Bulk/marketing senders are never treated as personal mail.
const BULK_SENDER_RE = /(noreply|no-reply|donotreply|do-not-reply|notifications?|newsletter|marketing|offers?|promo|support|billing|mailer|bounce|digest)/i;

function looksPersonal(email) {
  const addr = (email.senderEmail || '').toLowerCase();
  const local = addr.includes('@') ? addr.split('@')[0] : '';
  const domain = addr.includes('@') ? addr.split('@')[1] : '';
  const text = `${email.subject || ''} ${email.snippet || ''}`.toLowerCase();

  if (BULK_SENDER_RE.test(addr) || BULK_SENDER_RE.test(email.sender || '')) return false;
  if (/(unsubscribe|view in browser|manage preferences|privacy policy|terms of service)/.test(text)) return false;

  // Academic / institutional domains are almost always a real person.
  if (/(\.edu|\.ac\.[a-z]{2}|\.edu\.[a-z]{2})$/.test(domain)) return true;

  // Academic or direct-conversation language.
  if (/(professor|faculty|assignment|project evaluation|evaluation|course project|thesis|dissertation|semester|exam\b|marks|grade|invigilat|viva)/.test(text)) return true;

  // firstname.lastname style address (common at universities and workplaces).
  if (/^[a-z]+\.[a-z]+$/.test(local)) return true;

  // Direct greeting from a personal mailbox.
  if (/(gmail|outlook|hotmail|yahoo|icloud|proton)\.(com|me)$/.test(domain) && /(dear|hi|hello)\b/.test(text)) return true;

  return false;
}

function personalSuggestion() {
  return {
    categoryId: 'personal',
    categoryName: CATEGORY_MAP.personal,
    confidence: 0.75,
    ruleId: 'personal',
    fromAI: false,
  };
}

async function classifyWithAI(email) {
  if (!settings.useLocalAI) return null;
  if (aiMemo.has(email.id)) return aiMemo.get(email.id);
  if (aiInflight.has(email.id)) return aiInflight.get(email.id);
  if (Date.now() < aiCooldownUntil) return null;

  const promise = (async () => {
    try {
      const res = await ecApi.runtime.sendMessage({ type: 'CLASSIFY_WITH_AI', payload: email });
      const status = res && res.status;

      if (res && res.suggestion) {
        if (!aiLogged.has(email.id + ':ok')) {
          console.log('[Email Clean] AI →', email.sender, '=>', res.suggestion.categoryName);
          aiLogged.add(email.id + ':ok');
        }
        aiMemo.set(email.id, res.suggestion);
        return res.suggestion;
      }

      if (status === 'consent') {
        // Firefox: email content may only be sent after the user accepts the
        // optional data-collection permission in the options page.
        aiConsentMissing = true;
        updateAIStatus();
        return null;
      }

      if (status === 'cached-null' || status === 'other') {
        if (status === 'other' && !aiLogged.has(email.id + ':other')) {
          console.log('[Email Clean] AI said Other →', email.sender, '| raw:', (res.raw || '').slice(0, 80));
          aiLogged.add(email.id + ':other');
        }
        aiMemo.set(email.id, null);
        return null;
      }

      if (status === 'error' || status === 'http') {
        // Ollama unreachable / erroring — back off for 60s to avoid flooding
        aiCooldownUntil = Date.now() + 60000;
        updateAIStatus();
        if (!aiLogged.has('err')) {
          console.log('[Email Clean] AI unreachable:', res.message || status, '— cooling down 60s');
          aiLogged.add('err');
        }
        return null;
      }

      return null;
    } catch (e) {
      console.log('[Email Clean] AI message error:', e.message);
      return null;
    }
  })();

  aiInflight.set(email.id, promise);
  try {
    return await promise;
  } finally {
    aiInflight.delete(email.id);
  }
}

async function classifyEmail(email) {
  if (looksPersonal(email)) return personalSuggestion();
  const ruleResult = classifyRules(email);
  if (ruleResult) return ruleResult;
  return await classifyWithAI(email);
}

// --- Deletion candidates (Phase 4) ---

const AGE_THRESHOLDS = {
  low: { promo: 90, stale: 120 },
  medium: { promo: 60, stale: 60 },
  high: { promo: 30, stale: 30 },
};

function computeCandidates(emails) {
  const base = AGE_THRESHOLDS[settings.deletionSensitivity] || AGE_THRESHOLDS.medium;
  const t = cleanupTestMode ? { promo: 0, stale: 7 } : base;
  const candidates = [];

  for (const email of emails) {
    const conf = confirmed[email.id];
    if (conf && conf.rejected) continue;
    if (recentOpened.has(email.id)) continue;
    if (!email.date) continue;
    if (looksPersonal(email)) continue;

    const ageDays = (Date.now() - email.date) / DAY;
    const rule = classifyRules(email);
    const aiSug = aiMemo.get(email.id) || null;
    const cat = (conf && conf.categoryId) || (rule && rule.categoryId) || (aiSug && aiSug.categoryId) || null;
    const catName = (conf && conf.categoryName) || (rule && rule.categoryName) || (aiSug && aiSug.categoryName) || 'Mail';

    // Never suggest personal/academic mail for deletion.
    if (cat === 'personal') continue;

    let eligible = false;
    let reason = '';

    if ((cat === 'newsletters' || cat === 'social') && ageDays >= t.promo) {
      eligible = true;
      reason = `${catName} · ${Math.round(ageDays)}d old`;
    } else if (email.unread && ageDays >= t.stale) {
      eligible = true;
      reason = `Unread · ${Math.round(ageDays)}d old`;
    }

    if (eligible) candidates.push({ email, reason });
  }

  candidates.sort((a, b) => (a.email.date || 0) - (b.email.date || 0));
  return candidates;
}

// --- Panel HTML ---

function buildPanelHTML() {
  return `
    <div class="ec-header">
      <div class="ec-title-wrap">
        <div class="ec-title">Email Clean</div>
        <div id="ec-count" class="ec-sub">0 emails to classify</div>
        <div id="ec-ai-status" class="ec-ai">AI off</div>
      </div>
      <div class="ec-icon-row">
        <button id="ec-settings" class="ec-icon" title="Options">⚙</button>
        <button id="ec-refresh" class="ec-icon" title="Re-scan emails">↻</button>
        <button id="ec-minimize" class="ec-icon" title="Minimize">—</button>
        <button id="ec-close" class="ec-icon" title="Close">×</button>
      </div>
    </div>
    <div class="ec-tabs">
      <button id="ec-tab-classify" class="ec-tab active">Classify</button>
      <button id="ec-tab-cleanup" class="ec-tab">Cleanup</button>
    </div>
    <div id="ec-body" class="ec-body">
      <div id="ec-view-classify" class="ec-view">
        <div class="ec-hint">
          Review and confirm suggested categories. Scroll your inbox to load more emails; the panel adds them as they appear.
        </div>
        <div id="ec-list" class="ec-list"></div>
        <div id="ec-actions" class="ec-actions" style="display: none;">
          <button id="ec-reject-all" class="ec-secondary">Reject All</button>
          <button id="ec-confirm-all" class="ec-primary">Confirm All</button>
        </div>
      </div>
      <div id="ec-view-cleanup" class="ec-view" style="display: none;">
        <div class="ec-hint">
          Suggested emails to move to Trash (category, age & your activity). Trash is emptied after 30 days — you'll be reminded on day 29.
        </div>
        <label class="ec-check">
          <input type="checkbox" id="ec-cleanup-test" />
          Include recent emails (testing)
        </label>
        <div class="ec-cleanup-toolbar">
          <label class="ec-check">
            <input type="checkbox" id="ec-cleanup-selectall" />
            Select all
          </label>
          <span id="ec-cleanup-selected" class="ec-selected"></span>
        </div>
        <div id="ec-cleanup-list" class="ec-list"></div>
        <div id="ec-cleanup-actions" class="ec-actions">
          <button id="ec-trashed-btn" class="ec-danger">Move Selected to Trash</button>
        </div>
      </div>
      <div class="ec-footer">
        Categories applied only after you confirm. Verify selections before moving to Trash.
      </div>
    </div>
  `;
}

function panelStyles() {
  return `
    #email-clean-panel {
      --ec-bg: #ffffff;
      --ec-border: #dadce0;
      --ec-shadow: 0 8px 32px rgba(0,0,0,0.25);
      color-scheme: light dark;
    }
    @media (prefers-color-scheme: dark) {
      #email-clean-panel {
        --ec-bg: #202124;
        --ec-border: #3c4043;
        --ec-shadow: 0 8px 32px rgba(0,0,0,0.6);
      }
    }
    #email-clean-panel button { font-family: inherit; }
    #email-clean-panel .ec-header {
      padding: 14px 16px; border-bottom: 1px solid #e0e0e0;
      display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;
    }
    #email-clean-panel .ec-title { font-size: 16px; font-weight: 700; letter-spacing: -0.2px; }
    #email-clean-panel .ec-sub { font-size: 12.5px; color: #5f6368; margin-top: 2px; }
    #email-clean-panel .ec-ai { font-size: 11px; color: #9aa0a6; margin-top: 4px; }
    #email-clean-panel .ec-ai.state-off { color: #9aa0a6; }
    #email-clean-panel .ec-ai.state-error { color: #d93025; }
    #email-clean-panel .ec-ai.state-on { color: #1e8e3e; }
    #email-clean-panel .ec-icon-row { display: flex; gap: 2px; align-items: center; }
    #email-clean-panel .ec-icon {
      background: none; border: none; font-size: 17px; line-height: 1;
      cursor: pointer; color: #5f6368; padding: 4px 6px; border-radius: 6px;
    }
    #email-clean-panel .ec-icon:hover { background: #f1f3f4; color: #202124; }
    #email-clean-panel .ec-tabs {
      display: flex; gap: 4px; padding: 6px 16px 0; border-bottom: 1px solid #e0e0e0;
    }
    #email-clean-panel .ec-tab {
      padding: 8px 8px; border: none; border-bottom: 2px solid transparent;
      background: none; color: #5f6368; font-size: 13px; font-weight: 600;
      cursor: pointer; font-family: inherit; border-radius: 0;
    }
    #email-clean-panel .ec-tab.active { color: #1a73e8; border-bottom-color: #1a73e8; }
    #email-clean-panel .ec-body {
      flex: 1; min-height: 0; display: flex; flex-direction: column;
      padding: 12px 16px; overflow: hidden;
    }
    #email-clean-panel .ec-view { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    #email-clean-panel .ec-hint { font-size: 12.5px; color: #5f6368; margin-bottom: 8px; }
    #email-clean-panel .ec-list {
      flex: 1; min-height: 100px; overflow-y: auto; padding: 0 2px 10px;
    }
    #email-clean-panel .ec-actions {
      display: flex; gap: 8px; justify-content: flex-end;
      padding-top: 10px; border-top: 1px solid #e0e0e0; flex-shrink: 0;
    }
    #email-clean-panel .ec-check {
      display: flex; align-items: center; gap: 6px; font-size: 12px;
      color: #3c4043; margin-bottom: 8px; cursor: pointer;
    }
    #email-clean-panel .ec-check input[type="checkbox"] { width: 14px; height: 14px; margin: 0; cursor: pointer; }
    #email-clean-panel .ec-cleanup-toolbar {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; margin-bottom: 8px;
    }
    #email-clean-panel .ec-cleanup-toolbar .ec-check { margin-bottom: 0; }
    #email-clean-panel .ec-selected { font-size: 12px; color: #5f6368; }
    #email-clean-panel .ec-footer {
      padding-top: 10px; border-top: 1px solid #e0e0e0;
      font-size: 11.5px; color: #5f6368; flex-shrink: 0;
    }
    #email-clean-panel button {
      padding: 6px 12px; border: 1px solid #dadce0; border-radius: 6px;
      background: #fff; color: #202124; font-size: 12px; cursor: pointer; min-width: 70px;
    }
    #email-clean-panel button:hover { background: #f8f9fa; border-color: #ccc; }
    #email-clean-panel button.ec-primary,
    #email-clean-panel #ec-confirm-all { background: #1a73e8; color: #fff; border-color: #1a73e8; }
    #email-clean-panel button.ec-primary:hover,
    #email-clean-panel #ec-confirm-all:hover { background: #1557b0; }
    #email-clean-panel button.ec-secondary { background: #fff; color: #202124; }
    #email-clean-panel button.ec-danger { background: #fff; color: #d93025; border-color: #f1b0ac; }
    #email-clean-panel button.ec-danger:hover { background: #fce8e6; }
    #email-clean-panel button.ec-danger:disabled { background: #f1f3f4; color: #9aa0a6; border-color: #dadce0; cursor: not-allowed; }

    #email-clean-panel .email-card {
      border: 1px solid #e0e0e0; border-radius: 10px; padding: 10px 12px;
      margin-bottom: 8px; background: #fff; display: flex; gap: 10px; align-items: flex-start;
      transition: box-shadow .15s ease, border-color .15s ease;
    }
    #email-clean-panel .email-card:hover { border-color: #c6d4f5; box-shadow: 0 2px 8px rgba(26,115,232,.08); }
    #email-clean-panel .avatar {
      width: 34px; height: 34px; border-radius: 50%; flex-shrink: 0; user-select: none;
      display: flex; align-items: center; justify-content: center;
      font-size: 14px; font-weight: 700;
      background: hsl(var(--h, 210), 60%, 92%);
      color: hsl(var(--h, 210), 45%, 35%);
    }
    #email-clean-panel .email-main { flex: 1; min-width: 0; }
    #email-clean-panel .email-top { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
    #email-clean-panel .sender {
      font-weight: 600; font-size: 13.5px; color: #202124;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #email-clean-panel .date { font-size: 11px; color: #9aa0a6; white-space: nowrap; flex-shrink: 0; }
    #email-clean-panel .addr {
      font-size: 11px; color: #80868b; margin-top: 1px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #email-clean-panel .subject {
      font-size: 13px; color: #3c4043; margin: 4px 0 2px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #email-clean-panel .snippet {
      font-size: 12px; color: #5f6368; line-height: 1.35;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    }
    #email-clean-panel .email-bottom {
      display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px;
    }
    #email-clean-panel .email-meta { flex: 1; min-width: 0; }
    #email-clean-panel .email-actions { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; flex-shrink: 0; }
    #email-clean-panel .category-badge {
      display: inline-block; padding: 3px 9px; border-radius: 12px;
      font-size: 11px; font-weight: 600; white-space: nowrap;
    }
    #email-clean-panel .category-badge.rule { background: #e8f0fe; color: #1a73e8; }
    #email-clean-panel .category-badge.ai { background: #e1f3e1; color: #1e8e3e; }
    #email-clean-panel .category-badge.personal { background: #fef7e0; color: #b06000; }
    #email-clean-panel .category-badge.nomatch { background: #ececec; color: #5f6368; }
    #email-clean-panel .category-badge.reason { background: #fce8e6; color: #c5221f; }
    #email-clean-panel .ai-tag { font-size: 9.5px; color: #1e8e3e; font-weight: 700; margin-left: 4px; }
    #email-clean-panel .btn-group { display: flex; gap: 6px; flex-shrink: 0; }
    #email-clean-panel .email-bottom button {
      padding: 5px 10px; border: 1px solid #dadce0; border-radius: 6px;
      background: #fff; color: #202124; font-size: 12px; cursor: pointer; min-width: 62px;
    }
    #email-clean-panel .email-bottom button:hover { background: #f8f9fa; }
    #email-clean-panel .email-bottom button.confirm { background: #1a73e8; color: #fff; border-color: #1a73e8; }
    #email-clean-panel .email-bottom button.confirm:hover { background: #1557b0; }
    #email-clean-panel .email-bottom button.reject { color: #d93025; }
    #email-clean-panel .email-bottom button.reject:hover { background: #fce8e6; }
    #email-clean-panel .email-bottom button:disabled { background: #f1f3f4; color: #9aa0a6; border-color: #dadce0; cursor: not-allowed; }
    #email-clean-panel .empty { text-align: center; color: #5f6368; padding: 24px 12px; font-size: 13px; line-height: 1.5; }
    #email-clean-panel input[type="checkbox"] { width: 15px; height: 15px; cursor: pointer; flex-shrink: 0; margin-top: 3px; }

    #ec-toast {
      position: fixed; right: 26px; bottom: 26px; z-index: 2147483647;
      padding: 10px 14px; border-radius: 8px; max-width: 340px;
      font: 13px system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      color: #fff; background: #323232; box-shadow: 0 4px 16px rgba(0,0,0,.25);
      display: none;
    }
    #ec-toast.success { background: #1e8e3e; }
    #ec-toast.error { background: #c5221f; }

    #email-clean-panel .ec-list { scrollbar-width: thin; }
    #email-clean-panel .ec-list::-webkit-scrollbar { width: 8px; }
    #email-clean-panel .ec-list::-webkit-scrollbar-thumb { background: #c1c1c1; border-radius: 4px; }

    @media (prefers-color-scheme: dark) {
      #email-clean-panel { background: var(--ec-bg); color: #e8eaed; }
      #email-clean-panel .ec-header,
      #email-clean-panel .ec-tabs,
      #email-clean-panel .ec-actions,
      #email-clean-panel .ec-footer { border-color: #3c4043; }
      #email-clean-panel .ec-title { color: #e8eaed; }
      #email-clean-panel .ec-sub,
      #email-clean-panel .ec-hint,
      #email-clean-panel .ec-selected,
      #email-clean-panel .ec-footer,
      #email-clean-panel .ec-ai { color: #bdc1c6; }
      #email-clean-panel .ec-ai.state-off { color: #9aa0a6; }
      #email-clean-panel .ec-ai.state-error { color: #f28b82; }
      #email-clean-panel .ec-ai.state-on { color: #81c995; }
      #email-clean-panel .ec-icon { color: #bdc1c6; }
      #email-clean-panel .ec-icon:hover { background: #3c4043; color: #e8eaed; }
      #email-clean-panel .ec-tab { color: #bdc1c6; }
      #email-clean-panel .ec-tab.active { color: #8ab4f8; border-bottom-color: #8ab4f8; }
      #email-clean-panel .ec-check { color: #dadce0; }
      #email-clean-panel button { background: #303134; color: #e8eaed; border-color: #5f6368; }
      #email-clean-panel button:hover { background: #3c4043; border-color: #5f6368; }
      #email-clean-panel button.ec-primary,
      #email-clean-panel #ec-confirm-all { background: #8ab4f8; color: #202124; border-color: #8ab4f8; }
      #email-clean-panel button.ec-primary:hover,
      #email-clean-panel #ec-confirm-all:hover { background: #aecbfa; }
      #email-clean-panel button.ec-secondary { background: #303134; color: #e8eaed; }
      #email-clean-panel button.ec-danger { background: #303134; color: #f28b82; border-color: #5c2b29; }
      #email-clean-panel button.ec-danger:hover { background: #3c4043; }
      #email-clean-panel button.ec-danger:disabled { background: #292a2d; color: #80868b; border-color: #3c4043; }
      #email-clean-panel .email-card { background: #292a2d; border-color: #3c4043; }
      #email-clean-panel .email-card:hover { border-color: #5f6368; box-shadow: 0 2px 10px rgba(0,0,0,.4); }
      #email-clean-panel .sender { color: #e8eaed; }
      #email-clean-panel .subject { color: #dadce0; }
      #email-clean-panel .addr,
      #email-clean-panel .date,
      #email-clean-panel .empty { color: #9aa0a6; }
      #email-clean-panel .snippet { color: #bdc1c6; }
      #email-clean-panel .avatar {
        background: hsl(var(--h, 210), 35%, 26%);
        color: hsl(var(--h, 210), 72%, 82%);
      }
      #email-clean-panel .category-badge.rule { background: #1f3a5f; color: #8ab4f8; }
      #email-clean-panel .category-badge.ai { background: #1e3a24; color: #81c995; }
      #email-clean-panel .category-badge.personal { background: #4a3a1a; color: #fdd663; }
      #email-clean-panel .category-badge.nomatch { background: #3c4043; color: #bdc1c6; }
      #email-clean-panel .category-badge.reason { background: #5c2b29; color: #f28b82; }
      #email-clean-panel .ai-tag { color: #81c995; }
      #email-clean-panel .email-bottom button { background: #303134; color: #e8eaed; border-color: #5f6368; }
      #email-clean-panel .email-bottom button:hover { background: #3c4043; }
      #email-clean-panel .email-bottom button.confirm { background: #8ab4f8; color: #202124; border-color: #8ab4f8; }
      #email-clean-panel .email-bottom button.confirm:hover { background: #aecbfa; }
      #email-clean-panel .email-bottom button.reject { color: #f28b82; }
      #email-clean-panel .email-bottom button.reject:hover { background: #3c4043; }
      #email-clean-panel .email-bottom button:disabled { background: #292a2d; color: #80868b; border-color: #3c4043; }
      #email-clean-panel input[type="checkbox"] { accent-color: #8ab4f8; }
      #email-clean-panel .ec-list::-webkit-scrollbar-thumb { background: #5f6368; }
      #ec-toast { background: #3c4043; }
      #ec-toast.success { background: #1e8e3e; }
      #ec-toast.error { background: #c5221f; }
    }
  `;
}

function injectPanel() {
  if (panelInjected) return;
  const existing = document.getElementById('email-clean-panel');
  if (existing) { panelInjected = true; existing.remove(); }

  const panel = document.createElement('div');
  panel.id = 'email-clean-panel';
  panel.style.cssText = `
    position: fixed; top: 80px; right: 20px; width: 460px; height: min(78vh, 680px);
    background: var(--ec-bg, #fff); border: 1px solid var(--ec-border, #dadce0); border-radius: 12px;
    box-shadow: var(--ec-shadow, 0 8px 32px rgba(0,0,0,0.25)); z-index: 2147483647;
    display: flex; flex-direction: column;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  `;
  panel.innerHTML = buildPanelHTML();
  document.body.appendChild(panel);
  panelInjected = true;

  const style = document.createElement('style');
  style.id = 'email-clean-style';
  style.textContent = panelStyles();
  document.head.appendChild(style);

  wirePanelEvents();
  showView('classify');
  console.log('[Email Clean] Classification panel injected');
}

function wirePanelEvents() {
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  on('ec-close', removePanel);
  on('ec-minimize', minimizePanel);
  on('ec-settings', () => ecApi.runtime.sendMessage({ type: 'OPEN_OPTIONS' }).catch(() => {}));
  on('ec-refresh', () => { extractEmails(); showView(activeTab); });
  on('ec-confirm-all', handleConfirmAll);
  on('ec-reject-all', handleRejectAll);
  on('ec-tab-classify', () => showView('classify'));
  on('ec-tab-cleanup', () => showView('cleanup'));
  on('ec-trashed-btn', moveSelectedToTrash);

  const testCb = document.getElementById('ec-cleanup-test');
  if (testCb) {
    testCb.addEventListener('change', () => {
      cleanupTestMode = testCb.checked;
      renderCleanup();
    });
  }

  const selectAll = document.getElementById('ec-cleanup-selectall');
  if (selectAll) {
    selectAll.addEventListener('change', () => {
      const boxes = [...document.querySelectorAll('#ec-cleanup-list input[type="checkbox"][data-id]')];
      for (const cb of boxes) {
        if (selectAll.checked) selectedForDelete.add(cb.dataset.id);
        else selectedForDelete.delete(cb.dataset.id);
        cb.checked = selectAll.checked;
      }
      updateCleanupSelectionUI();
    });
  }
}

function updateAIStatus() {
  const el = document.getElementById('ec-ai-status');
  if (!el) return;
  el.classList.remove('state-off', 'state-error', 'state-on');
  if (!settings.useLocalAI) {
    el.textContent = 'AI off (enable in Options)';
    el.classList.add('state-off');
  } else if (aiConsentMissing) {
    el.textContent = 'AI permission needed (Options)';
    el.classList.add('state-error');
  } else if (Date.now() < aiCooldownUntil) {
    el.textContent = 'AI unreachable — retrying soon';
    el.classList.add('state-error');
  } else {
    const model = (settings.aiModel || 'qwen2.5:0.5b').trim();
    el.textContent = `AI on · ${model}`;
    el.classList.add('state-on');
  }
}

async function showView(view) {
  activeTab = view;
  const classifyView = document.getElementById('ec-view-classify');
  const cleanupView = document.getElementById('ec-view-cleanup');
  const tabClassify = document.getElementById('ec-tab-classify');
  const tabCleanup = document.getElementById('ec-tab-cleanup');
  if (!classifyView || !cleanupView) return;

  // Pick up settings changed in Options without a full page reload.
  await loadSettings();

  classifyView.style.display = view === 'classify' ? 'flex' : 'none';
  cleanupView.style.display = view === 'cleanup' ? 'flex' : 'none';
  tabClassify.classList.toggle('active', view === 'classify');
  tabCleanup.classList.toggle('active', view === 'cleanup');
  updateAIStatus();

  if (view === 'cleanup') await renderCleanup();
  else renderPanel();
}

function minimizePanel() {
  const panel = document.getElementById('email-clean-panel');
  const body = document.getElementById('ec-body');
  if (!panel || !body) return;
  panelMinimized = true;
  body.style.display = 'none';

  panel.style.cssText = `
    position: fixed; top: 80px; right: 20px; width: 44px; height: 44px;
    background: #1a73e8; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.25);
    z-index: 2147483647; display: flex; align-items: center; justify-content: center;
    cursor: pointer; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; overflow: hidden;
  `;
  panel.innerHTML = `<div id="ec-restore" style="font-size: 16px; color: #fff; font-weight: 700;">EC</div>`;
  const rb = document.getElementById('ec-restore');
  if (rb) rb.addEventListener('click', (e) => { e.stopPropagation(); restorePanel(); });
  console.log('[Email Clean] Panel minimized');
}

function restorePanel() {
  const panel = document.getElementById('email-clean-panel');
  if (!panel) { panelInjected = false; panelMinimized = false; injectPanel(); return; }
  panelMinimized = false;
  panel.style.cssText = `
    position: fixed; top: 80px; right: 20px; width: 460px; height: min(78vh, 680px);
    background: var(--ec-bg, #fff); border: 1px solid var(--ec-border, #dadce0); border-radius: 12px;
    box-shadow: var(--ec-shadow, 0 8px 32px rgba(0,0,0,0.25)); z-index: 2147483647;
    display: flex; flex-direction: column;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  `;
  panel.innerHTML = buildPanelHTML();
  wirePanelEvents();
  showView(activeTab);
  console.log('[Email Clean] Panel restored');
}

function removePanel() {
  const panel = document.getElementById('email-clean-panel');
  if (panel) { panel.remove(); panelInjected = false; panelMinimized = false; }
  const style = document.getElementById('email-clean-style');
  if (style) style.remove();
}

// --- Storage helpers ---

async function loadConfirmed() { confirmed = (await ecApi.storage.local.get(STORAGE_KEYS.CONFIRMED))[STORAGE_KEYS.CONFIRMED] || {}; }
async function saveConfirmed() { await ecApi.storage.local.set({ [STORAGE_KEYS.CONFIRMED]: confirmed }); }
async function loadTrash() { trash = (await ecApi.storage.local.get(STORAGE_KEYS.TRASH))[STORAGE_KEYS.TRASH] || {}; }
async function saveTrash() { await ecApi.storage.local.set({ [STORAGE_KEYS.TRASH]: trash }); }
async function loadSettings() {
  const previousModel = settings.aiModel || 'qwen2.5:0.5b';
  const r = await ecApi.storage.local.get(STORAGE_KEYS.SETTINGS);
  settings = r[STORAGE_KEYS.SETTINGS] || settings;
  aiConsentMissing = false;
  const nextModel = settings.aiModel || 'qwen2.5:0.5b';
  if (nextModel !== previousModel) {
    // Drop this session's AI results so the new model is used.
    aiMemo.clear();
    aiLogged.clear();
  }
}
async function loadRecentOpened() {
  const r = await ecApi.storage.local.get('email_clean_activity');
  const activity = r['email_clean_activity'] || [];
  const cutoff = Date.now() - 7 * DAY;
  recentOpened = new Set();
  for (const a of activity) {
    if (a && a.action === 'open' && a.timestamp > cutoff) recentOpened.add(a.emailId);
  }
}

// --- Classify actions ---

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
  const emails = [...collectedEmails.values()].filter((e) => !confirmed[e.id]);
  for (const email of emails) {
    const suggestion = await classifyEmail(email);
    if (suggestion) await confirmEmail(email.id, suggestion);
  }
  renderPanel();
}

async function handleRejectAll() {
  await loadConfirmed();
  const emails = [...collectedEmails.values()].filter((e) => !confirmed[e.id]);
  for (const email of emails) await rejectEmail(email.id);
  renderPanel();
}

function renderPanel() {
  if (panelMinimized || activeTab !== 'classify') return;
  const list = document.getElementById('ec-list');
  const countEl = document.getElementById('ec-count');
  const actions = document.getElementById('ec-actions');
  if (!list) return;

  extractEmails(); // refresh + accumulate
  const emails = [...collectedEmails.values()];
  const pending = emails.filter((e) => !confirmed[e.id]);

  lastCollectedSize = collectedEmails.size;

  if (pending.length === 0) {
    list.innerHTML = '<div class="empty">No emails pending classification. Open your Inbox and scroll to load emails.</div>';
    countEl.textContent = 'All caught up';
    actions.style.display = 'none';
    return;
  }

  countEl.textContent = `${pending.length} email${pending.length !== 1 ? 's' : ''} to classify`;
  actions.style.display = 'flex';
  const confirmAll = document.getElementById('ec-confirm-all');
  const rejectAll = document.getElementById('ec-reject-all');
  if (confirmAll) confirmAll.textContent = `Confirm All (${pending.length})`;
  if (rejectAll) rejectAll.textContent = `Reject All (${pending.length})`;
  list.innerHTML = '';

  pending.forEach((email) => list.appendChild(makeEmailCard(email)));
}

function makeEmailCard(email) {
  const card = document.createElement('div');
  card.className = 'email-card';
  card.dataset.emailId = email.id;
  card._email = email;

  const personal = looksPersonal(email);
  const rule = personal ? personalSuggestion() : classifyRules(email);
  setCardContent(card, email, rule, !rule && settings.useLocalAI);

  if (!rule && settings.useLocalAI) {
    classifyWithAI(email).then((s) => {
      if (confirmed[email.id] || !card.isConnected) return;
      setCardContent(card, email, s, false);
    });
  }

  return card;
}

function setCardContent(card, email, suggestion, analyzing) {
  card._suggestion = suggestion || null;

  let badge;
  if (analyzing) {
    badge = `<span class="category-badge nomatch">Analyzing…</span>`;
  } else if (suggestion) {
    const badgeClass = suggestion.categoryId === 'personal' ? 'personal' : (suggestion.fromAI ? 'ai' : 'rule');
    const aiTag = suggestion.fromAI ? '<span class="ai-tag">AI</span>' : '';
    badge = `<span class="category-badge ${badgeClass}">${escapeHtml(suggestion.categoryName)}${aiTag}</span>`;
  } else {
    badge = `<span class="category-badge nomatch">No match</span>`;
  }

  const actions = analyzing
    ? `<button class="reject" disabled>…</button>`
    : suggestion
      ? `<button class="confirm" data-action="confirm">Confirm</button>
         <button class="reject" data-action="reject">Reject</button>`
      : `<button class="reject" data-action="reject">Dismiss</button>`;

  const initial = (email.sender || '?').trim().charAt(0).toUpperCase() || '?';
  const hue = avatarHue(email.sender || '');
  card.innerHTML = `
    <div class="avatar" style="--h: ${hue};">${escapeHtml(initial)}</div>
    <div class="email-main">
      <div class="email-top">
        <span class="sender">${escapeHtml(email.sender)}</span>
        <span class="date">${formatDate(email.date)}</span>
      </div>
      ${email.senderEmail ? `<div class="addr">${escapeHtml(email.senderEmail)}</div>` : ''}
      <div class="subject">${escapeHtml(email.subject)}</div>
      <div class="snippet">${escapeHtml(email.snippet)}</div>
      <div class="email-bottom">
        ${badge}
        <div class="btn-group">${actions}</div>
      </div>
    </div>
  `;

  // Delegate on the card itself so buttons keep working after innerHTML updates.
  if (!card._wired) {
    card.addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn || btn.disabled) return;
      const action = btn.dataset.action;
      if (action === 'confirm' && card._suggestion) {
        await confirmEmail(email.id, card._suggestion);
      } else if (action === 'reject') {
        await rejectEmail(email.id);
      }
    });
    card._wired = true;
  }
}

// --- Cleanup actions (Phase 4) ---

async function renderCleanup() {
  if (panelMinimized || activeTab !== 'cleanup') return;
  const list = document.getElementById('ec-cleanup-list');
  const countEl = document.getElementById('ec-count');
  if (!list) return;

  const testCb = document.getElementById('ec-cleanup-test');
  cleanupTestMode = !!(testCb && testCb.checked);

  await loadRecentOpened();
  const current = extractEmails();
  const t = cleanupTestMode
    ? { promo: 0, stale: 7 }
    : (AGE_THRESHOLDS[settings.deletionSensitivity] || AGE_THRESHOLDS.medium);
  const candidates = computeCandidates(current);
  currentCleanupCandidates = candidates;
  lastCollectedSize = collectedEmails.size;

  const candidateIds = new Set(candidates.map((c) => c.email.id));
  for (const id of [...selectedForDelete]) {
    if (!candidateIds.has(id)) selectedForDelete.delete(id);
  }

  countEl.textContent = candidates.length
    ? `${candidates.length} cleanup suggestion${candidates.length !== 1 ? 's' : ''}`
    : 'Nothing to clean up';

  if (candidates.length === 0) {
    list.innerHTML = `<div class="empty">
      No deletion suggestions on this page yet.<br><br>
      Newsletters / Social mail must be older than <b>${t.promo} days</b>
      (sensitivity: <b>${settings.deletionSensitivity}</b>).
      <br><br>
      Tip: tick <b>“Include recent emails (testing)”</b> above to preview the Trash flow,
      or scroll your inbox and press ↻ to scan more mail.
    </div>`;
    updateCleanupSelectionUI();
    return;
  }

  list.innerHTML = '';
  for (const { email, reason } of candidates) {
    const card = document.createElement('div');
    card.className = 'email-card';
    card.dataset.emailId = email.id;

    const checked = selectedForDelete.has(email.id) ? 'checked' : '';

    card.innerHTML = `
      <input type="checkbox" data-id="${email.id}" ${checked} />
      <div class="email-meta">
        <div class="sender">${escapeHtml(email.sender)}</div>
        <div class="subject">${escapeHtml(email.subject)}</div>
        <div class="date">${formatDate(email.date)}</div>
      </div>
      <div class="email-actions">
        <span class="category-badge reason">${escapeHtml(reason)}</span>
      </div>
    `;

    const cb = card.querySelector('input[type="checkbox"]');
    cb.addEventListener('change', () => {
      if (cb.checked) selectedForDelete.add(email.id);
      else selectedForDelete.delete(email.id);
      updateCleanupSelectionUI();
    });

    list.appendChild(card);
  }

  updateCleanupSelectionUI();
}

function updateCleanupSelectionUI() {
  const total = currentCleanupCandidates.length;
  const selected = currentCleanupCandidates.filter((c) => selectedForDelete.has(c.email.id)).length;

  const selectAll = document.getElementById('ec-cleanup-selectall');
  if (selectAll) {
    selectAll.disabled = total === 0;
    selectAll.checked = total > 0 && selected === total;
    selectAll.indeterminate = selected > 0 && selected < total;
  }

  const selCount = document.getElementById('ec-cleanup-selected');
  if (selCount) selCount.textContent = selected ? `${selected} selected` : '';

  const trashBtn = document.getElementById('ec-trashed-btn');
  if (trashBtn) {
    trashBtn.textContent = selected
      ? `Move ${selected} Selected to Trash`
      : 'Move Selected to Trash';
  }
}

function isVisible(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function findToolbarButton(label) {
  const candidates = [
    ...document.querySelectorAll(`div[role="toolbar"] [aria-label="${label}"]`),
    ...document.querySelectorAll(`div[role="toolbar"] [data-tooltip="${label}"]`),
    ...document.querySelectorAll(`[role="button"][aria-label="${label}"]`),
    ...document.querySelectorAll(`[data-tooltip="${label}"]`),
  ];
  // Prefer an enabled, visible button.
  for (const el of candidates) {
    if (isVisible(el) && el.getAttribute('aria-disabled') !== 'true') return el;
  }
  for (const el of candidates) {
    if (isVisible(el)) return el;
  }
  return null;
}

async function waitForToolbarButton(label, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const btn = findToolbarButton(label);
    if (btn) return btn;
    await sleep(150);
  }
  return null;
}

// Gmail's toolbar controls sometimes ignore a bare .click(), so send a full
// pointer/mouse sequence at the element's center.
function simulateRealClick(el) {
  if (!el) return;
  try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* ignore */ }
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
  const down = { ...opts, buttons: 1 };
  const up = { ...opts, buttons: 0 };
  try { el.dispatchEvent(new PointerEvent('pointerdown', down)); } catch (e) { /* ignore */ }
  el.dispatchEvent(new MouseEvent('mousedown', down));
  try { el.dispatchEvent(new PointerEvent('pointerup', up)); } catch (e) { /* ignore */ }
  el.dispatchEvent(new MouseEvent('mouseup', up));
  el.dispatchEvent(new MouseEvent('click', up));
}

// Fresh scan of what is actually rendered right now.
function renderedIds() {
  const current = extractEmails();
  return new Set(current.map((e) => e.id));
}

// Require two consecutive absent scans so a transient Gmail rerender
// doesn't look like a successful delete.
async function waitForRowsGone(ids, timeoutMs = 3000) {
  const start = Date.now();
  let absentStreak = 0;
  while (Date.now() - start < timeoutMs) {
    const present = renderedIds();
    const anyPresent = ids.some((id) => present.has(id));
    if (!anyPresent) {
      absentStreak++;
      if (absentStreak >= 2) return true;
    } else {
      absentStreak = 0;
    }
    await sleep(250);
  }
  return false;
}

async function moveSelectedToTrash() {
  const trashBtn = document.getElementById('ec-trashed-btn');
  if (trashBtn) { trashBtn.disabled = true; trashBtn.textContent = 'Moving to Trash…'; }

  try {
  const ids = [...selectedForDelete];
  if (ids.length === 0) { showToast('Select at least one email to move to Trash.', 'error'); return; }

  extractEmails(); // refresh rowMap

  let selectedCount = 0;
  for (const id of ids) {
    const row = rowMap.get(id);
    if (!row || !row.isConnected) continue;
    const cb = row.querySelector('div[role="checkbox"]');
    if (cb && cb.getAttribute('aria-checked') !== 'true') {
      cb.click();
      selectedCount++;
    }
  }

  if (selectedCount === 0) {
    showToast('Could not select the emails in Gmail. Try selecting them manually.', 'error');
    return;
  }

  const delBtn = await waitForToolbarButton('Delete');
  if (!delBtn) {
    showToast("Could not find Gmail's Delete button. Please delete manually.", 'error');
    return;
  }

  console.log(
    '[Email Clean] Clicking Delete:',
    delBtn.getAttribute('aria-label') || delBtn.getAttribute('data-tooltip'),
    delBtn.className
  );
  console.log('[Email Clean] Delete button HTML:', (delBtn.outerHTML || '').slice(0, 220));

  simulateRealClick(delBtn);
  let moved = await waitForRowsGone(ids, 3000);

  if (!moved) {
    console.log('[Email Clean] Delete click had no effect; retrying…');
    const btn2 = await waitForToolbarButton('Delete');
    if (btn2) simulateRealClick(btn2);
    moved = await waitForRowsGone(ids, 3000);
  }

  if (!moved) {
    // Last resort: Gmail's delete keyboard shortcut ("#"), if shortcuts are enabled.
    try {
      const ev = new KeyboardEvent('keydown', {
        key: '#', code: 'Digit3', shiftKey: true, bubbles: true, cancelable: true,
      });
      (document.activeElement || document.body).dispatchEvent(ev);
      document.dispatchEvent(ev);
    } catch (e) { /* ignore */ }
    moved = await waitForRowsGone(ids, 2500);
  }

  const present = renderedIds();
  const gone = ids.filter((id) => !present.has(id));

  if (gone.length === 0) {
    showToast('Gmail did not move the selected emails to Trash. Please select and delete them manually.', 'error');
    console.log('[Email Clean] Delete failed: rows are still present.');
    return;
  }

  if (gone.length < ids.length) {
    console.log(
      `[Email Clean] ${gone.length}/${ids.length} moved to Trash; ${ids.length - gone.length} still in the list.`
    );
  }

  const now = Date.now();
  for (const id of gone) {
    const email = collectedEmails.get(id);
    trash[id] = {
      subject: email ? email.subject : '',
      sender: email ? email.sender : '',
      trashedAt: now,
      reminded: false,
    };
  }
  await saveTrash();
  ecApi.runtime.sendMessage({ type: 'SAVE_TRASH', payload: trash }).catch(() => {});

  for (const id of gone) selectedForDelete.delete(id);
  console.log(`[Email Clean] Moved ${gone.length} email(s) to Trash. Reminder scheduled for day 29.`);
  showToast(`Moved ${gone.length} email${gone.length !== 1 ? 's' : ''} to Trash`, 'success');

  await sleep(300);
  renderCleanup();
  } finally {
    if (trashBtn) {
      trashBtn.disabled = false;
      const n = selectedForDelete.size;
      trashBtn.textContent = n ? `Move ${n} Selected to Trash` : 'Move Selected to Trash';
    }
  }
}

// --- Activity tracking ---

document.addEventListener('click', (e) => {
  const row = e.target.closest('tr.zA, tr.zE, div.zA, div.yK');
  if (row && row.dataset && row.dataset.ecId) {
    ecApi.runtime.sendMessage({
      type: 'LOG_ACTIVITY',
      payload: { emailId: row.dataset.ecId, action: 'open', timestamp: Date.now() },
    }).catch(() => {});
  }
}, true);

// --- Page state reporting ---

function reportState() {
  const emails = extractEmails();
  const state = {
    url: location.href,
    inboxDetected: !!document.querySelector('div[role="main"]'),
    visibleEmailRows: emails.length,
    timestamp: Date.now(),
  };
  ecApi.runtime.sendMessage({ type: 'PAGE_STATE', payload: state }).catch(() => {});
  return state;
}

// --- Auto re-scan (Gmail renders the list lazily / on scroll) ---

function scheduleRefresh() {
  if (!panelInjected || panelMinimized) return;
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (!panelInjected || panelMinimized) return;
    extractEmails();
    if (collectedEmails.size !== lastCollectedSize) {
      if (activeTab === 'cleanup') renderCleanup();
      else renderPanel();
    }
  }, 900);
}

// --- Main ---

async function init() {
  await loadConfirmed();
  await loadTrash();
  await loadSettings();
  currentUrl = location.href;
  reportState();

  const inbox = document.querySelector('div[role="main"]');
  if (inbox && !panelInjected) {
    injectPanel();
  }
}

init();

// Re-inject/re-render on navigation; auto-refresh on list mutations
const observer = new MutationObserver(() => {
  if (location.href !== currentUrl) {
    currentUrl = location.href;
    collectedEmails.clear();
    lastCollectedSize = -1;
    const inbox = document.querySelector('div[role="main"]');
    if (inbox && !panelInjected) {
      if (panelMinimized) minimizePanel();
      else injectPanel();
    }
    if (!inbox && panelInjected) removePanel();
    if (panelInjected && !panelMinimized) showView(activeTab);
    reportState();
    return;
  }
  scheduleRefresh();
});

observer.observe(document.documentElement, { childList: true, subtree: true });

ecApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_PAGE_STATE') sendResponse(reportState());
});

console.log('[Email Clean] content.js loaded on Gmail');
