# Email Clean — Firefox source build

This source package reproduces `email-clean-firefox-v1.1.0.zip` exactly.

## Requirements

- Windows 10 or Windows 11
- Windows PowerShell 5.1 or PowerShell 7+
- No Node.js, npm, compiler, minifier, bundler, or template engine is required.

## Build

From the folder containing this file:

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

The Firefox package is written to:

```text
dist/email-clean-firefox-v1.1.0.zip
```

## What the build does

1. Copies the extension files and `icons/` into a clean staging folder.
2. Reads the Chromium `manifest.json`.
3. Removes `background.service_worker` and the Chromium-only `declarativeNetRequest`
   permission.
4. Merges `background.scripts` and `browser_specific_settings` from
   `firefox-settings.json`.
5. Writes the generated Firefox manifest into `dist/firefox-unpacked/manifest.json`.
6. Creates the upload ZIP with forward-slash ZIP entry names.

The JavaScript, HTML, CSS, and icons are copied unchanged. There is no minification,
transpilation, bundling, or code generation.

## Files in this source package

- `manifest.json` — Chromium manifest used as the base
- `firefox-settings.json` — Firefox-only background and Gecko metadata
- `background.js`, `content.js`, `popup.*`, `options.*`
- `icons/`
- `build.ps1`
- `README.md`, `PRIVACY.md`, `LICENSE`

## Version

1.1.0
