// Runs the real apps-script/Code.gs against an in-memory fake spreadsheet, for local testing.
// Usage: node tests/mock-backend.js <items.json> [port]
// POST /exec -> doPost, GET /state -> raw sheet rows, POST /keys -> { Dylan, Lina }
const fs = require('fs'), vm = require('vm'), http = require('http'), path = require('path'), crypto = require('crypto');
const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const items = Array.isArray(input) ? input : input.Items;
const port = Number(process.argv[3] || 8788);

function makeSheet(rows) {
  const s = { rows };
  const width = () => Math.max(...s.rows.map(r => r.length));
  s.getLastColumn = width;
  s.getDataRange = () => ({ getValues: () => { const w = width(); return s.rows.map(r => { const x = r.slice(); while (x.length < w) x.push(''); return x.map(v => v === undefined ? '' : v); }); } });
  s.getRange = (r, c, nr = 1, nc = 1) => ({
    setValue: v => { while (s.rows.length < r) s.rows.push([]); s.rows[r - 1][c - 1] = v; },
    setValues: vals => vals.forEach((row, i) => row.forEach((v, j) => { while (s.rows.length < r + i) s.rows.push([]); s.rows[r - 1 + i][c - 1 + j] = v; })),
    clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (s.rows[r - 1 + i]) s.rows[r - 1 + i][c - 1 + j] = ''; },
    getValues: () => [s.rows[r - 1].slice(c - 1, c - 1 + nc)]
  });
  return s;
}
const sheets = {
  Items: makeSheet(items),
  TripItems: makeSheet([['date', 'trip', 'item_id', 'bought', 'price', 'qty', 'unit', 'store', 'by', 'note']]),
  Trips: makeSheet([['trip', 'date', 'store', 'total', 'items', 'by']]),
  Stores: makeSheet([['store', 'default'], ['Maxi', true]])
};
if (!Array.isArray(input)) ['TripItems', 'Trips', 'Stores'].forEach(n => { if (input[n]) sheets[n] = makeSheet(input[n]); });
const props = {}, cache = {};
const ctx = {
  SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet([[]])), getSpreadsheetTimeZone: () => 'America/Toronto' }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, getProperties: () => ({ ...props }), setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Utilities: { getUuid: () => crypto.randomUUID(), formatDate: d => d.toISOString() },
  Session: { getScriptTimeZone: () => 'America/Toronto' },
  Logger: { log() {} }, console
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8'), ctx);
vm.runInContext('createKeys()', ctx);

http.createServer((req, res) => {
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', () => {
    const send = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };
    if (req.url === '/exec' && req.method === 'POST') return send(vm.runInContext('doPost', ctx)({ postData: { contents: body } }).text);
    if (req.url === '/state') return send({ sheets: Object.fromEntries(Object.entries(sheets).map(([k, s]) => [k, s.rows])) });
    if (req.url === '/keys') return send({ Dylan: props.KEY_Dylan, Lina: props.KEY_Lina });
    if (req.url === '/addrow' && req.method === 'POST') { sheets.Items.rows.push(JSON.parse(body)); return send({ ok: true }); } // test only: a row typed into the sheet
    res.writeHead(404); res.end();
  });
}).listen(port, () => console.log('mock backend on ' + port));
