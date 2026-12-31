'use strict';
// Groceries app UI. All text from the sheet is inserted as text (never as HTML).
(() => {
  const APP_VERSION = '1.4.0';
  const UNITS = [['', 'None'], ['each', 'Each'], ['lb', 'lb'], ['100 g', '100 g'], ['100 ml', '100 ml']];
  const TRIP_KEY = 'gro.trip';
  const root = document.getElementById('app');
  const ui = { tab: 'list', filter: 'all', q: '', screen: null, sheet: null, shopDirty: false, expanded: new Set(), canon: new Map() };
  const els = {};
  let trip = loadTrip(); // { id, store, started, lines: { itemId: { got, price, qty, unitPrice, priceUnit } }, added: [itemId] }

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
  // 'Other' = no aisle. Spellings that differ only in letter case show under the Aisles list's spelling.
  const aisleOf = i => { const a = String(i.aisle == null ? '' : i.aisle).trim(); return !a || a.toLowerCase() === 'other' ? 'Other' : (ui.canon.get(a.toLowerCase()) || a); };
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
    els.shopTotal = h('div', { class: 'total num' });
    els.shopProgress = h('div', { class: 'strip', role: 'img' });
    els.shopCount = h('div', { class: 'sub' });
    els.storeSel = h('select', { id: 'shop-store', 'aria-label': 'Store', onchange: onStoreChange });
    els.storeNew = h('input', { id: 'shop-newstore', class: 'newstore', placeholder: 'New store name', maxlength: '40', hidden: true, 'aria-label': 'New store name',
      onchange: () => { const n = els.storeNew.value.trim(); if (n) setStore(n); } });
    els.shopList = h('main', { class: 'list shop', onfocusout: () => { if (ui.shopDirty) scheduleShop(); } });
    const startOn = e => {
      const rowEl = e.target.closest && e.target.closest('[data-id]'); if (!rowEl) return;
      let closed = false;
      ui.expanded.forEach(id => { if (id !== rowEl.dataset.id) { ui.expanded.delete(id); closed = true; } });
      if (closed) { ui.shopDirty = true; scheduleShop(); }
    };
    els.shopList.addEventListener('focusin', startOn); els.shopList.addEventListener('click', startOn, true);
    els.quick = h('input', { id: 'shop-quick', placeholder: 'Add something not on the list', autocomplete: 'off', maxlength: '80', enterkeyhint: 'done', 'aria-label': 'Add an item to this trip' });
    els.finishBtn = h('button', { type: 'button', class: 'primary finish', hidden: true, onclick: openFinish });
    els.discard = h('button', { type: 'button', class: 'link small', text: 'Discard trip', onclick: discardTrip });
    els.quickForm = h('form', { class: 'quickadd', onsubmit: e => { e.preventDefault(); quickAdd(); } }, els.quick, h('button', { type: 'submit', class: 'pill', text: 'Add' }));
    els.shopView = h('div', { class: 'view', hidden: true },
      h('header', { class: 'top shoptop' },
        h('div', { class: 'titlerow' },
          h('h1', { text: 'Shopping' }),
          h('div', { class: 'storerow' }, h('label', { for: 'shop-store', class: 'inline', text: 'Store' }), els.storeSel),
          h('div', { class: 'totalbox' }, h('div', { class: 'sub', text: 'Before tax' }), els.shopTotal)),
        els.storeNew, els.shopProgress,
        h('div', { class: 'shoprow' }, els.shopCount, els.shopStatus, els.discard)),
      els.shopList);

    // Tab bar
    els.tabList = h('button', { type: 'button', class: 'tab', onclick: () => showTab('list') }, icon('list'), h('span', { text: 'List' }));
    els.tabShop = h('button', { type: 'button', class: 'tab', onclick: () => showTab('shop') }, icon('cart'), h('span', { text: 'Shop' }), els.tabBadge = h('span', { class: 'badge' }));
    const tabs = h('nav', { class: 'tabs', 'aria-label': 'Sections' }, els.tabList, els.tabShop, els.finishBtn);
    root.replaceChildren(els.listView, els.shopView, tabs);
    showTab(trip ? 'shop' : ui.tab);
  }

  function showTab(t) {
    ui.tab = t;
    els.listView.hidden = t !== 'list'; els.shopView.hidden = t !== 'shop';
    els.tabList.setAttribute('aria-current', t === 'list' ? 'page' : 'false');
    els.tabShop.setAttribute('aria-current', t === 'shop' ? 'page' : 'false');
    els.finishBtn.hidden = t !== 'shop';
    window.scrollTo(0, 0);
    render(true);
  }

  // now = true when your own tap caused this (draw immediately); syncs and other background updates wait for safe moments
  function render(now) {
    if (ui.screen !== 'main') return;
    const v = Store.view();
    const items = v ? v.items : [];
    const needed = items.filter(i => isOn(i.need) && !isOn(i.archived));
    let est = 0, unknown = false;
    const stats = v ? v.priceStats : {};
    needed.forEach(i => {
      const each = !i.unit || i.unit === 'each';
      const p = isNum(i.typical) ? Number(i.typical) : (stats[i.id] && stats[i.id].lastPrice);
      if (each && p) est += p * (isNum(i.qty) && Number(i.qty) > 0 ? Number(i.qty) : 1);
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
    if (ui.tab === 'list') renderList(); else if (now === true) renderShop(); else renderShopSoon();
  }

  // Aisles in store order: the Aisles list first (Settings › Aisles), then any other aisle an item uses, 'Other' last.
  function aisleOrder(v) {
    ui.canon = new Map((v.aisles || []).map(a => [String(a).trim().toLowerCase(), String(a).trim()]));
    const first = new Map();
    v.items.forEach(i => { const a = aisleOf(i); const s = sortKey(i); if (!first.has(a) || s < first.get(a)) first.set(a, s); });
    const listed = (v.aisles || []).map(a => String(a).trim()).filter(a => a && a.toLowerCase() !== 'other');
    const rest = [...first.keys()].filter(a => a !== 'Other' && !ui.canon.has(a.toLowerCase())).sort((a, b) => first.get(a) - first.get(b));
    return listed.concat(rest, first.has('Other') ? ['Other'] : []);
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
    aisleOrder(v).forEach(a => {
      const rows = active.filter(i => aisleOf(i) === a).sort(bySort);
      if (rows.length) out.push(h('section', { class: 'group' }, h('h2', { text: a }), h('div', { class: 'card' }, rows.map(i => row(i, v.priceStats)))));
    });
    if (removed.length) out.push(h('section', { class: 'group' }, h('h2', { text: 'Removed from list' }), h('div', { class: 'card' }, removed.sort(bySort).map(i => row(i, v.priceStats)))));
    if (!out.length) {
      out.push(h('div', { class: 'empty' },
        h('p', { text: q ? 'Nothing matches “' + ui.q.trim() + '”.' : (ui.filter === 'need' ? 'Nothing needed right now.' : 'Your list is empty.') }),
        q ? h('button', { type: 'button', class: 'primary small', text: 'Add “' + ui.q.trim() + '”', onclick: () => openItem(null, ui.q.trim()) }) : null));
    }
    els.list.replaceChildren(...out);
  }

  function subText(i, st) {
    const parts = [];
    if (isNum(i.qty)) parts.push('Qty ' + Number(i.qty));
    const u = unitSuffix(i.unit);
    if (isNum(i.typical)) parts.push(money(i.typical) + u + (isNum(i.best) ? ' · best ' + money(i.best) + u : ''));
    else if (isNum(i.best)) parts.push('best ' + money(i.best) + u);
    if (st && st.lastPrice) parts.push('last paid ' + money(st.lastPrice));
    if (i.note) parts.push(String(i.note));
    return parts.join(' · ');
  }

  function row(i, stats) {
    const archived = isOn(i.archived), on = isOn(i.need);
    const sub = subText(i, stats && stats[i.id]);
    const ctrl = archived
      ? h('button', { type: 'button', class: 'pill', text: 'Restore', onclick: () => { Store.change({ type: 'set', itemId: i.id, field: 'archived', value: false }); toast('Restored ' + i.item); } })
      : h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Need ' + i.item,
          onclick: () => Store.change({ type: 'set', itemId: i.id, field: 'need', value: !on }) }, h('span', { class: 'knob' }));
    return h('div', { class: 'row' + (archived ? ' archived' : on ? ' on' : ' off') },
      h('button', { type: 'button', class: 'row-main', onclick: () => openItem(i) },
        h('span', { class: 'name', text: i.item }), sub ? h('span', { class: 'meta', text: sub }) : null),
      ctrl);
  }

  // ---------- shopping ----------
  const PRICE_UNITS = ['100 g', '100 ml', 'kg', 'lb', 'each'];
  function shopItems(v) {
    const inTrip = id => trip && (trip.lines[id] || trip.added.includes(id));
    return v.items.filter(i => (isOn(i.need) && !isOn(i.archived)) || inTrip(i.id));
  }
  function shopEditing() { const a = document.activeElement; return !!(a && a !== els.quick && els.shopList && els.shopList.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'SELECT')); }
  // quantity for a line: what you set in the store, else the list's quantity, else 1
  function qtyOf(i, l) { return l && isNum(l.qty) && Number(l.qty) > 0 ? Number(l.qty) : (isNum(i.qty) && Number(i.qty) > 0 ? Number(i.qty) : 1); }
  function lineTotal(i, l) { const p = priceOf(l); return p == null ? 0 : Math.round(p * qtyOf(i, l) * 100) / 100; }
  function unitOf(l) { const n = Number(String(l && l.unitPrice || '').trim().replace('$', '').replace(',', '.')); return String(l && l.unitPrice || '').trim() && isFinite(n) && n > 0 && n <= 9999 ? n : null; }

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

  // compares the shelf price (per item) with the typical/best on the list
  function badgeFor(i, l) {
    const raw = rawPrice(l);
    if (raw != null && (isNaN(raw) || raw > 999)) return ['Check this price', 'high'];
    const p = priceOf(l);
    if (p == null || !isNum(i.typical) || (i.unit && i.unit !== 'each')) return null;
    if (isNum(i.best) && p <= Number(i.best)) return ['Best price or better', 'good'];
    if (p < Number(i.typical) - 0.005) return ['Below typical', 'ok'];
    if (p > Number(i.typical) * 1.05) return ['Above typical', 'high'];
    return null;
  }
  // compares a shelf-tag unit price with your own history for this item
  function unitBadge(st, l) {
    const u = unitOf(l);
    if (u == null || !st || !st.unit || l.priceUnit !== st.unit) return null;
    if (u <= st.bestUnit) return ['Best unit price yet', 'good'];
    if (u < st.lastUnit - 0.0005) return ['Cheaper than last time', 'ok'];
    if (u > st.lastUnit * 1.05) return ['Pricier than last time', 'high'];
    return null;
  }

  // Redrawing moves rows. Never do it while a finger is on the screen, just after a tap, or while typing:
  // the row under your finger could change and the tap would land on a different item.
  let pointerDown = false, lastPointerUp = 0;
  document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
  ['pointerup', 'pointercancel'].forEach(ev => document.addEventListener(ev, () => { pointerDown = false; lastPointerUp = Date.now(); }, true));
  const handsBusy = () => pointerDown || Date.now() - lastPointerUp < 350;
  function scheduleShop() {
    if (ui.shopTimer) return;
    ui.shopTimer = setTimeout(() => { ui.shopTimer = null; if (shopEditing() || handsBusy()) scheduleShop(); else renderShop(); }, 400);
  }
  // for redraws not caused by your own tap (syncs, leaving a price field)
  function renderShopSoon() {
    if (ui.screen !== 'main' || ui.tab !== 'shop') return;
    if (shopEditing() || handsBusy()) { ui.shopDirty = true; updateShopTotals(); scheduleShop(); } else renderShop();
  }

  function renderShop() {
    if (ui.screen !== 'main' || ui.tab !== 'shop') return;
    if (shopEditing()) { ui.shopDirty = true; updateShopTotals(); scheduleShop(); return; }
    ui.shopDirty = false;
    const v = Store.view();
    if (!v) { els.shopList.replaceChildren(h('p', { class: 'empty', text: 'Loading your list…' })); return; }
    renderStoreSelect(v);
    const items = shopItems(v);
    // an item whose details panel is open stays where it is, even once priced, so you can finish editing it
    const got = i => !!(trip && trip.lines[i.id] && trip.lines[i.id].got) && !ui.expanded.has(i.id);
    // no aisle first (easy to forget), then aisles in store order, then what's already in the cart
    const order = aisleOrder(v).filter(a => a !== 'Other');
    order.unshift('Other');
    const todo = [];
    order.forEach(a => {
      const rows = items.filter(i => !got(i) && aisleOf(i) === a).sort(bySort);
      if (rows.length) todo.push(h('section', { class: 'group' }, h('h2', { text: a === 'Other' ? 'No aisle' : a }), h('div', { class: 'card' }, rows.map(i => shopRow(i, v)))));
    });
    if (!todo.length) todo.push(h('div', { class: 'empty' }, h('p', { text: items.length ? 'Everything is in the cart.' : 'Nothing on the list. Switch items on in List, or add one above.' })));
    const inCart = items.filter(got).sort((a, b) => (order.indexOf(aisleOf(a)) - order.indexOf(aisleOf(b))) || bySort(a, b));
    els.shopList.replaceChildren(els.quickForm, h('div', { class: 'todo' }, todo),
      inCart.length ? h('section', { class: 'group cart' }, h('h2', { text: 'In cart (' + inCart.length + ')' }), h('div', { class: 'card' }, inCart.map(i => shopRow(i, v)))) : h('div', { class: 'cart-empty' }));
    updateShopTotals();
  }

  function updateShopTotals() {
    const v = Store.view(); if (!v) return;
    const items = shopItems(v);
    const lines = trip ? trip.lines : {};
    const got = items.filter(i => lines[i.id] && lines[i.id].got);
    const total = got.reduce((s, i) => s + lineTotal(i, lines[i.id]), 0);
    els.shopTotal.textContent = money(total);
    els.shopCount.textContent = got.length + ' of ' + items.length + ' in cart';
    els.shopProgress.setAttribute('aria-label', got.length + ' of ' + items.length + ' in cart');
    if (items.length > 24) {
      let bar = els.shopProgress.querySelector('progress');
      if (!bar) { bar = h('progress', { class: 'solid', 'aria-hidden': 'true' }); els.shopProgress.replaceChildren(bar); }
      bar.max = items.length; bar.value = got.length;
    } else {
      els.shopProgress.replaceChildren(...items.map((_, n) => h('span', { class: 'pseg' + (n < got.length ? ' done' : n === got.length ? ' current' : '') })));
    }
    els.finishBtn.textContent = 'Finish trip · ' + money(total);
    els.finishBtn.disabled = !trip;
    els.discard.hidden = !trip;
  }

  function shopRow(i, v) {
    const l = (trip && trip.lines[i.id]) || { got: false, price: '' };
    const st = v.priceStats[i.id];
    const open = ui.expanded.has(i.id);
    const badge = h('span', { class: 'tag', hidden: true });
    const calc = h('span', { class: 'meta calc' });
    const r = h('div', { class: 'row shoprowitem' + (l.got ? ' got' : '') + (open ? ' open' : ''), 'data-id': i.id });
    const cur = () => (trip && trip.lines[i.id]) || l;
    const refresh = () => {
      const x = cur(), b = badgeFor(i, x), q = qtyOf(i, x), p = priceOf(x);
      badge.hidden = !b; if (b) { badge.textContent = b[0]; badge.className = 'tag ' + b[1]; }
      calc.textContent = p != null && q > 1 ? q + ' × ' + money(p) + ' = ' + money(lineTotal(i, x)) : (q > 1 ? '×' + q : '');
      calc.hidden = !calc.textContent;
    };
    const check = h('button', { type: 'button', class: 'check', role: 'checkbox', 'aria-checked': String(!!l.got), 'aria-label': 'In cart: ' + i.item,
      onclick: () => { const x = line(i.id); x.got = !x.got; ui.expanded.delete(i.id); saveTrip(); renderShop(); } },
      h('span', { class: 'box' }, icon('check')));
    const price = h('input', { class: 'price', inputmode: 'decimal', autocomplete: 'off', value: l.price || '',
      placeholder: isNum(i.typical) && (!i.unit || i.unit === 'each') ? Number(i.typical).toFixed(2) : '0.00',
      'aria-label': 'Price per item for ' + i.item,
      oninput: e => {
        const x = line(i.id); x.price = e.target.value.slice(0, 10);
        if (priceOf(x) != null && !x.got) { x.got = true; check.setAttribute('aria-checked', 'true'); r.classList.add('got'); ui.shopDirty = true; }
        saveTrip(); refresh(); updateShopTotals();
      } });
    const sub = subText(i);
    const main = h('button', { type: 'button', class: 'row-main', 'aria-expanded': String(open), 'aria-label': i.item + ', show quantity and unit price',
      onclick: () => { if (ui.expanded.has(i.id)) ui.expanded.delete(i.id); else ui.expanded.add(i.id); renderShop(); } },
      h('span', { class: 'name', text: i.item }), sub ? h('span', { class: 'meta', text: sub }) : null);
    r.append(check, h('div', { class: 'rowbody' }, main, calc, badge),
      h('label', { class: 'pricebox' }, h('span', { text: '$', 'aria-hidden': 'true' }), price));
    if (open) r.append(details(i, st, refresh));
    refresh();
    return r;
  }

  // quantity stepper, shelf-tag unit price, and what you paid before
  function details(i, st, refresh) {
    const x = () => line(i.id);
    const qtyText = h('span', { class: 'qtyval', 'aria-live': 'polite', text: String(qtyOf(i, trip && trip.lines[i.id])) });
    const step = d => () => { const l = x(); l.qty = Math.max(1, Math.min(99, qtyOf(i, l) + d)); qtyText.textContent = String(l.qty); saveTrip(); refresh(); updateShopTotals(); };
    const l0 = (trip && trip.lines[i.id]) || {};
    const unitTag = h('span', { class: 'tag', hidden: true });
    const showUnit = () => { const b = unitBadge(st, trip && trip.lines[i.id]); unitTag.hidden = !b; if (b) { unitTag.textContent = b[0]; unitTag.className = 'tag ' + b[1]; } };
    const unitIn = h('input', { class: 'unitprice', inputmode: 'decimal', autocomplete: 'off', value: l0.unitPrice || '', placeholder: '0.00', 'aria-label': 'Unit price for ' + i.item,
      oninput: e => { const l = x(); l.unitPrice = e.target.value.slice(0, 10); if (!l.priceUnit) l.priceUnit = unitSel.value; saveTrip(); showUnit(); } });
    const unitSel = h('select', { class: 'unitsel', 'aria-label': 'Unit for ' + i.item,
      onchange: () => { const l = x(); l.priceUnit = unitSel.value; saveTrip(); showUnit(); } }, PRICE_UNITS.map(u => h('option', { value: u, text: '/ ' + u })));
    unitSel.value = l0.priceUnit || (st && st.unit) || '100 g';
    const hist = [];
    if (st && st.lastPrice != null) hist.push('Last paid ' + money(st.lastPrice) + (st.lowPrice < st.lastPrice ? ' · lowest ' + money(st.lowPrice) : ''));
    if (st && st.unit) hist.push('Unit price: best ' + money(st.bestUnit) + '/' + st.unit + ' · last ' + money(st.lastUnit) + '/' + st.unit);
    showUnit();
    return h('div', { class: 'details' },
      h('div', { class: 'detrow' }, h('span', { class: 'label inline', text: 'Quantity' }),
        h('div', { class: 'stepper' },
          h('button', { type: 'button', class: 'stepbtn', 'aria-label': 'One less ' + i.item, text: '−', onclick: step(-1) }), qtyText,
          h('button', { type: 'button', class: 'stepbtn', 'aria-label': 'One more ' + i.item, text: '+', onclick: step(1) }))),
      h('div', { class: 'detrow' }, h('span', { class: 'label inline', text: 'Unit price (shelf tag)' }),
        h('div', { class: 'unitbox' }, h('span', { text: '$', 'aria-hidden': 'true' }), unitIn, unitSel)),
      unitTag,
      hist.length ? h('div', { class: 'meta hist', text: hist.join('\n') }) : h('div', { class: 'meta hist', text: 'No price history yet for this item.' }));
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
    trip = null; saveTrip(); ui.expanded.clear(); els.discard.dataset.armed = ''; els.discard.textContent = 'Discard trip';
    toast('Trip discarded. Your list is unchanged'); renderShop();
  }

  function openFinish() {
    if (!trip) return;
    const v = Store.view(); if (!v) return;
    const items = shopItems(v);
    const lines = items.map(i => {
      const l = trip.lines[i.id] || { got: false, price: '' };
      return { item: i, bought: !!l.got, price: l.got ? priceOf(l) : null, qty: qtyOf(i, l), total: l.got ? lineTotal(i, l) : 0,
        unitPrice: l.got ? unitOf(l) : null, priceUnit: PRICE_UNITS.includes(l.priceUnit) ? l.priceUnit : '' };
    });
    const bought = lines.filter(l => l.bought), missed = lines.filter(l => !l.bought);
    const total = Math.round(bought.reduce((s, l) => s + l.total, 0) * 100) / 100;
    const noPrice = bought.filter(l => l.price == null).length;
    const keep = {};
    const added = items.filter(i => trip.added.includes(i.id));
    const keepRows = added.map(i => {
      keep[i.id] = true;
      const sw = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': 'true', 'aria-label': 'Keep ' + i.item + ' on the list',
        onclick: () => { keep[i.id] = !keep[i.id]; sw.setAttribute('aria-checked', String(keep[i.id])); } }, h('span', { class: 'knob' }));
      return h('div', { class: 'needrow' }, h('div', { class: 'name', text: i.item }), sw);
    });
    const receipt = h('input', { id: 'f-receipt', inputmode: 'decimal', autocomplete: 'off', placeholder: 'e.g. ' + (total * 1.05).toFixed(2),
      oninput: () => { err.textContent = ''; showTax(); } });
    const taxLine = h('p', { class: 'muted center small' });
    const err = h('p', { class: 'error', role: 'alert' });
    const readReceipt = () => {
      const t = receipt.value.trim().replace('$', '').replace(',', '.');
      if (!t) return '';
      const n = Number(t);
      return isFinite(n) && n >= 0 && n <= 99999 ? Math.round(n * 100) / 100 : NaN;
    };
    function showTax() {
      const r = readReceipt();
      taxLine.textContent = typeof r === 'number' && r !== '' ? (r >= total ? 'Tax and fees: ' + money(r - total) : 'Receipt is ' + money(total - r) + ' less than your items (discounts?)') : '';
    }
    const save = () => {
      const r = readReceipt();
      if (Number.isNaN(r)) { err.textContent = 'That receipt total doesn’t look right. Leave it blank or type the amount, e.g. 84.27.'; return; }
      Store.change({ type: 'finishTrip', trip: { id: trip.id, date: today(), store: trip.store, receiptTotal: r,
        lines: lines.map(l => ({ itemId: l.item.id, bought: l.bought, price: l.price == null ? '' : l.price, qty: l.bought ? l.qty : '',
          unit: UNITS.some(u => u[0] === l.item.unit) ? l.item.unit : '',
          unitPrice: l.unitPrice == null ? '' : l.unitPrice, priceUnit: l.unitPrice == null ? '' : l.priceUnit })) } });
      added.forEach(i => { if (!keep[i.id]) Store.change({ type: 'set', itemId: i.id, field: 'archived', value: true }); });
      bought.forEach(l => {
        const it = l.item;
        if (l.price == null || (it.unit && it.unit !== 'each')) return;
        if (!isNum(it.typical)) Store.change({ type: 'set', itemId: it.id, field: 'typical', value: l.price });
        else if (isNum(it.best) ? l.price < Number(it.best) : l.price < Number(it.typical)) Store.change({ type: 'set', itemId: it.id, field: 'best', value: l.price });
      });
      trip = null; saveTrip(); ui.expanded.clear(); closeSheet();
      toast('Trip saved · ' + money(r === '' ? total : r));
      showTab('list');
    };
    openSheet('Finish trip', h('div', { class: 'form' },
      h('div', { class: 'sheet-head' }, h('button', { type: 'button', class: 'link', text: 'Back', onclick: closeSheet }), h('h2', { text: 'Finish trip' }), h('span')),
      h('div', { class: 'bigtotal', text: money(total) }),
      h('p', { class: 'muted center', text: 'Before tax · ' + trip.store + ' · ' + bought.length + ' bought' + (noPrice ? ' (' + noPrice + ' without a price)' : '') }),
      h('label', { for: 'f-receipt', text: 'Receipt total (optional, includes tax)' }), receipt, taxLine,
      missed.length ? h('p', { class: 'note', text: 'Not bought, staying on the list: ' + missed.map(l => l.item.item).join(', ') }) : null,
      added.length ? h('div', null, h('div', { class: 'label', text: 'Added during this trip. Keep on your list?' }), keepRows) : null,
      err,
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
    const aisles = aisleOrder(v).filter(a => a !== 'Other');
    const st = {
      name: isNew ? (presetName || '') : String(it.item), aisle: isNew ? '' : aisleOf(it), unit: isNew ? '' : String(it.unit || ''),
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
          addAisleIfNew(v, vals.aisle);
          closeSheet(); toast('Added ' + nm);
        } else {
          const old = { name: String(it.item), aisle: aisleOf(it), unit: String(it.unit || ''), typical: isNum(it.typical) ? Number(it.typical) : '',
            best: isNum(it.best) ? Number(it.best) : '', qty: isNum(it.qty) ? Number(it.qty) : '', note: String(it.note || ''), need: isOn(it.need) };
          Object.keys(vals).forEach(f => { if (vals[f] !== old[f]) Store.change({ type: 'set', itemId: it.id, field: f, value: vals[f] }); });
          addAisleIfNew(v, vals.aisle);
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
      h('button', { type: 'button', class: 'secondary', text: 'Aisles', onclick: openAisles }),
      h('button', { type: 'button', class: 'primary', text: 'Sync now', onclick: () => { Store.sync(); closeSheet(); } }),
      disc,
      h('p', { class: 'muted small', text: 'Disconnecting removes the link and key from this phone. Your list stays safe in the Google Sheet.' })));
  }

  // ---------- aisles (Settings › Aisles) ----------
  function addAisleIfNew(v, a) {
    const k = String(a || '').trim().toLowerCase();
    if (!v.aisles || !k || k === 'other' || v.aisles.some(x => String(x).trim().toLowerCase() === k)) return;
    Store.change({ type: 'aisles', order: aisleOrder(v).filter(x => x !== 'Other').concat(String(a).trim()) });
  }

  function openAisles() {
    const v = Store.view(); if (!v) return;
    const list = h('div', { class: 'aisles' });
    const err = h('p', { class: 'error', role: 'alert' });
    const addIn = h('input', { id: 'aisle-new', placeholder: 'New aisle name', maxlength: '40', autocomplete: 'off', enterkeyhint: 'done' });
    let editing = null, armed = null;
    const names = () => aisleOrder(Store.view()).filter(a => a !== 'Other');
    const valid = nm => {
      if (!nm) return 'Give the aisle a name.';
      if (nm.toLowerCase() === 'other') return '“Other” means no aisle. Pick another name.';
      return '';
    };
    function draw() {
      const vv = Store.view(), all = names();
      const count = a => vv.items.filter(i => aisleOf(i) === a).length;
      list.replaceChildren(...all.map((a, n) => {
        if (editing === a) {
          const inp = h('input', { class: 'aisle-edit', value: a, maxlength: '40', 'aria-label': 'New name for ' + a, autocomplete: 'off', enterkeyhint: 'done' });
          const save = () => {
            const nm = inp.value.trim(), msg = valid(nm);
            if (msg) { err.textContent = msg; return; }
            editing = null; err.textContent = '';
            if (nm !== a) {
              const merge = all.find(x => x !== a && x.toLowerCase() === nm.toLowerCase());
              Store.change({ type: 'renameAisle', from: a, to: merge || nm });
              toast(merge ? 'Moved ' + a + ' into ' + merge : 'Renamed to ' + nm + ' on ' + count(a) + ' item' + (count(a) === 1 ? '' : 's'));
            }
            draw();
          };
          setTimeout(() => { inp.focus(); inp.select(); }, 30);
          return h('form', { class: 'aisle-row editing', onsubmit: e => { e.preventDefault(); save(); } }, inp,
            h('button', { type: 'submit', class: 'link strong', text: 'Save' }),
            h('button', { type: 'button', class: 'link', text: 'Cancel', onclick: () => { editing = null; err.textContent = ''; draw(); } }));
        }
        const move = d => () => { const o = all.slice(); o.splice(n + d, 0, o.splice(n, 1)[0]); Store.change({ type: 'aisles', order: o }); armed = null; draw(); };
        const del = h('button', { type: 'button', class: 'link danger-link', 'aria-label': 'Delete ' + a,
          text: armed === a ? (count(a) ? 'Tap again: ' + count(a) + ' to No aisle' : 'Tap again') : 'Delete',
          onclick: () => {
            if (armed !== a) { armed = a; draw(); return; }
            armed = null; Store.change({ type: 'deleteAisle', name: a }); toast('Deleted ' + a); draw();
          } });
        return h('div', { class: 'aisle-row' },
          h('button', { type: 'button', class: 'aisle-name', 'aria-label': 'Rename ' + a, onclick: () => { editing = a; armed = null; draw(); } },
            h('span', { class: 'name', text: a }), h('span', { class: 'meta', text: count(a) + ' item' + (count(a) === 1 ? '' : 's') + ' · tap to rename' })),
          h('button', { type: 'button', class: 'stepbtn', 'aria-label': 'Move ' + a + ' up', text: '\u2191', disabled: n === 0, onclick: move(-1) }),
          h('button', { type: 'button', class: 'stepbtn', 'aria-label': 'Move ' + a + ' down', text: '\u2193', disabled: n === all.length - 1, onclick: move(1) }),
          del);
      }));
    }
    const add = () => {
      const nm = addIn.value.trim(), msg = valid(nm);
      if (msg) { err.textContent = msg; return; }
      if (names().some(x => x.toLowerCase() === nm.toLowerCase())) { err.textContent = nm + ' is already on the list.'; return; }
      err.textContent = ''; Store.change({ type: 'aisles', order: names().concat(nm) }); addIn.value = ''; draw();
    };
    openSheet('Aisles', h('div', { class: 'form' },
      h('div', { class: 'sheet-head' }, h('button', { type: 'button', class: 'link', text: 'Settings', onclick: openSettings }), h('h2', { text: 'Aisles' }),
        h('button', { type: 'button', class: 'link strong', text: 'Done', onclick: closeSheet })),
      v.aisles ? h('p', { class: 'muted small', text: 'Store order. Renaming changes every item in that aisle. Items with no aisle show first when shopping.' })
        : h('p', { class: 'warn', text: 'Update the backend (Code.gs 1.4.0) to manage aisles.' }),
      v.aisles ? list : null, err,
      v.aisles ? h('form', { class: 'quickrow', onsubmit: e => { e.preventDefault(); add(); } }, addIn, h('button', { type: 'submit', class: 'pill', text: 'Add' })) : null));
    if (v.aisles) draw();
  }

  // ---------- start ----------
  Store.subscribe(() => {
    if (!Store.connected) { if (ui.screen !== 'setup') buildSetup(); return; }
    render();
  });
  if (Store.connected) { buildMain(); Store.sync(); } else buildSetup();
  setInterval(() => { if (document.visibilityState === 'visible' && Store.connected) Store.sync(); }, 30000);
  // While typing, hide the tab bar so the keyboard leaves room for the row being edited (CSS limits this to short screens).
  const isField = el => el && (el.tagName === 'INPUT' || el.tagName === 'SELECT') && !el.closest('.sheet');
  document.addEventListener('focusin', e => { if (isField(e.target)) document.body.classList.add('typing'); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove('typing'); }, 0));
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
