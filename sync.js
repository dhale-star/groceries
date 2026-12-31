'use strict';
// Store: talks to the Apps Script backend. Keeps the last copy of the sheet plus a queue of
// changes that haven't reached Google yet, so the app works with no signal and catches up later.
const Store = (() => {
  const K = { cfg: 'gro.cfg', data: 'gro.data', queue: 'gro.queue', offset: 'gro.offset', synced: 'gro.synced', trip: 'gro.trip' };
  const URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/;
  const FIELD_COL = { name: 'item' }; // app field -> sheet column when they differ
  const listeners = new Set();

  let cfg = load(K.cfg, null);        // { url, key }
  let server = load(K.data, null);    // last data the server sent
  let queue = load(K.queue, []);      // changes not yet confirmed by the server
  let offset = load(K.offset, 0);     // server clock minus phone clock (ms)
  let lastSync = load(K.synced, 0);
  let status = { state: cfg ? 'idle' : 'setup', error: '', warn: '' };
  let running = null, again = false;

  function load(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full: keep in memory */ } }
  function emit() { listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function now() { return Date.now() + offset; }

  async function call(body, c) {
    const t0 = Date.now();
    const res = await fetch(c.url, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({}, body, { key: c.key })),
      redirect: 'follow', cache: 'no-store', credentials: 'omit'
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (json && typeof json.serverTime === 'number') {
      offset = Math.round(json.serverTime - (t0 + Date.now()) / 2);
      save(K.offset, offset);
    }
    if (!json || json.ok !== true) { const e = new Error((json && json.error) || 'bad response'); e.server = true; throw e; }
    return json;
  }

  // blank and any spelling of "other" mean no aisle
  function aisleKey(a) { const t = String(a == null ? '' : a).trim(); return !t || t.toLowerCase() === 'other' ? '' : t.toLowerCase(); }

  // Server data with not-yet-sent changes applied on top, so taps show instantly.
  function view() {
    if (!server) return null;
    // a row whose name was cleared in the sheet isn't shown
    const items = server.Items.filter(i => String(i.item == null ? '' : i.item).trim()).map(i => Object.assign({}, i));
    const trips = (server.Trips || []).slice();
    // aisle order from the Aisles tab (null with a backend older than 1.4.0: the app then orders by items)
    let aisles = Array.isArray(server.Aisles) ? server.Aisles.slice() : null;
    const byId = new Map(items.map(i => [i.id, i]));
    for (const c of queue) {
      if (c.type === 'set') {
        const it = byId.get(c.itemId);
        if (it) it[FIELD_COL[c.field] || c.field] = c.value;
      } else if (c.type === 'add' && !byId.has(c.item.id)) {
        const it = { id: c.item.id, item: c.item.name, aisle: c.item.aisle || 'Other', need: c.item.need !== false,
          qty: c.item.qty ?? '', unit: c.item.unit || '', typical: c.item.typical ?? '', best: c.item.best ?? '',
          note: c.item.note || '', sort: 1e9 + items.length, archived: !!c.item.archived, pending: true };
        items.push(it); byId.set(it.id, it);
      } else if (c.type === 'finishTrip' && !trips.some(t => t.trip === c.trip.id)) {
        // what the server will do: switch off what was bought, record the trip
        c.trip.lines.forEach(l => { const it = byId.get(l.itemId); if (it && l.bought) it.need = false; });
        const total = c.trip.lines.reduce((s, l) => s + (l.bought && typeof l.price === 'number' ? l.price * (Number(l.qty) > 0 ? Number(l.qty) : 1) : 0), 0);
        trips.push({ trip: c.trip.id, date: c.trip.date, store: c.trip.store, total: Math.round(total * 100) / 100, items: c.trip.lines.length, pending: true });
      } else if (c.type === 'aisles') {
        const seen = new Set(), list = [];
        c.order.concat(aisles || []).forEach(a => { const k = aisleKey(a); if (k && !seen.has(k)) { seen.add(k); list.push(String(a).trim()); } });
        aisles = list;
      } else if (c.type === 'renameAisle' || c.type === 'deleteAisle') {
        // what the server will do: move every item, and rename (or merge, or drop) the aisle in the list
        const fromK = aisleKey(c.type === 'deleteAisle' ? c.name : c.from), to = c.type === 'deleteAisle' ? '' : String(c.to).trim(), toK = aisleKey(to);
        items.forEach(it => { if (aisleKey(it.aisle) === fromK) it.aisle = to; });
        if (aisles) {
          const exists = toK && toK !== fromK && aisles.some(a => aisleKey(a) === toK);
          aisles = aisles.flatMap(a => aisleKey(a) !== fromK ? [a] : (toK && !exists ? [to] : []));
          if (toK && !aisles.some(a => aisleKey(a) === toK)) aisles.push(to);
        }
      }
    }
    return { items, aisles, stores: server.Stores || [], trips, tripItems: server.TripItems || [], priceStats: server.priceStats || {} };
  }

  function change(c) {
    c.id = uid(); c.ts = now();
    queue.push(c); save(K.queue, queue);
    emit(); sync();
  }

  async function sync() {
    if (!cfg) return;
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        status = { state: 'syncing', error: '', warn: status.warn }; emit();
        let warn = '';
        try {
          if (queue.length) {
            const batch = queue.slice(0, 100);
            const r = await call({ action: 'apply', changes: batch }, cfg);
            const sent = new Set(batch.map(c => c.id));
            queue = queue.filter(c => !sent.has(c.id)); save(K.queue, queue);
            const failed = (r.results || []).filter(x => !x.ok);
            if (failed.length) warn = failed.length + ' change' + (failed.length > 1 ? 's' : '') + ' not saved (' + failed[0].error + ')';
            server = r.data; save(K.data, server);
            if (queue.length) again = true;
          } else {
            const r = await call({ action: 'pull' }, cfg);
            server = r.data; save(K.data, server);
          }
          lastSync = Date.now(); save(K.synced, lastSync);
          status = { state: 'ok', error: '', warn };
        } catch (e) {
          again = false;
          if (e.server && e.message === 'unauthorized') status = { state: 'auth', error: 'Key not accepted', warn: '' };
          else if (e.server && e.message !== 'busy') status = { state: 'error', error: e.message, warn: '' };
          else status = { state: 'offline', error: e.message, warn: '' };
        }
        emit();
      } while (again);
    })();
    try { await running; } finally { running = null; }
  }

  // First-time connection from the setup screen. Nothing is saved unless the server accepts the key.
  async function setup(url, key) {
    url = (url || '').trim(); key = (key || '').trim();
    if (!URL_RE.test(url)) throw new Error('That doesn’t look like the web app link. It should start with https://script.google.com/macros/s/ and end in /exec.');
    if (!/^[a-f0-9]{32,}$/i.test(key)) throw new Error('That doesn’t look like a key. Paste the whole key from the script log.');
    let r;
    try { r = await call({ action: 'pull' }, { url, key }); }
    catch (e) {
      if (e.server && e.message === 'unauthorized') throw new Error('That key wasn’t accepted. Check you copied the whole thing.');
      throw new Error('Couldn’t reach Google. Check your connection and try again.');
    }
    cfg = { url, key }; save(K.cfg, cfg);
    server = r.data; save(K.data, server);
    queue = []; save(K.queue, queue);
    lastSync = Date.now(); save(K.synced, lastSync);
    status = { state: 'ok', error: '', warn: '' }; emit();
  }

  function disconnect() {
    Object.values(K).forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
    cfg = null; server = null; queue = []; status = { state: 'setup', error: '', warn: '' }; emit();
  }

  return {
    get connected() { return !!cfg; }, get status() { return status; }, get pending() { return queue.length; },
    get lastSync() { return lastSync; }, view, change, sync, setup, disconnect, uid,
    subscribe(f) { listeners.add(f); return () => listeners.delete(f); }
  };
})();
