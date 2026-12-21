# Email Clean — Privacy Policy

**Last updated: December 8, 2026**

Email Clean is a local-first browser extension for Chrome, Microsoft Edge, and Firefox.
It helps you classify Gmail messages, review suggested categories, and move old mail to
Trash with a reminder before Gmail permanently deletes it.

## What Email Clean accesses

To classify and clean up mail, the extension reads information that Gmail already
renders on the page:

- Sender name and email address
- Subject
- Short preview/snippet
- Date
- Read/unread state

It does **not** read full message bodies, attachments, passwords, or other Google
account data. It does not use the Gmail API.

## Where data goes

- All classification, confirmations, settings, activity history, AI results, and
  trash timestamps are stored locally in browser extension storage on your device.
- **No data is sent to the developer, analytics services, advertisers, or any third
  party.**
- If you enable the optional **local AI** feature, the extension sends the sender,
  subject, and snippet of uncertain emails to **Ollama running on your own computer**
  at `http://127.0.0.1:11434` or `http://localhost:11434`. The extension has no host
  permission for remote AI services.
- On Firefox, enabling local AI uses Firefox's optional data-collection permission for
  **personal communications** and **website content** because email snippets are handled
  by the local Ollama process outside the extension. You can decline or revoke it; AI
  stays off without affecting rule-based classification or cleanup.
- The extension contains no telemetry, tracking, ads, or remote code.

## Data retention and deletion

- Data stays in your browser profile until you remove it.
- **Options → Reset classification history** clears confirmations, rejections, and the
  cached AI results. Trash timestamps and reminders are kept.
- Uninstalling the extension removes its local storage, including all extension data.

## Permissions

- **storage** — save settings, confirmed categories, AI cache, activity, and trash
  timestamps locally.
- **alarms** — run a daily check for emails approaching Gmail's 30-day Trash deletion.
- **notifications** — show the day-29 reminder.
- **declarativeNetRequest** (Chrome and Edge only) - rewrite the `Origin` header only
  for requests to the local Ollama server (`localhost` / `127.0.0.1`), because Ollama
  rejects `chrome-extension://` origins with HTTP 403. The Firefox package does not
  request this permission; Firefox users can instead start Ollama with
  `OLLAMA_ORIGINS=moz-extension://*` so its CORS check accepts the extension.
- **Host permission for `https://mail.google.com/*`** — inject the panel and read the
  rendered Gmail list so you can classify and move mail.
- **Host permissions for localhost Ollama** — allow the optional local AI requests.

The extension does **not** request the `tabs` permission and does not read your
browsing history.

## Children

Email Clean is not directed at children and does not knowingly collect data from
anyone.

## Changes

If this policy changes, the updated version will be published in this repository and
in each browser store listing.

## Contact

Questions or issues: open an issue at
<https://github.com/Rahul-Sai-Indeevar/MaileClean/issues>.
