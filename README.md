# Life Tracker

Installable web app (PWA) for Patrick's tasks, EPAs, OR Log, personal finances and research projects.

This repository holds **only the app shell**: HTML, the sync script, icons, manifest and service worker. It contains no tasks, EPA observations, OR cases, financial data (accounts, balances, transactions, budgets), research projects, keys or personal data. The Finance section's code is generic; every number it shows comes from the private synced dataset.

- **Data** lives on each device (IndexedDB) and syncs to a private Google Apps Script backend that stores JSON files in the owner's Google Drive. The backend only answers requests that carry the owner's secret key, which is entered once per device and never stored in this repo.
- **Offline:** the service worker caches the app shell and its libraries; edits made offline upload on reconnect. Conflicts merge per record (newest edit of each task, observation or case wins).

## Install (Android Chrome)

Open the site in Chrome → ⋮ menu → **Install app** → open **Life Tracker** from the home screen → paste the key once.

## Files

| File | Role |
| --- | --- |
| `index.html` | The app (React + htm, unchanged UI) |
| `finance.js`, `finance.css` | Finance section (budget, transactions, trends, accounts, bills, goals); no data inside |
| `research.js`, `research.css` | Research section (read-only project overview); no data inside |
| `lt-sync.js` | Storage + Drive sync layer, sync status pill, one-time key prompt |
| `sw.js` | Service worker (app shell + CDN cache; never caches data) |
| `manifest.webmanifest` | PWA manifest |
| `icons/` | App icons (any + maskable) |
