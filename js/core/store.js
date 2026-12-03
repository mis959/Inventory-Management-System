/* Paint IMS — core/store.js
 * Browser cache: IndexedDB (bada data, page refresh ke baad bhi rehta hai) + memory copy (turant read).
 * Stores: tables {name, rows}, meta {name, value}, outbox {id, ...} */
(function () {
  const IMS = (window.IMS = window.IMS || {});
  const DB_NAME = 'paint-ims', DB_VER = 1;
  let db = null;
  const mem = { tables: {}, meta: {}, keys: {} };
  const dirty = {};
  let flushTimer = null;

  function open() {
    return new Promise(resolve => {
      if (!window.indexedDB) return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('tables')) d.createObjectStore('tables', { keyPath: 'name' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'name' });
        if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);          // private mode etc → memory only
    });
  }

  function tx(store, mode, fn) {
    return new Promise((resolve, reject) => {
      if (!db) return resolve(fn ? fn(null) : null);
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      try { out = fn(s); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
    });
  }
  function getAll(store) {
    return new Promise(resolve => {
      if (!db) return resolve([]);
      const r = db.transaction(store, 'readonly').objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => resolve([]);
    });
  }

  async function init() {
    db = await open();
    const [tables, meta] = await Promise.all([getAll('tables'), getAll('meta')]);
    tables.forEach(t => { mem.tables[t.name] = t.rows || []; });
    meta.forEach(m => { mem.meta[m.name] = m.value; });
    mem.keys = mem.meta.keys || {};
  }

  function rebuildIndex(name) {
    const key = mem.keys[name];
    const idx = {};
    if (key) (mem.tables[name] || []).forEach(r => { idx[String(r[key])] = r; });
    mem['idx_' + name] = idx;
  }

  function table(name) { return mem.tables[name] || []; }
  function get(name, key) {
    if (!mem['idx_' + name]) rebuildIndex(name);
    return mem['idx_' + name][String(key)] || null;
  }

  function scheduleFlush(name) {
    dirty[name] = true;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 400);              // batch: kai changes ek IndexedDB write mein
  }
  async function flush() {
    const names = Object.keys(dirty);
    names.forEach(n => delete dirty[n]);
    if (!db || !names.length) return;
    await tx('tables', 'readwrite', s => names.forEach(n => s.put({ name: n, rows: mem.tables[n] || [] })));
  }

  async function setTable(name, rows) {
    mem.tables[name] = rows || [];
    rebuildIndex(name);
    scheduleFlush(name);
  }

  /** Merge rows by primary key (server changes ya optimistic save). */
  function upsert(name, rows) {
    const key = mem.keys[name];
    if (!key || !rows || !rows.length) return;
    if (!mem['idx_' + name]) rebuildIndex(name);
    const idx = mem['idx_' + name];
    const list = mem.tables[name] = mem.tables[name] || [];
    rows.forEach(r => {
      const k = String(r[key]);
      if (idx[k]) Object.assign(idx[k], r);
      else { list.push(r); idx[k] = r; }
      // server copy aayi to pending / error flags hata do
      if (!r._sync && idx[k]._sync) { delete idx[k]._sync; delete idx[k]._err; }
    });
    scheduleFlush(name);
  }

  function remove(name, keyVal) {
    const key = mem.keys[name];
    if (!key) return;
    mem.tables[name] = (mem.tables[name] || []).filter(r => String(r[key]) !== String(keyVal));
    rebuildIndex(name);
    scheduleFlush(name);
  }

  function meta(name) { return mem.meta[name]; }
  async function setMeta(name, value) {
    mem.meta[name] = value;
    if (name === 'keys') { mem.keys = value || {}; Object.keys(mem.tables).forEach(rebuildIndex); }
    await tx('meta', 'readwrite', s => s.put({ name, value }));
  }

  const outbox = {
    all: () => getAll('outbox').then(l => l.sort((a, b) => a.createdOn - b.createdOn)),
    put: item => tx('outbox', 'readwrite', s => s.put(item)),
    del: id => tx('outbox', 'readwrite', s => s.delete(id))
  };
  // memory-only fallback for outbox when IndexedDB is not available
  const memOutbox = {};
  if (!window.indexedDB) {
    outbox.all = async () => Object.values(memOutbox).sort((a, b) => a.createdOn - b.createdOn);
    outbox.put = async item => { memOutbox[item.id] = item; };
    outbox.del = async id => { delete memOutbox[id]; };
  }

  /** Logout par saara local data saaf (doosra user same browser use kare to). */
  async function clearAll() {
    mem.tables = {}; mem.meta = {}; mem.keys = {};
    Object.keys(mem).filter(k => k.indexOf('idx_') === 0).forEach(k => delete mem[k]);
    if (!db) return;
    await Promise.all(['tables', 'meta', 'outbox'].map(n => tx(n, 'readwrite', s => s.clear())));
  }

  IMS.store = { init, table, get, setTable, upsert, remove, meta, setMeta, outbox, clearAll, flush };
})();