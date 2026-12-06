// Mapa de calles (OpenFreeMap Liberty) que funciona SIN COBERTURA.
//
// - El mapa nunca pide las teselas directamente a internet: las pide al
//   protocolo propio "t4r://", que primero mira lo guardado en el móvil
//   (IndexedDB) y solo si no está la descarga y la guarda.
// - Al abrir un track se descarga el "paquete" de su zona: todo el recorrido
//   con varios kilómetros a la redonda, en todos los niveles de zoom, más las
//   fuentes y los iconos del estilo. Esas teselas quedan fijadas en el móvil.
// - El estilo (colores, capas) también se guarda para poder abrir el mapa sin
//   conexión.

export const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const PROTOCOL = 't4r';
const DB_NAME = 'track4race-offline-map';
const DB_VERSION = 1;
const META_STYLE = 'style-bundle';
// Teselas vistas de paso (no de un track): como mucho tantas, se borran las más antiguas.
const BROWSE_LIMIT = 6000;
const GLYPH_RANGES = ['0-255', '256-511', '8192-8447'];

// ---------------------------------------------------------------- matemáticas
export function lngToTileX(lng, z) { return Math.floor(((lng + 180) / 360) * 2 ** z); }
export function latToTileY(lat, z) {
  const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z);
}

// Radio alrededor del recorrido según el zoom: cerca del track con mucho
// detalle; más lejos con menos detalle (para ver dónde estás si te sales).
export const DEFAULT_CORRIDOR = [
  { maxZoom: 9, radiusKm: 25 },
  { maxZoom: 11, radiusKm: 10 },
  { maxZoom: 12, radiusKm: 6 },
  { maxZoom: 14, radiusKm: 3 },
];

// Lista de teselas (z/x/y) que cubren el recorrido con su margen.
export function tilesForRoute(waypoints, { minZoom = 0, maxZoom = 14, corridor = DEFAULT_CORRIDOR } = {}) {
  const points = (waypoints || []).filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng));
  const result = new Set();
  if (!points.length) return [];
  // Muestreo del recorrido cada ~300 m para no recorrer miles de puntos por zoom.
  const sampled = [points[0]];
  for (const p of points) {
    const last = sampled[sampled.length - 1];
    const dKm = Math.hypot((p.lat - last.lat) * 111, (p.lng - last.lng) * 111 * Math.cos((p.lat * Math.PI) / 180));
    if (dKm >= 0.3) sampled.push(p);
  }
  sampled.push(points[points.length - 1]);
  for (let z = minZoom; z <= maxZoom; z++) {
    const radiusKm = (corridor.find((c) => z <= c.maxZoom) || corridor[corridor.length - 1]).radiusKm;
    for (const p of sampled) {
      const dLat = radiusKm / 111;
      const dLng = radiusKm / (111 * Math.max(0.2, Math.cos((p.lat * Math.PI) / 180)));
      const x0 = lngToTileX(p.lng - dLng, z), x1 = lngToTileX(p.lng + dLng, z);
      const y0 = latToTileY(p.lat + dLat, z), y1 = latToTileY(p.lat - dLat, z);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) result.add(`${z}/${x}/${y}`);
    }
  }
  return [...result];
}

// ------------------------------------------------------------------ IndexedDB
let dbPromise = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('files')) {
        const store = db.createObjectStore('files');
        store.createIndex('pinned_t', ['pinned', 't']);
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { dbPromise = null; reject(request.error); };
  });
  return dbPromise;
}
const tx = async (store, mode, fn) => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    result = fn(transaction.objectStore(store));
  });
};
const reqValue = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

async function getFile(key) {
  const db = await openDb();
  return reqValue(db.transaction('files').objectStore('files').get(key));
}
async function putFile(key, data, pinned) {
  return tx('files', 'readwrite', (store) => store.put({ data, pinned: pinned ? 1 : 0, t: Date.now() }, key));
}
async function getMeta(key) {
  const db = await openDb();
  return reqValue(db.transaction('meta').objectStore('meta').get(key));
}
async function putMeta(key, value) { return tx('meta', 'readwrite', (store) => store.put(value, key)); }

// Fija como "del track" teselas ya guardadas (para que no se borren).
async function pinExisting(key) {
  return tx('files', 'readwrite', (store) => {
    const request = store.get(key);
    request.onsuccess = () => { if (request.result && !request.result.pinned) store.put({ ...request.result, pinned: 1 }, key); };
  });
}

async function pruneBrowseTiles() {
  try {
    const db = await openDb();
    const index = db.transaction('files').objectStore('files').index('pinned_t');
    const count = await reqValue(index.count(IDBKeyRange.bound([0, 0], [0, Infinity])));
    if (count <= BROWSE_LIMIT) return;
    let toDelete = count - BROWSE_LIMIT;
    await tx('files', 'readwrite', (store) => {
      const cursorRequest = store.index('pinned_t').openCursor(IDBKeyRange.bound([0, 0], [0, Infinity]));
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor || toDelete <= 0) return;
        cursor.delete(); toDelete -= 1; cursor.continue();
      };
    });
  } catch { /* no es crítico */ }
}

// ----------------------------------------------------------- estilo y fuentes
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

// Resuelve una URL relativa sin estropear las llaves de las plantillas ({z}, {fontstack}…).
function resolveTemplate(template, base) {
  const keys = [];
  const masked = String(template).replace(/\{[a-z]+\}/gi, (match) => { keys.push(match); return `__T${keys.length - 1}__`; });
  return new URL(masked, base).href.replace(/__T(\d+)__/g, (_, i) => keys[Number(i)]);
}

async function fetchJson(url, ms = 8000) {
  const response = await withTimeout(fetch(url), ms);
  if (!response.ok) throw new Error(`HTTP ${response.status} en ${url}`);
  return response.json();
}

// Descarga el estilo y la información de sus fuentes de datos, y guarda las
// plantillas de URL reales para poder descargar teselas, letras e iconos.
export async function refreshStyleBundle(styleUrl = STYLE_URL) {
  const style = await fetchJson(styleUrl);
  const sources = {};
  for (const [id, source] of Object.entries(style.sources || {})) {
    if (source.type !== 'vector') continue;
    let tilejson = source;
    if (source.url && !source.tiles) tilejson = { ...source, ...(await fetchJson(new URL(source.url, styleUrl).href)) };
    if (!Array.isArray(tilejson.tiles) || !tilejson.tiles.length) continue;
    sources[id] = {
      template: resolveTemplate(tilejson.tiles[0], styleUrl),
      minzoom: tilejson.minzoom ?? 0,
      maxzoom: tilejson.maxzoom ?? 14,
      attribution: tilejson.attribution || source.attribution || '',
    };
  }
  const sprites = typeof style.sprite === 'string'
    ? [{ id: 'default', url: new URL(style.sprite, styleUrl).href }]
    : (Array.isArray(style.sprite) ? style.sprite.map((s) => ({ id: s.id, url: new URL(s.url, styleUrl).href })) : []);
  const bundle = { savedAt: Date.now(), styleUrl, style, sources, sprites, glyphs: style.glyphs ? resolveTemplate(style.glyphs, styleUrl) : null };
  await putMeta(META_STYLE, bundle);
  return bundle;
}

export async function getStyleBundle({ preferNetwork = true, styleUrl = STYLE_URL } = {}) {
  if (preferNetwork) {
    try { return await withTimeout(refreshStyleBundle(styleUrl), 6000); } catch { /* sin conexión: se usa lo guardado */ }
  }
  return (await getMeta(META_STYLE)) || null;
}

// El estilo con todas las URLs apuntando al protocolo local.
export function buildLocalStyle(bundle) {
  const style = JSON.parse(JSON.stringify(bundle.style));
  for (const [id, source] of Object.entries(bundle.sources)) {
    style.sources[id] = { type: 'vector', tiles: [`${PROTOCOL}://tiles/${id}/{z}/{x}/{y}`], minzoom: source.minzoom, maxzoom: source.maxzoom, attribution: source.attribution };
  }
  if (bundle.glyphs) style.glyphs = `${PROTOCOL}://glyphs/{fontstack}/{range}`;
  if (bundle.sprites.length) {
    style.sprite = typeof bundle.style.sprite === 'string'
      ? `${PROTOCOL}://sprite/default`
      : bundle.sprites.map((s) => ({ id: s.id, url: `${PROTOCOL}://sprite/${encodeURIComponent(s.id)}` }));
  }
  return style;
}

function fontStacks(style) {
  const stacks = new Set();
  const visit = (value) => {
    if (Array.isArray(value)) {
      if (value.length && value.every((v) => typeof v === 'string') && !value[0].startsWith('get') && value[0] !== 'literal') { stacks.add(value.join(',')); return; }
      if (value[0] === 'literal' && Array.isArray(value[1])) { stacks.add(value[1].join(',')); return; }
      value.forEach(visit);
    } else if (value && typeof value === 'object') {
      if (value.stops) value.stops.forEach((stop) => visit(stop[1]));
    }
  };
  for (const layer of style.layers || []) if (layer.layout?.['text-font']) visit(layer.layout['text-font']);
  return [...stacks];
}

// URL real en internet de un recurso pedido por el protocolo local.
function remoteUrl(bundle, path) {
  const [kind, ...rest] = path.split('/');
  if (kind === 'tiles') {
    const [sourceId, z, x, y] = rest;
    const source = bundle.sources[sourceId];
    return source ? source.template.replace('{z}', z).replace('{x}', x).replace('{y}', y) : null;
  }
  if (kind === 'glyphs') {
    const [fontstack, range] = rest;
    return bundle.glyphs ? bundle.glyphs.replace('{fontstack}', encodeURIComponent(fontstack)).replace('{range}', range) : null;
  }
  if (kind === 'sprite') {
    const file = rest.join('/');
    const match = /^(.*?)((?:@2x)?\.(?:json|png))$/.exec(decodeURIComponent(file));
    if (!match) return null;
    const sprite = bundle.sprites.find((s) => s.id === match[1]) || bundle.sprites[0];
    return sprite ? `${sprite.url}${match[2]}` : null;
  }
  return null;
}

const EMPTY = new ArrayBuffer(0);

// Devuelve los bytes de un recurso: del móvil o, si no está, de internet (y
// se guarda). Sin conexión y sin copia: teselas vacías (el mapa sigue).
export async function loadResource(path, { pinned = false, bundle = null } = {}) {
  const cached = await getFile(path).catch(() => null);
  if (cached?.data) return { data: cached.data, cached: true };
  const meta = bundle || (await getMeta(META_STYLE));
  const url = meta && remoteUrl(meta, path);
  if (!url) return { data: null, cached: false };
  try {
    const response = await withTimeout(fetch(url), 15000);
    if (!response.ok) return { data: response.status === 404 || response.status === 204 ? EMPTY : null, cached: false };
    const data = await response.arrayBuffer();
    await putFile(path, data, pinned);
    return { data, cached: false };
  } catch {
    return { data: null, cached: false };
  }
}

// Manejador del protocolo t4r:// para MapLibre (addProtocol).
let pendingPrune = null;
export async function protocolHandler(params) {
  let path = String(params.url).replace(`${PROTOCOL}://`, '');
  if (path.startsWith('glyphs/')) path = decodeURIComponent(path);
  const { data } = await loadResource(path);
  const kind = path.split('/')[0];
  if (!pendingPrune) pendingPrune = setTimeout(() => { pendingPrune = null; pruneBrowseTiles(); }, 30000);
  if (data === null) {
    if (kind === 'tiles' || kind === 'glyphs') return { data: EMPTY };
    throw new Error(`Sin conexión y sin copia guardada: ${path}`);
  }
  if (params.type === 'json') return { data: JSON.parse(new TextDecoder().decode(data)) };
  if (params.type === 'string') return { data: new TextDecoder().decode(data) };
  return { data };
}

// ---------------------------------------------------- paquete de un recorrido
// Descarga y fija en el móvil todo lo necesario para ver la zona del track sin
// cobertura. `onProgress({ done, total })`. Reanuda: lo ya guardado se salta.
export async function downloadRoutePack(routeId, waypoints, { onProgress, concurrency = 6, signal, styleUrl = STYLE_URL, corridor } = {}) {
  const bundle = await getStyleBundle({ preferNetwork: true, styleUrl });
  if (!bundle) throw new Error('No se pudo obtener el estilo del mapa');
  const paths = [];
  for (const [sourceId, source] of Object.entries(bundle.sources)) {
    for (const tile of tilesForRoute(waypoints, { minZoom: source.minzoom, maxZoom: source.maxzoom, corridor })) paths.push(`tiles/${sourceId}/${tile}`);
  }
  for (const stack of fontStacks(bundle.style)) for (const range of GLYPH_RANGES) paths.push(`glyphs/${stack}/${range}`);
  for (const sprite of bundle.sprites) for (const suffix of ['.json', '.png', '@2x.json', '@2x.png']) paths.push(`sprite/${encodeURIComponent(sprite.id)}${suffix}`);

  let done = 0, failed = 0;
  const total = paths.length;
  onProgress?.({ done, total, failed });
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      if (signal?.aborted) return;
      const path = paths[next++];
      const existing = await getFile(path).catch(() => null);
      if (existing?.data) { if (!existing.pinned) await pinExisting(path).catch(() => {}); }
      else {
        const { data } = await loadResource(path, { pinned: true, bundle });
        if (data === null) failed += 1;
      }
      done += 1;
      if (done % 10 === 0 || done === total) onProgress?.({ done, total, failed });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, paths.length || 1) }, worker));
  const complete = !signal?.aborted && failed === 0;
  const packs = (await getMeta('packs')) || {};
  packs[routeId] = { total, failed, complete, savedAt: Date.now() };
  await putMeta('packs', packs);
  return { total, failed, complete };
}

export async function getRoutePackStatus(routeId) {
  const packs = (await getMeta('packs').catch(() => null)) || {};
  return packs[routeId] || null;
}

export async function requestPersistentStorage() {
  try { return Boolean(await navigator.storage?.persist?.()); } catch { return false; }
}
