'use strict';
// Groceries app UI. All text from the sheet is inserted as text (never as HTML).
(() => {
  const APP_VERSION = '1.1.0';
  const UNITS = [['', 'None'], ['each', 'Each'], ['lb', 'lb'], ['100 g', '100 g'], ['100 ml', '100 ml']];
  const TRIP_KEY = 'gro.trip';
  const root = document.getElementById('app');
  const ui = { tab: 'list', filter: 'all', q: '', screen: null, sheet: null, shopDirty: false };
  const els = {};
  let trip = loadTrip(); // { id, store, started, lines: { itemId: { got, price } }, added: [itemId] }

  // ---------- tiny DOM helpers ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const ICONS = {
    plus: 'M12 5v14M5 12h14',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    cart: 'M3 4h2l2.5 12h11L21 7H6.5M9 20.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM17 20.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
    check: 'M5 12l5 5L20 7'
  };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'icon');
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', ICONS[name]);
    s.append(p); return s;
  }
  const isOn = v => v === true || v === 'TRUE';
  const isNum = v => v !== '' && v != null && isFinite(Number(v));
  const money = n => '$' + Number(n).toFixed(2);
  const unitSuffix = u => (!u || u === 'each') ? '' : '/' + u;
  const sortKey = i => isNum(i.sort) ? Number(i.sort) : 1e9; // rows typed into the sheet without a sort go last
  const bySort = (a, b) => sortKey(a) - sortKey(b);

  function toast(msg) {
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const t = h('div', { class: 'toast', role: 'status', text: msg });
    document.body.append(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
  }

  // ---------- trip storage (this phone only until Finish) ----------
  function loadTrip() { try { return JSON.parse(localStorage.getItem(TRIP_KEY)); } catch (e) { return null; } }
  function saveTrip() { try { if (trip) localStorage.setItem(TRIP_KEY, JSON.stringify(trip)); else localStorage.removeItem(TRIP_KEY); } catch (e) {} }
  function today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function defaultStore(v) { const s = (v && v.stores) || []; const d = s.find(x => isOn(x.default)) || s[0]; return d ? String(d.store) : 'Maxi'; }
  function ensureTrip() {
    if (!trip) {
      trip = { id: 'T-' + today().replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6), store: ui.pendingStore || defaultStore(Store.view()),
        started: Date.now(), lines: {}, added: [] };
      saveTrip();
    }
    return trip;
  }
  function line(id) { const t = ensureTrip(); return t.lines[id] || (t.lines[id] = { got: false, price: '' }); }
  function rawPrice(l) { const t = String(l && l.price || '').trim().replace('$', '').replace(',', '.'); if (!t) return null; const n = Number(t); return isFinite(n) ? n : NaN; }
  function priceOf(l) { const n = rawPrice(l); return n != null && n > 0 && n <= 999 ? Math.round(n * 100) / 100 : null; }

  // ---------- setup screen ----------
  function buildSetup() {
    ui.screen = 'setup'; closeSheet();
    const url = h('input', { id: 'su-url', type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'https://script.google.com/macros/s/…/exec' });
    const key = h('input', { id: 'su-key', type: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Paste your key' });
    const show = h('button', { type: 'button', class: 'link', text: 'Show', onclick: () => { key.type = key.type === 'password' ? 'text' : 'password'; show.textContent = key.type === 'password' ? 'Show' : 'Hide'; } });
    const err = h('p', { class: 'error', role: 'alert' });
    const go = h('button', { type: 'submit', class: 'primary', text: 'Connect' });
    const form = h('form', { class: 'setup', onsubmit: async e => {
      e.preventDefault(); err.textContent = ''; go.disabled = true; go.textContent = 'Connecting…';
      try { await Store.setup(url.value, key.value); buildMain(); Store.sync(); }
      catch (x) { err.textContent = x.message; go.disabled = false; go.textContent = 'Connect'; }
    } },
      h('img', { src: 'icons/icon-192.png', alt: '', class: 'setup-icon' }),
      h('h1', { text: 'Set up Groceries' }),
      h('p', { class: 'muted', text: 'One time on each phone. Use your own key, so changes show your name.' }),
      h('label', { for: 'su-url', text: 'Web app link' }), url,
      h('div', { class: 'labelrow' }, h('label', { for: 'su-key', text: 'Your key' }), show), key,
      err, go
    );
    root.replaceChildren(form);
  }

  // ---------- main screen (List + Shop tabs) ----------
  function statusPill() { return h('button', { type: 'button', class: 'status', onclick: () => Store.sync() }); }

  function buildMain() {
    ui.screen = 'main';
    // List view
    els.count = h('div', { class: 'sub' });
    els.status = statusPill();
    els.warn = h('div', { class: 'warn', role: 'status' });
    els.search = h('input', { type: 'search', placeholder: 'Search items', 'aria-label': 'Search items', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'search',
      oninput: e => { ui.q = e.target.value; renderList(); } });
    els.chipAll = h('button', { type: 'button', class: 'chip', onclick: () => { ui.filter = 'all'; render(); } });
    els.chipNeed = h('button', { type: 'button', class: 'chip', onclick: () => { ui.filter = 'need'; render(); } });
    els.list = h('main', { class: 'list' });
    els.listView = h('div', { class: 'view' },
      h('header', { class: 'top' },
        h('div', { class: 'titlerow' },
          h('div', null, h('h1', { text: 'Groceries' }), els.count),
          h('div', { class: 'toprt' }, els.status,
            h('button', { type: 'button', class: 'iconbtn add', 'aria-label': 'Add item', onclick: () => openItem(null) }, icon('plus')),
            h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Settings', onclick: openSettings }, icon('gear')))),
        h('label', { class: 'search' }, icon('search'), els.search),
        h('div', { class: 'chips' }, els.chipAll, els.chipNeed),
        els.warn),
      els.list);

    // Shop view
    els.shopStatus = statusPill();
    els.shopTotal = h('div', { class: 'total' });
    els.shopProgress = h('div', { class: 'bar' }, h('div', { class: 'fill' }));
    els.shopCount = h('div', { class: 'sub' });
    els.storeSel = h('select', { id: 'shop-store', 'aria-label': 'Store', onchange: onStoreChange });
    els.storeNew = h('input', { id: 'shop-newstore', placeholder: 'Store name', maxlength: '40', hidden: true, 'aria-label': 'New store name',
      onchange: () => { const n = els.storeNew.value.trim(); if (n) setStore(n); } });
    els.shopList = h('main', { class: 'list shop', onfocusout: () => setTimeout(() => { if (ui.shopDirty && !shopEditing()) renderShop(); }, 0) });
    els.quick = h('input', { id: 'shop-quick', placeholder: 'Add something not on the list', autocomplete: 'off', maxlength: '80', enterkeyhint: 'done', 'aria-label': 'Add an item to this trip' });
    els.finishBtn = h('button', { type: 'button', class: 'primary finish', onclick: openFinish });
    els.discard = h('button', { type: 'button', class: 'link small', text: 'Discard trip', onclick: discardTrip });
    els.shopView = h('div', { class: 'view', hidden: true },
      h('header', { class: 'top' },
        h('div', { class: 'titlerow' },
          h('div', null, h('h1', { text: 'Shopping' }),
            h('div', { class: 'storerow' }, h('label', { for: 'shop-store', class: 'inline', text: 'Store' }), els.storeSel)),
          h('div', { class: 'toprt col' }, els.shopStatus, h('div', { class: 'totalbox' }, h('div', { class: 'sub', text: 'Running total' }), els.shopTotal))),
        els.storeNew, els.shopProgress,
        h('div', { class: 'shoprow' }, els.shopCount, els.discard)),
      els.shopList,
      h('form', { class: 'quickadd', onsubmit: e => { e.preventDefault(); quickAdd(); } }, els.quick, h('button', { type: 'submit', class: 'pill', text: 'Add' })),
      h('div', { class: 'finishbar' }, els.finishBtn));

    // Tab bar
    els.tabList = h('button', { type: 'button', class: 'tab', onclick: () => showTab('list') }, icon('list'), h('span', { text: 'List' }));
    els.tabShop = h('button', { type: 'button', class: 'tab', onclick: () => showTab('shop') }, icon('cart'), h('span', { text: 'Shop' }), els.tabBadge = h('span', { class: 'badge' }));
    const tabs = h('nav', { class: 'tabs', 'aria-label': 'Sections' }, els.tabList, els.tabShop);
    root.replaceChildren(els.listView, els.shopView, tabs);
    showTab(trip ? 'shop' : ui.tab);
  }

  function showTab(t) {
    ui.tab = t;
    els.listView.hidden = t !== 'list'; els.shopView.hidden = t !== 'shop';
    els.tabList.setAttribute('aria-current', t === 'list' ? 'page' : 'false');
    els.tabShop.setAttribute('aria-current', t === 'shop' ? 'page' : 'false');
    window.scrollTo(0, 0);
    render();
  }

  function render() {
    if (ui.screen !== 'main') return;
    const v = Store.view();
    const items = v ? v.items : [];
    const needed = items.filter(i => isOn(i.need) && !isOn(i.archived));
    let est = 0, unknown = false;
    needed.forEach(i => {
      if (isNum(i.typical) && (!i.unit || i.unit === 'each')) est += Number(i.typical) * (isNum(i.qty) && Number(i.qty) > 0 ? Number(i.qty) : 1);
      else unknown = true;
    });
    els.count.textContent = needed.length + ' needed' + (needed.length ? ' · est. ' + money(est) + (unknown ? '+' : '') : '');
    els.chipAll.textContent = 'All';
    els.chipNeed.textContent = 'Needed (' + needed.length + ')';
    els.chipAll.setAttribute('aria-pressed', String(ui.filter === 'all'));
    els.chipNeed.setAttribute('aria-pressed', String(ui.filter === 'need'));
    els.tabBadge.textContent = needed.length ? String(needed.length) : '';
    els.tabBadge.hidden = !needed.length;

    const s = Store.status, p = Store.pending;
    const map = {
      idle: ['Connecting…', 'sync'], syncing: [p ? 'Saving…' : 'Syncing…', 'sync'],
      ok: [p ? 'Saving…' : 'Synced', p ? 'sync' : 'ok'], offline: [p ? 'Offline · ' + p + ' waiting' : 'Offline', 'off'],
      auth: ['Key rejected', 'bad'], error: ['Sync problem', 'bad']
    };
    const [label, cls] = map[s.state] || ['', 'sync'];
    [els.status, els.shopStatus].forEach(b => { b.textContent = label; b.className = 'status ' + cls; b.setAttribute('aria-label', label + '. Tap to sync now'); });
    const warn = s.state === 'auth' ? 'This phone’s key was rejected. Open settings to reconnect.' : s.warn || '';
    els.warn.textContent = warn; els.warn.hidden = !warn;
    if (ui.tab === 'list') renderList(); else renderShop();
  }

  function aisleOrder(items) {
    const first = new Map();
    items.forEach(i => { const a = i.aisle || 'Other'; const s = sortKey(i); if (!first.has(a) || s < first.get(a)) first.set(a, s); });
    return [...first.keys()].sort((a, b) => first.get(a) - first.get(b));
  }

  function renderList() {
    if (ui.screen !== 'main') return;
    const v = Store.view();
    if (!v) { els.list.replaceChildren(h('p', { class: 'empty', text: 'Loading your list…' })); return; }
    const q = ui.q.trim().toLowerCase();
    const match = i => !q || [i.item, i.note].some(x => String(x || '').toLowerCase().includes(q));
    const active = v.items.filter(i => !isOn(i.archived) && match(i) && (ui.filter === 'all' || isOn(i.need)));
    const removed = q ? v.items.filter(i => isOn(i.archived) && match(i)) : [];
    const out = [];
    aisleOrder(v.items).forEach(a => {
      const rows = active.filter(i => (i.aisle || 'Other') === a).sort(bySort);
      if (rows.length) out.push(h('section', { class: 'group' }, h('h2', { text: a }), h('div', { class: 'card' }, rows.map(row))));
    });
    if (removed.length) out.push(h('section', { class: 'group' }, h('h2', { text: 'Removed from list' }), h('div', { class: 'card' }, removed.sort(bySort).map(row))));
    if (!out.length) {
      out.push(h('div', { class: 'empty' },
        h('p', { text: q ? 'Nothing matches “' + ui.q.trim() + '”.' : (ui.filter === 'need' ? 'Nothing needed right now.' : 'Your list is empty.') }),
        q ? h('button', { type: 'button', class: 'primary small', text: 'Add “' + ui.q.trim() + '”', onclick: () => openItem(null, ui.q.trim()) }) : null));
    }
    els.list.replaceChildren(...out);
  }

  function subText(i) {
    const parts = [];
    if (isNum(i.qty)) parts.push('Qty ' + Number(i.qty));
    const u = unitSuffix(i.unit);
    if (isNum(i.typical)) parts.push(money(i.typical) + u + (isNum(i.best) ? ' · best ' + money(i.best) + u : ''));
    else if (isNum(i.best)) parts.push('best ' + money(i.best) + u);
    if (i.note) parts.push(String(i.note));
    return parts.join(' · ');
  }

  function row(i) {
    const archived = isOn(i.archived), on = isOn(i.need);
    const sub = subText(i);
    const ctrl = archived
      ? h('button', { type: 'button', class: 'pill', text: 'Restore', onclick: () => { Store.change({ type: 'set', itemId: i.id, field: 'archived', value: false }); toast('Restored ' + i.item); } })
      : h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Need ' + i.item,
          onclick: () => Store.change({ type: 'set', itemId: i.id, field: 'need', value: !on }) }, h('span', { class: 'knob' }));
    return h('div', { class: 'row' + (archived ? ' archived' : '') },
      h('button', { type: 'button', class: 'row-main', onclick: () => openItem(i) },
        h('span', { class: 'name', text: i.item }), sub ? h('span', { class: 'meta', text: sub }) : null),
      ctrl);
  }

  // ---------- shopping ----------
  function shopItems(v) {
    const inTrip = id => trip && (trip.lines[id] || trip.added.includes(id));
    return v.items.filter(i => (isOn(i.need) && !isOn(i.archived)) || inTrip(i.id));
  }
  function shopEditing() { const a = document.activeElement; return !!(a && els.shopList && els.shopList.contains(a) && a.tagName === 'INPUT'); }

  function renderStoreSelect(v) {
    if (document.activeElement === els.storeSel || document.activeElement === els.storeNew) return;
    const cur = trip ? trip.store : (ui.pendingStore || defaultStore(v));
    const names = [...new Set([...(v.stores || []).map(s => String(s.store)).filter(Boolean), cur])];
    els.storeSel.replaceChildren(...names.map(n => h('option', { value: n, text: n })), h('option', { value: '__new', text: 'Other store…' }));
    els.storeSel.value = cur;
  }
  function onStoreChange() {
    if (els.storeSel.value === '__new') { els.storeNew.hidden = false; els.storeNew.focus(); return; }
    setStore(els.storeSel.value);
  }
  function setStore(n) {
    els.storeNew.hidden = true; els.storeNew.value = '';
    if (trip) { trip.store = n; saveTrip(); } else ui.pendingStore = n;
    renderShop();
  }

  function badgeFor(i, l) {
    const raw = rawPrice(l);
    if (raw != null && (isNaN(raw) || raw > 999)) return ['Check this price', 'high'];
    const p = priceOf(l);
    if (p == null || !isNum(i.typical) || (i.unit && i.unit !== 'each')) return null;
    const per = p / (isNum(i.qty) && Number(i.qty) > 0 ? Number(i.qty) : 1);
    if (isNum(i.best) && per <= Number(i.best)) return ['Best price or better', 'good'];
    if (per < Number(i.typical) - 0.005) return ['Below typical', 'ok'];
    if (per > Number(i.typical) * 1.05) return ['Above typical', 'high'];
    return null;
  }

  function renderShop() {
    if (ui.screen !== 'main' || ui.tab !== 'shop') return;
    if (shopEditing()) { ui.shopDirty = true; updateShopTotals(); return; }
    ui.shopDirty = false;
    const v = Store.view();
    if (!v) { els.shopList.replaceChildren(h('p', { class: 'empty', text: 'Loading your list…' })); return; }
    renderStoreSelect(v);
    const items = shopItems(v);
    const out = [];
    aisleOrder(v.items).forEach(a => {
      const rows = items.filter(i => (i.aisle || 'Other') === a).sort(bySort);
      if (rows.length) out.push(h('section', { class: 'group' }, h('h2', { text: a }), h('div', { class: 'card' }, rows.map(shopRow))));
    });
    if (!out.length) out.push(h('div', { class: 'empty' }, h('p', { text: 'Nothing on the list. Switch items on in List, or add one below.' })));
    els.shopList.replaceChildren(...out);
    updateShopTotals();
  }

  function updateShopTotals() {
    const v = Store.view(); if (!v) return;
    const items = shopItems(v);
    const lines = trip ? trip.lines : {};
    const got = items.filter(i => lines[i.id] && lines[i.id].got).length;
    const total = items.reduce((s, i) => s + (lines[i.id] && lines[i.id].got ? (priceOf(lines[i.id]) || 0) : 0), 0);
    els.shopTotal.textContent = money(total);
    els.shopCount.textContent = got + ' of ' + items.length + ' in cart';
    els.shopProgress.firstChild.style.width = (items.length ? Math.round(got / items.length * 100) : 0) + '%';
    els.finishBtn.textContent = 'Finish trip · ' + money(total);
    els.finishBtn.disabled = !trip;
    els.discard.hidden = !trip;
  }

  function shopRow(i) {
    const l = (trip && trip.lines[i.id]) || { got: false, price: '' };
    const sub = subText(i);
    const badge = h('span', { class: 'tag', hidden: true });
    const r = h('div', { class: 'row shoprowitem' + (l.got ? ' got' : '') });
    const check = h('button', { type: 'button', class: 'check', role: 'checkbox', 'aria-checked': String(!!l.got), 'aria-label': 'In cart: ' + i.item,
      onclick: () => { const x = line(i.id); x.got = !x.got; saveTrip(); check.setAttribute('aria-checked', String(x.got)); r.classList.toggle('got', x.got); updateShopTotals(); } },
      h('span', { class: 'box' }, icon('check')));
    const showBadge = () => { const b = badgeFor(i, trip && trip.lines[i.id]); badge.hidden = !b; if (b) { badge.textContent = b[0]; badge.className = 'tag ' + b[1]; } };
    const price = h('input', { class: 'price', inputmode: 'decimal', autocomplete: 'off', value: l.price || '', placeholder: isNum(i.typical) && (!i.unit || i.unit === 'each') ? Number(i.typical).toFixed(2) : '0.00',
      'aria-label': 'Price paid for ' + i.item,
      oninput: e => {
        const x = line(i.id); x.price = e.target.value.slice(0, 10);
        if (priceOf(x) != null && !x.got) { x.got = true; check.setAttribute('aria-checked', 'true'); r.classList.add('got'); }
        saveTrip(); showBadge(); updateShopTotals();
      } });
    showBadge();
    r.append(check,
      h('div', { class: 'row-main static' }, h('span', { class: 'name', text: i.item }), sub ? h('span', { class: 'meta', text: sub }) : null, badge),
      h('label', { class: 'pricebox' }, h('span', { text: '$', 'aria-hidden': 'true' }), price));
    return r;
  }

  function quickAdd() {
    const nm = els.quick.value.trim(); if (!nm) return;
    const v = Store.view(); if (!v) return;
    const t = ensureTrip();
    const dup = v.items.find(x => String(x.item).trim().toLowerCase() === nm.toLowerCase());
    if (dup) {
      if (isOn(dup.archived)) Store.change({ type: 'set', itemId: dup.id, field: 'archived', value: false });
      if (!isOn(dup.need)) Store.change({ type: 'set', itemId: dup.id, field: 'need', value: true });
      line(dup.id); saveTrip(); toast(dup.item + ' added to this trip');
    } else {
      const id = slug(nm);
      t.added.push(id); t.lines[id] = { got: false, price: '' }; saveTrip();
      Store.change({ type: 'add', item: { id, name: nm, aisle: 'Other', need: true } });
      toast('Added ' + nm);
    }
    els.quick.value = '';
    renderShop();
  }

  function discardTrip() {
    if (els.discard.dataset.armed !== '1') { els.discard.dataset.armed = '1'; els.discard.textContent = 'Tap again to discard'; setTimeout(() => { els.discard.dataset.armed = ''; els.discard.textContent = 'Discard trip'; }, 4000); return; }
    trip = null; saveTrip(); els.discard.dataset.armed = ''; els.discard.textContent = 'Discard trip';
    toast('Trip discarded. Your list is unchanged'); renderShop();
  }

  function openFinish() {
    if (!trip) return;
    const v = Store.view(); if (!v) return;
    const items = shopItems(v);
    const lines = items.map(i => {
      const l = trip.lines[i.id] || { got: false, price: '' };
      return { item: i, bought: !!l.got, price: l.got ? priceOf(l) : null };
    });
    const bought = lines.filter(l => l.bought), missed = lines.filter(l => !l.bought);
    const total = bought.reduce((s, l) => s + (l.price || 0), 0);
    const noPrice = bought.filter(l => l.price == null).length;
    const keep = {};
    const added = items.filter(i => trip.added.includes(i.id));
    const keepRows = added.map(i => {
      keep[i.id] = true;
      const sw = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': 'true', 'aria-label': 'Keep ' + i.item + ' on the list',
        onclick: () => { keep[i.id] = !keep[i.id]; sw.setAttribute('aria-checked', String(keep[i.id])); } }, h('span', { class: 'knob' }));
      return h('div', { class: 'needrow' }, h('div', { class: 'name', text: i.item }), sw);
    });
    const save = () => {
      Store.change({ type: 'finishTrip', trip: { id: trip.id, date: today(), store: trip.store,
        lines: lines.map(l => ({ itemId: l.item.id, bought: l.bought, price: l.price == null ? '' : l.price,
          qty: isNum(l.item.qty) ? Number(l.item.qty) : '', unit: UNITS.some(u => u[0] === l.item.unit) ? l.item.unit : '' })) } });
      added.forEach(i => { if (!keep[i.id]) Store.change({ type: 'set', itemId: i.id, field: 'archived', value: true }); });
      trip = null; saveTrip(); closeSheet();
      toast('Trip saved · ' + money(total));
      showTab('list');
    };
    openSheet('Finish trip', h('div', { class: 'form' },
      h('div', { class: 'sheet-head' }, h('button', { type: 'button', class: 'link', text: 'Back', onclick: closeSheet }), h('h2', { text: 'Finish trip' }), h('span')),
      h('div', { class: 'bigtotal', text: money(total) }),
      h('p', { class: 'muted center', text: trip.store + ' · ' + bought.length + ' bought' + (noPrice ? ' (' + noPrice + ' without a price)' : '') }),
      missed.length ? h('p', { class: 'note', text: 'Not bought, staying on the list: ' + missed.map(l => l.item.item).join(', ') }) : null,
      added.length ? h('div', null, h('div', { class: 'label', text: 'Added during this trip. Keep on your list?' }), keepRows) : null,
      h('button', { type: 'button', class: 'primary', text: 'Save trip', onclick: save }),
      h('p', { class: 'muted small center', text: 'Bought items switch off. Prices go to the TripItems tab of your sheet.' })));
  }

  // ---------- bottom sheets ----------
  function openSheet(title, body) {
    closeSheet();
    const wrap = h('div', { class: 'sheet-wrap' },
      h('div', { class: 'backdrop', onclick: closeSheet }),
      h('section', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'grip' }), body));
    document.body.append(wrap); ui.sheet = wrap;
    document.body.classList.add('noscroll');
  }
  function closeSheet() {
    if (ui.sheet) { ui.sheet.remove(); ui.sheet = null; }
    document.body.classList.remove('noscroll');
  }

  function parseNum(s, max) {
    s = String(s == null ? '' : s).trim().replace(/^\$/, '').replace(',', '.');
    if (!s) return '';
    const n = Number(s);
    if (!isFinite(n) || n < 0 || n > max) throw new Error('Check the numbers: they must be 0 or more.');
    return Math.round(n * 1000) / 1000;
  }
  function slug(name) {
    const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'item';
    return (base + '-' + Math.random().toString(36).slice(2, 6)).replace(/-+/g, '-');
  }

  function openItem(it, presetName) {
    const v = Store.view(); if (!v) return;
    const isNew = !it;
    const aisles = aisleOrder(v.items);
    const st = {
      name: isNew ? (presetName || '') : String(it.item), aisle: isNew ? '' : String(it.aisle || 'Other'), unit: isNew ? '' : String(it.unit || ''),
      typical: isNew ? '' : (isNum(it.typical) ? it.typical : ''), best: isNew ? '' : (isNum(it.best) ? it.best : ''),
      qty: isNew ? '' : (isNum(it.qty) ? it.qty : ''), note: isNew ? '' : String(it.note || ''), need: isNew ? true : isOn(it.need)
    };
    const name = h('input', { id: 'f-name', value: st.name, autocomplete: 'off', maxlength: '80', enterkeyhint: 'done' });
    const sel = h('select', { id: 'f-aisle' },
      h('option', { value: '', text: isNew ? 'Choose aisle (optional)' : 'Other' }),
      aisles.map(a => h('option', { value: a, text: a })),
      h('option', { value: '__new', text: 'New aisle…' }));
    sel.value = aisles.includes(st.aisle) ? st.aisle : '';
    const newAisle = h('input', { id: 'f-newaisle', placeholder: 'Aisle name', maxlength: '40', hidden: true, 'aria-label': 'New aisle name' });
    sel.addEventListener('change', () => { newAisle.hidden = sel.value !== '__new'; if (!newAisle.hidden) newAisle.focus(); });
    const unitBtns = UNITS.map(([val, lab]) => {
      const b = h('button', { type: 'button', class: 'seg', text: lab, 'aria-pressed': String(st.unit === val),
        onclick: () => { st.unit = val; unitBtns.forEach(x => x.setAttribute('aria-pressed', String(x === b))); } });
      return b;
    });
    const num = (id, val, label) => h('input', { id, value: val, inputmode: 'decimal', autocomplete: 'off', placeholder: label });
    const typical = num('f-typical', st.typical, '$0.00'), best = num('f-best', st.best, '$0.00'), qty = num('f-qty', st.qty, '1');
    const note = h('input', { id: 'f-note', value: st.note, autocomplete: 'off', maxlength: '200', placeholder: 'e.g. only if on sale, check expiry' });
    const needSw = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(st.need), 'aria-label': 'Need it now',
      onclick: () => { st.need = !st.need; needSw.setAttribute('aria-checked', String(st.need)); } }, h('span', { class: 'knob' }));
    const err = h('p', { class: 'error', role: 'alert' });

    function save() {
      err.textContent = '';
      try {
        const nm = name.value.trim();
        if (!nm) throw new Error('Give it a name.');
        const vals = {
          name: nm, aisle: sel.value === '__new' ? (newAisle.value.trim() || 'Other') : (sel.value || 'Other'), unit: st.unit,
          typical: parseNum(typical.value, 9999), best: parseNum(best.value, 9999), qty: parseNum(qty.value, 999),
          note: note.value.trim(), need: st.need
        };
        if (isNew) {
          const dup = v.items.find(x => String(x.item).trim().toLowerCase() === nm.toLowerCase());
          if (dup) {
            if (isOn(dup.archived)) Store.change({ type: 'set', itemId: dup.id, field: 'archived', value: false });
            if (!isOn(dup.need)) Store.change({ type: 'set', itemId: dup.id, field: 'need', value: true });
            closeSheet(); toast(dup.item + ' was already on the list — switched it on'); return;
          }
          Store.change({ type: 'add', item: { id: slug(nm), name: vals.name, aisle: vals.aisle, unit: vals.unit, typical: vals.typical,
            best: vals.best, qty: vals.qty, note: vals.note, need: vals.need } });
          closeSheet(); toast('Added ' + nm);
        } else {
          const old = { name: String(it.item), aisle: String(it.aisle || 'Other'), unit: String(it.unit || ''), typical: isNum(it.typical) ? Number(it.typical) : '',
            best: isNum(it.best) ? Number(it.best) : '', qty: isNum(it.qty) ? Number(it.qty) : '', note: String(it.note || ''), need: isOn(it.need) };
          Object.keys(vals).forEach(f => { if (vals[f] !== old[f]) Store.change({ type: 'set', itemId: it.id, field: f, value: vals[f] }); });
          closeSheet();
        }
      } catch (x) { err.textContent = x.message; }
    }

    const body = h('form', { class: 'form', onsubmit: e => { e.preventDefault(); save(); } },
      h('div', { class: 'sheet-head' },
        h('button', { type: 'button', class: 'link', text: 'Cancel', onclick: closeSheet }),
        h('h2', { text: isNew ? 'New item' : 'Edit item' }),
        h('button', { type: 'submit', class: 'link strong', text: 'Save' })),
      h('label', { for: 'f-name', text: 'Name' }), name,
      h('label', { for: 'f-aisle', text: 'Aisle' }), sel, newAisle,
      h('div', { class: 'label', id: 'f-unit-l', text: 'Priced per' }),
      h('div', { class: 'segs', role: 'group', 'aria-labelledby': 'f-unit-l' }, unitBtns),
      h('div', { class: 'grid3' },
        h('div', null, h('label', { for: 'f-typical', text: 'Typical' }), typical),
        h('div', null, h('label', { for: 'f-best', text: 'Best sale' }), best),
        h('div', null, h('label', { for: 'f-qty', text: 'Qty' }), qty)),
      h('label', { for: 'f-note', text: 'Note or buying rule' }), note,
      h('div', { class: 'needrow' }, h('div', null, h('div', { class: 'name', text: 'Need it now' }), h('div', { class: 'meta', text: 'Shows on the next trip' })), needSw),
      err,
      isNew ? null : h('button', { type: 'button', class: 'danger', text: isOn(it.archived) ? 'Restore to list' : 'Remove from list',
        onclick: () => { Store.change({ type: 'set', itemId: it.id, field: 'archived', value: !isOn(it.archived) }); closeSheet();
          toast(isOn(it.archived) ? 'Restored ' + it.item : 'Removed ' + it.item + ' (search to restore)'); } }),
      !isNew && it.updated_by ? h('p', { class: 'muted small', text: 'Last changed by ' + it.updated_by }) : null);
    openSheet(isNew ? 'New item' : 'Edit item', body);
    if (isNew && !presetName) setTimeout(() => name.focus(), 50);
  }

  function openSettings() {
    const s = Store.status;
    const when = Store.lastSync ? new Date(Store.lastSync).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never';
    let armed = false;
    const disc = h('button', { type: 'button', class: 'danger', text: 'Disconnect this phone', onclick: () => {
      if (!armed) { armed = true; disc.textContent = Store.pending || trip ? 'Tap again: unsaved changes or an open trip will be lost' : 'Tap again to disconnect'; return; }
      trip = null; saveTrip(); Store.disconnect(); buildSetup();
    } });
    openSheet('Settings', h('div', { class: 'form' },
      h('div', { class: 'sheet-head' }, h('span'), h('h2', { text: 'Settings' }), h('button', { type: 'button', class: 'link strong', text: 'Done', onclick: closeSheet })),
      h('dl', { class: 'facts' },
        h('dt', { text: 'Status' }), h('dd', { text: s.state === 'ok' ? 'Connected' : (s.error || s.state) }),
        h('dt', { text: 'Last synced' }), h('dd', { text: when }),
        h('dt', { text: 'Waiting to send' }), h('dd', { text: String(Store.pending) }),
        h('dt', { text: 'App version' }), h('dd', { text: APP_VERSION })),
      h('button', { type: 'button', class: 'primary', text: 'Sync now', onclick: () => { Store.sync(); closeSheet(); } }),
      disc,
      h('p', { class: 'muted small', text: 'Disconnecting removes the link and key from this phone. Your list stays safe in the Google Sheet.' })));
  }

  // ---------- start ----------
  Store.subscribe(() => {
    if (!Store.connected) { if (ui.screen !== 'setup') buildSetup(); return; }
    render();
  });
  if (Store.connected) { buildMain(); Store.sync(); } else buildSetup();
  setInterval(() => { if (document.visibilityState === 'visible' && Store.connected) Store.sync(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Store.connected) Store.sync(); });
  window.addEventListener('online', () => { if (Store.connected) Store.sync(); });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    // An update reloads the app once, but never on first install or while a form is open.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      if (ui.sheet || shopEditing()) { toast('Update ready: it applies next time you open the app'); return; }
      reloaded = true; location.reload();
    });
  }
})();
