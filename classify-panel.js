/**
 * Email Clean — Classification Panel (Phase 2)
 *
 * Injected into Gmail to show suggested categories and ask the user
 * to confirm before applying them.
 */

const STORAGE_KEYS = {
  CONFIRMED: 'email_clean_confirmed',
  RULES: 'email_clean_rules',
};

let pendingEmails = []; // emails awaiting user confirmation
let confirmed = {};     // emailId => { categoryId, categoryName, ruleId, confirmedAt }

// --- DOM helpers ---

function $(sel, root = document) {
  return root.querySelector(sel);
}

function createEmailCard(email, suggestion) {
  const card = document.createElement('div');
  card.className = 'email-card';
  card.dataset.emailId = email.id;

  const confirmedEntry = confirmed[email.id];
  const isConfirmed = !!confirmedEntry;

  card.innerHTML = `
    <div class="email-meta">
      <div class="sender">${escapeHtml(email.sender)}</div>
      <div class="subject">${escapeHtml(email.subject)}</div>
      <div class="snippet">${escapeHtml(email.snippet)}</div>
      <div class="date">${formatDate(email.date)}</div>
    </div>
    <div class="email-actions">
      ${suggestion
        ? `<span class="category-badge">${escapeHtml(suggestion.categoryName)}</span>`
        : `<span class="category-badge" style="background:#ececec;color:#5f6368;">No match</span>`}
      <div class="btn-group">
        ${isConfirmed
          ? `<button class="confirm" disabled>Confirmed</button>`
          : suggestion
            ? `<button class="confirm" data-action="confirm">Confirm</button>
               <button class="reject" data-action="reject">Reject</button>`
            : `<button class="reject" disabled>No suggestion</button>`}
      </div>
    </div>
  `;

  const btnGroup = card.querySelector('.btn-group');
  btnGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'confirm') {
      confirmEmail(email.id, suggestion);
    } else if (action === 'reject') {
      rejectEmail(email.id);
    }
    render();
  });

  return card;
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

async function loadConfirmed() {
  const result = await chrome.storage.local.get(STORAGE_KEYS.CONFIRMED);
  confirmed = result[STORAGE_KEYS.CONFIRMED] || {};
}

async function saveConfirmed() {
  await chrome.storage.local.set({ [STORAGE_KEYS.CONFIRMED]: confirmed });
}

async function confirmEmail(emailId, suggestion) {
  confirmed[emailId] = {
    categoryId: suggestion.categoryId,
    categoryName: suggestion.categoryName,
    ruleId: suggestion.ruleId,
    confirmedAt: Date.now(),
  };
  await saveConfirmed();
  // Remove from pending
  pendingEmails = pendingEmails.filter((e) => e.id !== emailId);
  chrome.runtime.sendMessage({ type: 'EMAIL_CLASSIFIED', payload: { emailId, suggestion } }).catch(() => {});
}

async function rejectEmail(emailId) {
  // Mark as explicitly rejected (don't re-suggest this rule)
  if (!confirmed[emailId]) {
    confirmed[emailId] = { rejected: true, rejectedAt: Date.now() };
    await saveConfirmed();
  }
  pendingEmails = pendingEmails.filter((e) => e.id !== emailId);
}

function render() {
  const list = $('#emailList');
  const countEl = $('#count');
  const actions = $('#actions');

  if (!pendingEmails || pendingEmails.length === 0) {
    list.innerHTML = '<div class="empty">No emails pending classification.</div>';
    countEl.textContent = 'All caught up';
    actions.style.display = 'none';
    return;
  }

  countEl.textContent = `${pendingEmails.length} email${pendingEmails.length !== 1 ? 's' : ''} to classify`;
  actions.style.display = 'flex';
  list.innerHTML = '';

  pendingEmails.forEach((email) => {
    const suggestion = classifyEmail(email);
    list.appendChild(createEmailCard(email, suggestion));
  });
}

function classifyEmail(email) {
  // Simple inline rule match (mirrors rules.js for the panel; in Phase 3 we call background)
  const text = (email.subject + ' ' + email.sender + ' ' + email.snippet).toLowerCase();
  const rules = [
    { id: 'receipts', name: 'Receipts & Invoices', k: ['invoice','receipt','order confirmation','payment received','billing','tax invoice'] },
    { id: 'shipping', name: 'Shipping & Delivery', k: ['tracking','shipment','delivered','out for delivery','package','shipping confirmation'] },
    { id: 'newsletters', name: 'Newsletters & Promotions', k: ['unsubscribe','newsletter','sale','discount','promo','coupon'] },
    { id: 'social', name: 'Social & Networking', k: ['linkedin','twitter','facebook','instagram','connection request'] },
    { id: 'updates', name: 'Account & Security Updates', k: ['password reset','security alert','sign-in','account verification'] },
  ];
  for (const r of rules) {
    if (r.k.some((key) => text.includes(key))) {
      return { categoryId: r.id, categoryName: r.name, confidence: 0.8, ruleId: r.id };
    }
  }
  return null;
}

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
    if (emails.length > 0) break; // use the first selector that yields results
  }

  return emails;
}

function parseEmailRow(row) {
  try {
    // Gmail row structure varies; grab what we can defensively
    const id = row.getAttribute('id') || row.dataset.legacyMessageId || Math.random().toString(36).slice(2);

    // Sender: look for email address pattern or sender span
    let sender = '';
    const senderEl = row.querySelector('span[email], .zF, .yW, [aria-label*="@"]') || row;
    const textContent = senderEl.textContent || '';
    const emailMatch = textContent.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) sender = emailMatch[0];
    else {
      // fallback: first line of text that looks like a name
      const lines = textContent.split('\n').map((l) => l.trim()).filter(Boolean);
      sender = lines[0] || 'Unknown';
    }

    // Subject
    let subject = '';
    const subjectEl = row.querySelector('.y6, .bog, [role="cell"]:nth-child(3)') || row.querySelector('span');
    if (subjectEl) subject = subjectEl.textContent.trim();

    // Snippet
    let snippet = '';
    const snippetEl = row.querySelector('.y2, .xT') || row.querySelector('td:nth-last-child(2)');
    if (snippetEl) snippet = snippetEl.textContent.trim();

    // Date
    let date = null;
    const dateEl = row.querySelector('.yP, .Wq, [data-timestamp]');
    if (dateEl) {
      const ts = dateEl.getAttribute('data-timestamp');
      if (ts) date = parseInt(ts, 10);
    }

    // Read/unread
    const unread = !row.classList.contains('zA') && !row.querySelector('.wT') && row.querySelector('.wZ') === null;

    return { id, sender, subject, snippet, date, unread };
  } catch (e) {
    return null;
  }
}

// --- Main ---

async function init() {
  await loadConfirmed();

  // Only show panel if not already injected
  if ($('#email-clean-panel')) return;
  const overlay = $('#overlay');
  overlay.id = 'email-clean-panel';

  const emails = extractEmails();
  // Filter out already confirmed/rejected
  pendingEmails = emails.filter((e) => !confirmed[e.id]);

  render();

  $('#btnClose').addEventListener('click', () => {
    overlay.remove();
  });

  $('#btnConfirmAll').addEventListener('click', async () => {
    for (const email of [...pendingEmails]) {
      const suggestion = classifyEmail(email);
      if (suggestion) await confirmEmail(email.id, suggestion);
    }
    render();
  });

  $('#btnRejectAll').addEventListener('click', async () => {
    for (const email of [...pendingEmails]) {
      await rejectEmail(email.id);
    }
    render();
  });
}

// Re-scan when Gmail navigates (SPA)
const observer = new MutationObserver(() => {
  // Debounce-ish: only re-init if panel closed and inbox present
  if (!$('#email-clean-panel') && document.querySelector('div[role="main"]')) {
    init();
  }
});

observer.observe(document.documentElement, { childList: true, subtree: true });

// Auto-init on load
init();
