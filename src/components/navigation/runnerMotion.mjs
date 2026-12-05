// Movimiento suave de los marcadores de corredores.
//
// - Al llegar una posición nueva, el marcador va desde donde se ve ahora hasta
//   la nueva en `interpolationMs` (por defecto 1,5 s), sin saltos.
// - Si pasan más de `staleAfterMs` (2 s) sin dato nuevo y el corredor va sobre
//   el GPX en el sentido de la ruta, se adelanta sobre el GPX con su última
//   velocidad, como mucho `maxExtrapolationMs` (5 s). Cuando llega el dato
//   real, se corrige suavemente desde donde esté.
import { bearingDelta, pointAtDistance, routeBearingAt } from './mapHeading.mjs';
import { locateOnTrack } from './valhallaManeuvers.mjs';

const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * (2 - t); // frena al llegar

export function createRunnerMotion({ interpolationMs = 1500, staleAfterMs = 2000, maxExtrapolationMs = 5000, maxTrackOffsetMeters = 50 } = {}) {
  const states = new Map();
  let waypoints = [];

  function setTrack(points) { waypoints = Array.isArray(points) ? points : []; }

  function interpolated(state, now) {
    const t = Math.min(1, Math.max(0, (now - state.start) / interpolationMs));
    return { lat: lerp(state.fromLat, state.toLat, ease(t)), lng: lerp(state.fromLng, state.toLng, ease(t)), done: t >= 1 };
  }

  function positionOf(state, now) {
    const base = interpolated(state, now);
    if (!base.done || state.routeMeters === null || !waypoints.length) return base;
    const silentFor = now - state.receivedAt;
    if (silentFor <= staleAfterMs || state.speedMps < 0.5) return base;
    const ahead = state.speedMps * Math.min(silentFor - staleAfterMs, maxExtrapolationMs) / 1000;
    const point = pointAtDistance(waypoints, state.routeMeters + ahead);
    return point ? { ...point, done: true, extrapolated: true } : base;
  }

  function locate(state, lat, lng) {
    if (waypoints.length < 2) return null;
    const total = (Number(waypoints[waypoints.length - 1].distance) || 0) * 1000;
    const expected = state?.routeMeters ?? total / 2;
    const window = state?.routeMeters === null || state?.routeMeters === undefined ? total + 1 : 1500;
    const found = locateOnTrack({ lat, lng }, waypoints, expected, window);
    return found && found.offset <= maxTrackOffsetMeters ? found.distance : null;
  }

  // Recibe la lista de corredores (con latitude, longitude, speed en km/h,
  // bearing y fix_time_ms/last_update). Devuelve los ids que cambiaron.
  function update(runners, now = performance.now()) {
    const seen = new Set();
    for (const runner of runners || []) {
      const lat = Number(runner?.latitude), lng = Number(runner?.longitude);
      if (!runner?.id || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      seen.add(runner.id);
      const fixMs = Number(runner.fix_time_ms) || Date.parse(runner.last_update || '') || 0;
      const previous = states.get(runner.id);
      if (previous && previous.fixMs === fixMs && previous.toLat === lat && previous.toLng === lng) continue;
      if (previous && fixMs && previous.fixMs && fixMs < previous.fixMs) continue; // nunca hacia atrás
      const current = previous ? positionOf(previous, now) : { lat, lng };
      const routeMeters = locate(previous, lat, lng);
      let speedMps = Math.max(0, Number(runner.speed) || 0) / 3.6;
      // Solo se adelanta si va en el sentido de la ruta.
      const bearing = Number(runner.bearing);
      if (routeMeters !== null && Number.isFinite(bearing) && runner.bearing !== null) {
        const routeBearing = routeBearingAt(waypoints, routeMeters);
        if (routeBearing !== null && Math.abs(bearingDelta(routeBearing, bearing)) > 100) speedMps = 0;
      }
      states.set(runner.id, {
        fromLat: current.lat, fromLng: current.lng, toLat: lat, toLng: lng,
        start: previous ? now : now - interpolationMs, receivedAt: now,
        fixMs, speedMps, routeMeters,
      });
    }
    for (const id of [...states.keys()]) if (!seen.has(id)) states.delete(id);
  }

  function position(id, now = performance.now()) {
    const state = states.get(id);
    return state ? positionOf(state, now) : null;
  }

  return { setTrack, update, position, ids: () => [...states.keys()] };
}
