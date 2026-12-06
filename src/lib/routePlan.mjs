// Modelo de la ruta del planificador (crear / editar rutas como plotaroute).
//
// Una ruta es una lista de ANCLAS (los puntos que el usuario ha marcado o
// fijado sobre la ruta) y de TRAMOS entre anclas consecutivas:
//
//   anchors:  [A0, A1, A2, ...]                  { lng, lat }
//   segments: [s0 (A0→A1), s1 (A1→A2), ...]      { mode, coords: [[lng, lat, ele|null], ...] }
//
// - Al tocar el mapa se calcula un tramo desde la última ancla (Auto-Plot).
// - Remodelar: tocar la ruta añade un ancla SIN cambiar la ruta (se parte el
//   tramo); arrastrar un ancla recalcula solo sus dos tramos vecinos.
// - Una ruta importada (GPX) empieza con dos anclas (salida y meta) y un tramo
//   'fixed' con la geometría original, igual que las anclas de plotaroute.
//
// Todas las funciones son puras: devuelven una ruta nueva (para deshacer/rehacer).

const R = 6371000;
const toRad = (v) => (v * Math.PI) / 180;

export function meters(a, b) {
  const lat1 = a[1] ?? a.lat, lng1 = a[0] ?? a.lng, lat2 = b[1] ?? b.lat, lng2 = b[0] ?? b.lng;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export const emptyPlan = () => ({ anchors: [], segments: [] });
export const anchorOf = (c) => ({ lng: c[0], lat: c[1] });
const coordOf = (a) => [a.lng, a.lat, null];
export const isEmpty = (plan) => !plan.anchors.length;

export function startPlan(point) {
  return { anchors: [{ lng: point.lng, lat: point.lat }], segments: [] };
}

// Añade un tramo al final; su último punto pasa a ser la nueva ancla.
export function appendSegment(plan, coords, mode) {
  if (!plan.anchors.length) throw new Error('La ruta aún no tiene salida');
  return { anchors: [...plan.anchors, anchorOf(coords[coords.length - 1])], segments: [...plan.segments, { mode, coords }] };
}

// Sustituye las anclas a..b (incluidas) y los tramos entre ellas.
// anchors.length debe ser segments.length + 1 (o ambos vacíos).
export function replaceRange(plan, a, b, anchors, segments) {
  if (anchors.length && anchors.length !== segments.length + 1) throw new Error('replaceRange: anclas y tramos no cuadran');
  if (!anchors.length && segments.length) throw new Error('replaceRange: tramos sin anclas');
  return {
    anchors: [...plan.anchors.slice(0, a), ...anchors, ...plan.anchors.slice(b + 1)],
    segments: [...plan.segments.slice(0, a), ...segments, ...plan.segments.slice(b)],
  };
}

export function reversePlan(plan) {
  return {
    anchors: [...plan.anchors].reverse(),
    segments: [...plan.segments].reverse().map((s) => ({ ...s, coords: [...s.coords].reverse() })),
  };
}

// Ida y vuelta por el mismo camino.
export function outAndBack(plan) {
  if (plan.segments.length === 0) return plan;
  const back = reversePlan(plan);
  return { anchors: [...plan.anchors, ...back.anchors.slice(1)], segments: [...plan.segments, ...back.segments] };
}

export function isClosed(plan, tolerance = 60) {
  return plan.anchors.length > 2 && meters(plan.anchors[0], plan.anchors[plan.anchors.length - 1]) <= tolerance;
}

// Repite una ruta circular (vueltas extra).
export function repeatRoute(plan, laps = 1) {
  let anchors = [...plan.anchors];
  let segments = [...plan.segments];
  for (let i = 0; i < laps; i++) {
    anchors = [...anchors, ...plan.anchors.slice(1)];
    segments = [...segments, ...plan.segments];
  }
  return { anchors, segments };
}

// Recorta: la ruta empieza en el ancla k / termina en el ancla k.
export const trimStart = (plan, k) => ({ anchors: plan.anchors.slice(k), segments: plan.segments.slice(k) });
export const trimEnd = (plan, k) => ({ anchors: plan.anchors.slice(0, k + 1), segments: plan.segments.slice(0, k) });

// Repetir un bucle: copia los tramos ia..ib justo después de ib. Si el bucle
// no termina donde empieza, `connector` (B→A) se inserta antes de la copia.
export function duplicateSection(plan, ia, ib, connector = null) {
  const insertedAnchors = [...(connector ? [plan.anchors[ia]] : []), ...plan.anchors.slice(ia + 1, ib + 1)];
  const insertedSegments = [...(connector ? [connector] : []), ...plan.segments.slice(ia, ib)];
  return {
    anchors: [...plan.anchors.slice(0, ib + 1), ...insertedAnchors, ...plan.anchors.slice(ib + 1)],
    segments: [...plan.segments.slice(0, ib), ...insertedSegments, ...plan.segments.slice(ib)],
  };
}

// Mover la salida/meta de una ruta circular al ancla k.
export function rotateStart(plan, k) {
  if (k <= 0 || k >= plan.anchors.length - 1) return plan;
  return {
    anchors: [...plan.anchors.slice(k), ...plan.anchors.slice(1, k + 1)],
    segments: [...plan.segments.slice(k), ...plan.segments.slice(0, k)],
  };
}

export function setSegmentCoords(plan, index, coords, mode) {
  const segments = [...plan.segments];
  segments[index] = { ...segments[index], coords, ...(mode ? { mode } : {}) };
  const anchors = [...plan.anchors];
  anchors[index] = anchorOf(coords[0]);
  anchors[index + 1] = anchorOf(coords[coords.length - 1]);
  return { anchors, segments };
}

// ---- Geometría ---------------------------------------------------------------

// Proyección local en metros (suficiente para distancias de toque).
function projector(lat0) {
  const k = Math.cos(toRad(lat0));
  return (c) => [toRad(c[0]) * R * k, toRad(c[1]) * R];
}

// Punto de la ruta más cercano a `point` ({ lng, lat }).
// → { seg, i, t, lng, lat, ele, distance } (i: vértice anterior, t ∈ [0,1])
export function nearestOnRoute(plan, point) {
  if (!plan.segments.length) return null;
  const project = projector(point.lat);
  const p = project([point.lng, point.lat]);
  let best = null;
  plan.segments.forEach((segment, seg) => {
    const coords = segment.coords;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = project(coords[i]), b = project(coords[i + 1]);
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
      const qx = a[0] + dx * t, qy = a[1] + dy * t;
      const d = Math.hypot(p[0] - qx, p[1] - qy);
      if (!best || d < best.distance) best = { seg, i, t, distance: d };
    }
    if (coords.length === 1 && !best) best = { seg, i: 0, t: 0, distance: meters(coords[0], [point.lng, point.lat]) };
  });
  if (!best) return null;
  const c = plan.segments[best.seg].coords;
  const a = c[best.i], b = c[Math.min(best.i + 1, c.length - 1)];
  const ele = Number.isFinite(a[2]) && Number.isFinite(b[2]) ? a[2] + (b[2] - a[2]) * best.t : (a[2] ?? b[2] ?? null);
  return { ...best, lng: a[0] + (b[0] - a[0]) * best.t, lat: a[1] + (b[1] - a[1]) * best.t, ele };
}

// Inserta un ancla en una posición de la ruta sin cambiar su forma.
// → { plan, anchor } (índice del ancla en esa posición)
export function splitAt(plan, pos, snapMeters = 3) {
  const { seg } = pos;
  const segment = plan.segments[seg];
  const coords = segment.coords;
  const point = [pos.lng, pos.lat, pos.ele ?? null];
  // Si cae encima de un ancla existente, se usa esa.
  if (meters(point, plan.anchors[seg]) <= snapMeters || (pos.i === 0 && pos.t <= 0.001)) return { plan, anchor: seg };
  if (meters(point, plan.anchors[seg + 1]) <= snapMeters || (pos.i >= coords.length - 2 && pos.t >= 0.999)) return { plan, anchor: seg + 1 };
  let left, right;
  if (pos.t <= 0.001) { left = coords.slice(0, pos.i + 1); right = coords.slice(pos.i); }
  else if (pos.t >= 0.999) { left = coords.slice(0, pos.i + 2); right = coords.slice(pos.i + 1); }
  else { left = [...coords.slice(0, pos.i + 1), point]; right = [point, ...coords.slice(pos.i + 1)]; }
  if (left.length < 2 || right.length < 2) return { plan, anchor: left.length < 2 ? seg : seg + 1 };
  const next = replaceRange(plan, seg, seg + 1,
    [plan.anchors[seg], anchorOf(left[left.length - 1]), plan.anchors[seg + 1]],
    [{ ...segment, coords: left }, { ...segment, coords: right }]);
  return { plan: next, anchor: seg + 1 };
}

// Une todos los tramos en una sola traza (sin repetir el punto de unión).
// → { coords, anchorIdx, dist } (dist en metros acumulados)
export function flatten(plan) {
  const coords = [];
  const anchorIdx = [];
  if (!plan.segments.length) {
    if (plan.anchors.length) { coords.push(coordOf(plan.anchors[0])); anchorIdx.push(0); }
    return { coords, anchorIdx, dist: coords.map(() => 0) };
  }
  for (const segment of plan.segments) {
    const first = segment.coords[0];
    const joins = coords.length && meters(coords[coords.length - 1], first) < 0.5;
    anchorIdx.push(coords.length ? (joins ? coords.length - 1 : coords.length) : 0);
    coords.push(...(joins ? segment.coords.slice(1) : segment.coords));
  }
  anchorIdx.push(coords.length - 1);
  const dist = [0];
  for (let i = 1; i < coords.length; i++) dist.push(dist[i - 1] + meters(coords[i - 1], coords[i]));
  return { coords, anchorIdx, dist };
}

// Distancia (m) a lo largo de la ruta de una posición { seg, i, t }.
export function distanceAt(flat, pos) {
  const fi = flat.anchorIdx[pos.seg] + pos.i;
  const d0 = flat.dist[fi] ?? 0, d1 = flat.dist[fi + 1] ?? d0;
  return d0 + (d1 - d0) * (pos.t || 0);
}

// Posición del plan a una distancia (m) desde la salida.
export function positionAtDistance(plan, flat, metersAlong) {
  const { dist, anchorIdx, coords } = flat;
  if (!coords.length) return null;
  const target = Math.max(0, Math.min(dist[dist.length - 1], metersAlong));
  let lo = 0, hi = dist.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (dist[mid] <= target) lo = mid; else hi = mid; }
  const t = dist[hi] > dist[lo] ? (target - dist[lo]) / (dist[hi] - dist[lo]) : 0;
  let seg = 0;
  for (let s = 0; s < plan.segments.length; s++) if (anchorIdx[s] <= lo) seg = s;
  const i = Math.min(lo - anchorIdx[seg], plan.segments[seg].coords.length - 2);
  const a = coords[lo], b = coords[hi];
  const ele = Number.isFinite(a[2]) && Number.isFinite(b[2]) ? a[2] + (b[2] - a[2]) * t : null;
  return { seg, i: Math.max(0, i), t, lng: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, ele };
}

export function routeStats(flat) {
  const { coords, dist } = flat;
  let gain = 0, loss = 0, max = -Infinity, min = Infinity, hasEle = false;
  for (let i = 0; i < coords.length; i++) {
    const e = coords[i][2];
    if (!Number.isFinite(e)) continue;
    hasEle = true;
    max = Math.max(max, e); min = Math.min(min, e);
    const prev = coords[i - 1]?.[2];
    if (i > 0 && Number.isFinite(prev)) { if (e > prev) gain += e - prev; else loss += prev - e; }
  }
  return { distanceM: dist[dist.length - 1] || 0, gain, loss, max: hasEle ? max : null, min: hasEle ? min : null, hasElevation: hasEle };
}

// Distancia y desnivel entre dos distancias de la ruta (herramienta Medir).
export function sectionStats(flat, fromM, toM) {
  const a = Math.min(fromM, toM), b = Math.max(fromM, toM);
  const coords = [], dist = [];
  flat.coords.forEach((c, i) => { if (flat.dist[i] >= a && flat.dist[i] <= b) { coords.push(c); dist.push(flat.dist[i] - a); } });
  const stats = routeStats({ coords, dist });
  return { ...stats, distanceM: b - a };
}

// Marcas de kilómetro cada `stepKm`.
export function kmMarkers(flat, stepKm = 1) {
  const out = [];
  const total = flat.dist[flat.dist.length - 1] || 0;
  let next = stepKm * 1000, i = 1;
  while (next < total && i < flat.dist.length) {
    while (i < flat.dist.length && flat.dist[i] < next) i++;
    if (i >= flat.dist.length) break;
    const d0 = flat.dist[i - 1], d1 = flat.dist[i];
    const t = d1 > d0 ? (next - d0) / (d1 - d0) : 0;
    const a = flat.coords[i - 1], b = flat.coords[i];
    out.push({ km: Math.round(next / 100) / 10, lng: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t });
    next += stepKm * 1000;
  }
  return out;
}

// Simplificación Douglas-Peucker (herramienta Reducir puntos).
export function simplifyCoords(coords, toleranceM = 3) {
  if (coords.length <= 2) return coords;
  const project = projector(coords[0][1]);
  const pts = coords.map(project);
  const keep = new Uint8Array(coords.length);
  keep[0] = 1; keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [ax, ay] = pts[s], [bx, by] = pts[e];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = len ? Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > toleranceM) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return coords.filter((_, i) => keep[i]);
}

export function simplifyPlan(plan, toleranceM = 3) {
  return { anchors: plan.anchors, segments: plan.segments.map((s) => ({ ...s, coords: simplifyCoords(s.coords, toleranceM) })) };
}

export const pointCount = (plan) => plan.segments.reduce((n, s) => n + s.coords.length, 0) || plan.anchors.length;

// ---- Guardar / cargar --------------------------------------------------------

// Lo que se guarda en GpxTrack.route_plan para poder seguir editando con las
// mismas anclas (los índices apuntan a GpxTrack.waypoints).
export function toRoutePlan(plan, flat = flatten(plan)) {
  return { v: 1, anchors: flat.anchorIdx, modes: plan.segments.map((s) => s.mode) };
}

// waypoints: [{ lat, lng, elevation }] (formato de GpxTrack)
export function planFromTrack(waypoints, routePlan = null) {
  const coords = (waypoints || [])
    .map((w) => [Number(w.lng ?? w.lon), Number(w.lat), Number.isFinite(Number(w.elevation)) ? Number(w.elevation) : null])
    .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (!coords.length) return emptyPlan();
  if (coords.length === 1) return startPlan(anchorOf(coords[0]));
  const idx = routePlan?.v === 1 && Array.isArray(routePlan.anchors) ? routePlan.anchors : null;
  const valid = idx && idx.length >= 2 && idx[0] === 0 && idx[idx.length - 1] === coords.length - 1
    && idx.every((v, i) => Number.isInteger(v) && (i === 0 || v > idx[i - 1]));
  const cut = valid ? idx : [0, coords.length - 1];
  const segments = [];
  for (let s = 0; s < cut.length - 1; s++) {
    segments.push({ mode: (valid && routePlan.modes?.[s]) || 'fixed', coords: coords.slice(cut[s], cut[s + 1] + 1) });
  }
  return { anchors: cut.map((i) => anchorOf(coords[i])), segments };
}

// Rellena altitudes que falten (p. ej. un tramo en línea recta sin datos)
// interpolando entre las conocidas, para que el perfil y el desnivel no
// caigan a 0 m. Devuelve el mismo array si no falta nada.
export function fillElevationGaps(coords, dist = null) {
  const known = [];
  coords.forEach((c, i) => { if (Number.isFinite(c[2])) known.push(i); });
  if (!known.length || known.length === coords.length) return coords;
  const d = dist || (() => { const out = [0]; for (let i = 1; i < coords.length; i++) out.push(out[i - 1] + meters(coords[i - 1], coords[i])); return out; })();
  const out = coords.slice();
  let k = 0;
  for (let i = 0; i < coords.length; i++) {
    if (Number.isFinite(coords[i][2])) continue;
    while (k < known.length - 1 && known[k + 1] < i) k++;
    const a = known[k] < i ? known[k] : null;
    const b = known.find((j) => j > i) ?? null;
    let ele;
    if (a === null) ele = coords[b][2];
    else if (b === null) ele = coords[a][2];
    else ele = coords[a][2] + (coords[b][2] - coords[a][2]) * ((d[i] - d[a]) / ((d[b] - d[a]) || 1));
    out[i] = [coords[i][0], coords[i][1], Math.round(ele * 10) / 10];
  }
  return out;
}

// Inserta un ancla a `metersAlong` de la salida → { plan, anchor }.
export function splitAtDistance(plan, metersAlong) {
  const pos = positionAtDistance(plan, flatten(plan), metersAlong);
  return pos ? splitAt(plan, pos) : { plan, anchor: 0 };
}

// Anclas en dos distancias (en cualquier orden) → { plan, ia, ib } con ia ≤ ib.
export function splitBetween(plan, d1, d2) {
  const a = Math.min(d1, d2), b = Math.max(d1, d2);
  const first = splitAtDistance(plan, b);
  const second = splitAtDistance(first.plan, a);
  const shift = second.plan.anchors.length - first.plan.anchors.length;
  return { plan: second.plan, ia: second.anchor, ib: first.anchor + shift };
}

// Distancia (m) de cada ancla desde la salida.
export function anchorDistances(flat) {
  return flat.anchorIdx.map((i) => flat.dist[i] ?? 0);
}

// ---- Rumbos para unir tramos nuevos con la ruta existente --------------------

export function bearing(a, b) {
  const lat1 = toRad(a[1]), lat2 = toRad(b[1]), dLng = toRad(b[0] - a[0]);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// Rumbo con el que se llega al final de `coords` (últimos ~25 m).
export function arrivalBearing(coords, span = 25) {
  if (!coords || coords.length < 2) return null;
  const end = coords[coords.length - 1];
  for (let i = coords.length - 2; i >= 0; i--) {
    if (meters(coords[i], end) >= span || i === 0) return meters(coords[i], end) > 1 ? bearing(coords[i], end) : null;
  }
  return null;
}

// Rumbo con el que se sale del inicio de `coords` (primeros ~25 m).
export function departureBearing(coords, span = 25) {
  if (!coords || coords.length < 2) return null;
  const start = coords[0];
  for (let i = 1; i < coords.length; i++) {
    if (meters(start, coords[i]) >= span || i === coords.length - 1) return meters(start, coords[i]) > 1 ? bearing(start, coords[i]) : null;
  }
  return null;
}

// Sentido de la ruta al pasar por el ancla k: el del tramo que llega a ella
// (o, si es la salida, el del que sale).
export function headingInto(plan, k) {
  return arrivalBearing(plan.segments[k - 1]?.coords) ?? departureBearing(plan.segments[k]?.coords);
}
// Sentido de la ruta al salir del ancla k (o al llegar, si es la meta).
export function headingOutOf(plan, k) {
  return departureBearing(plan.segments[k]?.coords) ?? arrivalBearing(plan.segments[k - 1]?.coords);
}

// Parte una traza A→P→B por el vértice más cercano a P → [A→P, P→B] o null.
export function splitCoordsNear(coords, point) {
  if (!coords || coords.length < 3) return null;
  let best = -1, bestD = Infinity;
  for (let i = 1; i < coords.length - 1; i++) {
    const d = meters(coords[i], [point.lng, point.lat]);
    if (d < bestD) { bestD = d; best = i; }
  }
  if (best < 1) return null;
  return [coords.slice(0, best + 1), coords.slice(best)];
}
