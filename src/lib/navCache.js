// Copia de lo que necesita la pantalla de navegación (ruta activa con sus
// puntos, POIs, tipos de POI, equipos) para pintarla al instante al volver a
// ella, mientras se comprueba en segundo plano si hay algo nuevo.
//
// - En memoria: al cambiar de pantalla dentro de la app (sin recargar).
// - En IndexedDB: al abrir la app de nuevo (sin el límite de ~5 MB de
//   localStorage, que una ruta larga con todos sus puntos puede superar).

const DB_NAME = 'track4race-nav';
const STORE = 'kv';
let memory = null; // { key, data }

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('sin IndexedDB')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idb(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const keyFor = (email) => `static:${String(email || 'anon').toLowerCase()}`;

/** Lo último guardado para este usuario, o null. Primero memoria, luego disco. */
export async function readNavCache(email) {
  const key = keyFor(email);
  if (memory?.key === key) return memory.data;
  try {
    const data = await idb('readonly', (store) => store.get(key));
    if (data?.activeTrack) { memory = { key, data }; return data; }
  } catch { /* sin almacenamiento: se carga de la red */ }
  return null;
}

/** Guarda lo cargado (sin el GPX en bruto, que no hace falta para pintar). */
export async function writeNavCache(email, data) {
  const key = keyFor(email);
  const slim = { ...data, savedAt: Date.now() };
  if (slim.activeTrack?.gpx_data) {
    const { gpx_data, ...track } = slim.activeTrack; // eslint-disable-line no-unused-vars
    slim.activeTrack = track;
  }
  memory = { key, data: slim };
  try { await idb('readwrite', (store) => store.put(slim, key)); } catch { /* da igual: queda en memoria */ }
}

/** ¿Es la misma versión de la ruta? (para no volver a descargarla ni redibujar el mapa). */
export function sameTrackVersion(a, b) {
  if (!a || !b || a.id !== b.id) return false;
  const stamp = (t) => `${t.updated_date || ''}|${t.updated_at || ''}`;
  return stamp(a) === stamp(b) && Boolean(stamp(a).replace('|', ''));
}
