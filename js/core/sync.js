/* Paint IMS — core/sync.js
 * 1) bootstrap: login ke baad saara master data ek call mein → IndexedDB
 * 2) pull: har 10 min (aur har action ke baad) sirf badla hua data (ChangeLog version)
 * 3) outbox: Save turant local, server ko background mein; tab band ho to bhi queue bachi rehti hai */
(function () {
  const IMS = (window.IMS = window.IMS || {});
  const CFG = window.IMS_CONFIG;
  const S = () => IMS.store;
  const state = { pulling: false, processing: false, lastSync: 0, online: navigator.onLine, pending: 0, errors: 0, timer: null, retryTimer: null };

  function emitStatus() { IMS.bus.emit('sync-status', Object.assign({}, state)); }

  async function applyBootstrap(d) {
    await S().setMeta('keys', d.keys);
    await S().setMeta('defs', d.defs);
    await S().setMeta('user', d.user);
    await S().setMeta('perms', d.perms);
    await S().setMeta('meta', d.meta);
    for (const n of Object.keys(d.tables)) await S().setTable(n, d.tables[n]);
    // pending outbox rows dobara upar lagao (server data ne overwrite kiya hoga)
    (await S().outbox.all()).forEach(it => { if (it.row && it.status !== 'done') S().upsert(it.table, [Object.assign({}, it.row, { _sync: it.status === 'error' ? 'error' : 'pending', _err: it.error || '' })]); });
    await S().setMeta('version', d.version);
    IMS.defs = d.defs; IMS.perms = d.perms; IMS.user = d.user;
    state.lastSync = Date.now();
    await S().setMeta('lastSync', state.lastSync);
    await S().setMeta('lastBoot', state.lastSync);
    IMS.bus.emit('data', { tables: Object.keys(d.tables), full: true });
  }

  async function bootstrap() {
    const res = await IMS.api.call('bootstrap', {});
    if (!res.ok) throw new Error(res.error);
    await applyBootstrap(res.data);
    return res.data;
  }

  /** Incremental pull. Kuch nahi badla to server sirf version number bhejta hai (bahut fast). */
  async function pull(force) {
    if (state.pulling || !IMS.api.token()) return;
    state.pulling = true; emitStatus();
    try {
      const since = S().meta('version') || 0;
      const res = await IMS.api.call('changes', { since });
      if (!res.ok) throw new Error(res.error);
      if (res.data.full || force === 'full') { await bootstrap(); return; }
      const names = Object.keys(res.data.changes || {});
      // jis row ka apna save abhi queue mein hai, usko server ki purani copy se overwrite mat karo
      const keys = S().meta('keys') || {};
      const busy = {};
      (await S().outbox.all()).forEach(it => { if (it.table && it.row && it.status !== 'done') busy[it.table + '|' + it.row[keys[it.table]]] = true; });
      names.forEach(n => S().upsert(n, res.data.changes[n].filter(r => !busy[n + '|' + r[keys[n]]])));
      if (names.indexOf('Users') >= 0 && IMS.user) {
        const me = S().get('Users', IMS.user.UserID);
        if (me) { IMS.user = Object.assign({}, IMS.user, me); await S().setMeta('user', IMS.user); }
      }
      await S().setMeta('version', res.data.version);
      state.lastSync = Date.now();
      await S().setMeta('lastSync', state.lastSync);
      state.online = true;
      if (names.length) IMS.bus.emit('data', { tables: names });
    } catch (e) {
      if (e.network) state.online = false;
      else console.warn('pull', e);
    } finally { state.pulling = false; emitStatus(); }
  }

  /* ---------------- outbox ---------------- */
  /**
   * item: { action, payload, label, table, key, row (optimistic copy), tempKey, before }
   */
  async function queue(item) {
    item.id = IMS.ui.uid();
    item.createdOn = Date.now();
    item.status = 'pending';
    item.tries = 0;
    if (item.table && item.row) {
      S().upsert(item.table, [Object.assign({}, item.row, { _sync: 'pending', _err: '' })]);
      IMS.bus.emit('data', { tables: [item.table], local: true });
    }
    await S().outbox.put(item);
    await refreshCounts();
    process();
    return item.id;
  }

  async function refreshCounts() {
    const all = await S().outbox.all();
    state.pending = all.filter(i => i.status === 'pending').length;
    state.errors = all.filter(i => i.status === 'error').length;
    emitStatus();
  }

  async function process() {
    if (state.processing || !IMS.api.token()) return;
    state.processing = true; emitStatus();
    let didWork = false;
    try {
      const items = (await S().outbox.all()).filter(i => i.status === 'pending');
      for (const it of items) {
        let res;
        try { res = await IMS.api.rawCall(it.action, it.payload, it.id); }
        catch (e) {
          if (e.network) {                              // offline → baad mein retry
            state.online = false;
            clearTimeout(state.retryTimer);
            state.retryTimer = setTimeout(process, 30000);
            break;
          }
          res = { ok: false, error: e.message };
        }
        state.online = true;
        didWork = true;
        if (res.ok) {
          const rec = res.data && res.data.record;
          if (it.table && it.tempKey) S().remove(it.table, it.tempKey);
          if (it.table && rec) S().upsert(it.table, [rec]);
          await S().outbox.del(it.id);
          if (it.table) IMS.bus.emit('data', { tables: [it.table] });
          IMS.bus.emit('outbox-done', { item: it, result: res.data });
        } else if (res.code === 'BUSY') {
          clearTimeout(state.retryTimer);
          state.retryTimer = setTimeout(process, 10000);
          break;
        } else {
          it.status = 'error'; it.error = res.error || 'Error'; it.tries++;
          await S().outbox.put(it);
          if (it.table && it.row) {
            const k = it.tempKey || it.row[(S().meta('keys') || {})[it.table]];
            const cur = S().get(it.table, k);
            if (cur) { cur._sync = 'error'; cur._err = it.error; S().upsert(it.table, [cur]); }
            IMS.bus.emit('data', { tables: [it.table], local: true });
          }
          IMS.ui.toast((it.label || it.action) + ': ' + it.error, 'error');
        }
        await refreshCounts();
      }
    } finally {
      state.processing = false;
      await refreshCounts();
    }
    if (didWork) pull();                                 // doosre users ke changes bhi le aao
  }

  async function retry(id) {
    const all = await S().outbox.all();
    const it = all.find(i => i.id === id);
    if (!it) return;
    it.status = 'pending'; it.error = '';
    await S().outbox.put(it);
    process();
  }

  /** Queue item chhod do aur local row ko pehle jaisa kar do. */
  async function discard(id) {
    const all = await S().outbox.all();
    const it = all.find(i => i.id === id);
    if (!it) return;
    await S().outbox.del(id);
    if (it.table) {
      if (it.tempKey) S().remove(it.table, it.tempKey);
      else if (it.before) { const b = Object.assign({}, it.before); delete b._sync; delete b._err; const cur = S().get(it.table, b[(S().meta('keys') || {})[it.table]]); if (cur) { delete cur._sync; delete cur._err; } S().upsert(it.table, [b]); }
      IMS.bus.emit('data', { tables: [it.table] });
    }
    await refreshCounts();
  }

  function start() {
    clearInterval(state.timer);
    const mins = Number((S().table('Config').find(c => c.Key === 'SYNC_MINUTES') || {}).Value) || CFG.SYNC_MINUTES;
    state.timer = setInterval(() => { pull(); process(); }, mins * 60000);
    state.lastSync = S().meta('lastSync') || 0;
    refreshCounts();
    process();
  }
  function stop() { clearInterval(state.timer); clearTimeout(state.retryTimer); }

  window.addEventListener('online', () => { state.online = true; emitStatus(); process(); pull(); });
  window.addEventListener('offline', () => { state.online = false; emitStatus(); });
  document.addEventListener('visibilitychange', () => {
    const mins = CFG.SYNC_MINUTES;
    if (document.visibilityState === 'visible' && Date.now() - state.lastSync > mins * 60000) pull();
  });

  IMS.sync = { bootstrap, pull, queue, process, retry, discard, start, stop, state, refreshCounts };
})();