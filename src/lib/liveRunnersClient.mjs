// Cliente de corredores en vivo (sin React, para poder probarlo en navegador).
// - SSE (/api/live/runners): estado completo al conectar y luego cambios.
// - Si el SSE cae o se queda mudo: consulta `poll()` cada 3 s y reintenta el
//   SSE con espera creciente; al recuperarlo deja de consultar.
// - Un error nunca vacía la lista.
export function createLiveRunnersClient({
  baseUrl = '', getToken, routeId = null, poll, onChange, onStatus,
  pollMs = 3000, silenceMs = 35000, EventSourceImpl = globalThis.EventSource,
} = {}) {
  const byId = new Map();
  let source = null;
  let pollTimer = null;
  let reconnectTimer = null;
  let watchdog = null;
  let backoff = 1000;
  let lastMessage = Date.now();
  let disposed = false;
  let status = 'connecting';

  const setStatus = (next) => { if (status !== next) { status = next; onStatus?.(next); } };
  const publish = () => { if (!disposed) onChange?.([...byId.values()]); };
  const replaceAll = (list) => {
    if (!Array.isArray(list)) return;
    byId.clear();
    for (const runner of list) if (runner?.id) byId.set(runner.id, runner);
    publish();
  };
  const merge = (list) => {
    if (!Array.isArray(list)) return;
    for (const runner of list) {
      if (!runner?.id) continue;
      const previous = byId.get(runner.id);
      if (previous?.fix_time_ms && runner.fix_time_ms && runner.fix_time_ms < previous.fix_time_ms) continue;
      byId.set(runner.id, runner);
    }
    publish();
  };

  const doPoll = async () => {
    try {
      const list = await poll?.();
      if (Array.isArray(list) && !disposed && status !== 'live') replaceAll(list);
    } catch { /* se conserva lo último conocido */ }
  };
  const startPolling = () => {
    if (pollTimer || disposed || !poll) return;
    setStatus('polling');
    doPoll();
    pollTimer = setInterval(doPoll, pollMs);
  };
  const stopPolling = () => { if (pollTimer) clearInterval(pollTimer); pollTimer = null; };

  const scheduleReconnect = () => {
    if (reconnectTimer || disposed) return;
    reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, backoff);
    backoff = Math.min(30000, backoff * 2);
  };

  function connect() {
    if (disposed) return;
    try { source?.close(); } catch { /* ya cerrado */ }
    source = null;
    const token = getToken?.();
    if (!EventSourceImpl || !token) { startPolling(); return; }
    const params = new URLSearchParams({ access_token: token });
    if (routeId) params.set('route_id', routeId);
    const es = new EventSourceImpl(`${baseUrl}/api/live/runners?${params.toString()}`);
    source = es;
    lastMessage = Date.now();
    const alive = () => { lastMessage = Date.now(); };
    es.addEventListener('snapshot', (event) => {
      alive();
      let data; try { data = JSON.parse(event.data); } catch { return; }
      backoff = 1000;
      stopPolling();
      setStatus('live');
      replaceAll(data.runners);
    });
    es.addEventListener('update', (event) => {
      alive();
      try { merge(JSON.parse(event.data).runners); } catch { /* mensaje dañado */ }
    });
    es.addEventListener('ping', alive);
    es.onerror = () => {
      if (source !== es) return;
      if (status === 'live') setStatus('connecting');
      startPolling();
      if (es.readyState === 2 /* CLOSED */) scheduleReconnect();
    };
  }

  const onVisible = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (!source || source.readyState === 2 || Date.now() - lastMessage > 20000) { backoff = 1000; connect(); }
  };

  watchdog = setInterval(() => {
    if (Date.now() - lastMessage > silenceMs) {
      lastMessage = Date.now();
      startPolling();
      try { source?.close(); } catch { /* ya cerrado */ }
      source = null;
      scheduleReconnect();
    }
  }, 5000);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  connect();

  return {
    get status() { return status; },
    runners: () => [...byId.values()],
    close() {
      disposed = true;
      clearInterval(watchdog);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopPolling();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      try { source?.close(); } catch { /* ya cerrado */ }
    },
  };
}
