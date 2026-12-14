/**
 * Email Clean — Options page
 * Loads/saves settings via browser storage.
 */

// Firefox exposes Promise-based APIs under `browser`; Chromium uses `chrome`.
const ecApi = globalThis.browser || globalThis.chrome;

const STORAGE_KEY = 'email_clean_settings';
const AI_DATA_TYPES = ['personalCommunications', 'websiteContent'];

function isFirefox() {
  return typeof ecApi.runtime.getBrowserInfo === 'function';
}

// Firefox requires explicit permission before email content can be sent to a
// process outside the extension, including a local Ollama instance.
async function ensureAIDataConsent() {
  if (!isFirefox()) return true;
  if (!ecApi.permissions || !ecApi.permissions.request) return false;
  try {
    // Request directly: Firefox needs a user gesture, and an already-granted
    // permission resolves immediately without showing a prompt.
    return await ecApi.permissions.request({ data_collection: AI_DATA_TYPES });
  } catch (e) {
    console.warn('[Email Clean] Could not request AI data permission:', e);
    return false;
  }
}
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
const firefoxAIHint = document.getElementById('firefoxAIHint');
if (firefoxAIHint && isFirefox()) firefoxAIHint.style.display = 'block';

// Load settings
ecApi.storage.local.get(STORAGE_KEY).then((result) => {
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
  return ecApi.storage.local.set({ [STORAGE_KEY]: settings }).then(async () => {
    if (model !== loadedModel) {
      // Results from the old model shouldn't be reused.
      await ecApi.storage.local.remove('email_clean_ai_cache_v7');
      loadedModel = model;
    }
    saved.style.display = 'block';
    setTimeout(() => { saved.style.display = 'none'; }, 1500);
  });
}

toggleAI.addEventListener('change', async () => {
  if (toggleAI.checked) {
    const allowed = await ensureAIDataConsent();
    if (!allowed) {
      toggleAI.checked = false;
      aiTestResult.className = 'hint error';
      aiTestResult.textContent = isFirefox()
        ? 'AI stays off — Firefox needs permission to send email snippets to your local Ollama.'
        : 'AI stays off — permission was not granted.';
      return;
    }
  }
  await save();
});

sensitivity.addEventListener('change', save);
toggleReminder.addEventListener('change', save);
aiModel.addEventListener('change', save);

btnTestAI.addEventListener('click', async () => {
  aiTestResult.className = 'hint';
  aiTestResult.textContent = 'Testing…';

  // Ask before any other await so Firefox still sees this as a user gesture.
  if (toggleAI.checked) {
    const allowed = await ensureAIDataConsent();
    if (!allowed) {
      aiTestResult.className = 'hint error';
      aiTestResult.textContent = 'Firefox needs permission to send email snippets to your local Ollama.';
      return;
    }
  }

  try {
    // Make sure a freshly typed model is saved before the background reads it.
    await save();
    const r = await ecApi.runtime.sendMessage({ type: 'PING_AI' });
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
  ecApi.storage.local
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
