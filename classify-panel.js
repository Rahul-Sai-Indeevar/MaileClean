/**
 * Email Clean — Classification Panel UI (Phase 2)
 *
 * Pure UI module. Injected HTML is rendered directly into Gmail's page.
 * All chrome.* API calls are handled by content.js; this module only
 * renders and reports user actions via callbacks.
 */

const STORAGE_KEYS = {
  CONFIRMED: 'email_clean_confirmed',
};

let panelElement = null;
let pendingEmails = [];
let confirmed = {};
let onConfirm = null;
let onReject = null;
let onClose = null;

// --- DOM helpers ---

function $(sel, root = document) {
  return root.querySelector(sel);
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

function createEmailCard(email, suggestion) {
  const card = document.createElement('div');
  card.className = 'email-card';
  card.dataset.emailId = email.id;

  const isConfirmed = !!confirmed[email.id];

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
    if (action === 'confirm' && onConfirm) {
      onConfirm(email.id, suggestion);
    } else if (action === 'reject' && onReject) {
      onReject(email.id);
    }
    render();
  });

  return card;
}

function render() {
  const list = $('#emailList');
  const countEl = $('#count');
  const actions = $('#actions');

  if (!panelElement) return;

  if (!pendingEmails || pendingEmails.length === 0) {
    list.innerHTML = '<div class="empty">No emails pending classification.</div>';
    countEl.textContent = 'All caught up';
    if (actions) actions.style.display = 'none';
    return;
  }

  countEl.textContent = `${pendingEmails.length} email${pendingEmails.length !== 1 ? 's' : ''} to classify`;
  if (actions) actions.style.display = 'flex';
  list.innerHTML = '';

  pendingEmails.forEach((email) => {
    const suggestion = classifyEmail(email);
    list.appendChild(createEmailCard(email, suggestion));
  });
}

function classifyEmail(email) {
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

// --- Public API ---

function init({ emails, confirmed: conf, onConfirmCb, onRejectCb, onCloseCb }) {
  pendingEmails = emails.filter((e) => !conf[e.id]);
  confirmed = conf || {};
  onConfirm = onConfirmCb;
  onReject = onRejectCb;
  onClose = onCloseCb;

  // Build panel HTML
  panelElement = document.createElement('div');
  panelElement.id = 'email-clean-panel';
  panelElement.style.cssText = `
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

  panelElement.innerHTML = `
    <div style="padding: 16px; border-bottom: 1px solid #dadce0; display: flex; justify-content: space-between; align-items: center;">
      <div>
        <div style="font-size: 16px; font-weight: 600;">Email Clean</div>
        <div id="count" style="font-size: 13px; color: #5f6368;">0 emails to classify</div>
      </div>
      <button id="btnClose" style="background: none; border: none; font-size: 20px; cursor: pointer; color: #5f6368; line-height: 1; padding: 0 4px;">×</button>
    </div>
    <div style="padding: 12px 16px; font-size: 13px; color: #5f6368;">
      Review and confirm suggested categories before they're applied.
    </div>
    <div id="emailList" style="padding: 0 16px 12px; overflow-y: auto; max-height: 400px;"></div>
    <div id="actions" style="display: none; padding: 12px 16px; border-top: 1px solid #dadce0; display: flex; gap: 8px; justify-content: flex-end;">
      <button id="btnConfirmAll">Confirm All</button>
      <button id="btnRejectAll">Reject All</button>
    </div>
    <div style="padding: 12px 16px; font-size: 12px; color: #5f6368; border-top: 1px solid #dadce0;">
      Categories are applied only after you confirm. AI classification coming in Phase 3.
    </div>
  `;

  document.body.appendChild(panelElement);

  // Wire up events
  $('#btnClose', panelElement).addEventListener('click', () => {
    destroy();
    if (onClose) onClose();
  });

  $('#btnConfirmAll', panelElement).addEventListener('click', async () => {
    for (const email of [...pendingEmails]) {
      const suggestion = classifyEmail(email);
      if (suggestion && onConfirm) onConfirm(email.id, suggestion);
    }
    render();
  });

  $('#btnRejectAll', panelElement).addEventListener('click', async () => {
    for (const email of [...pendingEmails]) {
      if (onReject) onReject(email.id);
    }
    render();
  });

  // Inject styles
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
      background: #e8f0fe;
      color: #1a73e8;
      margin-bottom: 6px;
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

  render();
}

function destroy() {
  if (panelElement && panelElement.parentNode) {
    panelElement.parentNode.removeChild(panelElement);
  }
  panelElement = null;
  // Remove style tag
  const style = document.querySelector('style');
  if (style && style.textContent && style.textContent.includes('email-clean-panel .email-card')) {
    style.remove();
  }
}

function updateEmails(emails) {
  pendingEmails = emails.filter((e) => !confirmed[e.id]);
  render();
}

function updateConfirmed(newConfirmed) {
  confirmed = newConfirmed;
  pendingEmails = pendingEmails.filter((e) => !confirmed[e.id]);
  render();
}

window.emailCleanPanel = { init, destroy, updateEmails, updateConfirmed };
