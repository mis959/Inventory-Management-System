/* Paint IMS — modules/system.js
 * Users, Roles & Permissions, Settings (Config), Sync & Outbox. */
(function () {
  const IMS = window.IMS;
  const { h, toast, modal, badge, pageHeader, btn, dataTable } = IMS.ui;
  const S = () => IMS.store;

  function render(view, sub) {
    ({ users, roles, settings, sync })[sub || 'sync'] ? ({ users, roles, settings, sync })[sub || 'sync'](view) : sync(view);
  }

  /* ---------------- Users ---------------- */
  function users(view) {
    IMS.setTitle('Users');
    const canCreate = IMS.can('SYSTEM', 'CREATE'), canEdit = IMS.can('SYSTEM', 'EDIT');
    const roleName = id => (S().get('Roles', id) || {}).RoleName || id;
    const dt = dataTable({
      columns: [
        { k: 'UserID', label: 'User ID', render: r => h('b', null, r.UserID) },
        { k: 'Name', label: 'Name' }, { k: 'Email', label: 'Email' }, { k: 'Mobile', label: 'Mobile' },
        { k: 'RoleID', label: 'Role', render: r => roleName(r.RoleID) },
        { k: 'AllowedWarehouses', label: 'Warehouses' },
        { k: 'Status', label: 'Status', render: r => badge(r.Status) },
        { k: 'LastLogin', label: 'Last Login' }
      ],
      getRows: () => S().table('Users'),
      filters: [{ k: 'RoleID', label: 'Role', options: () => S().table('Roles').map(r => ({ value: r.RoleID, label: r.RoleName })) },
        { k: 'Status', label: 'Status', options: ['Active', 'Inactive'] }],
      onRowClick: r => (canEdit ? userForm(r) : null)
    });
    view.appendChild(pageHeader('Users', 'Login: Email + PIN. Naye user ko pehle login par PIN badalna hoga.', [canCreate ? btn('+ Add User', () => userForm(null), 'btn-primary') : null]));
    view.appendChild(h('div', { class: 'card card-flush' }, dt.el));
    IMS.onLeave(IMS.bus.on('data', d => { if (!d.tables || d.tables.indexOf('Users') >= 0) dt.refresh(); }));
  }

  function userForm(rec) {
    const isNew = !rec;
    rec = rec || { Status: 'Active', AllowedWarehouses: 'ALL' };
    const inp = (k, type) => h('input', { class: 'input', type: type || 'text', value: rec[k] || '' });
    const name = inp('Name'), email = inp('Email', 'email'), mobile = inp('Mobile');
    const role = h('select', { class: 'input' }, S().table('Roles').map(r => h('option', { value: r.RoleID }, r.RoleName)));
    role.value = rec.RoleID || 'WH_EXEC';
    const status = h('select', { class: 'input' }, h('option', { value: 'Active' }, 'Active'), h('option', { value: 'Inactive' }, 'Inactive'));
    status.value = rec.Status;
    const allowed = String(rec.AllowedWarehouses || 'ALL').split(',').map(s => s.trim());
    const allBox = h('input', { type: 'checkbox' }); allBox.checked = allowed.indexOf('ALL') >= 0;
    const whBoxes = S().table('Warehouses').filter(w => w.Status === 'Active').map(w => {
      const c = h('input', { type: 'checkbox', value: w.WarehouseID }); c.checked = allowed.indexOf(w.WarehouseID) >= 0;
      return h('label', { class: 'check' }, c, ' ' + w.Name);
    });
    const pin = h('input', { class: 'input', type: 'password', inputmode: 'numeric', maxlength: 6, placeholder: '4–6 digit' });
    const err = h('div', { class: 'field-err' });
    const field = (l, el) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, l), el);

    const actions = [{ label: 'Cancel', onClick: c => c() }];
    if (!isNew) actions.unshift({ label: 'Reset PIN', onClick: c => { c(); resetPin(rec); } });
    actions.push({ label: 'Save', primary: true, onClick: async c => {
      const wh = allBox.checked ? 'ALL' : whBoxes.map(l => l.firstChild).filter(x => x.checked).map(x => x.value).join(',');
      const record = { UserID: rec.UserID, Name: name.value, Email: email.value, Mobile: mobile.value, RoleID: role.value, Status: status.value, AllowedWarehouses: wh, Pin: pin.value };
      err.textContent = 'Saving…';
      try {
        const r = await IMS.api.call('users.save', { record, isNew }, { retry: false });
        if (!r.ok) { err.textContent = r.error; return; }
        S().upsert('Users', [r.data.record]);
        IMS.bus.emit('data', { tables: ['Users'] });
        c(); toast('User saved', 'success');
      } catch (e) { err.textContent = e.message; }
    } });

    modal({
      title: isNew ? 'New User' : 'Edit User — ' + rec.UserID,
      body: h('div', null,
        h('div', { class: 'form-grid' }, field('Name *', name), field('Email *', email), field('Mobile', mobile), field('Role *', role), field('Status', status),
          isNew ? field('Starting PIN *', pin) : null),
        h('div', { class: 'form-group-title' }, 'Allowed Warehouses'),
        h('div', { class: 'check-grid' }, h('label', { class: 'check' }, allBox, ' All warehouses'), whBoxes), err),
      actions
    });
  }

  function resetPin(rec) {
    const pin = h('input', { class: 'input', type: 'password', inputmode: 'numeric', maxlength: 6 });
    const err = h('div', { class: 'field-err' });
    modal({
      title: 'Reset PIN — ' + rec.Name,
      body: h('div', null, h('p', { class: 'muted' }, 'User ko agle login par apna PIN badalna hoga.'),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'New PIN (4–6 digit)'), pin), err),
      actions: [{ label: 'Cancel', onClick: c => c() }, { label: 'Reset', primary: true, onClick: async c => {
        const r = await IMS.api.call('users.resetPin', { userId: rec.UserID, pin: pin.value }, { retry: false }).catch(e => ({ ok: false, error: e.message }));
        if (!r.ok) { err.textContent = r.error; return; }
        c(); toast('PIN reset ho gaya', 'success');
      } }]
    });
  }

  /* ---------------- Roles & permissions ---------------- */
  async function roles(view) {
    IMS.setTitle('Roles & Permissions');
    const canEdit = IMS.can('SYSTEM', 'EDIT');
    view.appendChild(pageHeader('Roles & Permissions', 'Role chuniye, checkbox lagaiye, Save. Super Admin ke paas hamesha sab kuch hai.'));
    const box = h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Loading…'));
    view.appendChild(box);
    let data;
    try {
      const r = await IMS.api.call('perms.get', {});
      if (!r.ok) throw new Error(r.error);
      data = r.data;
    } catch (e) { box.innerHTML = ''; box.appendChild(h('p', { class: 'field-err' }, e.message)); return; }
    const set = {};
    data.permissions.forEach(p => { set[p] = true; });
    const roleSel = h('select', { class: 'input' }, data.roles.map(r => h('option', { value: r.RoleID }, r.RoleName)));
    roleSel.value = data.roles[1] ? data.roles[1].RoleID : data.roles[0].RoleID;
    const grid = h('div', { class: 'dt-scroll' });
    const saveBtn = btn('Save permissions', save, 'btn-primary');
    box.innerHTML = '';
    box.appendChild(h('div', { class: 'perm-tools' }, h('label', { class: 'field inline' }, h('span', { class: 'field-label' }, 'Role'), roleSel), canEdit ? saveBtn : null));
    box.appendChild(grid);
    roleSel.addEventListener('change', draw);
    draw();

    function draw() {
      const role = roleSel.value, locked = role === 'SUPER_ADMIN' || !canEdit;
      grid.innerHTML = '';
      grid.appendChild(h('table', { class: 'dt-table perm-table' },
        h('thead', null, h('tr', null, h('th', null, 'Module'), data.actions.map(a => h('th', { class: 'center' }, a)))),
        h('tbody', null, data.modules.map(m => h('tr', null, h('td', null, h('b', null, m)), data.actions.map(a => {
          const c = h('input', { type: 'checkbox', 'data-k': m + ':' + a, disabled: locked });
          c.checked = role === 'SUPER_ADMIN' || !!set[role + '|' + m + ':' + a];
          return h('td', { class: 'center' }, c);
        }))))));
      saveBtn.disabled = locked;
    }
    async function save() {
      const role = roleSel.value;
      const allowed = Array.from(grid.querySelectorAll('input[type=checkbox]')).filter(c => c.checked).map(c => c.dataset.k);
      saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
      try {
        const r = await IMS.api.call('perms.save', { roleId: role, allowed }, { retry: false });
        if (!r.ok) throw new Error(r.error);
        Object.keys(set).forEach(k => { if (k.indexOf(role + '|') === 0) delete set[k]; });
        allowed.forEach(k => { set[role + '|' + k] = true; });
        toast(r.data.changed + ' permissions badli. Users ko agle data refresh par lagengi.', 'success');
      } catch (e) { toast(e.message, 'error'); }
      finally { saveBtn.disabled = false; saveBtn.textContent = 'Save permissions'; }
    }
  }

  /* ---------------- Settings (Config) ---------------- */
  function settings(view) {
    IMS.setTitle('Settings');
    const canEdit = IMS.can('SYSTEM', 'EDIT');
    const rows = S().table('Config').slice().sort((a, b) => a.Key.localeCompare(b.Key));
    const inputs = {};
    view.appendChild(pageHeader('Settings', 'Company-wide rules. Badlav audit log mein jaata hai.', [canEdit ? btn('Save settings', save, 'btn-primary') : null]));
    view.appendChild(h('div', { class: 'card card-flush' }, h('table', { class: 'dt-table' },
      h('thead', null, h('tr', null, h('th', null, 'Setting'), h('th', null, 'Value'), h('th', null, 'Description'))),
      h('tbody', null, rows.map(r => {
        const i = r.Key === 'VALUATION_METHOD'
          ? h('select', { class: 'input', disabled: !canEdit }, h('option', { value: 'WAC' }, 'WAC'), h('option', { value: 'FIFO' }, 'FIFO'))
          : h('input', { class: 'input', value: r.Value === undefined ? '' : r.Value, disabled: !canEdit });
        i.value = r.Value === undefined ? '' : r.Value;
        inputs[r.Key] = i;
        return h('tr', null, h('td', null, h('code', null, r.Key)), h('td', null, i), h('td', { class: 'muted' }, r.Description || ''));
      })))));
    async function save() {
      const items = rows.filter(r => String(r.Value) !== inputs[r.Key].value.trim()).map(r => ({ Key: r.Key, Value: inputs[r.Key].value.trim() }));
      if (!items.length) { toast('Kuch nahi badla'); return; }
      try {
        const r = await IMS.api.call('config.save', { items }, { retry: false });
        if (!r.ok) throw new Error(r.error);
        await IMS.sync.pull();
        toast(r.data.saved + ' settings saved', 'success');
      } catch (e) { toast(e.message, 'error'); }
    }
  }

  /* ---------------- Sync & outbox ---------------- */
  function sync(view) {
    IMS.setTitle('Sync & Outbox');
    const info = h('div', { class: 'kpi-grid' });
    const list = h('div');
    view.appendChild(pageHeader('Sync & Outbox', 'Aapke saves pehle is browser mein, phir background mein server par jaate hain.', [
      btn('Sync now', () => { IMS.sync.process(); IMS.sync.pull(); }),
      btn('Full reload', async () => { try { await IMS.sync.bootstrap(); toast('Poora data refresh', 'success'); } catch (e) { toast(e.message, 'error'); } }),
      IMS.can('SYSTEM', 'EDIT') ? btn('Clear server cache', async () => { const r = await IMS.api.call('cache.clear', {}, { retry: false }).catch(e => ({ ok: false, error: e.message })); toast(r.ok ? 'Server cache cleared' : r.error, r.ok ? 'success' : 'error'); }) : null
    ]));
    view.appendChild(info);
    view.appendChild(h('div', { class: 'card' }, h('h3', null, 'Outbox (server tak pahunchne wale saves)'), list));

    async function draw() {
      if (!view.isConnected) return;
      const st = IMS.sync.state;
      info.innerHTML = '';
      [['Connection', st.online ? 'Online' : 'Offline'], ['Last sync', IMS.ui.fmtTime(st.lastSync)], ['Data version', S().meta('version') || 0],
        ['Queued', st.pending], ['Failed', st.errors], ['Auto sync', 'har ' + window.IMS_CONFIG.SYNC_MINUTES + ' min']]
        .forEach(c => info.appendChild(h('div', { class: 'kpi' }, h('div', { class: 'kpi-label' }, c[0]), h('div', { class: 'kpi-value sm' }, String(c[1])))));
      const items = await S().outbox.all();
      list.innerHTML = '';
      if (!items.length) { list.appendChild(h('p', { class: 'muted' }, 'Koi pending save nahi — sab server par hai.')); return; }
      list.appendChild(h('table', { class: 'dt-table' },
        h('thead', null, h('tr', null, h('th', null, 'Time'), h('th', null, 'Action'), h('th', null, 'Status'), h('th', null, 'Error'), h('th', null, ''))),
        h('tbody', null, items.map(it => h('tr', null,
          h('td', null, new Date(it.createdOn).toLocaleString('en-IN')),
          h('td', null, it.label || it.action),
          h('td', null, badge(it.status === 'error' ? 'error' : 'pending', it.status === 'error' ? 'red' : 'amber')),
          h('td', { class: 'err-text' }, it.error || ''),
          h('td', null, it.status === 'error' ? btn('Retry', () => IMS.sync.retry(it.id), 'btn-sm') : null,
            btn('Discard', async () => { if (await IMS.ui.confirm('Ye save hata dein? Local badlav wapas pehle jaisa ho jayega.', 'Discard')) { await IMS.sync.discard(it.id); draw(); } }, 'btn-sm btn-danger')))))));
    }
    draw();
    IMS.onLeave(IMS.bus.on('sync-status', draw));
  }

  IMS.modules.system = { render };
})();