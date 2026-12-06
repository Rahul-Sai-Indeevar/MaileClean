# Email Clean

Browser extension (Manifest V3) that organises and personalises your email.

## What it does
- Automatically detects and classifies emails (you confirm before anything is applied)
- Suggests emails to move to trash based on your mail activity
- Reminds you on day 29 to check trash before items are permanently deleted at day 30

## Phase 1 — what's included now
- `manifest.json` — extension manifest (permissions: storage, tabs, alarms, mail.google.com)
- `background.js` — service worker, message handling, storage, alarm scaffolding
- `content.js` — content script injected into Gmail; detects inbox and reports page state
- `popup.html` / `popup.js` — quick status popup (open Gmail, open options)
- `options.html` / `options.js` — settings (AI toggle, deletion sensitivity, reminder toggle, categories list)
- `icons/` — placeholder folder for extension icons (add your own PNGs)

## Setup (load unpacked)

1. Make sure you're in this folder: `email_clean`
2. (Optional but recommended) Initialise a git repo:
   ```
   git init
   git add .
   git commit -m "Phase 1: extension scaffold"
   ```
3. Open Chrome and go to `chrome://extensions`
4. Enable **Developer mode** (toggle in the top-right)
5. Click **Load unpacked** and select this `email_clean` folder
6. Open Gmail (`mail.google.com`) — the content script should log to the console
7. Click the extension icon to open the popup and check status

## Next phases
- Phase 2: Rule-based email classifier + user confirmation UI
- Phase 3: Optional local AI fallback with Qwen2.5-0.5B via Ollama
- Phase 4: Deletion suggestions + day-29 trash reminder with `chrome.alarms`
- Phase 5: UI polish, privacy audit, packaging

## Privacy
All processing runs locally by default. No email content is sent anywhere unless you explicitly enable an AI provider. The local Qwen model (if enabled) runs on your machine via Ollama.
