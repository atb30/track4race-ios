// Rumbo para el modo "rumbo arriba" del mapa vectorial.
// Sobre el GPX se usa la dirección de la propia ruta en el punto donde está el
// corredor: es estable y no tiembla como el rumbo del GPS. Fuera de la ruta se
// usa el rumbo del GPS, pero solo en marcha (parado no es fiable).

const toRad = (deg) => deg * Math.PI / 180;
const toDeg = (rad) => rad * 180 / Math.PI;

export function normalizeBearing(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return ((n % 360) + 360) % 360;
}

export function bearingDelta(from, to) {
  let delta = normalizeBearing(to) - normalizeBearing(from);
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return delta;
}

export function bearingBetween(a, b) {
  const φ1 = toRad(a.lat), φ2 = toRad(b.lat);
  const Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return normalizeBearing(toDeg(Math.atan2(y, x)));
}

// Punto interpolado del GPX a una distancia (metros) desde la salida.
// Los waypoints traen `distance` en kilómetros.
export function pointAtDistance(waypoints, meters) {
  if (!Array.isArray(waypoints) || waypoints.length === 0) return null;
  const target = Math.max(0, Number(meters) || 0) / 1000;
  let lo = 0, hi = waypoints.length - 1;
  if (target <= (waypoints[0].distance || 0)) return { lat: waypoints[0].lat, lng: waypoints[0].lng };
  if (target >= (waypoints[hi].distance || 0)) return { lat: waypoints[hi].lat, lng: waypoints[hi].lng };
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((waypoints[mid].distance || 0) <= target) lo = mid; else hi = mid;
  }
  const a = waypoints[lo], b = waypoints[hi];
  const span = (b.distance || 0) - (a.distance || 0);
  const t = span > 0 ? (target - (a.distance || 0)) / span : 0;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

// Dirección de la ruta alrededor de una distancia: mira un poco hacia atrás y
// bastante hacia delante para que las curvas se anticipen sin dar tirones.
export function routeBearingAt(waypoints, meters, behind = 15, ahead = 45) {
  const from = pointAtDistance(waypoints, Math.max(0, meters - behind));
  const to = pointAtDistance(waypoints, meters + ahead);
  if (!from || !to || (from.lat === to.lat && from.lng === to.lng)) return null;
  return bearingBetween(from, to);
}

export function targetHeading({ waypoints, position, speedKmh = null, onTrackMeters = 60, minSpeedKmh = 5 }) {
  if (!position) return null;
  const onTrack = Number.isFinite(position.distance) && position.distance > 0
    && (!Number.isFinite(position.distanceFromTrack) || position.distanceFromTrack <= onTrackMeters);
  if (onTrack) {
    const routeBearing = routeBearingAt(waypoints, position.distance);
    if (routeBearing !== null) return routeBearing;
  }
  const speed = Number(speedKmh);
  const gps = position.heading === null || position.heading === undefined ? NaN : Number(position.heading);
  if (Number.isFinite(gps) && gps >= 0 && (!Number.isFinite(speed) || speed >= minSpeedKmh)) return normalizeBearing(gps);
  return null;
}

// Filtro suave: sigue el giro sin temblar. Ignora cambios de menos de
// `deadband` grados y limita cada paso para que no haya giros bruscos.
export function smoothHeading(previous, next, { factor = 0.35, deadband = 3, maxStep = 35 } = {}) {
  if (next === null || next === undefined) return previous;
  if (previous === null || previous === undefined) return normalizeBearing(next);
  const delta = bearingDelta(previous, next);
  if (Math.abs(delta) < deadband) return previous;
  const step = Math.max(-maxStep, Math.min(maxStep, delta * factor));
  return normalizeBearing(previous + step);
}
