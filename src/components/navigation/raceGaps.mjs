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

/**
 * @param riders corredoras en ruta, ya ordenadas por cercanía a meta
 * @returns Map id → { leader, raceTimeMs?, gapMs?, estimated }
 */
export function computeGaps(riders, history, now = Date.now()) {
  const out = new Map();
  const leaders = new Map(); // equipo → primera
  for (const r of riders || []) {
    const team = r.team_id || 'unassigned';
    const leader = leaders.get(team);
    if (!leader) {
      leaders.set(team, r);
      const start = history?.[r.id]?.start;
      out.set(r.id, { leader: true, start: start || null, raceTimeMs: start ? Math.max(0, now - start) : null });
      continue;
    }
    const d = Number(r.distanceOnTrack);
    const t = finite(r.fix_time_ms) ? Number(r.fix_time_ms) : now;
    const leaderEntry = history?.[leader.id];
    const passed = timeAtDistance(leaderEntry?.samples, d);
    if (passed !== null) {
      out.set(r.id, { leader: false, gapMs: Math.max(0, t - passed), estimated: false });
    } else {
      const meters = Math.max(0, Number(leader.distanceOnTrack) - d);
      out.set(r.id, { leader: false, gapMs: (meters / speedOf(leaderEntry, leader)) * 1000, estimated: true });
    }
  }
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
