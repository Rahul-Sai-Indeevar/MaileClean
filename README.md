# Email Clean

Browser extension (Manifest V3) that organises and personalises your email.

## What it does
- Automatically detects and classifies emails (you confirm before anything is applied)
- Suggests emails to move to trash based on your mail activity
- Reminds you on day 29 to check trash before items are permanently deleted at day 30

## Phase status

| Phase | Feature | Status |
|-------|---------|--------|
| 1 | Extension scaffold (manifest, background, content, popup, options) | ✅ Complete |
| 2 | Rule-based email classifier + minimizeable confirmation panel | ✅ Complete |
| 3 | Local AI via Ollama (configurable model, default Qwen2.5-0.5B) | ✅ Complete |
| 4 | Deletion suggestions + day-29 trash reminder | ✅ Complete |
| 5 | System dark mode + configurable AI model | ✅ Complete |

## Browser support

| Browser | Status | Minimum version | Notes |
|---------|--------|-----------------|-------|
| Chrome | ✅ Supported | 121+ | MV3 service worker |
| Microsoft Edge | ✅ Supported | Current Chromium Edge | Same package as Chrome |
| Firefox | ✅ Supported | 140+ | MV3 background page + required Firefox data-consent flow; local AI also needs `OLLAMA_ORIGINS=moz-extension://*` |

Edge is Chromium-based, so it runs the same build as Chrome. Firefox uses a background
page instead of a service worker; `build.ps1` creates a Firefox-specific package and
the extension asks for Firefox's optional data permission when you turn on local AI.

## Setup (load unpacked)

1. Clone the repo (or download the ZIP and extract it)
2. Open PowerShell in the repo folder and build the browser-specific packages:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\build.ps1
   ```
3. Load the generated folder in your browser:
   - **Chrome:** `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/chrome-unpacked`
   - **Edge:** `edge://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/edge-unpacked`
   - **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `dist/firefox-unpacked/manifest.json`
4. Open Gmail (`mail.google.com`) — the content script should log to the console
5. Click the extension icon to open the popup and check status

Do not load the repo root directly in Chrome or Edge: `manifest.json` is the Chromium
manifest, while the Firefox manifest is generated into `dist/firefox-unpacked`. This
avoids the `'background.scripts' requires manifest version of 2 or lower` warning.

Temporary Firefox add-ons are removed when Firefox restarts; use the packaged ZIP for
permanent installation after AMO signing.

## Using the classifier

1. Open Gmail — the floating **Email Clean** panel appears on the right
2. Each email shows a suggested category badge:
   - **Blue** = rule-based match
   - **Green** = AI match (local model via Ollama)
   - **Amber** = Personal & Academic (detected from academic/domain/name signals; never suggested for deletion)
3. Click **Confirm** or **Reject** per email, or **Confirm All** / **Reject All**
4. Emails with no confident match show **No match** and can be dismissed with **Dismiss**
5. Click **—** to minimize the panel to a floating "EC" button; click it again to restore
6. Confirmed/rejected emails are saved and won't reappear
7. The panel and settings page follow your OS/browser **light or dark** color mode automatically

## Enabling local AI

The extension can use a local Ollama model for emails that rules can't classify. The model is configurable.

1. Install [Ollama](https://ollama.com) if you haven't already
2. Pull the default model (or a larger one for better accuracy):
   ```powershell
   ollama pull qwen2.5:0.5b
   # Optional, more accurate but slower:
   ollama pull qwen2.5:1.5b
   ```
3. Verify it's running: `ollama list`
4. Open the extension **Options** page, select/toggle **"Use local AI (via Ollama)"** ON
5. Set the **Model** field to a pulled model, e.g. `qwen2.5:0.5b` or `qwen2.5:1.5b`
6. Click **Test AI connection**; you should see `Works — <model> replied: "OK"`
7. Reload the extension at `chrome://extensions` or reload Gmail

AI results are cached locally per model, so switching models re-classifies uncertain emails without reusing old answers.

### Troubleshooting AI

- Use the **Test AI connection** button on the Options page. It reports either
  `Works — model replied: "OK"` or the exact failure reason.
- Verify Ollama responds outside the browser:
  ```powershell
  Invoke-RestMethod -Uri http://127.0.0.1:11434/api/tags
  ```
- The extension tries both `127.0.0.1` and `localhost` (Windows sometimes resolves
  `localhost` to IPv6 where Ollama isn't listening).
- The panel header shows **AI on / AI off / AI unreachable**, so you don't need the
  console to know its state.
- Ollama rejects requests from extension origins (`chrome-extension://` or
  `moz-extension://`) with **HTTP 403**. On Chrome and Edge, the extension installs a
  `declarativeNetRequest` rule that rewrites the `Origin` header on Ollama requests to
  `http://localhost`, which Ollama accepts. This happens automatically on install/startup.
- Firefox does not apply header-rewrite rules to extension-originated requests, so
  Firefox users must allow the extension at the Ollama level. Start Ollama with
  `OLLAMA_ORIGINS=moz-extension://*` and restart it:
  ```powershell
  setx OLLAMA_ORIGINS "moz-extension://*"
  ```
  Then **fully quit Ollama** (including the system-tray icon), reopen it, and try again.
  `setx` only affects processes started after the command. The **Test AI connection**
  button reports a Firefox-specific message if this setting is missing. The setting is
  only needed on Firefox; Chrome and Edge work without it.
- On Firefox, turning on local AI asks for Firefox's optional
  **personal communications / website content** data permission. That permission is
  required because subject lines and snippets are sent to the Ollama process running on
  your own computer. If you decline, AI stays off and the rest of the extension still
  works.

## Options page

Available settings:
- **Use local AI** — enable/disable the Ollama fallback (off by default)
- **Model** — any model pulled in Ollama (default `qwen2.5:0.5b`; try `qwen2.5:1.5b` for accuracy)
- **Test AI connection** — verifies the extension can reach Ollama and the selected model
- **Deletion suggestion sensitivity** — low / medium / high
- **Day-29 trash reminder** — enable/disable notification
- **Categories** — view default categories
- **Reset classification history** — clears confirmed/rejected choices and cached AI results so mail is re-reviewed (trash records are kept)

## Dark mode

The panel, popup, and options page use `prefers-color-scheme`, so they automatically follow your operating system / browser light or dark setting. No separate toggle is needed.

## Privacy

All processing runs locally by default. No email content is sent anywhere unless you explicitly enable the local AI via Ollama (which runs on your machine). See [PRIVACY.md](PRIVACY.md) for the full policy.

## File structure

```
email_clean/
├── manifest.json          # Chrome/Edge manifest (Manifest V3, service worker)
├── firefox-settings.json  # Firefox-only background/metadata merged by build.ps1
├── background.js          # Background script (service worker / Firefox event page)
├── content.js             # Content script — Gmail DOM extraction, classification panel
├── popup.html/js          # Quick status popup
├── options.html/js        # Settings page (AI toggle/model, sensitivity, reminder, categories)
├── icons/                 # PNG extension icons (16/48/128)
├── build.ps1              # Builds Chrome, Edge, and Firefox store packages
├── PRIVACY.md             # Privacy policy
├── STORE_LISTING.md       # Listing copy, permission justifications, publishing checklist
├── LICENSE                # MIT
├── README.md              # This file
└── goal.txt               # Original goal
```

## Deletion suggestions & trash reminder (Phase 4)

The panel has two tabs: **Classify** and **Cleanup**.

### Cleanup tab
1. Open Gmail and switch to the **Cleanup** tab in the Email Clean panel
2. The extension lists suggested emails to delete based on:
   - **Category** — Newsletters/Promotions and Social emails older than a threshold
   - **Age** — old unread emails
   - **Your activity** — emails you opened in the last 7 days are excluded
3. Tick the emails you want to remove and click **Move Selected to Trash**
4. The extension selects those rows in Gmail and clicks Gmail's Delete button (moving them to Trash)

### Sensitivity
The Options page **Deletion suggestion sensitivity** controls how aggressive suggestions are:
- **Low** — only very old newsletters/unread (90/120 days)
- **Medium** — 60 days
- **High** — 30 days

Candidates now use your confirmed categories and AI categories (not just rules). Because a
fresh inbox has nothing older than 30–90 days, the Cleanup tab can legitimately be empty.
Tick **“Include recent emails (testing)”** in the Cleanup tab to ignore the age threshold
and preview the Trash flow on recent mail.

### Day-29 trash reminder
- Every email moved to Trash via Email Clean is timestamped
- A daily `chrome.alarms` job checks for items approaching Gmail's 30-day permanent deletion
- On day 29 (1 day left), a Chrome **notification** appears: "N email(s) in Trash will be permanently deleted tomorrow"
- The reminder only fires once per item

> Note: Gmail empties Trash after 30 days. The reminder helps ensure you don't lose anything important.

## Publishing to browser stores

The extension is packaged and documented for public release:

1. Review the permission justifications and listing copy in [STORE_LISTING.md](STORE_LISTING.md).
2. Host [PRIVACY.md](PRIVACY.md) publicly (for example GitHub Pages) and use that URL in each store listing.
3. Build the upload packages:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\build.ps1
   ```
   This creates:
   - `dist/email-clean-chrome-v1.1.0.zip` — Chrome Web Store
   - `dist/email-clean-edge-v1.1.0.zip` — Microsoft Edge Add-ons (same package as Chrome)
   - `dist/email-clean-firefox-v1.1.0.zip` — Firefox Add-ons (AMO)
   - `dist/chrome-unpacked/`, `dist/edge-unpacked/`, and `dist/firefox-unpacked/` — local testing folders
4. Add screenshots (1280×800 or 640×400) of the Classify and Cleanup tabs. Use a demo account, not personal mail.
5. Complete each store's privacy/data-usage questionnaire. Email Clean does not send data to the developer. Optional AI requests go only to the user's local Ollama server. On Firefox, the optional AI data permission covers email snippets sent to that local process.
6. Submit for review.

Store accounts:
- **Chrome Web Store:** developer account and one-time registration fee.
- **Microsoft Edge Add-ons:** free Partner Center developer registration; upload the Chrome/Edge ZIP.
- **Firefox Add-ons (AMO):** free developer account; upload the Firefox ZIP. AMO signs the extension before permanent installation.

Those account steps, screenshots, and final submissions must be completed by the account owner.