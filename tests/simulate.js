// Six months of a two-adult + baby household using the app, end to end:
// the real apps-script/Code.gs on a fake sheet, and the real sync.js on two "phones".
// Usage: node tests/simulate.js <items.json> [seed] [outState.json]
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const items0 = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let seed = Number(process.argv[3] || 7);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = a => a[Math.floor(rnd() * a.length)];
const DAY = 864e5;
let T = Date.UTC(2026, 11, 14, 13, 0, 0); // Mon 14 Dec 2026, 8am Toronto
const START = T;

// ---------- backend ----------
function makeSheet(rows) {
  const s = { rows };
  const width = () => Math.max(...s.rows.map(r => r.length));
  s.getLastColumn = width;
  s.getDataRange = () => ({ getValues: () => { reads++; const w = width(); return s.rows.map(r => { const x = r.slice(); while (x.length < w) x.push(''); return x.map(v => v === undefined ? '' : v); }); } });
  s.getRange = (r, c, nr = 1, nc = 1) => ({
    setValue: v => { writes++; while (s.rows.length < r) s.rows.push([]); s.rows[r - 1][c - 1] = v; },
    setValues: vals => { writes++; vals.forEach((row, i) => row.forEach((v, j) => { while (s.rows.length < r + i) s.rows.push([]); s.rows[r - 1 + i][c - 1 + j] = v; })); },
    clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (s.rows[r - 1 + i]) s.rows[r - 1 + i][c - 1 + j] = ''; },
    getValues: () => [s.rows[r - 1].slice(c - 1, c - 1 + nc)]
  });
  return s;
}
let writes = 0, reads = 0;
const sheets = {
  Items: makeSheet(JSON.parse(JSON.stringify(items0))),
  TripItems: makeSheet([['date', 'trip', 'item_id', 'bought', 'price', 'qty', 'unit', 'store', 'by', 'note']]),
  Trips: makeSheet([['trip', 'date', 'store', 'total', 'items', 'by']]),
  Stores: makeSheet([['store', 'default'], ['Maxi', true]])
};
const props = {}, cache = {};
const be = {
  SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet([[]])), getSpreadsheetTimeZone: () => 'America/Toronto' }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, getProperties: () => ({ ...props }), setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Utilities: { getUuid: () => crypto.randomUUID(), formatDate: d => d.toISOString() },
  Session: { getScriptTimeZone: () => 'America/Toronto' },
  Logger: { log() {} }, console, __now: () => T
};
vm.createContext(be);
vm.runInContext('Date.now = () => __now();', be);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script', 'Code.gs'), 'utf8'), be);
vm.runInContext('createKeys()', be);
const doPost = body => vm.runInContext('doPost', be)({ postData: { contents: body } }).text;
let maxPull = 0, maxPullAll = 0, calls = 0, skewResult = null;

// ---------- phones ----------
function phone(name, skewMs) {
  const store = {};
  const p = { name, offline: false, dropNext: false, warns: [] };
  const ctx = {
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    fetch: async (url, opts) => {
      if (p.offline) throw new TypeError('Failed to fetch');
      calls++;
      const out = doPost(opts.body);
      if (JSON.parse(opts.body).action === 'pull') maxPull = Math.max(maxPull, out.length);
      if (p.dropNext) { p.dropNext = false; throw new TypeError('Network connection was lost'); } // server did it, phone never heard back
      return { ok: true, status: 200, json: async () => JSON.parse(out) };
    },
    console, __now: () => T + skewMs, setTimeout, Promise, JSON, Math, Object, Array, Set, Map, Number, String
  };
  vm.createContext(ctx);
  vm.runInContext('Date.now = () => __now();', ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'sync.js'), 'utf8') + '\n;this.Store = Store;', ctx);
  p.Store = ctx.Store; p.store = store;
  return p;
}
const dylan = phone('Dylan', 0), lina = phone('Lina', 40000); // Lina's clock runs 40 s fast
const phones = [dylan, lina];

// ---------- household model ----------
const ESSENTIAL = /egg|oat milk|chocolate oat|bread|yogurt|cucumber|banana|dylan milk|whole milk|wipes|diaper|baby food|berries|strawberr/i;
const RARE = /mouthwash|razor|vitamin|floss|swiffer|deodorant|contact|soap|canola|soy sauce|ketchup|cilantro|vanilla|pam|bbq|buffalo|rice|peanut butter|almond butter/i;
const PERIODIC_FAST = /chicken|beef|potato|tomato|onion|carrot|cheese|tortilla|croissant|cereal|special k|cheerios|crispix|juice|coke|hummus|pasta|pizza|fries|edamame|broccoli/i;
function intervalFor(name) {
  if (ESSENTIAL.test(name)) return 6 + rnd() * 3;
  if (RARE.test(name)) return 40 + rnd() * 40;
  if (PERIODIC_FAST.test(name)) return 12 + rnd() * 14;
  return 25 + rnd() * 30;
}
const truth = {}; // id -> { interval, lastBought, base, best }
const NEW_ITEMS = [ // things a family with a ~1 year old starts buying
  { day: 3, name: 'Bananas', aisle: 'Produce & deli', typical: 1.69 },
  { day: 10, name: 'Diapers size 4', aisle: 'Baby', typical: 32.99 },
  { day: 10, name: 'Baby wipes', aisle: 'Baby', typical: 7.49 },
  { day: 21, name: 'Baby food pouches', aisle: 'Baby', typical: 1.79 },
  { day: 45, name: 'Whole milk (for baby)', aisle: 'Dairy & eggs', typical: 6.29 },
  { day: 70, name: 'Teething biscuits', aisle: 'Baby', typical: 4.99 },
  { day: 120, name: 'Diapers size 5', aisle: 'Baby', typical: 34.99 }
];
const ONE_OFFS = ['Birthday candles', 'Sunscreen', 'Paper plates', 'Batteries AA', 'Gift card', 'Painter’s tape', 'Flowers', 'Ice packs', 'Sippy cup'];

const view = p => p.Store.view();
const ids = () => view(dylan).items.map(i => i.id);
const isOn = v => v === true || v === 'TRUE';
const log = { receipts: {}, trips: [], expectTotal: {}, lines: 0, toggles: 0, adds: 0, lost: 0, offlineTrips: 0 };

async function syncAll() { for (const p of phones) { await p.Store.sync(); } }
async function act(p, c) { p.Store.change(c); await p.Store.sync(); if (p.Store.status.warn) p.warns.push(p.Store.status.warn); }

async function main() {
  await dylan.Store.setup('https://script.google.com/macros/s/AKfycbSIMULATIONsimulation000/exec', props.KEY_Dylan);
  await lina.Store.setup('https://script.google.com/macros/s/AKfycbSIMULATIONsimulation000/exec', props.KEY_Lina);
  view(dylan).items.forEach(i => { truth[i.id] = { interval: intervalFor(i.item), lastBought: START - rnd() * 20 * DAY,
    base: Number(i.typical) || 3 + rnd() * 6, best: Number(i.best) || null }; });

  for (let day = 0; day < 182; day++) {
    const dayStart = START + day * DAY;
    const dow = new Date(dayStart).getUTCDay();
    // hand edits to the sheet (what people really do)
    if (day === 40) sheets.Items.rows.push(['', 'Coffee filters', 'Pantry', true, '', '', 2.99]);            // typed in, no id
    if (day === 75) { const r = sheets.Items.rows.find(x => x[1] === 'Potatoes'); r[5] = 'bag'; }          // unit the app doesn't know
    if (day === 90) { const r = sheets.Items.rows.find(x => x[1] === 'Hummus'); r[8] = 42; }                 // a number in the note column
    // new regular items appear
    for (const n of NEW_ITEMS.filter(n => n.day === day)) {
      T = dayStart + 3600e3 * (9 + rnd() * 10);
      const p = pick(phones);
      const id = n.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28) + '-' + Math.random().toString(36).slice(2, 6);
      await act(p, { type: 'add', item: { id, name: n.name, aisle: n.aisle, unit: 'each', typical: n.typical, need: true } });
      truth[id] = { interval: ESSENTIAL.test(n.name) || /diaper|pouch/i.test(n.name) ? 7 : 30, lastBought: dayStart, base: n.typical, best: null };
      log.adds++;
    }
    if (day === 125) { // moved up a diaper size: retire the old one
      const old = view(dylan).items.find(i => i.item === 'Diapers size 4');
      T = dayStart + 3600e3 * 20; await act(lina, { type: 'set', itemId: old.id, field: 'archived', value: true });
      truth[old.id].retired = true;
    }
    // through the day: switch on what's running low (sometimes both of you at once)
    for (const it of view(dylan).items) {
      const t = truth[it.id]; if (!t || t.retired || isOn(it.archived)) continue;
      if (!isOn(it.need) && (dayStart - t.lastBought) / DAY > t.interval * (0.8 + rnd() * 0.4) && rnd() < 0.6) {
        T = dayStart + 3600e3 * (7 + rnd() * 14);
        const p = pick(phones);
        await act(p, { type: 'set', itemId: it.id, field: 'need', value: true }); log.toggles++;
        if (rnd() < 0.05) { const q = p === dylan ? lina : dylan; T += 20e3; await act(q, { type: 'set', itemId: it.id, field: 'need', value: true }); }
      }
    }
    if (rnd() < 0.03) { // changed your mind
      const on = view(lina).items.filter(i => isOn(i.need));
      if (on.length) { T = dayStart + 3600e3 * 21; await act(lina, { type: 'set', itemId: pick(on).id, field: 'need', value: false }); }
    }
    if (rnd() < 0.04) { // edit a note
      const it = pick(view(dylan).items); T = dayStart + 3600e3 * 20;
      await act(dylan, { type: 'set', itemId: it.id, field: 'note', value: pick(['only if on sale', 'big pack', 'check expiry', 'No Name brand ok', '']) });
    }
    // trips: big shop Saturday, sometimes a small one midweek
    if (dow === 6 || (dow === 3 && rnd() < 0.4)) await shop(dayStart, dow === 6);
    if (rnd() < 0.5) { T = dayStart + 3600e3 * 22; await syncAll(); }
  }
  T += DAY; await syncAll(); await syncAll();
  // Lina's clock is 40 s fast. She switches eggs on; 20 real seconds later Dylan switches them off. Dylan should win.
  const eggs = view(dylan).items.find(i => i.id === 'eggs-30-pack');
  T += 3600e3; await act(lina, { type: 'set', itemId: eggs.id, field: 'need', value: true });
  T += 20e3; await act(dylan, { type: 'set', itemId: eggs.id, field: 'need', value: false });
  await syncAll();
  skewResult = view(lina).items.find(i => i.id === eggs.id).need;
  return verify();
}

async function shop(dayStart, big) {
  const p = rnd() < 0.55 ? dylan : lina;
  T = dayStart + 3600e3 * (big ? 10 : 18);
  await p.Store.sync();
  const v = view(p);
  const needed = v.items.filter(i => isOn(i.need) && !isOn(i.archived));
  if (!needed.length) return;
  const signal = rnd() < 0.3; // poor signal in the store
  if (signal) { p.offline = true; log.offlineTrips++; }
  const tripId = 'T-' + new Date(dayStart).toISOString().slice(0, 10).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6);
  const lines = [];
  // one-off added in the store
  if (rnd() < 0.3) {
    const name = pick(ONE_OFFS);
    const dup = v.items.find(i => String(i.item).toLowerCase() === name.toLowerCase());
    if (dup) { p.Store.change({ type: 'set', itemId: dup.id, field: 'archived', value: false }); p.Store.change({ type: 'set', itemId: dup.id, field: 'need', value: true }); needed.push(dup); }
    else {
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28) + '-' + Math.random().toString(36).slice(2, 6);
      p.Store.change({ type: 'add', item: { id, name, aisle: 'Other', need: true } });
      truth[id] = { interval: 999, lastBought: dayStart, base: 4 + rnd() * 10, best: null, oneOff: true };
      needed.push({ id, item: name, unit: '', qty: '' });
    }
  }
  let total = 0;
  const units = ['100 g', '100 ml', 'kg', 'lb', 'each'];
  for (const it of needed) {
    const t = truth[it.id] || (truth[it.id] = { interval: 30, lastBought: dayStart, base: Number(it.typical) || 5, best: null });
    const bought = rnd() < 0.93;                 // sometimes out of stock
    let price = '';
    if (bought && rnd() < 0.85) {                // usually you type a price
      const sale = rnd() < 0.2;
      const drift = 1 + (dayStart - START) / DAY / 182 * 0.04; // ~4% food inflation over 6 months
      price = Math.round(t.base * drift * (sale ? 0.7 + rnd() * 0.15 : 0.95 + rnd() * 0.15) * 100) / 100;
      if (rnd() < 0.005) price = 749;            // fat finger: 7.49 typed as 749 -> app refuses (>999 cap is the app's; server keeps it)
    }
    const qty = bought ? (rnd() < 0.15 ? 2 + Math.floor(rnd() * 3) : (Number(it.qty) || 1)) : '';   // stocking up on a sale
    if (price !== '') total += Math.round(price * qty * 100) / 100;
    const up = price !== '' && rnd() < 0.3 ? Math.round(price / (2 + rnd() * 8) * 1000) / 1000 : '';  // read the shelf tag sometimes
    const pu = up === '' ? '' : (t.pu || (t.pu = units[Math.floor(rnd() * units.length)]));
    if (bought) t.lastBought = dayStart;
    const unit = ['', 'each', 'lb', '100 g', '100 ml'].includes(it.unit) ? (it.unit || '') : '';
    lines.push({ itemId: it.id, bought, price, qty, unit, unitPrice: up, priceUnit: pu });
  }
  const keepOneOff = rnd() < 0.3;
  const receipt = rnd() < 0.6 ? Math.round(total * (1.02 + rnd() * 0.06) * 100) / 100 : '';
  log.receipts[tripId] = receipt;
  p.Store.change({ type: 'finishTrip', trip: { id: tripId, date: new Date(dayStart).toISOString().slice(0, 10), store: rnd() < 0.9 ? 'Maxi' : 'Costco', receiptTotal: receipt, lines } });
  needed.filter(i => truth[i.id] && truth[i.id].oneOff && !keepOneOff).forEach(i => p.Store.change({ type: 'set', itemId: i.id, field: 'archived', value: true }));
  log.trips.push(tripId); log.expectTotal[tripId] = Math.round(total * 100) / 100; log.lines += lines.length;
  if (!signal && rnd() < 0.08) { p.dropNext = true; log.lost++; } // the reply gets lost on the way back
  await p.Store.sync();
  if (signal) { T += 3600e3 * (0.3 + rnd() * 3); p.offline = false; await p.Store.sync(); } // back home
  if (p.Store.pending) await p.Store.sync();
  if (p.Store.status.warn) p.warns.push(p.Store.status.warn);
}

function verify() {
  const res = []; const ok = (c, m) => { assert.ok(c, m); res.push(m); };
  const rows = name => { const r = sheets[name].rows; return r.slice(1).filter(x => x.some(v => v !== '' && v != null)).map(x => Object.fromEntries(r[0].map((h, i) => [h, x[i]]))); };
  const Items = rows('Items'), Trips = rows('Trips'), TI = rows('TripItems');
  ok(dylan.Store.pending === 0 && lina.Store.pending === 0, 'both phones fully synced, nothing left in a queue');
  ok(Trips.length === log.trips.length, 'every trip saved exactly once (' + Trips.length + ' trips, ' + log.lost + ' with a lost reply, ' + log.offlineTrips + ' finished offline)');
  ok(new Set(Trips.map(t => t.trip)).size === Trips.length, 'no duplicate trips');
  ok(TI.length === log.lines, 'every trip line saved (' + TI.length + ' lines)');
  const bad = Trips.filter(t => Math.abs(t.total - log.expectTotal[t.trip]) > 0.005 && !TI.some(l => l.trip === t.trip && l.price === 749));
  ok(bad.length === 0, 'every trip total matches what the phone showed');
  for (const t of Trips) {
    const ls = TI.filter(l => l.trip === t.trip);
    const sum = ls.reduce((s, l) => s + (typeof l.line_total === 'number' ? l.line_total : 0), 0);
    assert.ok(Math.abs(sum - t.total) < 0.011, 'trip total = sum of its line totals ' + t.trip);
    ls.forEach(l => { if (l.bought && typeof l.price === 'number') assert.ok(Math.abs(l.line_total - l.price * (l.qty || 1)) < 0.006, 'line total = price x qty'); });
    assert.equal(t.receipt_total, log.receipts[t.trip], 'receipt total kept ' + t.trip);
  }
  res.push('every trip total equals the sum of price \u00d7 qty for its lines; receipt totals kept (' + Trips.filter(t => t.receipt_total !== '').length + ' trips)');
  ok(TI.filter(l => l.qty > 1).length > 0, 'multi-quantity lines saved (' + TI.filter(l => l.qty > 1).length + ')');
  // the price summary every phone gets must match the full history
  const stats = vm.runInContext('pull_', be)(false).data.priceStats;
  let checked = 0;
  for (const [id, st] of Object.entries(stats)) {
    const mine = TI.filter(l => l.item_id === id && l.bought === true);
    const ps = mine.filter(l => typeof l.price === 'number' && l.price > 0).map(l => l.price);
    if (ps.length) { assert.equal(st.lastPrice, ps[ps.length - 1]); assert.equal(st.lowPrice, Math.min(...ps)); assert.equal(st.n, ps.length); }
    const us = mine.filter(l => typeof l.unit_price === 'number' && l.price_unit);
    if (us.length) { const u = us[us.length - 1].price_unit; let run = []; us.forEach(l => { if (l.price_unit !== (run[0] || {}).price_unit) run = []; run.push(l); });
      assert.equal(st.unit, u); assert.equal(st.lastUnit, run[run.length - 1].unit_price); assert.equal(st.bestUnit, Math.min(...run.map(l => l.unit_price))); }
    checked++;
  }
  ok(checked > 50, 'price summary matches full history for all ' + checked + ' items');
  ok(new Set(Items.map(i => i.id)).size === Items.length && Items.every(i => /^[a-z0-9-]{1,40}$/.test(i.id)), 'all ' + Items.length + ' item ids valid and unique (incl. one typed into the sheet with no id)');
  const sv = vm.runInContext('pull_', be)(false).data.Items.map(i => JSON.stringify([i.id, i.need, i.archived, i.note]));
  const dv = view(dylan).items.map(i => JSON.stringify([i.id, i.need, i.archived, i.note]));
  const lv = view(lina).items.map(i => JSON.stringify([i.id, i.need, i.archived, i.note]));
  ok(JSON.stringify(sv) === JSON.stringify(dv) && JSON.stringify(dv) === JSON.stringify(lv), 'both phones show exactly what the sheet says');
  ok(dylan.warns.length + lina.warns.length === 0, 'no change was ever rejected (' + JSON.stringify(dylan.warns.concat(lina.warns)).slice(0, 200) + ')');
  ok(Items.filter(i => /^Diapers size 4/.test(i.item))[0].archived === true, 'retired item stays removed');
  ok(skewResult === false, 'later change wins even with a phone clock 40 s fast');
  const potatoLines = TI.filter(l => l.item_id === 'potatoes' && l.date > '2027-02-27');
  ok(potatoLines.every(l => l.unit === ''), 'hand-typed unit "bag" did not break any trip (' + potatoLines.length + ' potato lines after it)');

  // frequency classes from trip history (prototype for the Prices tab)
  const byItem = {};
  const tripDates = Object.fromEntries(Trips.map(t => [t.trip, t.date]));
  TI.forEach(l => { (byItem[l.item_id] = byItem[l.item_id] || new Set()).add(tripDates[l.trip]); });
  const classes = { Essential: 0, Periodic: 0, Infrequent: 0, 'One-off': 0 };
  let agree = 0, judged = 0;
  for (const [id, ds] of Object.entries(byItem)) {
    const d = [...ds].sort(); let cls;
    if (d.length === 1) cls = 'One-off';
    else { const gap = (Date.parse(d[d.length - 1]) - Date.parse(d[0])) / DAY / (d.length - 1); cls = gap <= 10 ? 'Essential' : gap <= 42 ? 'Periodic' : 'Infrequent'; }
    classes[cls]++;
    const t = truth[id]; if (t && !t.oneOff && d.length > 1) { judged++; const want = t.interval <= 10 ? 'Essential' : t.interval <= 42 ? 'Periodic' : 'Infrequent'; if (want === cls) agree++; }
  }
  const bought = {};
  TI.filter(l => l.bought === true).forEach(l => { (bought[l.item_id] = bought[l.item_id] || new Set()).add(tripDates[l.trip]); });
  let agree2 = 0, judged2 = 0, unlabeled = 0;
  for (const [id, ds] of Object.entries(bought)) {
    const d = [...ds].sort(); const t = truth[id]; if (!t || t.oneOff) continue;
    if (d.length < 3) { unlabeled++; continue; }
    const gap = (Date.parse(d[d.length - 1]) - Date.parse(d[0])) / DAY / (d.length - 1);
    const cls = gap <= 10 ? 'Essential' : gap <= 42 ? 'Periodic' : 'Infrequent';
    const want = t.interval <= 10 ? 'Essential' : t.interval <= 42 ? 'Periodic' : 'Infrequent';
    judged2++; if (want === cls) agree2++;
  }
  const allPull = doPost(JSON.stringify({ key: props.KEY_Dylan, action: 'pull', include: ['TripItems'] })).length;
  const spend = {}; Trips.forEach(t => { const m = String(t.date).slice(0, 7); spend[m] = Math.round(((spend[m] || 0) + t.total) * 100) / 100; });
  return { checks: res, classes, classAgreement: Math.round(agree / judged * 100) + '% of ' + judged + ' items',
    classAgreementBoughtOnlyMin3: Math.round(agree2 / judged2 * 100) + '% of ' + judged2 + ' items (' + unlabeled + ' not labelled yet)',
    trips: Trips.length, lines: TI.length, items: Items.length, backendCalls: calls, sheetWrites: writes, sheetReads: reads,
    normalPullKB: Math.round(maxPull / 1024), pullWithHistoryKB: Math.round(allPull / 1024), monthlySpend: spend };
}

main().then(r => {
  if (process.argv[4]) fs.writeFileSync(process.argv[4], JSON.stringify({ Items: sheets.Items.rows, TripItems: sheets.TripItems.rows, Trips: sheets.Trips.rows, Stores: sheets.Stores.rows }));
  console.log(JSON.stringify(r, null, 1)); console.log('SIMULATION PASSED');
}).catch(e => { console.error(e); process.exit(1); });
