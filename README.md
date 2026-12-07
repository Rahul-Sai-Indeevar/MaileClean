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

## Setup (load unpacked)

1. Make sure you're in this folder: `email_clean`
2. Clone the repo (or download the ZIP and extract it)
3. Open Chrome and go to `chrome://extensions`
4. Enable **Developer mode** (toggle in the top-right)
5. Click **Load unpacked** and select this `email_clean` folder
6. Open Gmail (`mail.google.com`) — the content script should log to the console
7. Click the extension icon to open the popup and check status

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
- Ollama rejects requests from `chrome-extension://` origins with **HTTP 403**. The
  extension installs a `declarativeNetRequest` rule that rewrites the `Origin` header
  on Ollama requests to `http://localhost`, which Ollama accepts. This happens
  automatically on install/startup.
- If it still fails, allow extension origins at the Ollama level and restart Ollama:
  ```powershell
  setx OLLAMA_ORIGINS "chrome-extension://*"
  ```
  then quit the Ollama app and reopen it.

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
├── manifest.json          # Extension manifest (Manifest V3)
├── background.js          # Service worker — storage, messages, AI via Ollama, alarms
├── content.js             # Content script — Gmail DOM extraction, classification panel
├── popup.html/js          # Quick status popup
├── options.html/js        # Settings page (AI toggle/model, sensitivity, reminder, categories)
├── icons/                 # PNG extension icons (16/48/128)
├── build.ps1              # Creates dist/email-clean-v<version>.zip for the Chrome Web Store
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

## Publishing to the Chrome Web Store

The extension is packaged and documented for public release:

1. Review the permission justifications and listing copy in [STORE_LISTING.md](STORE_LISTING.md).
2. Host [PRIVACY.md](PRIVACY.md) publicly (for example GitHub Pages) and use that URL in the store listing.
3. Build the upload ZIP:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\build.ps1
   ```
   This creates `dist/email-clean-v1.1.0.zip`.
4. In the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole), create a new item, upload the ZIP, and fill in the listing.
5. Add screenshots (1280×800 or 640×400) of the Classify and Cleanup tabs. Use a demo account, not personal mail.
6. Complete the privacy practices questionnaire. Email Clean does not send data to the developer; optional AI requests go only to the user's local Ollama server.
7. Submit for review.

A Chrome Web Store developer account and the one-time registration fee are required. Those steps, plus screenshots, must be completed by the account owner.