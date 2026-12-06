// Viento a lo largo del recorrido y cómo le da al corredor según el sentido de
// la marcha del GPX (de frente, de 3/4, lateral o por detrás).
//
// Datos: Open-Meteo (gratis, sin clave, CC BY 4.0), previsión horaria en varios
// puntos de la ruta. En cada punto se usa la hora a la que se calcula que pasará
// el corredor (según su posición y velocidad), o la actual si está parado.

// Colores de cómo da el viento al corredor.
export const WIND_KIND_COLORS = { head: '#ef4444', cross: '#f59e0b', tail: '#22c55e', calm: '#94a3b8' };

export const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';

const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;
export const norm360 = (d) => ((d % 360) + 360) % 360;
export const norm180 = (d) => { const x = norm360(d); return x > 180 ? x - 360 : x; };

export function bearing(a, b) {
  const φ1 = toRad(a.lat), φ2 = toRad(b.lat), Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return norm360(toDeg(Math.atan2(y, x)));
}

// Punto (interpolado) a `km` del inicio. Los waypoints llevan `distance` en km.
export function pointAtKm(waypoints, km) {
  if (!waypoints?.length) return null;
  if (km <= (waypoints[0].distance || 0)) return { lat: waypoints[0].lat, lng: waypoints[0].lng, km: waypoints[0].distance || 0 };
  let lo = 0, hi = waypoints.length - 1;
  if (km >= waypoints[hi].distance) return { lat: waypoints[hi].lat, lng: waypoints[hi].lng, km: waypoints[hi].distance };
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (waypoints[mid].distance <= km) lo = mid; else hi = mid; }
  const a = waypoints[lo], b = waypoints[hi];
  const t = b.distance > a.distance ? (km - a.distance) / (b.distance - a.distance) : 0;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, km };
}

export function routeBearingAt(waypoints, km, spanKm = 0.12) {
  const a = pointAtKm(waypoints, Math.max(0, km - spanKm));
  const b = pointAtKm(waypoints, km + spanKm);
  return a && b && (a.lat !== b.lat || a.lng !== b.lng) ? bearing(a, b) : null;
}

// Puntos donde se pide la previsión: cada ~2 km, como mucho `maxPoints`.
export function samplePoints(waypoints, { stepKm = 2, maxPoints = 40 } = {}) {
  if (!waypoints?.length) return [];
  const total = waypoints[waypoints.length - 1].distance || 0;
  const step = Math.max(stepKm, total / (maxPoints - 1));
  const out = [];
  for (let km = 0; km < total; km += step) out.push(pointAtKm(waypoints, km));
  out.push(pointAtKm(waypoints, total));
  return out;
}

// Cómo le da el viento al corredor. `fromDeg` es de dónde viene el viento (como
// lo dan los partes meteorológicos) y `travelDeg` hacia dónde va el corredor.
//  - headKmh > 0: viento en contra; < 0: a favor.
//  - crossKmh > 0: viene de la derecha; < 0: de la izquierda.
export function relativeWind(fromDeg, travelDeg, speedKmh) {
  const rel = norm180(fromDeg - travelDeg);
  const headKmh = speedKmh * Math.cos(toRad(rel));
  const crossKmh = speedKmh * Math.sin(toRad(rel));
  const abs = Math.abs(rel);
  const sideEs = rel > 0 ? 'derecha' : 'izquierda';
  const sideEn = rel > 0 ? 'right' : 'left';
  let kind, labelEs, labelEn;
  if (speedKmh < 4) { kind = 'calm'; labelEs = 'casi sin viento'; labelEn = 'almost calm'; }
  else if (abs < 22.5) { kind = 'head'; labelEs = 'de frente (en contra)'; labelEn = 'headwind'; }
  else if (abs < 67.5) { kind = 'head'; labelEs = `de 3/4 por la ${sideEs} (en contra)`; labelEn = `quartering headwind from the ${sideEn}`; }
  else if (abs <= 112.5) { kind = 'cross'; labelEs = `lateral por la ${sideEs}`; labelEn = `crosswind from the ${sideEn}`; }
  else if (abs < 157.5) { kind = 'tail'; labelEs = `de 3/4 por detrás, ${sideEs} (a favor)`; labelEn = `quartering tailwind from the ${sideEn}`; }
  else { kind = 'tail'; labelEs = 'por detrás (a favor)'; labelEn = 'tailwind'; }
  return { rel, headKmh, crossKmh, kind, labelEs, labelEn };
}

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
export function cardinal(deg) { return CARDINALS[Math.round(norm360(deg) / 45) % 8]; }

// Viento interpolado en el tiempo para una serie horaria de un punto.
export function windAtTime(series, timeMs) {
  if (!series?.length) return null;
  if (timeMs <= series[0].t) return series[0];
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1], b = series[i];
    if (timeMs <= b.t) {
      const f = (timeMs - a.t) / (b.t - a.t);
      const dir = norm360(a.dir + norm180(b.dir - a.dir) * f);
      return { t: timeMs, speed: a.speed + (b.speed - a.speed) * f, gust: a.gust + (b.gust - a.gust) * f, dir };
    }
  }
  return series[series.length - 1];
}

export function parseSeries(location) {
  const h = location?.hourly;
  if (!h?.time) return [];
  return h.time.map((t, i) => ({
    t: Date.parse(t.endsWith('Z') ? t : `${t}Z`),
    speed: Number(h.wind_speed_10m?.[i]),
    dir: Number(h.wind_direction_10m?.[i]),
    gust: Number(h.wind_gusts_10m?.[i]),
  })).filter((s) => Number.isFinite(s.speed) && Number.isFinite(s.dir));
}

export async function fetchWindAlongRoute(points, { fetchImpl = fetch, signal, hours = 8 } = {}) {
  const params = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(4)).join(','),
    longitude: points.map((p) => p.lng.toFixed(4)).join(','),
    hourly: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    wind_speed_unit: 'kmh',
    past_hours: '1',
    forecast_hours: String(hours),
    timezone: 'GMT',
  });
  const response = await fetchImpl(`${OPEN_METEO_URL}?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`Open-Meteo respondió ${response.status}`);
  const data = await response.json();
  const list = Array.isArray(data) ? data : [data];
  return { points: points.map((p, i) => ({ ...p, series: parseSeries(list[i]) })), fetchedAt: Date.now() };
}

// Hora estimada de paso por cada km según la posición y velocidad actuales.
export function etaForKm(km, { now = Date.now(), currentKm = null, speedKmh = null } = {}) {
  if (!Number.isFinite(currentKm) || !(speedKmh > 5) || km <= currentKm) return now;
  return now + ((km - currentKm) / speedKmh) * 3600000;
}

// Viento en cada punto de muestreo a su hora de paso.
export function windAtPoints(data, opts = {}) {
  return (data?.points || []).map((p) => {
    const w = windAtTime(p.series, etaForKm(p.km, opts));
    return w ? { lat: p.lat, lng: p.lng, km: p.km, speed: w.speed, gust: Number.isFinite(w.gust) ? w.gust : null, dir: w.dir, time: w.t } : null;
  }).filter(Boolean);
}

function nearestSample(samples, km) {
  let best = samples[0];
  for (const s of samples) if (Math.abs(s.km - km) < Math.abs(best.km - km)) best = s;
  return best;
}

// Tramos de ~200 m de la ruta con cómo da el viento en cada uno (para colorear
// la ruta) y reparto en km de contra / lateral / favor.
export function routeWindPieces(waypoints, samples, { pieceKm = 0.2, fromKm = 0, toKm = Infinity } = {}) {
  const pieces = [];
  const totals = { head: 0, cross: 0, tail: 0, calm: 0 };
  if (!waypoints?.length || !samples?.length) return { pieces, totals };
  const end = Math.min(toKm, waypoints[waypoints.length - 1].distance || 0);
  for (let km = Math.max(0, fromKm); km < end; km += pieceKm) {
    const kmEnd = Math.min(end, km + pieceKm);
    const coords = [];
    const a = pointAtKm(waypoints, km);
    coords.push([a.lng, a.lat]);
    for (const w of waypoints) if (w.distance > km && w.distance < kmEnd) coords.push([w.lng, w.lat]);
    const b = pointAtKm(waypoints, kmEnd);
    coords.push([b.lng, b.lat]);
    const travel = bearing(a, b);
    const s = nearestSample(samples, (km + kmEnd) / 2);
    const rel = relativeWind(s.dir, travel, s.speed);
    totals[rel.kind] += kmEnd - km;
    pieces.push({ fromKm: km, toKm: kmEnd, coords, kind: rel.kind, headKmh: rel.headKmh, speed: s.speed });
  }
  return { pieces, totals };
}

// Resumen del viento en los próximos `km` km desde `fromKm`.
export function windAhead(waypoints, samples, fromKm, km = 5) {
  const { pieces, totals } = routeWindPieces(waypoints, samples, { fromKm, toKm: fromKm + km, pieceKm: 0.1 });
  if (!pieces.length) return null;
  const length = pieces.reduce((sum, p) => sum + (p.toKm - p.fromKm), 0);
  const head = pieces.reduce((sum, p) => sum + p.headKmh * (p.toKm - p.fromKm), 0) / length;
  const relevant = samples.filter((s) => s.km >= fromKm - 1 && s.km <= fromKm + km + 1);
  const pool = relevant.length ? relevant : [nearestSample(samples, fromKm)];
  const speed = pool.reduce((sum, s) => sum + s.speed, 0) / pool.length;
  const gust = Math.max(...pool.map((s) => s.gust || 0));
  const dominant = Object.entries(totals).sort((x, y) => y[1] - x[1])[0][0];
  const here = nearestSample(samples, fromKm + 0.5);
  const travel = routeBearingAt(waypoints, fromKm + 0.5) ?? 0;
  return { speed, gust, headKmh: head, dominant, totals, length, now: relativeWind(here.dir, travel, here.speed), dir: here.dir };
}
