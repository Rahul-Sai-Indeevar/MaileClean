/**
 * Email Clean — Options page
 * Loads/saves settings via chrome.storage.local.
 */

const STORAGE_KEY = 'email_clean_settings';
const DEFAULT_SETTINGS = {
  useLocalAI: false,
  deletionSensitivity: 'medium',
  reminderEnabled: true,
};

const toggleAI = document.getElementById('toggleAI');
const sensitivity = document.getElementById('sensitivity');
const toggleReminder = document.getElementById('toggleReminder');
const btnAddCategory = document.getElementById('btnAddCategory');
const newCategory = document.getElementById('newCategory');
const saved = document.getElementById('saved');
const btnTestAI = document.getElementById('btnTestAI');
const aiTestResult = document.getElementById('aiTestResult');

// Load settings
chrome.storage.local.get(STORAGE_KEY).then((result) => {
  const s = result[STORAGE_KEY] || DEFAULT_SETTINGS;
  toggleAI.checked = s.useLocalAI;
  sensitivity.value = s.deletionSensitivity;
  toggleReminder.checked = s.reminderEnabled;
});

// Save settings
function save() {
  const settings = {
    useLocalAI: toggleAI.checked,
    deletionSensitivity: sensitivity.value,
    reminderEnabled: toggleReminder.checked,
  };
  chrome.storage.local.set({ [STORAGE_KEY]: settings }).then(() => {
    saved.style.display = 'block';
    setTimeout(() => { saved.style.display = 'none'; }, 1500);
  });
}

toggleAI.addEventListener('change', save);
sensitivity.addEventListener('change', save);
toggleReminder.addEventListener('change', save);

btnTestAI.addEventListener('click', () => {
  aiTestResult.style.color = '#5f6368';
  aiTestResult.textContent = 'Testing…';
  chrome.runtime.sendMessage({ type: 'PING_AI' }).then((r) => {
    if (r && r.ok) {
      aiTestResult.style.color = '#1e8e3e';
      aiTestResult.textContent = `Works — model replied: "${(r.raw || '').slice(0, 40)}"`;
    } else {
      aiTestResult.style.color = '#d93025';
      aiTestResult.textContent = `Failed: ${(r && r.error) || 'unknown error'}`;
    }
  }).catch((e) => {
    aiTestResult.style.color = '#d93025';
    aiTestResult.textContent = `Failed: ${e.message}`;
  });
});

btnAddCategory.addEventListener('click', () => {
  const name = newCategory.value.trim();
  if (!name) return;
  // Placeholder — categories storage wired up in Phase 2
  const li = document.createElement('li');
  li.textContent = name + '  (pending confirmation)';
  document.getElementById('categoryList').appendChild(li);
  newCategory.value = '';
  saved.style.display = 'block';
  setTimeout(() => { saved.style.display = 'none'; }, 1500);
});

const btnResetHistory = document.getElementById('btnResetHistory');
btnResetHistory.addEventListener('click', () => {
  if (!confirm('Clear all confirmed/rejected classifications and cached AI results? Trash records and reminders are kept.')) return;
  chrome.storage.local
    .remove(['email_clean_confirmed', 'email_clean_ai_cache_v6'])
    .then(() => {
      saved.textContent = 'Classification history cleared — reload Gmail to re-scan.';
      saved.style.display = 'block';
      setTimeout(() => {
        saved.textContent = 'Settings saved.';
        saved.style.display = 'none';
      }, 3000);
    });
});
