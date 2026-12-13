'use strict';
// Groceries app UI. All text from the sheet is inserted as text (never as HTML).
(() => {
  const APP_VERSION = '1.0.0';
  const UNITS = [['', 'None'], ['each', 'Each'], ['lb', 'lb'], ['100 g', '100 g'], ['100 ml', '100 ml']];
  const root = document.getElementById('app');
  const ui = { filter: 'all', q: '', screen: null, sheet: null };
  const els = {};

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
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4'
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

  function toast(msg) {
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const t = h('div', { class: 'toast', role: 'status', text: msg });
    document.body.append(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
  }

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

  // ---------- main screen ----------
  function buildMain() {
    ui.screen = 'main';
    els.count = h('div', { class: 'sub' });
    els.status = h('button', { type: 'button', class: 'status', onclick: () => Store.sync() });
    els.warn = h('div', { class: 'warn', role: 'status' });
    els.search = h('input', { type: 'search', placeholder: 'Search items', 'aria-label': 'Search items', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'search',
      oninput: e => { ui.q = e.target.value; renderList(); } });
    els.chipAll = h('button', { type: 'button', class: 'chip', onclick: () => { ui.filter = 'all'; render(); } });
    els.chipNeed = h('button', { type: 'button', class: 'chip', onclick: () => { ui.filter = 'need'; render(); } });
    els.list = h('main', { class: 'list' });
    const header = h('header', { class: 'top' },
      h('div', { class: 'titlerow' },
        h('div', null, h('h1', { text: 'Groceries' }), els.count),
        h('div', { class: 'toprt' }, els.status,
          h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Settings', onclick: openSettings }, icon('gear')))),
      h('label', { class: 'search' }, icon('search'), els.search),
      h('div', { class: 'chips' }, els.chipAll, els.chipNeed),
      els.warn);
    const fab = h('button', { type: 'button', class: 'fab', 'aria-label': 'Add item', onclick: () => openItem(null) }, icon('plus'));
    root.replaceChildren(header, els.list, fab);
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

    const s = Store.status, p = Store.pending;
    const map = {
      idle: ['Connecting…', 'sync'], syncing: [p ? 'Saving…' : 'Syncing…', 'sync'],
      ok: [p ? 'Saving…' : 'Synced', p ? 'sync' : 'ok'], offline: [p ? 'Offline · ' + p + ' waiting' : 'Offline', 'off'],
      auth: ['Key rejected', 'bad'], error: ['Sync problem', 'bad']
    };
    const [label, cls] = map[s.state] || ['', 'sync'];
    els.status.textContent = label; els.status.className = 'status ' + cls;
    els.status.setAttribute('aria-label', label + '. Tap to sync now');
    const warn = s.state === 'auth' ? 'This phone’s key was rejected. Open settings to reconnect.' : s.warn || '';
    els.warn.textContent = warn; els.warn.hidden = !warn;
    renderList();
  }

  function aisleOrder(items) {
    const first = new Map();
    items.forEach(i => { const a = i.aisle || 'Other'; const s = Number(i.sort) || 0; if (!first.has(a) || s < first.get(a)) first.set(a, s); });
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
    const bySort = (a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0);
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
      name: isNew ? (presetName || '') : it.item, aisle: isNew ? '' : (it.aisle || 'Other'), unit: isNew ? '' : (it.unit || ''),
      typical: isNew ? '' : (isNum(it.typical) ? it.typical : ''), best: isNew ? '' : (isNum(it.best) ? it.best : ''),
      qty: isNew ? '' : (isNum(it.qty) ? it.qty : ''), note: isNew ? '' : (it.note || ''), need: isNew ? true : isOn(it.need)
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
          const old = { name: it.item, aisle: it.aisle || 'Other', unit: it.unit || '', typical: isNum(it.typical) ? Number(it.typical) : '',
            best: isNum(it.best) ? Number(it.best) : '', qty: isNum(it.qty) ? Number(it.qty) : '', note: it.note || '', need: isOn(it.need) };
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
      h('div', { class: 'label' , id: 'f-unit-l', text: 'Priced per' }),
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
      if (!armed) { armed = true; disc.textContent = Store.pending ? 'Tap again: ' + Store.pending + ' unsaved change(s) will be lost' : 'Tap again to disconnect'; return; }
      Store.disconnect(); buildSetup();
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
      if (ui.sheet) { toast('Update ready: it applies next time you open the app'); return; }
      reloaded = true; location.reload();
    });
  }
})();
