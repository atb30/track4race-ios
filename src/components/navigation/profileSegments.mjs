// Tramos del perfil por "rampas reales" (colores por pendiente, versión 2).
//
// 1) Se remuestrea la altitud cada 25 m y se suaviza (mediana + media) para
//    quitar los saltos del GPS.
// 2) Se parte el perfil con Douglas-Peucker sobre (distancia, altitud): el
//    menor número de tramos rectos que siguen el perfil sin separarse más de
//    unos metros de altitud. Pendiente constante → tramo largo; cambio real
//    de pendiente → corte.
// 3) Longitud mínima de tramo (depende de lo que se ve en pantalla) y unión
//    de tramos seguidos con el mismo color, con un margen en los cortes.

// Como en los libros de ruta de la Vuelta y el Tour: llano y bajadas en un
// tono neutro, y las subidas por tramos de pendiente media (2-4, 4-7, 7-10,
// 10-12, 12-15 y más de 15 %), del amarillo al casi negro.
export const BANDS = [
  { max: -2, color: '#A9BACD', es: 'Bajada', en: 'Descent' },
  { max: 2, color: '#C6D2DF', es: 'Llano', en: 'Flat' },
  { max: 4, color: '#F6D55C', es: 'Subida suave (2-4 %)', en: 'Gentle climb (2-4%)' },
  { max: 7, color: '#F2A03D', es: 'Subida (4-7 %)', en: 'Climb (4-7%)' },
  { max: 10, color: '#E4572E', es: 'Dura (7-10 %)', en: 'Hard (7-10%)' },
  { max: 12, color: '#B71C2C', es: 'Muy dura (10-12 %)', en: 'Very hard (10-12%)' },
  { max: 15, color: '#7A0F24', es: 'Durísima (12-15 %)', en: 'Brutal (12-15%)' },
  { max: Infinity, color: '#2A0A12', es: 'Extrema (+15 %)', en: 'Extreme (15%+)' },
];
export const FLAT_BAND = 1;
const THRESHOLDS = BANDS.slice(0, -1).map((b) => b.max);

export function bandIndex(grade) {
  for (let i = 0; i < BANDS.length; i++) if (grade < BANDS[i].max) return i;
  return BANDS.length - 1;
}

function resample(waypoints, stepM) {
  const pts = waypoints
    .map((p) => ({ d: Number(p.distance) * 1000, e: Number(p.elevation) }))
    .filter((p) => Number.isFinite(p.d) && Number.isFinite(p.e));
  if (pts.length < 2) return [];
  const out = [];
  const end = pts[pts.length - 1].d;
  let j = 0;
  for (let d = pts[0].d; d <= end + 0.001; d += stepM) {
    while (j < pts.length - 2 && pts[j + 1].d < d) j++;
    const a = pts[j], b = pts[j + 1];
    const t = b.d > a.d ? Math.min(1, Math.max(0, (d - a.d) / (b.d - a.d))) : 0;
    out.push({ d, e: a.e + (b.e - a.e) * t });
  }
  if (out[out.length - 1].d < end) out.push({ d: end, e: pts[pts.length - 1].e });
  return out;
}

function smooth(samples, medianHalf = 2, meanHalf = 2) {
  const med = samples.map((s, i) => {
    const w = samples.slice(Math.max(0, i - medianHalf), i + medianHalf + 1).map((x) => x.e).sort((a, b) => a - b);
    return { d: s.d, e: w[w.length >> 1] };
  });
  return med.map((s, i) => {
    const w = med.slice(Math.max(0, i - meanHalf), i + meanHalf + 1);
    return { d: s.d, e: w.reduce((sum, x) => sum + x.e, 0) / w.length };
  });
}

// Douglas-Peucker con distancia vertical (en metros de altitud).
function simplify(samples, tolerance) {
  const keep = new Uint8Array(samples.length);
  keep[0] = 1; keep[samples.length - 1] = 1;
  const stack = [[0, samples.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const A = samples[a], B = samples[b];
    let worst = -1, worstDist = 0;
    for (let i = a + 1; i < b; i++) {
      const t = (samples[i].d - A.d) / (B.d - A.d);
      const dist = Math.abs(samples[i].e - (A.e + (B.e - A.e) * t));
      if (dist > worstDist) { worstDist = dist; worst = i; }
    }
    if (worst > 0 && worstDist > tolerance) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  const idx = [];
  keep.forEach((k, i) => { if (k) idx.push(i); });
  return idx;
}

const gradeOf = (samples, a, b) => {
  const dd = samples[b].d - samples[a].d;
  return dd > 0 ? ((samples[b].e - samples[a].e) / dd) * 100 : 0;
};

/**
 * @param waypoints [{distance (km), elevation (m)}]
 * @param options.visibleKm km que se ven en el perfil (ajusta el detalle)
 * @returns [{ fromKm, toKm, grade, maxGrade, band, color }]
 */
export function computeProfileSegments(waypoints, { visibleKm = null } = {}) {
  const step = 25;
  const raw = resample(waypoints || [], step);
  if (raw.length < 3) return [];
  const samples = smooth(raw);
  const totalKm = (samples[samples.length - 1].d - samples[0].d) / 1000;
  const viewKm = Math.max(0.5, Number(visibleKm) || totalKm);
  const tolerance = Math.min(6, Math.max(2.5, viewKm * 0.08));
  // Ningún tramo más estrecho que ~1/120 de lo que se ve.
  const viewMin = (viewKm * 1000) / 120;

  let cuts = simplify(samples, tolerance);
  // Tramos de subida de 250 m como mínimo (más si se ve mucha distancia); llano, 500 m.
  const minLenFor = (g) => Math.max(viewMin, Math.abs(g) < 2 ? 500 : 250);

  // Unir tramos demasiado cortos con el vecino de pendiente más parecida.
  let changed = true;
  while (changed && cuts.length > 2) {
    changed = false;
    let shortest = -1, shortestLen = Infinity;
    for (let k = 0; k < cuts.length - 1; k++) {
      const len = samples[cuts[k + 1]].d - samples[cuts[k]].d;
      const g = gradeOf(samples, cuts[k], cuts[k + 1]);
      // Transición corta entre dos rampas (su pendiente queda entre las de
      // los vecinos): es el empalme, no una rampa propia.
      const gl = k > 0 ? gradeOf(samples, cuts[k - 1], cuts[k]) : null;
      const gr = k + 2 < cuts.length ? gradeOf(samples, cuts[k + 1], cuts[k + 2]) : null;
      const transition = gl !== null && gr !== null && len < 400 && g > Math.min(gl, gr) && g < Math.max(gl, gr);
      if ((len < minLenFor(g) || transition) && len < shortestLen) { shortest = k; shortestLen = len; }
    }
    if (shortest >= 0) {
      const g = gradeOf(samples, cuts[shortest], cuts[shortest + 1]);
      const left = shortest > 0 ? gradeOf(samples, cuts[shortest - 1], cuts[shortest]) : null;
      const right = shortest + 2 < cuts.length ? gradeOf(samples, cuts[shortest + 1], cuts[shortest + 2]) : null;
      const removeLeftCut = right === null || (left !== null && Math.abs(left - g) <= Math.abs(right - g));
      cuts.splice(removeLeftCut ? shortest : shortest + 1, 1);
      if (cuts.length < 2) break;
      changed = true;
    }
  }

  // Color por tramo con margen: cerca de un corte (±0,7 %) se queda el color anterior.
  let segs = [];
  let prevBand = null;
  for (let k = 0; k < cuts.length - 1; k++) {
    const a = cuts[k], b = cuts[k + 1];
    const g = gradeOf(samples, a, b);
    let band = bandIndex(g);
    if (prevBand !== null && Math.abs(band - prevBand) === 1) {
      const edge = THRESHOLDS[Math.min(band, prevBand)];
      if (Math.abs(g - edge) < 0.7) band = prevBand;
    }
    // Pendiente máxima en 100 m dentro del tramo.
    let maxG = g;
    for (let i = a; i + 4 <= b; i++) {
      const gg = gradeOf(samples, i, i + 4);
      if (Math.abs(gg) > Math.abs(maxG) && Math.sign(gg) === Math.sign(g || gg)) maxG = gg;
    }
    segs.push({ a, b, grade: g, maxGrade: maxG, band });
    prevBand = band;
  }

  // Tramos seguidos del mismo color: uno solo.
  const merged = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && last.band === s.band) {
      last.b = s.b;
      last.grade = gradeOf(samples, last.a, last.b);
      if (Math.abs(s.maxGrade) > Math.abs(last.maxGrade)) last.maxGrade = s.maxGrade;
    } else merged.push({ ...s });
  }
  return merged.map((s) => ({
    fromKm: samples[s.a].d / 1000,
    toKm: samples[s.b].d / 1000,
    grade: s.grade,
    maxGrade: s.maxGrade,
    band: s.band,
    color: BANDS[s.band].color,
  }));
}

export function segmentAt(segments, km) {
  return segments.find((s) => km >= s.fromKm && km <= s.toKm) || null;
}
