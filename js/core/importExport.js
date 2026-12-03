/* Paint IMS — core/importExport.js
 * Excel template download, file import (browser mein validate → 500-500 rows server par), export.
 * Library: SheetJS (index.html mein CDN se). */
(function () {
  const IMS = (window.IMS = window.IMS || {});
  const CFG = window.IMS_CONFIG;
  const { h, toast, modal, fmtNum } = IMS.ui;

  function needXLSX() {
    if (!window.XLSX) { toast('Excel library load nahi hui — internet check karein', 'error'); return false; }
    return true;
  }
  const stamp = () => new Date().toISOString().slice(0, 10);
  const safe = s => String(s).replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'export';

  function importFields(def) { return def.fields.filter(f => !f.ro && !f.hideForm); }

  /* ---------- Template ---------- */
  function downloadTemplate(def) {
    if (!needXLSX()) return;
    const fields = importFields(def);
    const wb = XLSX.utils.book_new();
    const data = XLSX.utils.aoa_to_sheet([fields.map(f => f.k)]);
    data['!cols'] = fields.map(f => ({ wch: Math.max(12, f.k.length + 2) }));
    XLSX.utils.book_append_sheet(wb, data, 'Data');

    const help = [['Column', 'Label', 'Required', 'Type', 'Allowed values / notes']];
    fields.forEach(f => {
      let note = '';
      if (f.type === 'select') note = f.opts.join(', ');
      else if (f.type === 'yn') note = 'Y or N';
      else if (f.type === 'ref') note = 'Code from "Lists" sheet (' + f.ref + ')';
      else if (f.type === 'date') note = 'yyyy-mm-dd or dd/mm/yyyy';
      if (f.k === def.key && !def.manualKey) note = 'Blank chhodiye = auto code (' + def.prefix + '…). Update ke liye existing code daaliye';
      if (f.def !== undefined && f.def !== '') note += (note ? ' · ' : '') + 'Default: ' + f.def;
      help.push([f.k, f.label, f.req ? 'Yes' : '', f.type || 'text', note]);
    });
    if (def.help) help.push([], ['Note', def.help]);
    const hs = XLSX.utils.aoa_to_sheet(help);
    hs['!cols'] = [{ wch: 20 }, { wch: 34 }, { wch: 9 }, { wch: 9 }, { wch: 60 }];
    XLSX.utils.book_append_sheet(wb, hs, 'Help');

    // Lists: valid codes for every ref field (local cache se)
    const refs = fields.filter(f => f.type === 'ref');
    if (refs.length) {
      const cols = refs.map(f => IMS.ui.refRows(f).map(o => o.label));
      const max = Math.max.apply(null, cols.map(c => c.length).concat([0]));
      const aoa = [refs.map(f => f.k + ' (' + f.ref + ')')];
      for (let i = 0; i < max; i++) aoa.push(cols.map(c => c[i] || ''));
      const ls = XLSX.utils.aoa_to_sheet(aoa);
      ls['!cols'] = refs.map(() => ({ wch: 36 }));
      XLSX.utils.book_append_sheet(wb, ls, 'Lists');
    }
    XLSX.writeFile(wb, safe(def.title) + ' Template.xlsx');
  }

  /* ---------- Read file ---------- */
  function readFile(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        try {
          const wb = XLSX.read(fr.result, { type: 'array', cellDates: true });
          const ws = wb.Sheets.Data || wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
          rows.forEach((r, i) => {
            r._row = i + 2;                       // Excel row number (header = 1)
            Object.keys(r).forEach(k => {
              const v = r[k];
              if (v instanceof Date) r[k] = v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
              else if (typeof v === 'string') r[k] = v.trim();
            });
          });
          resolve(rows.filter(r => Object.keys(r).some(k => k !== '_row' && r[k] !== '')));
        } catch (e) { reject(e); }
      };
      fr.onerror = () => reject(fr.error);
      fr.readAsArrayBuffer(file);
    });
  }

  /* ---------- Import wizard ---------- */
  function importWizard(def) {
    if (!needXLSX()) return;
    const fields = importFields(def);
    let rows = [], checked = [];
    const modeSel = h('select', { class: 'input' },
      h('option', { value: 'ADD' }, 'Sirf naye records add karo'),
      h('option', { value: 'UPDATE' }, 'Sirf existing update karo (code se match)'),
      h('option', { value: 'UPSERT' }, 'Dono: naya add, existing update'));
    const fileIn = h('input', { type: 'file', class: 'input', accept: '.xlsx,.xls,.csv' });
    const summary = h('div', { class: 'import-summary' });
    const preview = h('div', { class: 'import-preview' });
    const progress = h('div', { class: 'progress hidden' }, h('div', { class: 'progress-bar' }));
    let fileName = '';

    fileIn.addEventListener('change', async () => {
      const f = fileIn.files[0];
      if (!f) return;
      fileName = f.name;
      summary.textContent = 'File padh rahe hain…';
      try { rows = await readFile(f); } catch (e) { summary.textContent = 'File nahi padh paye: ' + e.message; return; }
      validateAll();
    });
    modeSel.addEventListener('change', () => { if (rows.length) validateAll(); });

    function validateAll() {
      const mode = modeSel.value;
      const local = IMS.store.table(def.sheet);
      const keySet = {};
      local.forEach(r => { keySet[String(r[def.key])] = true; });
      const seenKey = {}, seenUnique = {};
      checked = rows.map(r => {
        const rec = {};
        fields.forEach(f => { if (r[f.k] !== undefined) rec[f.k] = r[f.k]; });
        const code = String(rec[def.key] || '').trim().toUpperCase();
        const exists = code && keySet[code];
        let check = rec;
        if (exists) {                                    // file mein jo column nahi hai wo existing value rakhega
          const cur = IMS.store.get(def.sheet, code) || {};
          check = Object.assign({}, cur, rec);
          check[def.key] = code;
        }
        const errs = IMS.validate.record(def, check, { isNew: !exists });
        const list = Object.keys(errs).map(k => k + ': ' + errs[k]);
        if (mode === 'ADD' && exists) list.push('Code pehle se hai (ADD mode)');
        if (mode === 'UPDATE' && !exists) list.push('Code nahi mila (UPDATE mode)');
        if (code) { if (seenKey[code]) list.push('Code file mein do baar'); seenKey[code] = true; }
        fields.forEach(f => {
          if (!f.unique || !rec[f.k]) return;
          const sk = f.k + '|' + String(rec[f.k]).toLowerCase() + '|' + (typeof f.unique === 'string' ? rec[f.unique] : '');
          if (seenUnique[sk]) list.push(f.k + ' file mein do baar'); seenUnique[sk] = true;
        });
        rec._row = r._row;
        return { rec, errors: list };
      });
      renderPreview();
    }

    function renderPreview() {
      const bad = checked.filter(c => c.errors.length).length;
      const good = checked.length - bad;
      summary.innerHTML = '';
      summary.appendChild(h('div', { class: 'import-stats' },
        h('span', null, 'Total rows: ', h('b', null, checked.length)),
        h('span', { class: 'ok' }, 'Sahi: ', h('b', null, good)),
        h('span', { class: bad ? 'bad' : '' }, 'Galat: ', h('b', null, bad)),
        bad ? h('button', { class: 'btn btn-sm', onclick: downloadErrors }, 'Errors download') : null));
      const cols = [def.key].concat(fields.filter(f => f.k !== def.key).slice(0, 4).map(f => f.k));
      const show = checked.slice().sort((a, b) => b.errors.length - a.errors.length).slice(0, 200);
      preview.innerHTML = '';
      preview.appendChild(h('table', { class: 'dt-table' },
        h('thead', null, h('tr', null, h('th', null, 'Row'), cols.map(c => h('th', null, c)), h('th', null, 'Status'))),
        h('tbody', null, show.map(c => h('tr', { class: c.errors.length ? 'row-bad' : '' },
          h('td', null, c.rec._row), cols.map(k => h('td', null, String(c.rec[k] || ''))),
          h('td', null, c.errors.length ? h('span', { class: 'err-text' }, c.errors.join('; ')) : IMS.ui.badge('OK', 'green')))))));
      if (checked.length > 200) preview.appendChild(h('p', { class: 'muted' }, 'Pehli 200 rows dikh rahi hain (galat wali upar).'));
    }

    function downloadErrors() {
      const bad = checked.filter(c => c.errors.length);
      const aoa = [['Row'].concat(fields.map(f => f.k), ['Error'])];
      bad.forEach(c => aoa.push([c.rec._row].concat(fields.map(f => c.rec[f.k] === undefined ? '' : c.rec[f.k]), [c.errors.join('; ')])));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Errors');
      XLSX.writeFile(wb, safe(def.title) + ' import errors ' + stamp() + '.xlsx');
    }

    async function doImport(close) {
      const good = checked.filter(c => !c.errors.length).map(c => c.rec);
      if (!good.length) { toast('Import karne ke liye koi sahi row nahi hai', 'error'); return; }
      const size = CFG.IMPORT_CHUNK, importId = IMS.ui.uid();
      const total = { inserted: 0, updated: 0, failed: 0, errors: [] };
      progress.classList.remove('hidden');
      const bar = progress.firstChild;
      for (let i = 0; i < good.length; i += size) {
        const chunk = good.slice(i, i + size);
        bar.style.width = Math.round((i / good.length) * 100) + '%';
        let res;
        try { res = await IMS.api.call('master.import', { entity: def.id, mode: modeSel.value, rows: chunk, fileName, importId }); }
        catch (e) { toast('Network error — ' + e.message + '. Jitna ho gaya wo save hai, baaki dobara import karein.', 'error'); break; }
        if (!res.ok) { toast(res.error, 'error'); break; }
        total.inserted += res.data.inserted; total.updated += res.data.updated; total.failed += res.data.failed;
        total.errors = total.errors.concat(res.data.errors);
      }
      bar.style.width = '100%';
      await IMS.sync.pull();
      close();
      const errList = total.errors.length ? h('div', null, h('p', null, 'Server ne ye rows reject ki:'),
        h('ul', { class: 'err-list' }, total.errors.slice(0, 50).map(e => h('li', null, 'Row ' + e.row + ': ' + e.errors.join('; '))))) : null;
      modal({
        title: 'Import complete', body: h('div', null,
          h('p', null, 'Naye: ', h('b', null, fmtNum(total.inserted)), ' · Update: ', h('b', null, fmtNum(total.updated)), ' · Fail: ', h('b', null, fmtNum(total.failed))), errList),
        actions: [{ label: 'OK', primary: true, onClick: c => c() }]
      });
    }

    modal({
      title: 'Import — ' + def.title, wide: true, sticky: true,
      body: h('div', { class: 'import-box' },
        h('p', { class: 'muted' }, '1) Template download karein  2) Data sheet bhariye  3) File yahan chuniye. Galat rows import nahi hongi.'),
        h('div', { class: 'form-grid' },
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Mode'), modeSel),
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Excel / CSV file'), fileIn)),
        h('button', { class: 'btn btn-link', onclick: () => downloadTemplate(def) }, '⬇ Template download'),
        progress, summary, preview),
      actions: [{ label: 'Cancel', onClick: c => c() }, { label: 'Import valid rows', primary: true, onClick: doImport }]
    });
  }

  /* ---------- Export ---------- */
  function exportRows(title, columns, rows, format) {
    if (!needXLSX()) return;
    const aoa = [columns.map(c => c.label || c.k)];
    rows.forEach(r => aoa.push(columns.map(c => (r[c.k] === undefined || r[c.k] === null ? '' : r[c.k]))));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    if (format === 'csv') {
      const blob = new Blob(['﻿' + XLSX.utils.sheet_to_csv(ws)], { type: 'text/csv;charset=utf-8' });
      const a = h('a', { href: URL.createObjectURL(blob), download: safe(title) + ' ' + stamp() + '.csv' });
      document.body.appendChild(a); a.click(); a.remove();
      return;
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data');
    XLSX.writeFile(wb, safe(title) + ' ' + stamp() + '.xlsx');
  }

  IMS.io = { downloadTemplate, importWizard, exportRows, readFile };
})();