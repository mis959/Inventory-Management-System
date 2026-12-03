/* Paint IMS — modules/masters.js
 * Ek hi generic screen saare masters ke liye (RM, PM, Bulk, FG, Suppliers, Warehouses, Categories, UOM,
 * UOM Conversions, Sales Demand). Fields server ke MASTER_DEFS se aate hain. */
(function () {
  const IMS = window.IMS;
  const { h, toast, modal, badge, pageHeader, btn, dataTable, form } = IMS.ui;

  function label(def, k) { const f = def.fields.find(x => x.k === k); return f ? f.label : k; }

  function render(view, entity) {
    const def = (IMS.defs || {})[entity];
    if (!def) { view.appendChild(h('div', { class: 'card' }, 'Unknown master: ' + entity)); return; }
    IMS.setTitle(def.title);
    const canCreate = IMS.can('MASTERS', 'CREATE'), canEdit = IMS.can('MASTERS', 'EDIT');
    const canImport = IMS.can('MASTERS', 'IMPORT'), canExport = IMS.can('MASTERS', 'EXPORT') || IMS.can('MASTERS', 'VIEW');
    const S = IMS.store;

    const refName = (f, v) => {
      if (!v || !f || f.type !== 'ref') return v;
      if (f.ref === 'ITEM') return v;
      const r = S.get(f.ref, v);
      return r && r.Name ? v + ' · ' + r.Name : v;
    };

    const columns = def.list.map(k => {
      const f = def.fields.find(x => x.k === k) || {};
      return {
        k, label: label(def, k), num: f.type === 'number',
        render: k === 'Status' ? r => badge(r.Status || '—')
          : f.type === 'yn' ? r => (r[k] === 'Y' ? 'Yes' : r[k] === 'N' ? 'No' : '')
          : f.type === 'ref' ? r => refName(f, r[k])
          : k === def.key ? r => h('b', null, r[k]) : null
      };
    });
    columns.push({ k: '_sync', label: '', render: r => r._sync === 'pending' ? badge('saving', 'amber') : r._sync === 'error' ? h('span', { title: r._err }, badge('failed', 'red')) : '' });

    const filters = [{ k: 'Status', label: 'Status', options: () => (def.fields.find(f => f.k === 'Status') || { opts: [] }).opts }];
    if (def.fields.some(f => f.k === 'CategoryID')) {
      filters.push({ k: 'CategoryID', label: 'Category', options: () => S.table('Categories').filter(c => !def.itemType || c.ItemType === def.itemType).map(c => ({ value: c.CategoryID, label: c.Name })) });
    }
    if (entity === 'CATEGORY') filters.push({ k: 'ItemType', label: 'Type', options: ['RM', 'PM', 'BULK', 'FG'] });
    if (entity === 'PM') filters.push({ k: 'PMType', label: 'PM Type', options: def.fields.find(f => f.k === 'PMType').opts });
    if (entity === 'WAREHOUSE') filters.push({ k: 'WHType', label: 'Type', options: def.fields.find(f => f.k === 'WHType').opts });

    const dt = dataTable({
      columns,
      getRows: () => S.table(def.sheet),
      searchKeys: def.list.concat(['Name', 'Description']).filter((v, i, a) => a.indexOf(v) === i),
      filters,
      onRowClick: r => openForm(def, r),
      rowClass: r => (r.Status && r.Status !== 'Active' && r.Status !== 'Open' ? 'row-muted' : '')
    });

    const exportCols = def.fields.filter(f => !f.hideForm || ['CreatedOn', 'UpdatedOn'].indexOf(f.k) >= 0).map(f => ({ k: f.k, label: f.k }));
    view.appendChild(pageHeader(def.title, def.help || '', [
      canExport ? btn('Export Excel', () => IMS.io.exportRows(def.title, exportCols, dt.getFiltered(), 'xlsx')) : null,
      canExport ? btn('CSV', () => IMS.io.exportRows(def.title, exportCols, dt.getFiltered(), 'csv')) : null,
      canImport ? btn('Template', () => IMS.io.downloadTemplate(def)) : null,
      canImport ? btn('Import', () => IMS.io.importWizard(def)) : null,
      canCreate ? btn('+ Add', () => openForm(def, null), 'btn-primary') : null
    ]));
    view.appendChild(h('div', { class: 'card card-flush' }, dt.el));
    IMS.onLeave(IMS.bus.on('data', d => { if (!d || !d.tables || d.tables.indexOf(def.sheet) >= 0 || d.full) dt.refresh(); }));

    function openForm(def, rec) {
      const isNew = !rec;
      if (rec && rec._sync === 'pending') { toast('Ye record abhi save ho raha hai — 1-2 second baad kholiye'); return; }
      const readOnly = !isNew && !canEdit;
      const f = form(def.fields, rec, { isNew, keyField: def.key, prefix: def.prefix, manualKey: def.manualKey });
      if (readOnly) f.el.querySelectorAll('input,select,textarea').forEach(i => { i.disabled = true; });
      const extra = [];
      if (rec && rec._sync === 'error') extra.push(h('div', { class: 'alert alert-err' }, 'Pichhla save fail hua: ' + (rec._err || '') + ' — theek karke dobara Save karein.'));
      if (rec && rec.UpdatedOn) extra.push(h('p', { class: 'muted small' }, 'Created ' + (rec.CreatedOn || '') + ' by ' + (rec.CreatedBy || '') + ' · Updated ' + rec.UpdatedOn + ' by ' + (rec.UpdatedBy || '')));
      if (def.help) extra.unshift(h('p', { class: 'muted small' }, def.help));

      modal({
        title: (isNew ? 'New ' : readOnly ? 'View ' : 'Edit ') + def.title.replace(/ies$/, 'y').replace(/s$/, '') + (rec ? ' — ' + rec[def.key] : ''),
        wide: def.fields.length > 10,
        body: h('div', null, extra, f.el),
        actions: readOnly ? [{ label: 'Close', onClick: c => c() }] : [
          { label: 'Cancel', onClick: c => c() },
          { label: isNew ? 'Save' : 'Save changes', primary: true, onClick: c => save(c) }
        ]
      });

      async function save(close) {
        const v = f.get();
        const errs = IMS.validate.record(def, v, { isNew });
        f.setErrors(errs);
        if (Object.keys(errs).length) { toast('Laal wale fields theek karein', 'error'); return; }
        // existing pending error item for this row → replace
        const keys = IMS.store.meta('keys') || {};
        const tempKey = isNew && !v[def.key] ? 'NEW-' + IMS.ui.uid().slice(0, 8) : null;
        const row = Object.assign({}, rec || {}, v);
        if (tempKey) row[def.key] = tempKey;
        if (isNew && v[def.key]) row[def.key] = String(v[def.key]).toUpperCase();
        if (rec && rec._sync === 'error') {
          const old = (await IMS.store.outbox.all()).find(i => i.table === def.sheet && i.row && String(i.row[keys[def.sheet]]) === String(rec[def.key]));
          if (old) await IMS.store.outbox.del(old.id);
        }
        const wasTemp = rec && String(rec[def.key]).indexOf('NEW-') === 0;
        await IMS.sync.queue({
          action: 'master.save',
          payload: { entity: def.id, record: wasTemp ? Object.assign({}, v, { [def.key]: '' }) : v, isNew: isNew || wasTemp },
          label: (isNew ? 'New ' : 'Edit ') + def.title + ' ' + (v.Name || v[def.key] || ''),
          table: def.sheet,
          row,
          tempKey: tempKey || (wasTemp ? rec[def.key] : null),
          before: rec ? Object.assign({}, rec) : null
        });
        close();
        toast(isNew ? 'Saved — server par bhej rahe hain' : 'Changes saved — syncing', 'success');
      }
    }
  }

  IMS.modules.masters = { render };
})();