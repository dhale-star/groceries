# Groceries

A home-screen web app for Dylan and Lina's shared grocery list. The Google Sheet is the source of truth;
this site is just the app. Works offline in the store and syncs when there's signal.

## What's here
| File | What it does |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app screens |
| `sync.js` | Talks to the Google backend; queues changes while offline |
| `sw.js` | Keeps the app available offline. **Bump `VERSION` on every release** |
| `manifest.webmanifest`, `icons/` | Home-screen name and icon |
| `apps-script/Code.gs` | Copy of the backend (lives in the sheet under Extensions > Apps Script) |
| `CHANGELOG.md` | What changed in each version |
| `tests/` | Automated tests (backend + full app in a headless browser) |

## Security
- No link or key is ever stored in this repo. Each phone enters the web app link and its own key once.
- The backend only accepts known actions, can only touch the Groceries sheet, and records who made each change from the key used.
- Lost or exposed phone: in Apps Script run `rotateDylanKey` or `rotateLinaKey`, then reconnect that phone.
- `securityStatus` in Apps Script shows wrong-key attempts in the last 6 hours.

## Updating
1. Replace the changed files (Add file > Upload files) and bump `VERSION` in `sw.js`.
2. Phones pick it up next time the app is opened with signal (it reloads itself once).
3. Backend changes: paste the new `Code.gs`, then Deploy > Manage deployments > Edit > New version (keeps the same link).

## Rollback
Open the bad commit on GitHub and use Revert, or re-upload the previous files. The sheet keeps its own version history (File > Version history).

## Tests
`<items.json>` is the Items tab exported as rows (kept out of this repo).
```
node tests/test_backend.js apps-script/Code.gs <items.json>   # backend rules, security and edge cases
python tests/test_app.py <items.json>                         # full app in headless Chromium (needs playwright)
node tests/simulate.js <items.json> [seed] [state.json]       # 6 months of two phones shopping, end to end
node tests/mock-backend.js <items.json|state.json>            # real Code.gs on a fake sheet, for manual testing
```
