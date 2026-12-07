/**
 * Email Clean — Options page
 * Loads/saves settings via chrome.storage.local.
 */

const STORAGE_KEY = 'email_clean_settings';
const DEFAULT_SETTINGS = {
  useLocalAI: false,
  deletionSensitivity: 'medium',
  reminderEnabled: true,
  aiModel: 'qwen2.5:0.5b',
};
let loadedModel = DEFAULT_SETTINGS.aiModel;

const toggleAI = document.getElementById('toggleAI');
const sensitivity = document.getElementById('sensitivity');
const toggleReminder = document.getElementById('toggleReminder');
const aiModel = document.getElementById('aiModel');
const saved = document.getElementById('saved');
const btnTestAI = document.getElementById('btnTestAI');
const aiTestResult = document.getElementById('aiTestResult');

// Load settings
chrome.storage.local.get(STORAGE_KEY).then((result) => {
  const s = { ...DEFAULT_SETTINGS, ...(result[STORAGE_KEY] || {}) };
  toggleAI.checked = s.useLocalAI;
  sensitivity.value = s.deletionSensitivity;
  toggleReminder.checked = s.reminderEnabled;
  aiModel.value = s.aiModel || DEFAULT_SETTINGS.aiModel;
  loadedModel = aiModel.value;
});

// Save settings
function save() {
  const model = aiModel.value.trim() || DEFAULT_SETTINGS.aiModel;
  const settings = {
    useLocalAI: toggleAI.checked,
    deletionSensitivity: sensitivity.value,
    reminderEnabled: toggleReminder.checked,
    aiModel: model,
  };
  return chrome.storage.local.set({ [STORAGE_KEY]: settings }).then(async () => {
    if (model !== loadedModel) {
      // Results from the old model shouldn't be reused.
      await chrome.storage.local.remove('email_clean_ai_cache_v7');
      loadedModel = model;
    }
    saved.style.display = 'block';
    setTimeout(() => { saved.style.display = 'none'; }, 1500);
  });
}

toggleAI.addEventListener('change', save);
sensitivity.addEventListener('change', save);
toggleReminder.addEventListener('change', save);
aiModel.addEventListener('change', save);

btnTestAI.addEventListener('click', async () => {
  aiTestResult.className = 'hint';
  aiTestResult.textContent = 'Testing…';
  try {
    // Make sure a freshly typed model is saved before the background reads it.
    await save();
    const r = await chrome.runtime.sendMessage({ type: 'PING_AI' });
    if (r && r.ok) {
      aiTestResult.className = 'hint ok';
      aiTestResult.textContent = `Works — ${r.model || 'model'} replied: "${(r.raw || '').slice(0, 40)}"`;
    } else {
      aiTestResult.className = 'hint error';
      aiTestResult.textContent = `Failed: ${(r && r.error) || 'unknown error'}`;
    }
  } catch (e) {
    aiTestResult.className = 'hint error';
    aiTestResult.textContent = `Failed: ${e.message}`;
  }
});

const btnResetHistory = document.getElementById('btnResetHistory');
btnResetHistory.addEventListener('click', () => {
  if (!confirm('Clear all confirmed/rejected classifications and cached AI results? Trash records and reminders are kept.')) return;
  chrome.storage.local
    .remove(['email_clean_confirmed', 'email_clean_ai_cache_v6', 'email_clean_ai_cache_v7'])
    .then(() => {
      saved.textContent = 'Classification history cleared — reload Gmail to re-scan.';
      saved.style.display = 'block';
      setTimeout(() => {
        saved.textContent = 'Settings saved.';
        saved.style.display = 'none';
      }, 3000);
    });
});
