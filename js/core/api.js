/* Paint IMS — core/api.js
 * Apps Script Web App ko fetch se call karta hai.
 * Content-Type text/plain = CORS preflight nahi lagta (Apps Script OPTIONS support nahi karta). */
(function () {
  const IMS = (window.IMS = window.IMS || {});
  const CFG = window.IMS_CONFIG;
  const TOKEN_KEY = 'ims_token';

  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } }

  class NetworkError extends Error { constructor(msg) { super(msg); this.network = true; } }

  async function rawCall(action, payload, requestId) {
    if (!CFG.API_URL || CFG.API_URL.indexOf('PASTE_') === 0) throw new Error('js/config.js mein API_URL set nahi hai');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CFG.REQUEST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(CFG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token: token(), payload: payload || {}, requestId: requestId || null, client: navigator.userAgent.slice(0, 150) }),
        redirect: 'follow',
        signal: ctrl.signal
      });
    } catch (e) {
      throw new NetworkError(e.name === 'AbortError' ? 'Server ne time par jawab nahi diya' : 'Internet / server se connect nahi ho paya');
    } finally { clearTimeout(timer); }
    if (!res.ok) throw new NetworkError('Server error ' + res.status);
    let json;
    try { json = await res.json(); } catch (e) { throw new NetworkError('Server ka jawab samajh nahi aaya'); }
    if (!json.ok && json.code === 'AUTH' && action !== 'login') {
      setToken('');
      IMS.bus && IMS.bus.emit('auth-lost', json.error);
    }
    return json;
  }

  /** Read calls: network fail par 2 baar retry (1s, 3s). Write calls outbox se jaate hain. */
  async function call(action, payload, opts) {
    opts = opts || {};
    const tries = opts.retry === false ? 1 : 3;
    let lastErr;
    for (let i = 0; i < tries; i++) {
      try { return await rawCall(action, payload, opts.requestId); }
      catch (e) {
        lastErr = e;
        if (!e.network || i === tries - 1) break;
        await new Promise(r => setTimeout(r, i === 0 ? 1000 : 3000));
      }
    }
    throw lastErr;
  }

  IMS.api = { call, rawCall, token, setToken, NetworkError };
})();