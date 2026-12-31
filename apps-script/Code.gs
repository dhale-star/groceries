/**
 * @OnlyCurrentDoc
 */
// Groceries backend (Google Apps Script, bound to the Groceries sheet).
// The annotation above limits Google's permission to THIS spreadsheet only: no Drive, no Gmail.
// Setup: run createKeys() once, then Deploy > Web app (Execute as: Me, Who has access: Anyone).
// Each person has their own key; the server decides who made a change from the key used.
// Lost or exposed phone: run rotateDylanKey() or rotateLinaKey(); the other phone keeps working.
const VERSION = '1.4.0';
const MAX_BODY = 100 * 1024;          // reject requests over 100 KB before parsing
const MAX_FUTURE_MS = 60 * 1000;      // a phone clock may run at most 60 s ahead
const ID_RE = /^[a-z0-9-]{1,40}$/;
const PEOPLE = ['Dylan', 'Lina'];
const UNITS = ['', 'each', 'lb', '100 g', '100 ml'];
const PRICE_UNITS = ['100 g', '100 ml', 'kg', 'lb', 'each']; // units for shelf-tag unit prices
const SHEETS = {
  Items: ['id', 'item', 'aisle', 'need', 'qty', 'unit', 'typical', 'best', 'note', 'sort', 'updated_by', 'updated_at', 'archived', '_ts'],
  // price = price per item (as on the shelf), line_total = price x qty
  TripItems: ['date', 'trip', 'item_id', 'bought', 'price', 'qty', 'unit', 'store', 'by', 'note', 'line_total', 'unit_price', 'price_unit'],
  // total = sum of line totals (before tax); receipt_total = what the receipt said, if typed in
  Trips: ['trip', 'date', 'store', 'total', 'items', 'by', 'receipt_total'],
  Stores: ['store', 'default'],
  // aisle names in store order; items with no aisle (blank or "Other") are not listed here
  Aisles: ['aisle']
};
const MAX_AISLES = 60;
// app field -> Items column, with its validator
const ITEM_FIELDS = {
  name: ['item', v => str_(v, 80, true)],
  aisle: ['aisle', v => str_(v, 40)],
  need: ['need', bool_],
  qty: ['qty', v => num_(v, 999)],
  unit: ['unit', v => { if (UNITS.indexOf(v) < 0) throw bad_('bad unit'); return v; }],
  typical: ['typical', v => num_(v, 9999)],
  best: ['best', v => num_(v, 9999)],
  note: ['note', v => str_(v, 200)],
  archived: ['archived', bool_]
};

// ---------- entry points ----------
function doGet() {
  return json_({ ok: true });
}

function doPost(e) {
  const body = e && e.postData && e.postData.contents;
  if (typeof body !== 'string' || body.length > MAX_BODY) return json_({ ok: false, error: 'bad request' });
  let req;
  try { req = JSON.parse(body); } catch (err) { return json_({ ok: false, error: 'bad request' }); }
  try {
    return json_(handle_(req));
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'internal error' });
  }
}

// Validation problems are reported back; anything unexpected becomes 'internal error'.
function bad_(msg) { const e = new Error(msg); e.isBad = true; return e; }

function whoIs_(key) {
  if (typeof key !== 'string' || key.length < 32) return null;
  const props = PropertiesService.getScriptProperties().getProperties();
  for (const person of PEOPLE) {
    if (props['KEY_' + person] && props['KEY_' + person] === key) return person;
  }
  return null;
}

function handle_(req) {
  const person = req && whoIs_(req.key);
  if (!person) { noteFailedAuth_(); return { ok: false, error: 'unauthorized' }; }
  if (req.action !== 'pull' && req.action !== 'apply') return { ok: false, error: 'unknown action' };
  if (req.action === 'apply' && (!Array.isArray(req.changes) || req.changes.length > 500)) return { ok: false, error: 'bad changes' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy' };
  try {
    TABLES = {};
    ensureReady_();
    const include = Array.isArray(req.include) && req.include.indexOf('TripItems') >= 0;
    if (req.action === 'pull') return pull_(include);
    const results = req.changes.map(c => {
      try { return applyOne_(c, person); } catch (err) {
        if (!err.isBad) console.error(err);
        return { id: c && c.id, ok: false, error: err.isBad ? err.message : 'internal error' };
      }
    });
    return { ok: true, results: results, data: pull_(include).data, serverTime: Date.now() };
  } finally {
    lock.releaseLock();
  }
}

// Counts wrong-key attempts for the last 6 hours (cache only, so it can't eat your quotas).
function noteFailedAuth_() {
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('failedAuth') || 0) + 1;
  cache.put('failedAuth', String(n), 21600);
}

// ---------- changes ----------
function applyOne_(c, person) {
  if (!c || typeof c !== 'object') throw bad_('bad change');
  c.by = person; // never trust the phone's claim of who it is
  const ts = Math.min(Number(c.ts) || Date.now(), Date.now() + MAX_FUTURE_MS);
  if (c.type === 'set') return setChange_(c, ts);
  if (c.type === 'add') return addItem_(c, ts);
  if (c.type === 'finishTrip') return finishTrip_(c, ts);
  if (c.type === 'aisles') return setAisles_(c);
  if (c.type === 'renameAisle') return renameAisle_(c, ts);
  if (c.type === 'deleteAisle') return renameAisle_({ id: c.id, by: c.by, from: c.name, to: '' }, ts);
  throw bad_('bad type');
}

function setChange_(c, ts) {
  const f = ITEM_FIELDS[c.field];
  if (!f) throw bad_('bad field');
  const value = f[1](c.value);
  const t = table_('Items');
  const r = findRow_(t, 'id', c.itemId);
  if (r < 0) throw bad_('no such item');
  const applied = setField_(t, r, c.field, value, ts, c.by);
  return { id: c.id, ok: true, applied: applied };
}

function addItem_(c, ts) {
  const it = c.item || {};
  if (!ID_RE.test(it.id || '')) throw bad_('bad id');
  const t = table_('Items');
  if (findRow_(t, 'id', it.id) >= 0) return { id: c.id, ok: true, duplicate: true };
  let maxSort = 0;
  t.values.slice(1).forEach(r => { const s = Number(r[t.col.sort]); if (s > maxSort) maxSort = s; });
  const rec = {
    id: it.id, item: str_(it.name, 80, true), aisle: str_(it.aisle || 'Other', 40),
    need: it.need === undefined ? true : bool_(it.need), qty: num_(it.qty, 999),
    unit: it.unit ? ITEM_FIELDS.unit[1](it.unit) : '', typical: num_(it.typical, 9999),
    best: num_(it.best, 9999), note: str_(it.note, 200), sort: maxSort + 1,
    updated_by: c.by, updated_at: new Date(ts), archived: bool_(!!it.archived), _ts: '{}'
  };
  appendRecords_(t, [rec]);
  return { id: c.id, ok: true };
}

function finishTrip_(c, ts) {
  const trip = c.trip || {};
  if (!/^[A-Za-z0-9-]{4,40}$/.test(trip.id || '')) throw bad_('bad trip id');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trip.date || '')) throw bad_('bad date');
  if (!Array.isArray(trip.lines) || trip.lines.length > 300) throw bad_('bad lines');
  const trips = table_('Trips');
  if (findRow_(trips, 'trip', trip.id) >= 0) return { id: c.id, ok: true, duplicate: true };
  const store = str_(trip.store || '', 40);
  // One odd line never costs the whole trip: bad ids are skipped, bad numbers or units are left blank.
  let skipped = 0;
  const soft = (fn, v) => { try { return fn(v); } catch (e) { return ''; } };
  const lines = [];
  trip.lines.forEach(l => {
    if (!l || !ID_RE.test(l.itemId || '')) { skipped++; return; }
    const bought = l.bought === true;
    const price = soft(v => num_(v, 9999), l.price), qty = soft(v => num_(v, 999), l.qty);
    const unitPrice = soft(v => num_(v, 9999), l.unitPrice);
    const hasUnit = unitPrice !== '' && PRICE_UNITS.indexOf(l.priceUnit) >= 0; // a unit price needs its unit
    lines.push({
      date: trip.date, trip: trip.id, item_id: l.itemId, bought: bought, price: price, qty: qty,
      unit: UNITS.indexOf(l.unit) >= 0 ? l.unit : '', store: store, by: c.by, note: soft(v => str_(v, 200), l.note),
      line_total: bought && typeof price === 'number' ? Math.round(price * (typeof qty === 'number' && qty > 0 ? qty : 1) * 100) / 100 : '',
      unit_price: hasUnit ? unitPrice : '', price_unit: hasUnit ? l.priceUnit : ''
    });
  });
  const total = lines.reduce((s, l) => s + (typeof l.line_total === 'number' ? l.line_total : 0), 0);
  const receipt = soft(v => num_(v, 99999), trip.receiptTotal);
  appendRecords_(table_('TripItems'), lines);
  CacheService.getScriptCache().remove('priceStats');
  appendRecords_(trips, [{ trip: trip.id, date: trip.date, store: store, total: Math.round(total * 100) / 100, items: lines.length, by: c.by,
    receipt_total: receipt === '' ? '' : Math.round(receipt * 100) / 100 }]);
  if (store) {
    const st = table_('Stores');
    if (findRow_(st, 'store', store) < 0) appendRecords_(st, [{ store: store, default: false }]);
  }
  // switch off what was bought (unbought items stay needed)
  const items = table_('Items');
  lines.forEach(l => {
    if (!l.bought) return;
    const r = findRow_(items, 'id', l.item_id);
    if (r >= 0) setField_(items, r, 'need', false, ts, c.by);
  });
  return { id: c.id, ok: true, total: Math.round(total * 100) / 100, skipped: skipped };
}

// ---------- sheet helpers ----------
// Each tab is read at most once per request; writes below keep the copy up to date.
let TABLES = {};
function table_(name) {
  if (TABLES[name]) return TABLES[name];
  let sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) { ensureSheets_(); sh = SpreadsheetApp.getActive().getSheetByName(name); }
  const values = sh.getDataRange().getValues();
  const head = values[0].map(String);
  const col = {};
  head.forEach((h, i) => { if (h) col[h] = i; });
  return (TABLES[name] = { sh: sh, values: values, head: head, col: col });
}

function findRow_(t, colName, value) {
  const c = t.col[colName];
  for (let r = 1; r < t.values.length; r++) if (String(t.values[r][c]) === String(value)) return r;
  return -1;
}

function setField_(t, r, field, value, ts, by) {
  const tsCol = t.col._ts;
  let stamps = {};
  try { stamps = JSON.parse(t.values[r][tsCol] || '{}'); } catch (e) { stamps = {}; }
  if (stamps[field] && stamps[field] > ts) return false; // a newer change already won
  stamps[field] = ts;
  const c = t.col[ITEM_FIELDS[field][0]];
  t.sh.getRange(r + 1, c + 1).setValue(value);
  t.sh.getRange(r + 1, tsCol + 1).setValue(JSON.stringify(stamps));
  if (t.col.updated_at === t.col.updated_by + 1) t.sh.getRange(r + 1, t.col.updated_by + 1, 1, 2).setValues([[by, new Date(ts)]]);
  else { t.sh.getRange(r + 1, t.col.updated_by + 1).setValue(by); t.sh.getRange(r + 1, t.col.updated_at + 1).setValue(new Date(ts)); }
  t.values[r][c] = value;
  t.values[r][tsCol] = JSON.stringify(stamps);
  t.values[r][t.col.updated_by] = by;
  t.values[r][t.col.updated_at] = new Date(ts);
  return true;
}

function appendRecords_(t, recs) {
  if (!recs.length) return;
  const rows = recs.map(rec => t.head.map(h => (h in rec ? rec[h] : '')));
  const start = t.values.length + 1;
  t.sh.getRange(start, 1, rows.length, t.head.length).setValues(rows);
  rows.forEach(r => t.values.push(r));
}

// Creates missing tabs and appends missing columns; never moves or deletes anything.
function ensureSheets_() {
  TABLES = {};
  const ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name); sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]);
      if (name === 'Aisles') { const seed = aislesFromItems_(); if (seed.length) sh.getRange(2, 1, seed.length, 1).setValues(seed.map(a => [a])); }
      return;
    }
    const lastCol = Math.max(sh.getLastColumn(), 1);
    const head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    const missing = SHEETS[name].filter(h => head.indexOf(h) < 0);
    let last = head.length; while (last > 0 && !head[last - 1]) last--;
    if (missing.length) sh.getRange(1, last + 1, 1, missing.length).setValues([missing]);
  });
}

// Rows typed into the sheet by hand may have no id (or a bad or repeated one) or no sort: fill them in.
function fixIds_() {
  const t = table_('Items');
  const seen = {};
  let maxSort = 0;
  t.values.slice(1).forEach(r => { const s = Number(r[t.col.sort]); if (s > maxSort) maxSort = s; });
  for (let r = 1; r < t.values.length; r++) {
    const name = String(t.values[r][t.col.item] || '').trim();
    let id = String(t.values[r][t.col.id] || '');
    if (!name && !id) continue;
    if (!ID_RE.test(id) || seen[id]) {
      const base = (name || 'item').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'item';
      do { id = base + '-' + Math.random().toString(36).slice(2, 6); } while (seen[id]);
      t.sh.getRange(r + 1, t.col.id + 1).setValue(id);
      t.values[r][t.col.id] = id;
    }
    seen[id] = true;
    const sv = t.values[r][t.col.sort];
    if (sv === '' || sv === null || !isFinite(Number(sv))) { // keep hand-typed rows in order, after the rest
      maxSort += 1; t.sh.getRange(r + 1, t.col.sort + 1).setValue(maxSort); t.values[r][t.col.sort] = maxSort;
    }
  }
}

// The header check only needs to run once per backend version (and again if a tab goes missing:
// table_ handles that). This keeps every sync from re-reading every header.
function ensureReady_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('READY_VERSION') !== VERSION) {
    ensureSheets_();
    props.setProperty('READY_VERSION', VERSION);
    CacheService.getScriptCache().remove('priceStats');
  }
  fixIds_(); // reads Items, which every request reads anyway (tabs are read once per request)
}

// ---------- aisles ----------
function aisleKey_(a) { const s = String(a == null ? '' : a).trim(); return !s || s.toLowerCase() === 'other' ? '' : s.toLowerCase(); }

// Aisle order as the list shows it today: by each aisle's first item.
function aislesFromItems_() {
  const t = table_('Items'), first = {}, name = {};
  t.values.slice(1).forEach(r => {
    const raw = String(r[t.col.aisle] == null ? '' : r[t.col.aisle]).trim(), k = aisleKey_(raw);
    if (!k) return;
    const s = isFinite(Number(r[t.col.sort])) && r[t.col.sort] !== '' ? Number(r[t.col.sort]) : 1e9;
    if (!(k in first) || s < first[k]) { first[k] = s; name[k] = raw; }
  });
  return Object.keys(first).sort((a, b) => first[a] - first[b]).map(k => name[k]);
}

function readAisles_() {
  const t = table_('Aisles');
  return t.values.slice(1).map(r => String(r[0] == null ? '' : r[0]).trim()).filter(a => aisleKey_(a));
}

function writeAisles_(list) {
  const t = table_('Aisles');
  const old = t.values.length - 1;
  if (old > 0) t.sh.getRange(2, 1, old, 1).clearContent();
  if (list.length) t.sh.getRange(2, 1, list.length, 1).setValues(list.map(a => [a]));
  delete TABLES.Aisles;
}

function cleanAisleList_(order) {
  if (!Array.isArray(order) || order.length > MAX_AISLES) throw bad_('bad aisles');
  const seen = {}, out = [];
  order.forEach(a => { const s = str_(a, 40); const k = aisleKey_(s); if (k && !seen[k]) { seen[k] = true; out.push(s); } });
  return out;
}

// The new order replaces the old one. Aisles still used by items but missing from it are kept, at the end.
function setAisles_(c) {
  const list = cleanAisleList_(c.order);
  const have = {}; list.forEach(a => { have[aisleKey_(a)] = true; });
  aislesFromItems_().forEach(a => { if (!have[aisleKey_(a)]) { have[aisleKey_(a)] = true; list.push(a); } });
  writeAisles_(list.slice(0, MAX_AISLES));
  return { id: c.id, ok: true };
}

// Renames an aisle on every item in it (to = '' moves them to No aisle and drops the aisle).
// Renaming onto an aisle that already exists merges the two.
function renameAisle_(c, ts) {
  const fromK = aisleKey_(c.from);
  if (!fromK) throw bad_('bad aisle');
  const to = c.to === '' ? '' : str_(c.to, 40, true);
  const toK = aisleKey_(to);
  const t = table_('Items'), ac = t.col.aisle, tc = t.col._ts;
  const aCol = [], tsCol = [];
  let n = 0;
  for (let r = 1; r < t.values.length; r++) {
    let a = t.values[r][ac], st = t.values[r][tc];
    if (aisleKey_(a) === fromK) {
      a = to; n++;
      let stamps = {}; try { stamps = JSON.parse(st || '{}'); } catch (e) { stamps = {}; }
      stamps.aisle = Math.max(ts, stamps.aisle || 0); st = JSON.stringify(stamps);
      t.values[r][ac] = a; t.values[r][tc] = st;
    }
    aCol.push([a]); tsCol.push([st]);
  }
  if (n) { t.sh.getRange(2, ac + 1, aCol.length, 1).setValues(aCol); t.sh.getRange(2, tc + 1, tsCol.length, 1).setValues(tsCol); }
  const list = readAisles_(), out = [];
  const exists = toK && toK !== fromK && list.some(b => aisleKey_(b) === toK);
  list.forEach(a => {
    if (aisleKey_(a) !== fromK) { out.push(a); return; }
    if (toK && !exists) out.push(to); // keeps the renamed aisle in its place; a merge keeps the other one's place
  });
  if (toK && !out.some(b => aisleKey_(b) === toK)) out.push(to);
  writeAisles_(out);
  return { id: c.id, ok: true, moved: n };
}

// TripItems grows every trip, so it is only sent when asked for (the Prices tab will ask).
// Every pull carries a small per-item price summary instead (priceStats).
function pull_(includeTripItems) {
  const data = {};
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  Object.keys(SHEETS).forEach(name => {
    if (name === 'TripItems' && !includeTripItems) { data.priceStats = cachedPriceStats_(); return; }
    const t = table_(name);
    if (name === 'TripItems') data.priceStats = priceStats_(t);
    if (name === 'Aisles') { data.Aisles = t.values.slice(1).map(r => String(r[0] == null ? '' : r[0]).trim()).filter(a => aisleKey_(a)); return; }
    data[name] = t.values.slice(1).filter(r => r.some(v => v !== '' && v !== null)).map(r => {
      const o = {};
      t.head.forEach((h, i) => { if (h && h !== '_ts') o[h] = out_(r[i], h, tz); });
      return o;
    });
  });
  return { ok: true, data: data, serverTime: Date.now() };
}

// The summary only changes when a trip is saved, so it is kept in the script cache between syncs.
function cachedPriceStats_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('priceStats');
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* rebuild */ } }
  const stats = priceStats_(table_('TripItems'));
  const json = JSON.stringify(stats);
  if (json.length < 90000) cache.put('priceStats', json, 21600);
  return stats;
}

// Per item: last and lowest price paid (per item), and last/best unit price in the most recent unit used.
function priceStats_(t) {
  const c = t.col, out = {};
  if (c.item_id === undefined) return out;
  t.values.slice(1).forEach(r => { // rows are in the order trips were saved
    if (r[c.bought] !== true) return;
    const id = String(r[c.item_id] || ''); if (!id) return;
    const s = out[id] || (out[id] = {});
    const p = r[c.price];
    if (typeof p === 'number' && p > 0) { s.lastPrice = p; s.lowPrice = s.lowPrice === undefined ? p : Math.min(s.lowPrice, p); s.n = (s.n || 0) + 1; }
    const up = c.unit_price === undefined ? '' : r[c.unit_price], pu = c.price_unit === undefined ? '' : String(r[c.price_unit] || '');
    if (typeof up === 'number' && up > 0 && pu) {
      if (s.unit !== pu) { s.unit = pu; s.bestUnit = up; s.un = 0; } // switching units starts that comparison over
      s.lastUnit = up; s.bestUnit = Math.min(s.bestUnit, up); s.un += 1;
    }
  });
  Object.keys(out).forEach(id => { if (!Object.keys(out[id]).length) delete out[id]; });
  return out;
}

// ---------- validation ----------
function str_(v, max, required) {
  let s = v === undefined || v === null ? '' : String(v).trim().slice(0, max);
  if (required && !s) throw bad_('missing text');
  if (/^[=+\-@]/.test(s)) s = "'" + s; // never let input become a formula
  return s;
}
function num_(v, max) {
  if (v === '' || v === null || v === undefined) return '';
  const n = Number(v);
  if (!isFinite(n) || n < 0 || n > max) throw bad_('bad number');
  return Math.round(n * 1000) / 1000;
}
function bool_(v) {
  if (typeof v !== 'boolean') throw bad_('bad boolean');
  return v;
}
function out_(v, col, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, col === 'date' ? 'yyyy-MM-dd' : "yyyy-MM-dd'T'HH:mm:ss");
  return v;
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- run these from the editor ----------
// Execution logs are visible only to you, the script's owner.
function createKeys() { newKey_('Dylan'); newKey_('Lina'); }
function rotateDylanKey() { newKey_('Dylan'); }
function rotateLinaKey() { newKey_('Lina'); }
function newKey_(person) {
  const key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('KEY_' + person, key);
  Logger.log(person + "'s key (enter once on " + person + "'s phone): " + key);
}

function testSetup() {
  ensureSheets_();
  const props = PropertiesService.getScriptProperties().getProperties();
  const missing = PEOPLE.filter(p => !props['KEY_' + p]);
  if (missing.length) { Logger.log('Missing keys for: ' + missing.join(', ') + '. Run createKeys first.'); return; }
  const res = handle_({ key: props.KEY_Dylan, action: 'pull' });
  Logger.log('OK=' + res.ok + ' items=' + res.data.Items.length + ' needed=' +
    res.data.Items.filter(i => i.need === true).length + ' trips=' + res.data.Trips.length + ' aisles=' + res.data.Aisles.length);
}

function securityStatus() {
  Logger.log('Wrong-key attempts in the last 6 hours: ' + (CacheService.getScriptCache().get('failedAuth') || 0));
}
