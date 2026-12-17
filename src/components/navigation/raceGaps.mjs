// Tiempos de carrera y diferencias entre corredoras en la lista de navegación.
//
// Por cada corredora se guarda cuándo pasó por cada punto del recorrido
// (distancia en metros desde la salida y hora de la posición). Con eso:
// - Tiempo de carrera de la primera: desde que dejó atrás la salida.
// - Diferencia de las demás con la primera de su equipo: lo que hace que la
//   primera pasó por el punto donde está ahora cada una.
// Si falta histórico (se abrió la pantalla con la carrera empezada), se
// estima con la velocidad y se marca como aproximado.

const MIN_STEP_M = 25;            // se guarda un punto cada 25 m de avance
const START_ZONE_M = 300;         // dentro de esta distancia aún está en la salida
const KEEP_MS = 10 * 60 * 60 * 1000;
const MAX_SAMPLES = 4000;

const finite = (v) => Number.isFinite(Number(v));

/** Añade la posición actual de cada corredora a su histórico. */
export function recordProgress(history, riders, now = Date.now()) {
  const next = { ...history };
  for (const r of riders || []) {
    const d = Number(r.distanceOnTrack);
    const t = finite(r.fix_time_ms) ? Number(r.fix_time_ms) : now;
    if (!finite(d) || !r.id) continue;
    const entry = next[r.id] ? { ...next[r.id], samples: [...next[r.id].samples] } : { samples: [], start: null };
    const last = entry.samples[entry.samples.length - 1];
    if (last && t <= last[0]) { next[r.id] = entry; continue; }
    // Mientras está en la zona de salida, la «salida» es su último paso por ella.
    if (d <= START_ZONE_M) entry.start = t;
    if (!last || d - last[1] >= MIN_STEP_M) entry.samples.push([t, d]);
    else if (d < last[1] - 500) entry.samples = [[t, d]]; // ha vuelto muy atrás: otra pasada
    entry.samples = entry.samples.filter(([st]) => now - st < KEEP_MS).slice(-MAX_SAMPLES);
    next[r.id] = entry;
  }
  return next;
}

/** Hora (ms) a la que el histórico pasó por la distancia d, o null si no la cubre. */
export function timeAtDistance(samples, d) {
  if (!samples?.length || d < samples[0][1] || d > samples[samples.length - 1][1]) return null;
  for (let i = 1; i < samples.length; i++) {
    const [t0, d0] = samples[i - 1];
    const [t1, d1] = samples[i];
    if (d >= d0 && d <= d1) return d1 === d0 ? t1 : t0 + ((d - d0) / (d1 - d0)) * (t1 - t0);
  }
  return null;
}

// Velocidad media reciente (m/s) del histórico, o la del GPS.
function speedOf(entry, rider) {
  const s = entry?.samples || [];
  if (s.length >= 2) {
    const a = s[Math.max(0, s.length - 20)], b = s[s.length - 1];
    if (b[0] > a[0] && b[1] > a[1]) return (b[1] - a[1]) / ((b[0] - a[0]) / 1000);
  }
  const kmh = Number(rider?.speed);
  return kmh > 5 ? kmh / 3.6 : 30 / 3.6;
}

// Hora de salida: su último punto en la zona de salida, llevado atrás hasta el
// metro 0 con la velocidad a la que salió de ella.
function startOf(entry) {
  const s = entry?.samples || [];
  let i = -1;
  for (let k = 0; k < s.length; k++) if (s[k][1] <= START_ZONE_M) i = k;
  if (i < 0) return entry?.start || null;
  // Desde ese punto, hacia atrás mientras venía rodando: el primero de la salida.
  let k = i;
  while (k > 0 && s[k][1] > s[k - 1][1] && (s[k][1] - s[k - 1][1]) / ((s[k][0] - s[k - 1][0]) / 1000) >= 3 / 3.6) k--;
  const [t1, d1] = s[k];
  const next = s[k + 1];
  if (!next || next[0] <= t1 || next[1] <= d1) return t1;
  return t1 - d1 / ((next[1] - d1) / (next[0] - t1));
}

// Tiempo en movimiento desde la salida: no cuenta los ratos parados (tramos
// a menos de 3 km/h) ni, en directo, si ahora mismo está parada.
const MOVING_MS = 3 / 3.6;
function movingTimeOf(entry, rider, now) {
  const start = startOf(entry);
  const s = (entry?.samples || []).filter(([t]) => !start || t >= start);
  if (!start || !s.length) return null;
  let total = 0;
  let prev = [start, 0];
  for (const cur of s) {
    const dt = (cur[0] - prev[0]) / 1000, dd = cur[1] - prev[1];
    if (dt > 0 && dd / dt >= MOVING_MS) total += dt * 1000;
    prev = cur;
  }
  const sinceLast = now - prev[0];
  if (Number(rider?.speed) >= 3 && sinceLast > 0 && sinceLast < 60_000) total += sinceLast;
  return total;
}

// Lo que hace que `ahead` pasó por el punto donde está `rider` (como en la tele),
// o una estimación por la velocidad si no hay histórico de ese tramo.
function gapBetween(ahead, rider, history, now) {
  const d = Number(rider.distanceOnTrack);
  const t = finite(rider.fix_time_ms) ? Number(rider.fix_time_ms) : now;
  const entry = history?.[ahead.id];
  const passed = timeAtDistance(entry?.samples, d);
  if (passed !== null) return { ms: Math.max(0, t - passed), estimated: false };
  const meters = Math.max(0, Number(ahead.distanceOnTrack) - d);
  return { ms: (meters / speedOf(entry, ahead)) * 1000, estimated: true };
}

/**
 * @param riders corredoras en ruta, ya ordenadas por cercanía a meta
 * @returns Map id → {
 *   head: es la cabeza de carrera (la primera de todas),
 *   teamLeader: es la primera de su equipo,
 *   start, movingMs: salida y tiempo en movimiento (cabeza y primeras de equipo),
 *   toHead, toTeam, toPrev: { ms, estimated } respecto a la cabeza, a la primera
 *     de su equipo (si no es la cabeza) y a la que va justo delante
 * }
 */
export function computeGaps(riders, history, now = Date.now()) {
  const out = new Map();
  const list = riders || [];
  const head = list[0];
  const leaders = new Map(); // equipo → primera
  list.forEach((r, index) => {
    const team = r.team_id || 'unassigned';
    const teamLeader = !leaders.has(team);
    if (teamLeader) leaders.set(team, r);
    const info = { head: index === 0, teamLeader };
    if (teamLeader) {
      info.start = startOf(history?.[r.id]);
      info.movingMs = movingTimeOf(history?.[r.id], r, now);
    }
    if (index > 0) {
      info.toHead = gapBetween(head, r, history, now);
      const myLeader = leaders.get(team);
      if (!teamLeader && myLeader !== head) info.toTeam = gapBetween(myLeader, r, history, now);
      const prev = list[index - 1];
      if (prev !== head) info.toPrev = gapBetween(prev, r, history, now);
    }
    out.set(r.id, info);
  });
  return out;
}

/** 1:23:45 / 23:45 */
export function formatRaceTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

/** +45 s / +1:23 / +1:02:03 */
export function formatGap(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `+${s} s`;
  return `+${formatRaceTime(s * 1000)}`;
}

/**
 * Añade al histórico de una corredora su rastro del servidor (puntos [hora,
 * distancia en la ruta], ya situados sobre el track). Se queda con la pasada
 * actual: yendo hacia atrás en el tiempo, la distancia solo puede bajar (con
 * 50 m de margen por el GPS); un punto situado en otra pasada de la ruta (ida
 * y vuelta, bucles) se descarta. La salida es su último paso por la zona de salida.
 */
export function mergeTrail(history, id, points) {
  const own = history?.[id]?.samples || [];
  const all = [...own, ...(points || []).filter((p) => p && finite(p[0]) && finite(p[1]))]
    .sort((a, b) => a[0] - b[0]);
  const clean = [];
  let ceiling = Infinity;
  for (let i = all.length - 1; i >= 0; i--) {
    const [t, d] = all[i];
    if (clean.length && clean[0][0] === t) continue;
    if (d > ceiling + 50) continue;
    clean.unshift([t, Math.min(d, ceiling)]);
    ceiling = Math.min(d, ceiling);
  }
  let start = history?.[id]?.start || null;
  for (const [t, d] of clean) if (d <= START_ZONE_M && (!start || t > start)) start = t;
  return { ...history, [id]: { samples: clean.slice(-MAX_SAMPLES), start } };
}

/**
 * Sitúa un rastro [[hora, lat, lng], …] sobre la ruta (waypoints con lat, lng y
 * distance en km) y devuelve [[hora, metros desde la salida], …]. Busca cada
 * punto cerca del anterior (la corredora avanza), así es rápido y no salta a
 * otra pasada de una ida y vuelta. Puntos a más de 200 m de la ruta se ignoran.
 */
export function projectTrail(trail, waypoints, maxOffM = 200) {
  const wp = (waypoints || []).filter((p) => finite(p.lat) && finite(p.lng) && finite(p.distance));
  if (wp.length < 2 || !trail?.length) return [];
  const lat0 = (wp[0].lat * Math.PI) / 180;
  const kx = 111320 * Math.cos(lat0), ky = 110540;
  const xs = wp.map((p) => p.lng * kx), ys = wp.map((p) => p.lat * ky);
  const nearest = (x, y, from, to) => {
    let best = null;
    for (let i = Math.max(0, from); i < Math.min(wp.length - 1, to); i++) {
      const dx = xs[i + 1] - xs[i], dy = ys[i + 1] - ys[i];
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((x - xs[i]) * dx + (y - ys[i]) * dy) / len)) : 0;
      const ex = xs[i] + t * dx - x, ey = ys[i] + t * dy - y;
      const off = Math.sqrt(ex * ex + ey * ey);
      if (!best || off < best.off - 1) best = { i, off, d: (wp[i].distance + (wp[i + 1].distance - wp[i].distance) * t) * 1000 };
    }
    return best;
  };
  const out = [];
  let prev = null;
  for (const [t, lat, lng] of trail) {
    if (!finite(t) || !finite(lat) || !finite(lng)) continue;
    const x = lng * kx, y = lat * ky;
    let hit = prev !== null ? nearest(x, y, prev - 30, prev + 600) : null;
    if (!hit || hit.off > maxOffM) hit = nearest(x, y, 0, wp.length);
    if (!hit || hit.off > maxOffM) continue;
    prev = hit.i;
    out.push([t, hit.d]);
  }
  return out;
}
