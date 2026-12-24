// Histórico de actividades por corredora.
//
// Location4Race marca cada posición con `session` (inicio del seguimiento en
// segundos Unix). Una actividad = dispositivo (uniqueId de Traccar) + session.
//
// - Las muestras se AÑADEN a data/activities/<uniqueId>/<session>.jsonl (una
//   por línea). Las que llegan tarde o repetidas (cola sin cobertura del
//   iPhone) se aceptan en cualquier orden; los duplicados (misma hora) se
//   descartan.
// - Un rato después de la última muestra se recalcula el resumen de la
//   actividad (distancia, tiempos, desnivel, potencia media y normalizada,
//   pulso, cadencia…) y se guarda en data/activities/index.json.
// - Las mejores potencias (5 s, 5 min, 20 min o la duración que se pida) se
//   calculan al pedirlas, sobre la serie de potencia segundo a segundo.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const KNOTS_TO_KMH = 1.852;
const MAX_FILL_S = 5;            // una media cubre como mucho los 5 s anteriores
const MOVING_KMH = 3;
const MAX_SEGMENT_S = 30;        // huecos mayores no cuentan como movimiento
const MAX_PLAUSIBLE_KMH = 120;   // saltos de GPS
const ELEVATION_THRESHOLD_M = 4;
export const STANDARD_DURATIONS = [5, 60, 300, 1200, 3600];
export const CURVE_DURATIONS = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1800, 2400, 3600, 5400, 7200];

const finite = (value) => (value === null || value === undefined || value === '' ? null : (Number.isFinite(Number(value)) ? Number(value) : null));
const round = (value, digits = 0) => (value === null || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits);

export const activityId = (uniqueId, session) => `${String(uniqueId).trim()}-${session}`;
const safeName = (value) => String(value).trim().replace(/[^A-Za-z0-9_-]/g, '_');

// Posición de Traccar -> muestra compacta. null si no es de una actividad.
export function sampleFromPosition(position) {
  const attributes = position?.attributes || {};
  const session = Math.round(Number(attributes.session));
  if (!Number.isFinite(session) || session <= 0) return null;
  const t = Date.parse(position.fixTime || position.deviceTime || '');
  if (!Number.isFinite(t) || !Number.isFinite(Number(position.latitude)) || !Number.isFinite(Number(position.longitude))) return null;
  const sample = { t, la: Number(position.latitude), lo: Number(position.longitude) };
  const altitude = finite(position.altitude); if (altitude !== null) sample.al = round(altitude, 1);
  const speed = finite(position.speed); if (speed !== null && speed >= 0) sample.sp = round(speed * KNOTS_TO_KMH, 2);
  const power = finite(attributes.power); if (power !== null && power >= 0) sample.p = Math.round(power);
  const heart = finite(attributes.heartRate); if (heart !== null && heart > 0) sample.hr = Math.round(heart);
  const cadence = finite(attributes.cadence); if (cadence !== null && cadence >= 0) sample.cd = Math.round(cadence);
  return { session, sample };
}

function haversineM(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.la - a.la) * rad;
  const dLon = (b.lo - a.lo) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.la * rad) * Math.cos(b.la * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function sortSamples(samples) {
  const byTime = new Map();
  for (const sample of samples) if (sample && Number.isFinite(sample.t)) byTime.set(sample.t, sample);
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

// Serie segundo a segundo de una métrica. Cada muestra es la media del
// intervalo desde la anterior, así que rellena los segundos de ese intervalo
// (como mucho MAX_FILL_S). Los huecos quedan como null.
export function secondSeries(samples, key) {
  if (!samples.length) return { start: 0, values: [] };
  const start = Math.floor(samples[0].t / 1000) - 2;
  const length = Math.floor(samples[samples.length - 1].t / 1000) - start + 1;
  const values = new Array(Math.max(0, length)).fill(null);
  let previous = null;
  for (const sample of samples) {
    const tS = sample.t / 1000;
    const value = sample[key];
    if (value !== undefined && value !== null) {
      const from = Math.max(previous === null ? tS - 2 : previous, tS - MAX_FILL_S);
      for (let s = Math.floor(from) + 1; s <= Math.floor(tS); s += 1) values[s - start] = value;
    }
    previous = tS;
  }
  return { start, values };
}

// Mejor media de `seconds` segundos seguidos (los huecos cuentan como 0).
export function bestAverage(values, seconds) {
  const d = Math.round(seconds);
  if (!(d > 0) || values.length < d) return null;
  let sum = 0;
  for (let i = 0; i < d; i += 1) sum += values[i] || 0;
  let best = sum;
  let bestEnd = d - 1;
  for (let i = d; i < values.length; i += 1) {
    sum += (values[i] || 0) - (values[i - d] || 0);
    if (sum > best) { best = sum; bestEnd = i; }
  }
  return { watts: Math.round(best / d), endIndex: bestEnd };
}

export function normalizedPower(values) {
  const known = values.filter((value) => value !== null);
  if (known.length < 30) return null;
  let sum = 0;
  let total = 0;
  for (let i = 0; i < known.length; i += 1) {
    sum += known[i];
    if (i >= 30) sum -= known[i - 30];
    if (i >= 29) total += (sum / 30) ** 4;
  }
  return Math.round((total / (known.length - 29)) ** 0.25);
}

const mean = (values) => {
  let sum = 0; let count = 0;
  for (const value of values) if (value !== null) { sum += value; count += 1; }
  return count ? sum / count : null;
};

// Resumen de una actividad a partir de sus muestras.
export function summarize(rawSamples) {
  const samples = sortSamples(rawSamples);
  if (!samples.length) return null;
  let distance = 0; let moving = 0; let gain = 0; let maxSpeed = 0;
  let anchor = samples[0].al ?? null;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    if (sample.sp !== undefined && sample.sp <= MAX_PLAUSIBLE_KMH) maxSpeed = Math.max(maxSpeed, sample.sp);
    if (sample.al !== undefined) {
      if (anchor === null) anchor = sample.al;
      else if (sample.al - anchor >= ELEVATION_THRESHOLD_M) { gain += sample.al - anchor; anchor = sample.al; }
      else if (anchor - sample.al >= ELEVATION_THRESHOLD_M) anchor = sample.al;
    }
    if (i === 0) continue;
    const previous = samples[i - 1];
    const dt = (sample.t - previous.t) / 1000;
    if (dt <= 0) continue;
    const meters = haversineM(previous, sample);
    const kmh = (meters / dt) * 3.6;
    if (kmh > MAX_PLAUSIBLE_KMH) continue;
    distance += meters;
    if (dt <= MAX_SEGMENT_S && (kmh >= MOVING_KMH || (sample.sp ?? 0) >= MOVING_KMH)) moving += dt;
  }
  const power = secondSeries(samples, 'p').values;
  const heart = secondSeries(samples, 'hr').values;
  const cadence = secondSeries(samples, 'cd').values.map((value) => (value > 0 ? value : null));
  const powerSeconds = power.filter((value) => value !== null).length;
  const best = {};
  for (const seconds of STANDARD_DURATIONS) best[seconds] = bestAverage(power, seconds)?.watts ?? null;
  const avgPower = mean(power);
  return {
    start: new Date(samples[0].t).toISOString(),
    end: new Date(samples[samples.length - 1].t).toISOString(),
    samples: samples.length,
    distance_km: round(distance / 1000, 2),
    elapsed_s: Math.round((samples[samples.length - 1].t - samples[0].t) / 1000),
    moving_s: Math.round(moving),
    elevation_gain_m: Math.round(gain),
    avg_speed_kmh: moving > 0 ? round((distance / moving) * 3.6, 1) : null,
    max_speed_kmh: maxSpeed ? round(maxSpeed, 1) : null,
    avg_power_w: avgPower === null ? null : Math.round(avgPower),
    normalized_power_w: normalizedPower(power),
    power_seconds: powerSeconds,
    work_kj: powerSeconds ? Math.round(power.reduce((sum, value) => sum + (value || 0), 0) / 1000) : null,
    avg_heart_rate_bpm: round(mean(heart)),
    max_heart_rate_bpm: samples.reduce((max, sample) => Math.max(max, sample.hr || 0), 0) || null,
    avg_cadence_rpm: round(mean(cadence)),
    best_power_w: best,
  };
}

// IF y TSS dependen del FTP actual de la corredora: se añaden al responder.
export function withTrainingLoad(summary, ftp) {
  const ftpWatts = finite(ftp);
  if (!summary || !ftpWatts || !summary.normalized_power_w) return { ...summary, intensity_factor: null, tss: null };
  const intensity = summary.normalized_power_w / ftpWatts;
  return {
    ...summary,
    intensity_factor: round(intensity, 2),
    tss: Math.round(((summary.power_seconds * summary.normalized_power_w * intensity) / (ftpWatts * 3600)) * 100),
  };
}

// Recorrido y gráficas reducidos para el móvil.
// Punto del envío por lotes de Location4Race -> posición con forma de Traccar
// (velocidad en nudos, como la manda el protocolo OsmAnd).
export function positionFromBatch(r, traccarId = null, now = Date.now()) {
  const t = Number(r?.t);
  const lat = Number(r?.lat); const lon = Number(r?.lon);
  if (!Number.isFinite(t) || t < 1.5e12 || t > now + 120000) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined; };
  const attributes = { session: num(r.ses, 4102444800), power: num(r.pw, 3000), heartRate: num(r.hr, 250), cadence: num(r.cad, 250) };
  for (const key of Object.keys(attributes)) if (attributes[key] === undefined) delete attributes[key];
  return {
    deviceId: traccarId, fixTime: new Date(t).toISOString(), latitude: lat, longitude: lon,
    altitude: r.alt !== null && r.alt !== undefined && Number.isFinite(Number(r.alt)) ? Number(r.alt) : null, speed: num(r.spd, 200) ?? 0,
    course: num(r.brg, 360) ?? null, accuracy: num(r.acc, 10000) ?? null, attributes,
  };
}

// Huecos sin datos (sin cobertura y aún sin recuperar): más de `minGapMs`
// entre dos muestras seguidas.
export function gapsIn(rawSamples, minGapMs = 45000) {
  const samples = sortSamples(rawSamples);
  const gaps = [];
  for (let i = 1; i < samples.length; i += 1) {
    if (samples[i].t - samples[i - 1].t > minGapMs) gaps.push({ from: samples[i - 1].t, to: samples[i].t });
  }
  return gaps;
}

export function downsample(rawSamples, { maxTrack = 1500, maxSeries = 600 } = {}) {
  const samples = sortSamples(rawSamples);
  const trackStep = Math.max(1, Math.ceil(samples.length / maxTrack));
  const track = samples.filter((_, index) => index % trackStep === 0 || index === samples.length - 1).map((s) => [round(s.la, 6), round(s.lo, 6)]);
  const bucket = Math.max(1, Math.ceil(samples.length / maxSeries));
  const series = [];
  for (let i = 0; i < samples.length; i += bucket) {
    const group = samples.slice(i, i + bucket);
    const avg = (key) => { const list = group.map((s) => s[key]).filter((v) => v !== undefined); return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null; };
    series.push({ t: group[0].t, power: avg('p'), heart_rate: avg('hr'), cadence: avg('cd'), altitude: avg('al'), speed: avg('sp') });
  }
  return { track, series };
}

export class ActivityStore {
  constructor({ dir, recomputeDelayMs = 30000, flushMs = 3000, cacheSize = 300, logger = console } = {}) {
    this.dir = dir;
    this.indexFile = path.join(dir, 'index.json');
    this.recomputeDelayMs = recomputeDelayMs;
    this.flushMs = flushMs;
    this.cacheSize = cacheSize;
    this.logger = logger;
    this.index = {};
    this.queues = new Map();   // id -> muestras sin escribir
    this.seen = new Map();     // id -> Set de horas ya guardadas
    this.timers = new Map();   // id -> recálculo pendiente
    this.powerCache = new Map(); // id -> serie de potencia (LRU)
    this.flushing = null;
  }

  init() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (fs.existsSync(this.indexFile)) {
      try { this.index = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); } catch (error) { this.logger.warn?.(`Actividades: índice dañado (${error.message})`); }
    }
    return this;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { this.flush().catch((error) => this.logger.warn?.(`Actividades: ${error.message}`)); }, this.flushMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer); this.timer = null;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  file(entry) { return path.join(this.dir, safeName(entry.device_unique_id), `${entry.session}.jsonl`); }

  async readSamples(id) {
    const entry = this.index[id];
    if (!entry) return [];
    const samples = [];
    const file = this.file(entry);
    if (fs.existsSync(file)) {
      const lines = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line.trim()) continue;
        try { samples.push(JSON.parse(line)); } catch { /* línea dañada */ }
      }
    }
    return samples.concat(this.queues.get(id) || []);
  }

  // `owner` = { uniqueId, runnerId, teamId } del dispositivo en la app.
  // Devuelve true si la muestra es nueva.
  add(position, owner) {
    const parsed = sampleFromPosition(position);
    if (!parsed || !owner?.uniqueId) return false;
    const id = activityId(owner.uniqueId, parsed.session);
    let entry = this.index[id];
    if (!entry) {
      entry = this.index[id] = {
        id, device_unique_id: String(owner.uniqueId).trim(), session: parsed.session,
        runner_id: owner.runnerId || null, team_id: owner.teamId || null,
        start: new Date(parsed.sample.t).toISOString(), end: new Date(parsed.sample.t).toISOString(), samples: 0, pending: true,
      };
      fs.mkdirSync(path.dirname(this.file(entry)), { recursive: true });
    }
    let seen = this.seen.get(id);
    if (!seen) {
      seen = new Set();
      this.seen.set(id, seen);
      const file = this.file(entry);
      if (fs.existsSync(file)) {
        for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
          const t = Number(line.slice(5, line.indexOf(',')));
          if (Number.isFinite(t)) seen.add(t);
        }
      }
    }
    if (seen.has(parsed.sample.t)) return false;
    seen.add(parsed.sample.t);
    if (!this.queues.has(id)) this.queues.set(id, []);
    this.queues.get(id).push(parsed.sample);
    const iso = new Date(parsed.sample.t).toISOString();
    if (iso < entry.start) entry.start = iso;
    if (iso > entry.end) entry.end = iso;
    entry.pending = true;
    this.powerCache.delete(id);
    this.scheduleRecompute(id);
    return true;
  }

  scheduleRecompute(id) {
    clearTimeout(this.timers.get(id));
    const timer = setTimeout(() => {
      this.timers.delete(id);
      this.recompute(id).catch((error) => this.logger.warn?.(`Actividad ${id}: ${error.message}`));
    }, this.recomputeDelayMs);
    timer.unref?.();
    this.timers.set(id, timer);
  }

  async flush() {
    if (this.flushing) return this.flushing;
    if (![...this.queues.values()].some((queue) => queue.length)) return undefined;
    this.flushing = (async () => {
      for (const [id, queue] of this.queues) {
        if (!queue.length) continue;
        const batch = queue.splice(0, queue.length);
        try {
          await fs.promises.appendFile(this.file(this.index[id]), batch.map((sample) => JSON.stringify(sample)).join('\n') + '\n', 'utf8');
        } catch (error) { queue.unshift(...batch); throw error; }
      }
    })().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  async recompute(id) {
    await this.flush();
    const entry = this.index[id];
    if (!entry) return null;
    const summary = summarize(await this.readSamples(id));
    if (!summary) return entry;
    Object.assign(entry, summary, { pending: false, updated: new Date().toISOString() });
    await this.saveIndex();
    return entry;
  }

  async recomputeAll() {
    for (const id of Object.keys(this.index)) await this.recompute(id);
  }

  async saveIndex() {
    const tmp = `${this.indexFile}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(this.index), 'utf8');
    await fs.promises.rename(tmp, this.indexFile);
  }

  list({ runnerId = null, teamIds = null, from = null, to = null } = {}) {
    return Object.values(this.index)
      .filter((entry) => (!runnerId || entry.runner_id === runnerId)
        && (!teamIds || teamIds.has(entry.team_id))
        && (!from || entry.end >= from) && (!to || entry.start <= to))
      .sort((a, b) => (a.start < b.start ? 1 : -1));
  }

  async powerSeries(id) {
    if (this.powerCache.has(id)) {
      const cached = this.powerCache.get(id);
      this.powerCache.delete(id); this.powerCache.set(id, cached);
      return cached;
    }
    const series = secondSeries(sortSamples(await this.readSamples(id)), 'p');
    this.powerCache.set(id, series);
    if (this.powerCache.size > this.cacheSize) this.powerCache.delete(this.powerCache.keys().next().value);
    return series;
  }

  // Mejor potencia para cada duración entre las actividades dadas.
  async bests(entries, durations) {
    const result = durations.map((seconds) => ({ seconds, watts: null, activity_id: null, start: null, at: null }));
    for (const entry of entries) {
      if (!entry.power_seconds && !entry.pending) continue;
      const series = await this.powerSeries(entry.id);
      durations.forEach((seconds, index) => {
        const best = bestAverage(series.values, seconds);
        if (best && best.watts > (result[index].watts ?? -1)) {
          result[index] = {
            seconds, watts: best.watts, activity_id: entry.id, start: entry.start,
            at: new Date((series.start + best.endIndex - seconds + 1) * 1000).toISOString(),
          };
        }
      });
    }
    return result;
  }
}
