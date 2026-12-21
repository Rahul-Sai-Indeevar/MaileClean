# Browser store listings — Email Clean

This copy works for the Chrome Web Store, Microsoft Edge Add-ons, and Firefox Add-ons
(AMO), with the small store-specific notes at the end.

## Basic details

- **Name:** Email Clean
- **Short name:** Email Clean
- **Version:** 1.1.0
- **Category:** Productivity
- **Language:** English
- **Homepage:** https://github.com/Rahul-Sai-Indeevar/MaileClean
- **Privacy policy URL:** host `PRIVACY.md` (e.g. GitHub Pages) and paste the public URL
- **Support URL:** https://github.com/Rahul-Sai-Indeevar/MaileClean/issues

## Summary (max 132 characters)

Classify Gmail, confirm categories, suggest old mail for Trash, and remind you on day 29 before permanent deletion.

## Detailed description

Email Clean helps you keep Gmail organised without handing your inbox to a cloud service.

**Classify with confirmation**
- Suggests categories for the emails Gmail has rendered: Receipts & Invoices, Shipping & Delivery,
  Newsletters & Promotions, Social & Networking, Account & Security Updates, Personal & Academic.
- You confirm or reject each suggestion. Nothing is applied automatically.
- Optional local AI via Ollama handles emails that simple rules cannot classify.
- Your model is configurable. The default is `qwen2.5:0.5b`; `qwen2.5:1.5b` is more accurate but slower.

**Clean up safely**
- Suggests newsletters, social mail, and old unread messages that may be safe to remove.
- You choose what to move. Email Clean clicks Gmail's own Delete button, so mail goes to Trash.
- Emails you opened recently are excluded.
- Tune how aggressive suggestions are: low, medium, or high.

**Day-29 reminder**
- Gmail permanently deletes Trash after 30 days.
- Email Clean timestamps mail it moved and shows a notification when one day remains, so you can
  rescue anything important.

**Private by design**
- No account, no Gmail API, no developer server, no analytics.
- Email metadata stays in your browser.
- If you enable local AI, metadata goes only to Ollama on your own machine (`localhost`).
- Follows your operating system's light or dark mode.

**Requirements**
- Gmail in Chrome, Microsoft Edge, or Firefox 140+.
- Optional local AI: install Ollama and pull a model. On Firefox, Ollama must be started with `OLLAMA_ORIGINS=moz-extension://*` so its CORS check accepts the extension; Chrome and Edge do not need this setting.

## Single purpose

Help the user classify Gmail messages and safely move selected old messages to Trash with a
reminder before permanent deletion.

## Permission justifications

| Permission | Why it is needed |
|---|---|
| `storage` | Save settings, confirmed/rejected categories, activity history, cached AI results, and Trash timestamps locally. |
| `alarms` | Run a daily check for Trash items reaching day 29. |
| `notifications` | Show the day-29 reminder before Gmail permanently deletes Trash. |
| `declarativeNetRequest` | Chrome/Edge only: rewrite the `Origin` request header only for local Ollama requests. Ollama rejects extension origins (`chrome-extension://`) with HTTP 403. The Firefox package omits this permission and relies on Ollama's `OLLAMA_ORIGINS` setting instead. |
| Host: `https://mail.google.com/*` | Inject the Email Clean panel and read the rendered Gmail row metadata (sender, subject, snippet, date, unread state) to classify and move mail. |
| Host: `http://localhost:11434/*`, `http://127.0.0.1:11434/*` | Allow optional local AI classification through the user's own Ollama server. |

No `tabs` permission is requested. The extension does not read browsing history.

## Data usage disclosure

- Does the extension collect or transmit user data to the developer? **No.**
- **Handled locally:** email metadata from Gmail (sender, subject, snippet, date, read/unread state). For store data-usage forms, this corresponds to **Personal communications** and **Website content** handled on the user's device.
- Email metadata is processed locally and stored in browser extension storage.
- Optional AI requests go only to the user's local Ollama server.
- No data is sold, shared, or used for advertising, analytics, or creditworthiness.
- No remote code is loaded; all JavaScript is bundled in the package.
- **Chrome/Edge data-usage checkboxes:** disclose `Personal communications` and `Website content` as handled locally; do not select sale, sharing, advertising, analytics, or creditworthiness. In any explanation, state that processing stays on the device and optional AI snippets go only to the user's local Ollama process.
- **Firefox:** local AI uses the optional `personalCommunications` and `websiteContent`
  data permissions because snippets are handed to the local Ollama process. Declining
  the permission leaves AI off and does not affect the rest of the extension. Firefox
  users also need `OLLAMA_ORIGINS=moz-extension://*` set before starting Ollama because
  Firefox does not apply header rewrites to extension-originated requests.

## Remote code

**None.** The extension does not load or execute remote JavaScript or WebAssembly.

## Screenshots to capture

Each store requires at least one screenshot; 1280×800 is accepted by Chrome, Edge, and
Firefox. A 640×400 or 640×480 alternative may be used where a store asks for it.

1. **Classify tab** in light mode, showing the category badges and Confirm/Reject buttons.
2. **Classify tab** in dark mode.
3. **Cleanup tab** with several suggestions and the Select all checkbox.
4. **Options page** showing the model field and Test AI connection result.
5. Optional: the day-29 notification.

Use a demo Gmail account; do not include real personal email addresses or content.

## Store questionnaire notes

- **Single purpose:** described above.
- **Permissions:** use the table above.
- **Data collection:** no developer collection or off-device transmission; local processing only. Disclose email metadata as `Personal communications` / `Website content` handled locally where the form asks what data is accessed or handled.
- **Privacy policy:** required because the extension handles email metadata. Link the hosted `PRIVACY.md`.
- **Distribution:** public.
- **Pricing:** free.

## Store-specific notes

- **Chrome Web Store:** use `dist/email-clean-chrome-v1.1.0.zip`; developer account and
  one-time registration fee required.
- **Microsoft Edge Add-ons:** use `dist/email-clean-edge-v1.1.0.zip` (identical to the
  Chrome package); free Partner Center developer registration. Do not include “Chrome”
  in the Edge listing name or description.
- **Firefox Add-ons (AMO):** use `dist/email-clean-firefox-v1.1.0.zip`; free developer
  account. The package includes `browser_specific_settings` with the add-on ID and the
  required no-required-data / optional-AI data declarations. It uses a background page
  instead of a service worker and omits `declarativeNetRequest`. Mention the optional
  `OLLAMA_ORIGINS=moz-extension://*` setup in the Firefox listing/support notes. AMO signs the package
  before permanent installation.

## Publishing checklist

1. Host `PRIVACY.md` publicly and copy the URL.
2. Run `./build.ps1`; upload the matching ZIP for each store.
3. Add the listing text, screenshots, category, support URL, and privacy policy URL.
4. Complete each store's data-usage/privacy questionnaire using the notes above.
5. Submit for review.
6. After approval, update the README with the store links.

The developer accounts, screenshots, and final submissions must be completed by the
repository owner; the files in this repo are ready for that process.
