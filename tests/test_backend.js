// Mock Apps Script runtime and test Code.gs against the cleaned workbook's Items data.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const itemsJson = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));

function makeSheet(rows) {
  const s = { rows };
  s.getDataRange = () => ({ getValues: () => s.rows.map(r => r.slice()) });
  s.getLastColumn = () => Math.max(...s.rows.map(r => r.length));
  s.getRange = (r, c, nr = 1, nc = 1) => ({
    setValue: v => { while (s.rows.length < r) s.rows.push([]); s.rows[r - 1][c - 1] = v; },
    setValues: vals => vals.forEach((row, i) => row.forEach((v, j) => {
      while (s.rows.length < r + i) s.rows.push([]); s.rows[r - 1 + i][c - 1 + j] = v; })),
    getValues: () => [s.rows[r - 1].slice(c - 1, c - 1 + nc)]
  });
  // normalise ragged rows to header width like a real sheet
  const _gv = s.getDataRange;
  s.getDataRange = () => ({ getValues: () => { const w = s.getLastColumn(); return s.rows.map(r => { const x = r.slice(); while (x.length < w) x.push(''); return x.map(v => v === undefined ? '' : v); }); } });
  return s;
}
const sheets = {
  Items: makeSheet(itemsJson),
  TripItems: makeSheet([['date','trip','item_id','bought','price','qty','unit','store','by','note']]),
  Trips: makeSheet([['trip','date','store','total','items','by']]),
  Stores: makeSheet([['store','default'],['Maxi',true]])
};
const props = {}, cache = {}; let lockBusy = false;
const ctx = {
  SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet([[]])), getSpreadsheetTimeZone: () => 'America/Toronto' }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, getProperties: () => ({ ...props }), setProperty: (k, v) => props[k] = v }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => cache[k] = v }) },
  LockService: { getScriptLock: () => ({ tryLock: () => !lockBusy, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Utilities: { getUuid: () => require('crypto').randomUUID(), formatDate: d => d.toISOString() },
  Session: { getScriptTimeZone: () => 'America/Toronto' },
  Logger: { log: m => (ctx._log = m) }, console: { log: console.log, error: () => (ctx._errs = (ctx._errs || 0) + 1) }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), ctx);
const H = r => vm.runInContext('handle_', ctx)(r);

// key
assert.equal(H({ key: 'x', action: 'pull' }).error, 'unauthorized');
vm.runInContext('testSetup()', ctx); assert.ok(/Missing keys/.test(ctx._log));
vm.runInContext('createKeys()', ctx);
const key = props.KEY_Dylan, lkey = props.KEY_Lina; assert.ok(key.length >= 60 && lkey.length >= 60 && key !== lkey);
assert.equal(H({ key: 'wrong', action: 'pull' }).error, 'unauthorized');
assert.equal(H({ key: 'x'.repeat(64), action: 'pull' }).error, 'unauthorized');
assert.equal(cache.failedAuth, '3');
assert.ok(H({ key: lkey, action: 'pull' }).ok);
// rotating Lina's key revokes only Lina's old key
vm.runInContext('rotateLinaKey()', ctx);
assert.equal(H({ key: lkey, action: 'pull' }).error, 'unauthorized');
assert.ok(H({ key, action: 'pull' }).ok);
const lkey2 = props.KEY_Lina; assert.ok(H({ key: lkey2, action: 'pull' }).ok);
vm.runInContext('ensureSheets_()', ctx);
lockBusy = true; assert.equal(H({ key, action: 'pull' }).error, 'busy'); lockBusy = false;
assert.equal(H({ key, action: 'nope' }).error, 'unknown action');

// pull + headers added
let p = H({ key, action: 'pull' });
assert.ok(p.ok); assert.equal(p.data.Items.length, 75);
assert.ok('archived' in p.data.Items[0]); assert.ok(!('_ts' in p.data.Items[0]));
assert.equal(p.data.Items.filter(i => i.need === true).length, 1);

const ap = (changes, k = key) => H({ key: k, action: 'apply', changes });
const now = Date.now();
// set need, last write wins per field
let r = ap([{ id: 'c1', type: 'set', by: 'Dylan', ts: now, itemId: 'eggs-30-pack', field: 'need', value: true }], lkey2);
assert.ok(r.results[0].ok, JSON.stringify(r.results)); assert.equal(r.results[0].applied, true);
r = ap([{ id: 'c2', type: 'set', by: 'Dylan', ts: now - 1000, itemId: 'eggs-30-pack', field: 'need', value: false }]);
assert.equal(r.results[0].applied, false); // older change loses
r = ap([{ id: 'c3', type: 'set', by: 'Dylan', ts: now - 1000, itemId: 'eggs-30-pack', field: 'note', value: 'big tray' }]);
assert.equal(r.results[0].applied, true); // different field still applies
let eggs = r.data.Items.find(i => i.id === 'eggs-30-pack');
assert.equal(eggs.need, true); assert.equal(eggs.note, 'big tray'); assert.equal(eggs.updated_by, 'Dylan');
// 'by' comes from the key, not the phone: Lina's key claiming Dylan was recorded as Lina
r = ap([{ id: 'c4', type: 'set', by: 'Dylan', ts: now + 10, itemId: 'tomato', field: 'qty', value: 2 }], lkey2);
assert.equal(r.data.Items.find(i => i.id === 'tomato').updated_by, 'Lina');
// a phone clock far in the future can't lock a field for long
r = ap([{ id: 'c5', type: 'set', ts: now + 3600e3, itemId: 'onion', field: 'need', value: true }]);
r = ap([{ id: 'c6', type: 'set', ts: Date.now() + 61e3, itemId: 'onion', field: 'need', value: false }]);
assert.equal(r.results[0].applied, true);

// validation
r = ap([
  { id: 'v1', type: 'set', ts: now, itemId: 'eggs-30-pack', field: 'nope', value: true },
  { id: 'v2', type: 'set', by: 'Lina', ts: now, itemId: 'eggs-30-pack', field: 'need', value: 'yes' },
  { id: 'v3', type: 'set', by: 'Lina', ts: now, itemId: 'eggs-30-pack', field: 'typical', value: -2 },
  { id: 'v4', type: 'set', by: 'Lina', ts: now, itemId: 'nope', field: 'need', value: true },
  { id: 'v5', type: 'set', by: 'Lina', ts: now, itemId: 'eggs-30-pack', field: 'sort', value: 1 },
  { id: 'v6', type: 'set', by: 'Lina', ts: now + 1, itemId: 'eggs-30-pack', field: 'note', value: '=IMPORTXML("x")' },
  { id: 'v7', type: 'set', by: 'Lina', ts: now, itemId: 'eggs-30-pack', field: 'unit', value: 'kg' }
]);
assert.deepEqual(r.results.map(x => x.ok), [false, false, false, false, false, true, false]);
assert.equal(r.data.Items.find(i => i.id === 'eggs-30-pack').note[0], "'");

assert.equal(r.results[0].error, 'bad field');
// add item (one-off), idempotent on replay
const add = { id: 'a1', type: 'add', by: 'Lina', ts: now, item: { id: 'caesar-salad-x1', name: 'Caesar salad', aisle: 'Produce & deli' } };
r = ap([add]); assert.ok(r.results[0].ok);
r = ap([add]); assert.equal(r.results[0].duplicate, true);
assert.equal(r.data.Items.length, 76);
const cs = r.data.Items.find(i => i.id === 'caesar-salad-x1');
assert.equal(cs.need, true); assert.equal(cs.sort, 77); assert.equal(cs.archived, false);

// finish trip, idempotent, resets bought only, logs unbought needs
const trip = { id: 'c9', type: 'finishTrip', by: 'Dylan', ts: now + 5000, trip: { id: 'T-20261213-ab12', date: '2026-12-13', store: 'Maxi', lines: [
  { itemId: 'eggs-30-pack', bought: true, price: 7.49, qty: 1 },
  { itemId: 'caesar-salad-x1', bought: true, price: '5.99' },
  { itemId: 'valerie-greek-yogurt', bought: false }
] } };
r = ap([trip]); assert.ok(r.results[0].ok, JSON.stringify(r.results)); assert.equal(r.results[0].total, 13.48);
r = ap([trip]); assert.equal(r.results[0].duplicate, true);
assert.equal(r.data.Trips.length, 1); assert.ok(!('TripItems' in r.data)); assert.equal(H({ key, action: 'pull', include: ['TripItems'] }).data.TripItems.length, 3);
assert.equal(r.data.Items.find(i => i.id === 'eggs-30-pack').need, false);
assert.equal(r.data.Items.find(i => i.id === 'valerie-greek-yogurt').need, true);
assert.equal(r.data.Stores.length, 1);
// new store gets added
r = ap([{ ...trip, trip: { ...trip.trip, id: 'T-20261214-cd34', store: 'Costco', lines: [] } }]);
assert.equal(r.data.Stores.length, 2); assert.equal(r.data.Trips[1].total, 0);
// bad trip
r = ap([{ ...trip, trip: { ...trip.trip, id: 'T-20261215-ef56', date: 'Dec 13' } }]); assert.equal(r.results[0].ok, false);
// one bad line never loses the trip: bad id skipped, bad price/unit blanked
r = ap([{ ...trip, trip: { ...trip.trip, id: 'T-20261215-ef57', lines: [{ itemId: 'Eggs 30!', bought: true }, { itemId: 'tomato', bought: true, price: 74900, unit: 'bag', qty: -1 }, { itemId: 'onion', bought: true, price: 2.5 }] } }]);
assert.ok(r.results[0].ok, JSON.stringify(r.results)); assert.equal(r.results[0].skipped, 1); assert.equal(r.results[0].total, 2.5);
const ti = H({ key, action: 'pull', include: ['TripItems'] }).data.TripItems.filter(x => x.trip === 'T-20261215-ef57');
assert.equal(ti.length, 2); assert.equal(ti[0].price, ''); assert.equal(ti[0].unit, ''); assert.equal(ti[0].qty, '');
// 1.3.0: price is per item, qty multiplies, unit prices and receipt total are kept; old sheets gain the new columns
assert.deepEqual(sheets.TripItems.rows[0].slice(-3), ['line_total', 'unit_price', 'price_unit']);
assert.equal(sheets.Trips.rows[0].slice(-1)[0], 'receipt_total');
r = ap([{ id: 'q1', type: 'finishTrip', ts: Date.now(), trip: { id: 'T-20261220-qty1', date: '2026-12-20', store: 'Maxi', receiptTotal: '23.10', lines: [
  { itemId: 'dylan-crispix', bought: true, price: 3.99, qty: 2, unitPrice: 0.89, priceUnit: '100 g' },
  { itemId: 'eggs-30-pack', bought: true, price: 7.49, qty: '' },
  { itemId: 'tomato', bought: true, price: 2.10, qty: 1, unitPrice: 2.10, priceUnit: 'bushel' },
  { itemId: 'onion', bought: false, price: 9.99, qty: 3 } ] } }]);
assert.ok(r.results[0].ok, JSON.stringify(r.results)); assert.equal(r.results[0].total, 17.57); // 7.98 + 7.49 + 2.10, unbought ignored
let pl = H({ key, action: 'pull', include: ['TripItems'] }).data;
const q = pl.TripItems.filter(x => x.trip === 'T-20261220-qty1');
assert.equal(q[0].line_total, 7.98); assert.equal(q[0].unit_price, 0.89); assert.equal(q[0].price_unit, '100 g');
assert.equal(q[1].line_total, 7.49); assert.equal(q[2].unit_price, ''); assert.equal(q[2].price_unit, ''); assert.equal(q[3].line_total, '');
assert.equal(pl.Trips.find(t => t.trip === 'T-20261220-qty1').receipt_total, 23.1);
// price summary: last/lowest per-item price and unit price stats, small and always included
r = ap([{ id: 'q2', type: 'finishTrip', ts: Date.now(), trip: { id: 'T-20261227-qty2', date: '2026-12-27', store: 'Maxi', lines: [
  { itemId: 'dylan-crispix', bought: true, price: 4.49, qty: 1, unitPrice: 0.99, priceUnit: '100 g' } ] } }]);
pl = H({ key, action: 'pull' }).data;
assert.ok(!('TripItems' in pl));
assert.deepEqual(JSON.parse(JSON.stringify(pl.priceStats['dylan-crispix'])), { lastPrice: 4.49, lowPrice: 3.99, n: 2, unit: '100 g', bestUnit: 0.89, lastUnit: 0.99, un: 2 });
assert.equal(pl.priceStats['eggs-30-pack'].lastPrice, 7.49);
assert.ok(!pl.priceStats['onion'] || pl.priceStats['onion'].lastPrice !== 9.99, 'unbought prices never count');
// rows typed into the sheet by hand get ids (missing, invalid or repeated)
sheets.Items.rows.push(['', 'Diapers size 3', 'Baby', true], ['Wipes!', 'Wipes', 'Baby', false], ['tomato', 'Tomato copy', 'Produce', false]);
r = H({ key, action: 'pull' });
const hand = r.data.Items.filter(i => ['Diapers size 3', 'Wipes', 'Tomato copy'].includes(i.item));
assert.equal(hand.length, 3); hand.forEach(i => assert.ok(/^[a-z0-9-]{1,40}$/.test(i.id), i.id));
assert.equal(new Set(r.data.Items.map(i => i.id)).size, r.data.Items.length);
assert.equal(r.data.Items.find(i => i.item === 'Tomato').id, 'tomato');
r = ap([{ id: 'h1', type: 'set', ts: Date.now(), itemId: hand[0].id, field: 'need', value: false }]); assert.ok(r.results[0].applied);
// a header with a blank column in it: new columns go after the last real one
sheets.Stores.rows[0] = ['store', '', 'default'];
vm.runInContext('ensureSheets_()', ctx); assert.deepEqual(sheets.Stores.rows[0], ['store', '', 'default']);
sheets.Stores.rows[0] = ['store', '', ''];
vm.runInContext('ensureSheets_()', ctx); assert.deepEqual(sheets.Stores.rows[0].slice(0, 2), ['store', 'default']);
sheets.Stores.rows[0] = ['store', 'default'];
// unexpected failure (tab deleted by hand) gives a generic error, details only in the owner's log
const saved = sheets.Trips; sheets.Trips = { ...saved, getDataRange: () => { throw new TypeError('boom'); } };
const before = ctx._errs || 0;
r = JSON.parse(vm.runInContext('doPost', ctx)({ postData: { contents: JSON.stringify({ key, action: 'pull' }) } }).text);
assert.deepEqual(r, { ok: false, error: 'internal error' }); assert.equal(ctx._errs, before + 1);
sheets.Trips = saved;

// doPost bad json / doGet
const post = b => JSON.parse(vm.runInContext('doPost', ctx)({ postData: { contents: b } }).text);
assert.equal(post('{').error, 'bad request');
assert.equal(post(JSON.stringify({ key, action: 'pull', pad: 'x'.repeat(110 * 1024) })).error, 'bad request');
assert.ok(post(JSON.stringify({ key, action: 'pull' })).ok);
assert.deepEqual(JSON.parse(vm.runInContext('doGet', ctx)().text), { ok: true });
vm.runInContext('securityStatus()', ctx); assert.ok(/attempts in the last 6 hours: 4/.test(ctx._log), ctx._log);
vm.runInContext('testSetup()', ctx); assert.ok(/items=79/.test(ctx._log), ctx._log);
console.log('ALL TESTS PASSED');
