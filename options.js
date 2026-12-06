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
