# Changelog

Versions follow MAJOR.MINOR.PATCH. The app version lives in two places that must match:
`APP_VERSION` in `app.js` and `VERSION` in `sw.js`. The backend has its own `VERSION` in `apps-script/Code.gs`.
Each release gets a commit message starting with the version (e.g. `app 1.1.0: shopping mode`) and a GitHub tag.

## App 1.4.0 (2026-12-31)
- Dark look shared with Wellness and Training: dark colours, numbers in a fixed-width font, no gradients or blur,
  every button at least 44 px, room kept for the camera, rounded corners and the home bar on all four sides.
- Shop: smaller header (store, total, progress strip, count, sync state, Discard trip). "Add something" sits at the top of
  the list. Finish trip lives in the bottom bar next to List and Shop. A new store name gets its own row.
  The progress strip shows one segment per item, or one solid bar above 24 items.
- List: items you need are bright, the rest are dimmed.
- Open Duo, landscape and other screens 600 px or wider: two columns (Shop puts Add and In cart beside the list).
- While typing on a short screen the bottom bar hides so the keyboard leaves room for the row.
- Status bar and home-screen colours match the dark look.

## App 1.3.0 + Backend 1.4.0 (2026-12-31)
- Fix: a priced item no longer jumps into "In cart" while you're changing its quantity. An item whose details are
  open stays in place; it moves when you close its details or start on another item. Tapping the circle still moves it at once.
- Settings › Aisles: reorder (up/down), rename (changes every item in that aisle; renaming onto an existing aisle merges),
  add, and delete (its items go to No aisle). Backed by a new one-column Aisles tab, seeded from the current order.
  List and Shop follow this order; an aisle typed in an item's form is added to the end. No aisle stays first in Shop.
- Backend speed: each tab is read once per request, the header check runs once per backend version, the price summary
  is cached until the next trip, and a toggle takes 3 writes instead of 4 (six-month simulation: 27% fewer reads,
  25% fewer writes).

## App 1.2.1 (2026-12-13)
- List rows show "last paid $X" from your trip history
- After a trip, an item with no typical price gets the price you paid as its typical; paying less than the item's
  best (or less than typical when there's no best) records the new best. Your own typical prices are never overwritten.
  Applies to items priced per item (not per lb / 100 g / 100 ml)
- The List's estimate uses the last price paid when an item has no typical price
- No backend change (still 1.3.0)

## App 1.2.0 (2026-12-13)
- Shopping list order: items with no aisle come first; ticked items move to an "In cart" section at the bottom
  (when you tap the circle, or once you leave the price field, never while typing or with a finger on the screen)
- Quantity per item (- / + in the item's details); the price field is the price per item and totals use price x quantity
- Optional shelf-tag unit price (per 100 g, 100 ml, kg, lb or each), compared with your own history for that item;
  details also show the last and lowest price you paid
- Running total labelled "Before tax"; Finish trip takes an optional receipt total and shows tax and fees
- Review fixes: aisle names typed in the sheet are trimmed and any spelling of "other" counts as no aisle;
  rows whose name was cleared in the sheet are hidden; background syncs never redraw the list mid-tap

## Backend 1.3.0 (2026-12-13)
- Trip lines save price per item, quantity, line total (price x qty), and optional unit price and unit
- Trip total is the sum of line totals; optional receipt total saved alongside
- Every sync includes a small per-item price summary (last/lowest price, last/best unit price) instead of full history
- Existing sheets get the new columns automatically on first use

## App 1.1.0 (2026-12-13)
- Shopping mode (Shop tab): needed items by aisle, in-cart checks, price per item, running total and progress
- Typing a price ticks the item; tags show "Best price or better", "Below typical" or "Above typical" (per-item prices only)
- Store picker (defaults to Maxi; "Other store…" adds one); quick-add for things not on the list
- Finish trip: saves prices and total to the sheet, switches off what was bought, keeps the rest on the list,
  and asks whether to keep items added during the trip; works offline and syncs later
- An open trip survives closing the app; Discard trip leaves the list unchanged
- "+" moved to the header so it no longer covers switches; List/Shop tab bar with a needed-count badge
- Search matches item names and notes only (not aisle names)
- Review fixes: prices over $999 or unreadable show "Check this price" and are left out; only known units are sent;
  rows typed into the sheet without a sort no longer jump to the top; store picker isn't rebuilt while open;
  editing an item whose sheet note or name is a number no longer resends unchanged fields
- Offline cache always downloads fresh files on update (bypasses the browser's 10-minute cache)

## App 1.0.0 (2026-12-12)
- List grouped by aisle with on/off switches, search (names and notes), All / Needed filters
- Add item (+), edit, remove and restore; adding an existing name switches it on instead of duplicating
- Offline queue with sync on open, every 30 s, and on reconnect; status pill
- One-time setup per phone (web app link + personal key); disconnect in Settings

## Backend 1.2.0 (2026-12-13)
- A trip is never lost to one odd line: bad item ids are skipped, bad prices, quantities or units are left blank
- Rows typed into the sheet by hand get an id and a sort number automatically (missing, invalid or repeated ids)
- Pull leaves out TripItems unless asked (keeps every sync small: ~22 KB after 6 months instead of ~140 KB)
- Dates read back in the spreadsheet's own time zone, by column; new header columns go after the last real one
- Apply replies include server time, so phone clocks stay corrected

## Backend 1.1.0 (2026-12-12)
- Separate keys for Dylan and Lina; the key decides who made a change
- 100 KB request limit, reads and writes under one lock, wrong-key counter (`securityStatus`)
- Strict item ids, 60 s clock-skew limit, generic errors outside validation, minimal GET response
- `@OnlyCurrentDoc` on its own line

## Backend 1.0.0 (2026-12-12)
- First version: pull, set, add item, finish trip, per-field last-write-wins
