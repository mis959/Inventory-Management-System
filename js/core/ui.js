/* Paint IMS — core/ui.js
 * Event bus, DOM helper, toast, modal, data table (search / filter / sort / paging),
 * form builder from field definitions, client-side validation. */
(function () {
  const IMS = (window.IMS = window.IMS || {});

  /* ---------- event bus ---------- */
  const target = new EventTarget();
  IMS.bus = {
    on(type, fn) { const h = e => fn(e.detail); target.addEventListener(type, h); return () => target.removeEventListener(type, h); },
    emit(type, detail) { target.dispatchEvent(new CustomEvent(type, { detail })); }
  };

  /* ---------- DOM helper ---------- */
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(k => {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (let i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) return c.forEach(x => add(el, x));
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2));
  const debounce = (fn, ms) => { let t; return function () { const a = arguments; clearTimeout(t); t = setTimeout(() => fn.apply(null, a), ms); }; };

  /* ---------- formatting ---------- */
  const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
  const fmtNum = v => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? (v || '') : nf.format(Number(v)));
  const fmtTime = ms => (ms ? new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—');

  const STATUS_COLOR = {
    Active: 'green', Open: 'blue', Approved: 'green', Posted: 'green', Completed: 'green', Y: 'green',
    Inactive: 'grey', Draft: 'grey', N: 'grey', Cancelled: 'grey', Closed: 'grey',
    Blocked: 'red', Rejected: 'red', error: 'red',
    pending: 'amber', 'Pending Approval': 'amber', Submitted: 'amber', 'On Hold': 'amber', 'Partially Dispatched': 'amber'
  };
  function badge(text, color) { return h('span', { class: 'badge badge-' + (color || STATUS_COLOR[text] || 'blue') }, text); }

  /* ---------- toast ---------- */
  function toast(msg, type) {
    const root = document.getElementById('toast-root');
    const el = h('div', { class: 'toast toast-' + (type || 'info') }, msg);
    root.appendChild(el);
    setTimeout(() => el.classList.add('show'), 10);
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, type === 'error' ? 6000 : 3000);
  }

  /* ---------- modal ---------- */
  function modal(opts) {
    const root = document.getElementById('modal-root');
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    const footer = h('div', { class: 'modal-foot' }, (opts.actions || []).map(a =>
      h('button', { class: 'btn ' + (a.primary ? 'btn-primary' : a.danger ? 'btn-danger' : ''), onclick: () => a.onClick(close) }, a.label)));
    const box = h('div', { class: 'modal ' + (opts.wide ? 'modal-wide' : '') },
      h('div', { class: 'modal-head' }, h('h3', null, opts.title), h('button', { class: 'icon-btn', title: 'Close', onclick: close }, '✕')),
      h('div', { class: 'modal-body' }, opts.body),
      footer);
    const wrap = h('div', { class: 'modal-wrap', onmousedown: e => { if (e.target === wrap && !opts.sticky) close(); } }, box);
    root.appendChild(wrap);
    document.addEventListener('keydown', onKey);
    const first = box.querySelector('input:not([disabled]),select:not([disabled]),textarea');
    if (first) setTimeout(() => first.focus(), 30);
    return { close, box };
  }
  function confirmBox(message, okLabel) {
    return new Promise(resolve => {
      modal({
        title: 'Confirm', body: h('p', null, message), onClose: () => resolve(false),
        actions: [{ label: 'Cancel', onClick: c => { resolve(false); c(); } }, { label: okLabel || 'OK', primary: true, onClick: c => { resolve(true); c(); } }]
      });
    });
  }

  /* ---------- page header ---------- */
  function pageHeader(title, subtitle, actions) {
    return h('div', { class: 'page-head' },
      h('div', null, h('h2', null, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null),
      h('div', { class: 'page-actions' }, (actions || []).filter(Boolean)));
  }
  function btn(label, onClick, cls) { return h('button', { class: 'btn ' + (cls || ''), onclick: onClick }, label); }

  /* ---------- data table ---------- */
  /**
   * cfg: { columns:[{k,label,render(row),num}], getRows:()=>[], searchKeys:[], filters:[{k,label,options:()=>[]}],
   *        pageSize, onRowClick(row), rowClass(row), empty }
   */
  function dataTable(cfg) {
    const st = { q: '', f: {}, sort: null, dir: 1, page: 1, size: cfg.pageSize || 25 };
    let filtered = [];
    const search = h('input', { type: 'search', class: 'input dt-search', placeholder: 'Search…', oninput: debounce(e => { st.q = e.target.value.trim().toLowerCase(); st.page = 1; render(); }, 150) });
    const filterEls = (cfg.filters || []).map(f => {
      const sel = h('select', { class: 'input dt-filter', onchange: e => { st.f[f.k] = e.target.value; st.page = 1; render(); } });
      const fill = () => {
        const cur = sel.value;
        sel.innerHTML = '';
        sel.appendChild(h('option', { value: '' }, f.label + ': All'));
        (typeof f.options === 'function' ? f.options() : f.options).forEach(o => {
          const v = typeof o === 'object' ? o.value : o, l = typeof o === 'object' ? o.label : o;
          sel.appendChild(h('option', { value: v }, l));
        });
        sel.value = cur;
      };
      fill(); sel._fill = fill;
      return sel;
    });
    const thead = h('thead');
    const tbody = h('tbody');
    const info = h('span', { class: 'muted' });
    const pager = h('div', { class: 'dt-pager' });
    const table = h('table', { class: 'dt-table' }, thead, tbody);
    const el = h('div', { class: 'dt' },
      h('div', { class: 'dt-tools' }, search, filterEls, h('span', { class: 'spacer' }), info),
      h('div', { class: 'dt-scroll' }, table), pager);

    function header() {
      thead.innerHTML = '';
      thead.appendChild(h('tr', null, cfg.columns.map(c => h('th', {
        class: (c.num ? 'num ' : '') + (st.sort === c.k ? 'sorted' : ''),
        onclick: () => { if (st.sort === c.k) st.dir = -st.dir; else { st.sort = c.k; st.dir = 1; } render(); }
      }, c.label, st.sort === c.k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''))));
    }

    function render() {
      if (!el.isConnected && el._mounted) return;
      el._mounted = true;
      header();
      const keys = cfg.searchKeys || cfg.columns.map(c => c.k);
      let rows = cfg.getRows();
      if (st.q) rows = rows.filter(r => keys.some(k => String(r[k] === undefined ? '' : r[k]).toLowerCase().indexOf(st.q) >= 0));
      Object.keys(st.f).forEach(k => { if (st.f[k]) rows = rows.filter(r => String(r[k]) === st.f[k]); });
      if (st.sort) {
        const k = st.sort, d = st.dir;
        rows = rows.slice().sort((a, b) => {
          const x = a[k], y = b[k];
          const nx = Number(x), ny = Number(y);
          if (x !== '' && y !== '' && !isNaN(nx) && !isNaN(ny)) return (nx - ny) * d;
          return String(x === undefined ? '' : x).localeCompare(String(y === undefined ? '' : y)) * d;
        });
      }
      filtered = rows;
      const pages = Math.max(1, Math.ceil(rows.length / st.size));
      if (st.page > pages) st.page = pages;
      const start = (st.page - 1) * st.size, slice = rows.slice(start, start + st.size);
      const frag = document.createDocumentFragment();
      if (!slice.length) frag.appendChild(h('tr', null, h('td', { colspan: cfg.columns.length, class: 'empty' }, cfg.empty || 'Koi record nahi')));
      slice.forEach(r => {
        frag.appendChild(h('tr', {
          class: (cfg.onRowClick ? 'clickable ' : '') + (cfg.rowClass ? cfg.rowClass(r) || '' : ''),
          onclick: cfg.onRowClick ? () => cfg.onRowClick(r) : null
        }, cfg.columns.map(c => h('td', { class: c.num ? 'num' : '' }, c.render ? c.render(r) : (c.num ? fmtNum(r[c.k]) : (r[c.k] === undefined ? '' : String(r[c.k])))))));
      });
      tbody.innerHTML = '';
      tbody.appendChild(frag);
      info.textContent = rows.length ? (start + 1) + '–' + (start + slice.length) + ' of ' + rows.length : '0 records';
      pager.innerHTML = '';
      if (pages > 1) {
        pager.appendChild(btn('‹ Prev', () => { if (st.page > 1) { st.page--; render(); } }, 'btn-sm'));
        pager.appendChild(h('span', { class: 'muted' }, ' Page ' + st.page + ' / ' + pages + ' '));
        pager.appendChild(btn('Next ›', () => { if (st.page < pages) { st.page++; render(); } }, 'btn-sm'));
      }
    }
    render();
    return { el, refresh: () => { filterEls.forEach(s => s._fill()); render(); }, getFiltered: () => filtered };
  }

  /* ---------- refs (dropdown sources) ---------- */
  function refRows(field) {
    const S = IMS.store;
    let rows;
    if (field.ref === 'ITEM') {
      rows = [];
      [['RM_Master', 'RMCode'], ['PM_Master', 'PMCode'], ['Bulk_Master', 'BulkCode'], ['FG_Master', 'FGCode']]
        .forEach(p => S.table(p[0]).forEach(r => rows.push({ value: r[p[1]], label: r[p[1]] + ' — ' + (r.Name || ''), row: r })));
      return rows;
    }
    const key = (S.meta('keys') || {})[field.ref];
    rows = S.table(field.ref);
    if (field.refFilter) rows = rows.filter(r => Object.keys(field.refFilter).every(k => String(r[k]) === field.refFilter[k]));
    return rows.map(r => ({ value: r[key], label: r[key] + (r.Name && r.Name !== r[key] ? ' — ' + r.Name : ''), row: r }));
  }

  /* ---------- form ---------- */
  /**
   * fields: [{k,label,type,opts,req,ro,auto,ref,def,group,hideForm}]
   * opts.isNew, opts.keyField, opts.manualKey
   */
  function form(fields, rec, opts) {
    opts = opts || {};
    rec = rec || {};
    const inputs = {};
    const errs = {};
    const groups = {};
    const order = [];
    fields.forEach(f => {
      if (f.hideForm) return;
      const g = f.group || '';
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(f);
    });

    function control(f) {
      const val = rec[f.k] !== undefined && rec[f.k] !== null ? rec[f.k] : (opts.isNew && f.def !== undefined ? f.def : '');
      const isKey = f.k === opts.keyField;
      const disabled = f.ro || (isKey && !opts.isNew) || (f.auto && !opts.isNew);
      let el;
      if (f.type === 'select' || f.type === 'yn' || f.type === 'ref') {
        el = h('select', { class: 'input', disabled });
        if (!f.req || f.type === 'ref') el.appendChild(h('option', { value: '' }, f.req ? '— select —' : '—'));
        let list;
        if (f.type === 'yn') list = [{ value: 'Y', label: 'Yes' }, { value: 'N', label: 'No' }];
        else if (f.type === 'select') list = f.opts.map(o => ({ value: o, label: o }));
        else list = refRows(f).filter(o => !o.row || !o.row.Status || o.row.Status === 'Active' || String(o.value) === String(val));
        list.forEach(o => el.appendChild(h('option', { value: o.value }, o.label)));
        if (val !== '' && !list.some(o => String(o.value) === String(val))) el.appendChild(h('option', { value: val }, val + ' (not found)'));
        el.value = val;
      } else if (f.type === 'textarea') {
        el = h('textarea', { class: 'input', rows: 2, disabled }, val);
      } else {
        el = h('input', {
          class: 'input', disabled,
          type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text',
          step: f.type === 'number' ? 'any' : null,
          placeholder: f.auto && opts.isNew ? 'Auto (' + (opts.prefix || '') + '…)' : '',
          value: val
        });
      }
      inputs[f.k] = el;
      errs[f.k] = h('div', { class: 'field-err' });
      return h('label', { class: 'field ' + (f.type === 'textarea' ? 'field-wide' : '') },
        h('span', { class: 'field-label' }, f.label, f.req ? h('b', { class: 'req' }, ' *') : null), el, errs[f.k]);
    }

    const el = h('div', { class: 'form' }, order.map(g => h('div', { class: 'form-group' },
      g ? h('div', { class: 'form-group-title' }, g) : null,
      h('div', { class: 'form-grid' }, groups[g].map(control)))));

    function get() {
      const out = {};
      fields.forEach(f => {
        if (f.hideForm || f.ro) return;
        const i = inputs[f.k];
        if (!i) return;
        let v = i.value;
        if (typeof v === 'string') v = v.trim();
        out[f.k] = v;
      });
      if (!opts.isNew && opts.keyField) out[opts.keyField] = rec[opts.keyField];
      return out;
    }
    function setErrors(map) {
      Object.keys(errs).forEach(k => { errs[k].textContent = ''; inputs[k] && inputs[k].classList.remove('has-err'); });
      Object.keys(map || {}).forEach(k => { if (errs[k]) { errs[k].textContent = map[k]; inputs[k].classList.add('has-err'); } });
    }
    return { el, get, setErrors, inputs };
  }

  /* ---------- client-side validation (server dobara check karta hai) ---------- */
  function validateRecord(def, rec, opts) {
    opts = opts || {};
    const errors = {};
    const S = IMS.store;
    def.fields.forEach(f => {
      if (f.ro || f.hideForm) return;
      let v = rec[f.k];
      v = v === undefined || v === null ? '' : String(v).trim();
      if (f.k === def.key && !def.manualKey) return;
      if (v === '' && opts.isNew && f.def !== undefined) v = String(f.def);
      if (v === '') { if (f.req) errors[f.k] = 'Zaroori hai'; return; }
      if (f.type === 'number') {
        const n = Number(v.replace(/,/g, ''));
        if (isNaN(n)) errors[f.k] = 'Number daaliye';
        else if (n < 0) errors[f.k] = 'Negative nahi';
        else if (f.gt0 && !(n > 0)) errors[f.k] = '0 se bada';
      } else if (f.type === 'select' && f.opts.map(o => o.toLowerCase()).indexOf(v.toLowerCase()) < 0) errors[f.k] = 'Allowed: ' + f.opts.join(', ');
      else if (f.type === 'yn' && ['y', 'n', 'yes', 'no'].indexOf(v.toLowerCase()) < 0) errors[f.k] = 'Y ya N';
      else if (f.type === 'ref') {
        if (!refRows(f).some(o => String(o.value).toUpperCase() === v.toUpperCase())) errors[f.k] = 'Nahi mila: ' + v;
      }
      if (f.pattern && !errors[f.k] && !(new RegExp(f.pattern)).test(f.upper ? v.toUpperCase() : v)) errors[f.k] = 'Format: ' + (f.patternMsg || f.pattern);
    });
    // unique (local cache se fast check)
    const rows = S.table(def.sheet);
    const myKey = opts.isNew ? null : String(rec[def.key]);
    def.fields.forEach(f => {
      if (!f.unique || errors[f.k] || !rec[f.k]) return;
      const scope = typeof f.unique === 'string' ? f.unique : null;
      const val = String(rec[f.k]).trim().toLowerCase();
      const dup = rows.find(r => String(r[f.k]).toLowerCase() === val && String(r[def.key]) !== myKey && (!scope || String(r[scope]) === String(rec[scope])));
      if (dup) errors[f.k] = 'Pehle se hai (' + dup[def.key] + ')';
    });
    if (opts.isNew && rec[def.key]) {
      const code = String(rec[def.key]).toUpperCase();
      if (rows.some(r => String(r[def.key]) === code)) errors[def.key] = 'Code pehle se hai';
    }
    return errors;
  }

  IMS.ui = { h, esc, uid, debounce, fmtNum, fmtTime, badge, toast, modal, confirm: confirmBox, pageHeader, btn, dataTable, form, refRows };
  IMS.validate = { record: validateRecord };
})();