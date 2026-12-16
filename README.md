# Life Tracker

Installable web app (PWA) for Patrick's tasks, EPAs, OR Log, personal finances and research projects.

This repository holds the app shell (HTML, the sync script, icons, manifest and service worker), the trip rules in `trips.js`, and the `lt.py` command line. It contains no tasks, EPA observations, OR cases, financial data (accounts, balances, transactions, budgets), research projects, keys or personal data. The Finance section's code is generic; every number it shows comes from the private synced dataset.

- **Data** lives on each device (IndexedDB) and syncs to a private Google Apps Script backend that stores JSON files in the owner's Google Drive. The backend only answers requests that carry the owner's secret key, which is entered once per device and never stored in this repo.
- **Offline:** the service worker caches the app shell and its libraries; edits made offline upload on reconnect. Conflicts merge per record (newest edit of each task, observation or case wins).
- **Trips:** a trip is its own synced document (name, start, end, task ids), not a field on the task. Saving a task rewrites a fixed set of fields and would drop a tag. Trip documents live at `lt-prefs/trips/<id>` in the existing prefs dataset, so they sync with the current Apps Script and older data that has no trips still loads. The Tasks tab shows each trip whose end date is today or later, directly under Overdue / due in next 72 hours, headed `Before Punta Cana (Dec 25 to Jan 1)`. The same tasks stay in their tiers as well. Done tasks follow Show completed in the trip section and in their tiers: they are hidden when it is off and listed when it is on. Hiding them leaves their ids on the trip. When every task in the section is hidden, the heading stays and the list says they are all done. The section hides on its own the day after the end date. Ending or removing a trip deletes only that document. Title, tier, due date, notes, details and done state are left as they are.

## Install (Android Chrome)

Open the site in Chrome → ⋮ menu → **Install app** → open **Life Tracker** from the home screen → paste the key once.

## Files

| File | Role |
| --- | --- |
| `index.html` | The app (React + htm), including the Tasks trip sections |
| `trips.js` | Trip document rules: heading, active dates, task-id list. No personal data |
| `finance.js`, `finance.css` | Finance section (budget, transactions, trends, accounts, bills, goals); no data inside |
| `research.js`, `research.css` | Research section (read-only project overview); no data inside |
| `lt.py` | Command line for trip documents and deleting one task. Uses the same sync endpoint as the app. No personal data |
| `lt-sync.js` | Storage + Drive sync layer, sync status pill, one-time key prompt |
| `sw.js` | Service worker (app shell + CDN cache; never caches data) |
| `manifest.webmanifest` | PWA manifest |
| `icons/` | App icons (any + maskable) |

## Trip commands (`lt.py`)

The key is the same one pasted into the app. Put it in `LT_KEY` or in `~/.config/life-tracker/key`. The commands below talk to the Apps Script sync endpoint. They were not run against the live data in this change.

A trip section shows while today is on or before the end date, and hides the day after. Tasks in the section also stay in their tiers. Removing a trip does not delete tasks.

Seed the Punta Cana trip (25 Dec 2026 through 1 Jan 2027) with the task ids from the placeholder. The open peer-review invitation tasks were described in that placeholder without ids, so they are not in this command. Add each one later with `trip tasks add`, or from the task’s menu in the app.

```bash
python3 lt.py trip add --name "Punta Cana" --start 2026-12-25 --end 2027-01-01 --tasks s4-28,tmxd76865u27s9e,tmxo8idl4mv0evi,tmxo8hsqr7oh7hh,tmxq28tjxcnhh6c,s3-14,tmxniire4aq5mbx,s4-06
```

Then delete the placeholder task. This deletes that one task only.

```bash
python3 lt.py task delete tmxqa0hhmrhmi3k --yes
```

Other commands:

```bash
python3 lt.py trip list
python3 lt.py trip tasks add "Punta Cana" --task TASK_ID
python3 lt.py trip tasks remove "Punta Cana" --task TASK_ID
python3 lt.py trip remove "Punta Cana" --yes
```

In the app, Add trip creates an empty section, each task’s menu can add or remove it from an active trip, and End trip closes the section without deleting tasks. No Apps Script redeploy is required for this.
