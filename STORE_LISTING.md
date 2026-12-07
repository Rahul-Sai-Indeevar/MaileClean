# Chrome Web Store listing — Email Clean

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
- Gmail in Chrome.
- Optional local AI: install Ollama and pull a model.

## Single purpose

Help the user classify Gmail messages and safely move selected old messages to Trash with a
reminder before permanent deletion.

## Permission justifications

| Permission | Why it is needed |
|---|---|
| `storage` | Save settings, confirmed/rejected categories, activity history, cached AI results, and Trash timestamps locally. |
| `alarms` | Run a daily check for Trash items reaching day 29. |
| `notifications` | Show the day-29 reminder before Gmail permanently deletes Trash. |
| `declarativeNetRequest` | Rewrite the `Origin` request header only for local Ollama requests. Ollama rejects `chrome-extension://` origins with HTTP 403. |
| Host: `https://mail.google.com/*` | Inject the Email Clean panel and read the rendered Gmail row metadata (sender, subject, snippet, date, unread state) to classify and move mail. |
| Host: `http://localhost:11434/*`, `http://127.0.0.1:11434/*` | Allow optional local AI classification through the user's own Ollama server. |

No `tabs` permission is requested. The extension does not read browsing history.

## Data usage disclosure

- Does the extension collect or transmit user data to the developer? **No.**
- Email metadata is processed locally and stored in `chrome.storage.local`.
- Optional AI requests go only to the user's local Ollama server.
- No data is sold, shared, or used for advertising, analytics, or creditworthiness.
- No remote code is loaded; all JavaScript is bundled in the package.

## Remote code

**None.** The extension does not load or execute remote JavaScript or WebAssembly.

## Screenshots to capture

The Chrome Web Store requires at least one screenshot (1280×800 or 640×400 recommended).

1. **Classify tab** in light mode, showing the category badges and Confirm/Reject buttons.
2. **Classify tab** in dark mode.
3. **Cleanup tab** with several suggestions and the Select all checkbox.
4. **Options page** showing the model field and Test AI connection result.
5. Optional: the day-29 notification.

Use a demo Gmail account; do not include real personal email addresses or content.

## Store questionnaire notes

- **Single purpose:** described above.
- **Permissions:** use the table above.
- **Data collection:** no developer collection; local processing only.
- **Privacy policy:** required because the extension handles email metadata. Link the hosted `PRIVACY.md`.
- **Distribution:** public.
- **Pricing:** free.

## Publishing checklist

1. Create a Chrome Web Store developer account and pay the one-time registration fee.
2. Run `./build.ps1` and upload `dist/email-clean-v1.1.0.zip`.
3. Add the listing text, screenshots, category, and privacy policy URL.
4. Complete the privacy practices questionnaire using the notes above.
5. Submit for review.
6. After approval, update the README with the store link.

The developer account, payment, screenshots, and final submission must be completed by the
repository owner; the files in this repo are ready for that process.
