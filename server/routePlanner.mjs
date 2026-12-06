// Planificador de rutas (crear/editar rutas tocando el mapa, como plotaroute).
//
// Funciones del servidor que usa la pantalla "Crear / editar ruta":
//   planRoute      – calcula un tramo entre dos (o más) puntos con Valhalla
//                    (bici, carretera, a pie) o en línea recta, con altitudes.
//   snapRouteToMap – ajusta a las calles una traza ya dibujada (GPX importado
//                    o tramos en línea recta) con /trace_route + map_snap.
//
// Las altitudes salen de Valhalla (/height) si el VPS tiene los datos de
// elevación; si no, de la API gratuita de elevación de Open-Meteo (DEM
// Copernicus de 90 m), muestreando la traza e interpolando por distancia.

const EARTH_RADIUS = 6371000;
const toRad = (v) => (v * Math.PI) / 180;

export function metersBetween(a, b) {
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// Polilínea codificada de Valhalla (precisión 6) → [[lon, lat], ...]
export function decodePolyline6(encoded) {
  const coords = [];
  let index = 0, lat = 0, lon = 0;
  const next = () => {
    let result = 0, shift = 0, byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    coords.push([lon / 1e6, lat / 1e6]);
  }
  return coords;
}

const BIKE_TYPES = { road: 'Road', hybrid: 'Hybrid', gravel: 'Cross', mtb: 'Mountain' };

// Modo del planificador + opciones → costing de Valhalla.
export function costingFor(mode, options = {}) {
  const ignoreOneways = Boolean(options.ignoreOneways);
  // "Ruta más directa": coste por distancia (shortest). Entre dos toques
  // cercanos va por la calle que se ha tocado, sin buscar calles paralelas
  // "más agradables" para la bici, que es lo que hace el perfil normal.
  const traffic = { ...(ignoreOneways ? { ignore_oneways: true, ignore_restrictions: true } : {}), ...(options.direct ? { shortest: true } : {}) };
  if (mode === 'road') {
    return { costing: 'auto', costing_options: { auto: { use_highways: options.avoidMainRoads ? 0 : 1, exclude_unpaved: Boolean(options.avoidUnpaved), use_ferry: 0, ...traffic } } };
  }
  if (mode === 'foot') {
    return { costing: 'pedestrian', costing_options: { pedestrian: { walkway_factor: options.preferOffRoad ? 0.6 : 1, use_ferry: 0, ...(options.direct ? { shortest: true } : {}) } } };
  }
  const bikeType = BIKE_TYPES[options.bikeType] ? options.bikeType : 'road';
  const offRoad = Boolean(options.preferOffRoad);
  return {
    costing: 'bicycle',
    costing_options: {
      bicycle: {
        bicycle_type: offRoad && bikeType === 'road' ? 'Cross' : BIKE_TYPES[bikeType],
        use_roads: offRoad ? 0.05 : options.avoidMainRoads ? 0.15 : 0.5,
        avoid_bad_surfaces: options.avoidUnpaved ? 1 : offRoad ? 0 : bikeType === 'road' ? 0.6 : 0.25,
        use_hills: 0.5,
        use_ferry: 0,
        ...traffic,
      },
    },
  };
}

function cleanPoints(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((p) => {
      const point = { lat: Number(p?.lat), lon: Number(p?.lon ?? p?.lng) };
      const heading = Number(p?.heading);
      if (p?.heading !== undefined && p?.heading !== null && Number.isFinite(heading)) point.heading = ((Math.round(heading) % 360) + 360) % 360;
      return point;
    })
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
}

function cumulative(coords) {
  const out = [0];
  for (let i = 1; i < coords.length; i++) out.push(out[i - 1] + metersBetween({ lon: coords[i - 1][0], lat: coords[i - 1][1] }, { lon: coords[i][0], lat: coords[i][1] }));
  return out;
}

// Línea recta densificada (un punto cada ~20 m) para que el perfil tenga detalle.
export function straightLine(points, stepMeters = 20) {
  const coords = [[points[0].lon, points[0].lat]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const steps = Math.max(1, Math.ceil(metersBetween(a, b) / stepMeters));
    for (let s = 1; s <= steps; s++) coords.push([a.lon + ((b.lon - a.lon) * s) / steps, a.lat + ((b.lat - a.lat) * s) / steps]);
  }
  return coords;
}

// Índices de muestreo para pedir altitudes (siempre primero y último).
export function sampleIndices(dist, maxSamples = 400, minGap = 25) {
  const total = dist[dist.length - 1] || 0;
  const gap = Math.max(minGap, total / maxSamples);
  const idx = [0];
  for (let i = 1; i < dist.length - 1; i++) if (dist[i] - dist[idx[idx.length - 1]] >= gap) idx.push(i);
  if (dist.length > 1) idx.push(dist.length - 1);
  return idx;
}

export function interpolateElevations(dist, idx, values) {
  const out = new Array(dist.length).fill(null);
  let k = 0;
  for (let i = 0; i < dist.length; i++) {
    while (k < idx.length - 2 && dist[idx[k + 1]] < dist[i]) k++;
    const i0 = idx[k], i1 = idx[Math.min(k + 1, idx.length - 1)];
    const e0 = values[k], e1 = values[Math.min(k + 1, values.length - 1)];
    if (!Number.isFinite(e0) && !Number.isFinite(e1)) continue;
    if (!Number.isFinite(e0)) { out[i] = e1; continue; }
    if (!Number.isFinite(e1) || i1 === i0) { out[i] = e0; continue; }
    const t = Math.min(1, Math.max(0, (dist[i] - dist[i0]) / (dist[i1] - dist[i0] || 1)));
    out[i] = Math.round((e0 + (e1 - e0) * t) * 10) / 10;
  }
  return out;
}

let valhallaHeightOffUntil = 0;

async function heightsFromValhalla(fetchImpl, valhallaUrl, samples) {
  if (Date.now() < valhallaHeightOffUntil) return null;
  try {
    const response = await fetchImpl(`${valhallaUrl}/height`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shape: samples, range: false }) });
    const result = await response.json();
    const heights = Array.isArray(result?.height) ? result.height.map(Number) : null;
    // Sin datos de elevación en el VPS, Valhalla devuelve todo 0 o vacío.
    if (!response.ok || !heights || heights.length !== samples.length || heights.every((h) => !Number.isFinite(h) || h === 0 || h === -32768)) {
      valhallaHeightOffUntil = Date.now() + 10 * 60 * 1000;
      return null;
    }
    return heights.map((h) => (h === -32768 ? NaN : h));
  } catch {
    valhallaHeightOffUntil = Date.now() + 60 * 1000;
    return null;
  }
}

async function heightsFromOpenMeteo(fetchImpl, samples) {
  const out = [];
  for (let i = 0; i < samples.length; i += 100) {
    const batch = samples.slice(i, i + 100);
    const params = new URLSearchParams({ latitude: batch.map((p) => p.lat.toFixed(6)).join(','), longitude: batch.map((p) => p.lon.toFixed(6)).join(',') });
    const response = await fetchImpl(`https://api.open-meteo.com/v1/elevation?${params}`);
    if (!response.ok) return null;
    const result = await response.json();
    if (!Array.isArray(result?.elevation) || result.elevation.length !== batch.length) return null;
    out.push(...result.elevation.map(Number));
  }
  return out;
}

// [[lon, lat], ...] → [[lon, lat, ele|null], ...]
export async function withElevation(coords, { fetchImpl = fetch, valhallaUrl } = {}) {
  if (!coords.length) return coords;
  const dist = cumulative(coords);
  const idx = sampleIndices(dist);
  const samples = idx.map((i) => ({ lat: coords[i][1], lon: coords[i][0] }));
  let heights = valhallaUrl ? await heightsFromValhalla(fetchImpl, valhallaUrl, samples) : null;
  if (!heights) heights = await heightsFromOpenMeteo(fetchImpl, samples).catch(() => null);
  const ele = heights ? interpolateElevations(dist, idx, heights) : coords.map(() => null);
  return coords.map((c, i) => [round6(c[0]), round6(c[1]), ele[i]]);
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;

function lengthOf(coords) { const d = cumulative(coords); return d[d.length - 1] || 0; }

// Las paradas intermedias son 'through' (se pasa por ellas sin dar la vuelta).
// `heading` (rumbo de la ruta existente en ese punto) hace que el tramo nuevo
// salga y llegue en el mismo sentido que la ruta, sin vueltas por calles anexas.
async function valhallaRoute({ fetchImpl, valhallaUrl, points, mode, options, useHeadings = true }) {
  const request = {
    locations: points.map((p, i) => ({
      lat: p.lat, lon: p.lon, type: i === 0 || i === points.length - 1 ? 'break' : 'through',
      ...(useHeadings && Number.isFinite(p.heading) ? { heading: p.heading, heading_tolerance: 60 } : {}),
    })),
    ...costingFor(mode, options),
    directions_type: 'none',
    units: 'kilometers',
  };
  let response;
  try {
    response = await fetchImpl(`${valhallaUrl}/route`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) });
  } catch {
    return { status: 503, body: { error: 'engine_unavailable', message: 'Motor de rutas (Valhalla) no disponible' } };
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(result?.trip?.legs)) {
    return { status: 422, body: { error: 'no_route', message: result?.error || 'No se encontró una ruta entre esos puntos', code: result?.error_code ?? null } };
  }
  const coords = [];
  for (const leg of result.trip.legs) {
    const part = decodePolyline6(String(leg.shape || ''));
    coords.push(...(coords.length ? part.slice(1) : part));
  }
  if (coords.length < 2) return { status: 422, body: { error: 'no_route', message: 'Ruta vacía' } };
  return { coords };
}

function crowDistance(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += metersBetween(points[i - 1], points[i]);
  return total;
}

// 1) Con rumbos; si no hay ruta posible con ellos, sin rumbos.
// 2) Si el tramo da un rodeo absurdo (sentidos únicos, giros prohibidos…),
//    se repite ignorando sentidos y restricciones (carreras con calles
//    cortadas o a contramano) y se usa si es claramente más corto.
export async function routeWithFallbacks({ fetchImpl, valhallaUrl, points, mode, options }) {
  let result = await valhallaRoute({ fetchImpl, valhallaUrl, points, mode, options });
  if (!result.coords && result.status === 422 && points.some((p) => Number.isFinite(p.heading))) {
    result = await valhallaRoute({ fetchImpl, valhallaUrl, points, mode, options, useHeadings: false });
  }
  const canRelax = (mode === 'bike' || mode === 'road') && !options.ignoreOneways;
  if (!canRelax) return result;
  const crow = crowDistance(points);
  const length = result.coords ? lengthOf(result.coords) : Infinity;
  if (result.coords && length <= Math.max(crow * 1.5, crow + 400)) return result;
  const relaxedOptions = { ...options, ignoreOneways: true };
  let relaxed = await valhallaRoute({ fetchImpl, valhallaUrl, points, mode, options: relaxedOptions });
  if (!relaxed.coords && relaxed.status === 422) relaxed = await valhallaRoute({ fetchImpl, valhallaUrl, points, mode, options: relaxedOptions, useHeadings: false });
  if (relaxed.coords && lengthOf(relaxed.coords) < length * 0.8) return { coords: relaxed.coords, relaxed: true };
  return result;
}

// Reparte la traza en trozos (Valhalla limita longitud y puntos por traza),
// compartiendo el punto de corte para que no quede ningún hueco.
export function splitShape(points, maxMeters = 6000, maxPoints = 1500) {
  const chunks = [];
  let current = [points[0]], length = 0;
  for (let i = 1; i < points.length; i++) {
    length += metersBetween(points[i - 1], points[i]);
    current.push(points[i]);
    if ((length >= maxMeters || current.length >= maxPoints) && i < points.length - 1) {
      chunks.push(current);
      current = [points[i]];
      length = 0;
    }
  }
  if (current.length > 1 || !chunks.length) chunks.push(current);
  return chunks;
}

function resample(points, minGap) {
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) if (metersBetween(out[out.length - 1], points[i]) >= minGap) out.push(points[i]);
  if (points.length > 1) out.push(points[points.length - 1]);
  return out;
}

async function valhallaSnap({ fetchImpl, valhallaUrl, points, mode, options }) {
  const shape = resample(points, 8);
  const coords = [];
  for (const chunk of splitShape(shape)) {
    let response;
    try {
      response = await fetchImpl(`${valhallaUrl}/trace_route`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        shape: chunk, ...costingFor(mode, options), shape_match: 'map_snap', directions_type: 'none',
        trace_options: { search_radius: 30, gps_accuracy: 8, breakage_distance: 3000, interpolation_distance: 10 },
      }) });
    } catch {
      return { status: 503, body: { error: 'engine_unavailable', message: 'Motor de rutas (Valhalla) no disponible' } };
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(result?.trip?.legs)) return { status: 422, body: { error: 'snap_failed', message: result?.error || 'No se pudo ajustar la ruta al mapa' } };
    for (const leg of result.trip.legs) {
      const part = decodePolyline6(String(leg.shape || ''));
      coords.push(...(coords.length ? part.slice(1) : part));
    }
  }
  return { coords };
}

const MODES = new Set(['bike', 'road', 'foot', 'straight']);

export async function handleRoutePlannerFunction({ name, input = {}, valhallaUrl, fetchImpl = fetch }) {
  if (name !== 'planRoute' && name !== 'snapRouteToMap') return { handled: false };
  const base = String(valhallaUrl || 'http://valhalla:8002').replace(/\/$/, '');
  const points = cleanPoints(input.points);
  const mode = MODES.has(input.mode) ? input.mode : 'bike';
  const options = input.options && typeof input.options === 'object' ? input.options : {};
  if (points.length < 2) return { handled: true, status: 400, body: { error: 'bad_request', message: 'Se necesitan al menos dos puntos válidos' } };

  let routed;
  if (name === 'planRoute') {
    if (points.length > 50) return { handled: true, status: 400, body: { error: 'bad_request', message: 'Demasiados puntos para un tramo' } };
    routed = mode === 'straight' ? { coords: straightLine(points) } : await routeWithFallbacks({ fetchImpl, valhallaUrl: base, points, mode, options });
  } else {
    if (points.length > 200000) return { handled: true, status: 413, body: { error: 'too_large', message: 'Ruta demasiado grande' } };
    routed = await valhallaSnap({ fetchImpl, valhallaUrl: base, points, mode: mode === 'straight' ? 'bike' : mode, options: { ignoreOneways: true, ...options } });
  }
  if (!routed.coords) return { handled: true, ...routed };
  const coords = input.elevation === false ? routed.coords.map((c) => [round6(c[0]), round6(c[1]), null]) : await withElevation(routed.coords, { fetchImpl, valhallaUrl: base });
  return { handled: true, status: 200, body: { coords, distance_m: Math.round(lengthOf(routed.coords)), mode, engine: mode === 'straight' ? 'straight' : 'valhalla', relaxed: Boolean(routed.relaxed) } };
}
