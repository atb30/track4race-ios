// Previsión de lluvia para las próximas horas alrededor de un recorrido.
//
// Se pide a Open-Meteo (gratis, sin clave; licencia CC BY 4.0, hay que citar
// "Open-Meteo") la precipitación de una rejilla de puntos que cubre el GPX con
// unos km de margen. Usa el mejor modelo disponible en cada punto: cada 15
// minutos donde existe y, si no, horaria interpolada. Con eso se dibuja la
// lluvia en azul por intensidad y se calcula qué tramos de la ruta se mojan.

export const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
export const STEP_MINUTES = 30;
export const DEFAULT_STEPS = 5; // ahora, +30, +60, +90, +120 min

// Escala de azules (mm/h): de lluvia débil a muy fuerte.
export const RAIN_SCALE = [
  { mmh: 0.1, color: [173, 226, 255], alpha: 0.45, label: 'débil' },
  { mmh: 0.5, color: [110, 185, 245], alpha: 0.6, label: '' },
  { mmh: 1, color: [55, 135, 230], alpha: 0.7, label: 'moderada' },
  { mmh: 2.5, color: [25, 85, 200], alpha: 0.78, label: '' },
  { mmh: 5, color: [15, 45, 150], alpha: 0.85, label: 'fuerte' },
  { mmh: 10, color: [70, 20, 130], alpha: 0.9, label: 'muy fuerte' },
];

export function colorFor(mmh) {
  if (!(mmh >= RAIN_SCALE[0].mmh)) return null;
  let chosen = RAIN_SCALE[0];
  for (const stop of RAIN_SCALE) if (mmh >= stop.mmh) chosen = stop;
  return chosen;
}

export function intensityLabel(mmh, en = false) {
  if (mmh >= 10) return en ? 'very heavy' : 'muy fuerte';
  if (mmh >= 5) return en ? 'heavy' : 'fuerte';
  if (mmh >= 1) return en ? 'moderate' : 'moderada';
  return en ? 'light' : 'débil';
}

// Rejilla que cubre el recorrido con margen. Se adapta el paso para no pasar
// de `maxPoints` puntos.
export function buildGrid(waypoints, { marginKm = 20, cellKm = 4, maxPoints = 324 } = {}) {
  const points = (waypoints || []).filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng));
  if (!points.length) return null;
  let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
  for (const p of points) { south = Math.min(south, p.lat); north = Math.max(north, p.lat); west = Math.min(west, p.lng); east = Math.max(east, p.lng); }
  const midLat = (south + north) / 2;
  const kmPerLng = 111.32 * Math.cos((midLat * Math.PI) / 180);
  south -= marginKm / 111; north += marginKm / 111;
  west -= marginKm / kmPerLng; east += marginKm / kmPerLng;
  const heightKm = (north - south) * 111;
  const widthKm = (east - west) * kmPerLng;
  let cell = cellKm;
  while (Math.ceil(heightKm / cell + 1) * Math.ceil(widthKm / cell + 1) > maxPoints) cell *= 1.15;
  const rows = Math.max(2, Math.ceil(heightKm / cell) + 1);
  const cols = Math.max(2, Math.ceil(widthKm / cell) + 1);
  const lats = Array.from({ length: rows }, (_, r) => north - (r * (north - south)) / (rows - 1)); // de norte a sur
  const lngs = Array.from({ length: cols }, (_, c) => west + (c * (east - west)) / (cols - 1));
  return { south, north, west, east, rows, cols, lats, lngs, cellKm: cell };
}

// Convierte la respuesta de un punto en mm/h para cada franja (now + k·30 min).
export function seriesForLocation(location, startMs, steps = DEFAULT_STEPS, stepMinutes = STEP_MINUTES) {
  const out = new Array(steps).fill(0);
  const m15 = location?.minutely_15;
  const hourly = location?.hourly;
  const read = (block) => {
    if (!block?.time || !block?.precipitation) return null;
    return block.time.map((t, i) => ({ t: Date.parse(t.endsWith('Z') ? t : `${t}Z`), v: block.precipitation[i] == null ? NaN : Number(block.precipitation[i]) }));
  };
  const quarter = read(m15)?.filter((s) => Number.isFinite(s.v)) || [];
  const hours = read(hourly)?.filter((s) => Number.isFinite(s.v)) || [];
  for (let k = 0; k < steps; k++) {
    const from = startMs + k * stepMinutes * 60000;
    const to = from + stepMinutes * 60000;
    // Precipitación de 15 min (mm en el cuarto de hora que termina en t) -> mm/h.
    const inWindow = quarter.filter((s) => s.t > from && s.t <= to + 1);
    if (inWindow.length) {
      out[k] = Math.max(...inWindow.map((s) => s.v * 4));
      continue;
    }
    // Horaria (mm en la hora que termina en t): la hora que contiene la franja.
    const hour = hours.find((s) => s.t > from && s.t - 3600000 <= from) || hours.find((s) => s.t > from);
    out[k] = hour ? hour.v : 0;
  }
  return out;
}

// Pide la previsión de toda la rejilla en lotes (varias ubicaciones por petición).
export async function fetchRainForecast(grid, { now = Date.now(), steps = DEFAULT_STEPS, batchSize = 90, fetchImpl = fetch, signal } = {}) {
  const startMs = Math.floor(now / (15 * 60000)) * 15 * 60000; // alineado al cuarto de hora
  const cells = [];
  for (let r = 0; r < grid.rows; r++) for (let c = 0; c < grid.cols; c++) cells.push({ r, c, lat: grid.lats[r], lng: grid.lngs[c] });
  const values = Array.from({ length: steps }, () => new Float32Array(grid.rows * grid.cols));
  for (let i = 0; i < cells.length; i += batchSize) {
    const batch = cells.slice(i, i + batchSize);
    const params = new URLSearchParams({
      latitude: batch.map((p) => p.lat.toFixed(3)).join(','),
      longitude: batch.map((p) => p.lng.toFixed(3)).join(','),
      minutely_15: 'precipitation',
      hourly: 'precipitation',
      forecast_minutely_15: String(steps * (STEP_MINUTES / 15) + 4),
      forecast_hours: String(Math.ceil((steps * STEP_MINUTES) / 60) + 2),
      timezone: 'GMT',
    });
    const response = await fetchImpl(`${OPEN_METEO_URL}?${params.toString()}`, { signal });
    if (!response.ok) throw new Error(`Open-Meteo respondió ${response.status}`);
    const data = await response.json();
    const list = Array.isArray(data) ? data : [data];
    batch.forEach((cell, j) => {
      const series = seriesForLocation(list[j], startMs, steps);
      for (let k = 0; k < steps; k++) values[k][cell.r * grid.cols + cell.c] = series[k];
    });
  }
  return { grid, startMs, stepMinutes: STEP_MINUTES, steps, values, fetchedAt: Date.now() };
}

// Valor interpolado (bilineal) en un punto.
export function sampleAt(forecast, step, lat, lng) {
  const { grid } = forecast;
  if (lat < grid.south || lat > grid.north || lng < grid.west || lng > grid.east) return 0;
  const fr = ((grid.north - lat) / (grid.north - grid.south)) * (grid.rows - 1);
  const fc = ((lng - grid.west) / (grid.east - grid.west)) * (grid.cols - 1);
  const r0 = Math.floor(fr), c0 = Math.floor(fc);
  const r1 = Math.min(grid.rows - 1, r0 + 1), c1 = Math.min(grid.cols - 1, c0 + 1);
  const tr = fr - r0, tc = fc - c0;
  const v = forecast.values[step];
  const at = (r, c) => v[r * grid.cols + c];
  return (at(r0, c0) * (1 - tc) + at(r0, c1) * tc) * (1 - tr) + (at(r1, c0) * (1 - tc) + at(r1, c1) * tc) * tr;
}

// Tramos de la ruta con lluvia en cada franja: [{ step, fromKm, toKm, maxMmh }].
export function wetSegments(forecast, waypoints, { thresholdMmh = 0.2, sampleKm = 0.25 } = {}) {
  const result = [];
  if (!forecast || !waypoints?.length) return result;
  const samples = [];
  let lastKm = -Infinity;
  for (const p of waypoints) {
    const km = Number(p.distance) || 0;
    if (km - lastKm >= sampleKm) { samples.push(p); lastKm = km; }
  }
  for (let step = 0; step < forecast.steps; step++) {
    let open = null;
    for (const p of samples) {
      const v = sampleAt(forecast, step, p.lat, p.lng);
      if (v >= thresholdMmh) {
        if (!open) open = { step, fromKm: Number(p.distance) || 0, toKm: Number(p.distance) || 0, maxMmh: v, points: [] };
        open.toKm = Number(p.distance) || 0;
        open.maxMmh = Math.max(open.maxMmh, v);
        open.points.push([p.lng, p.lat]);
      } else if (open) { result.push(open); open = null; }
    }
    if (open) result.push(open);
  }
  return result;
}

// Imagen (RGBA) de una franja, suavizada al tamaño pedido, para el mapa.
export function renderFrame(forecast, step, width = 256, height = 256) {
  const { grid } = forecast;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const lat = grid.north - ((y + 0.5) / height) * (grid.north - grid.south);
    for (let x = 0; x < width; x++) {
      const lng = grid.west + ((x + 0.5) / width) * (grid.east - grid.west);
      const color = colorFor(sampleAt(forecast, step, lat, lng));
      if (!color) continue;
      const i = (y * width + x) * 4;
      rgba[i] = color.color[0]; rgba[i + 1] = color.color[1]; rgba[i + 2] = color.color[2];
      rgba[i + 3] = Math.round(color.alpha * 255);
    }
  }
  return rgba;
}
