# Changelog

Versions follow MAJOR.MINOR.PATCH. The app version lives in two places that must match:
`APP_VERSION` in `app.js` and `VERSION` in `sw.js`. The backend has its own `VERSION` in `apps-script/Code.gs`.
Each release gets a commit message starting with the version (e.g. `app 1.1.0: shopping mode`) and a GitHub tag.

## App 1.0.0 (2026-12-12)
- List grouped by aisle with on/off switches, search (names and notes), All / Needed filters
- Add item (+), edit, remove and restore; adding an existing name switches it on instead of duplicating
- Offline queue with sync on open, every 30 s, and on reconnect; status pill
- One-time setup per phone (web app link + personal key); disconnect in Settings

## Backend 1.1.0 (2026-12-12)
- Separate keys for Dylan and Lina; the key decides who made a change
- 100 KB request limit, reads and writes under one lock, wrong-key counter (`securityStatus`)
- Strict item ids, 60 s clock-skew limit, generic errors outside validation, minimal GET response
- `@OnlyCurrentDoc` on its own line

## Backend 1.0.0 (2026-12-12)
- First version: pull, set, add item, finish trip, per-field last-write-wins
