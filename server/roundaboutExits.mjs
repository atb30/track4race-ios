// Número de salida de cada rotonda contado EN EL SENTIDO EN QUE LA RECORRE EL GPX.
//
// Valhalla cuenta las salidas según las normas de circulación, y si se le
// pide ignorar sentidos únicos cuenta también las calles que solo entran en
// la rotonda. Aquí se cuentan a partir de /trace_attributes, que da los tramos
// por los que pasa la ruta y las calles que se cruzan en cada nudo:
//  - Se recorren los tramos de la rotonda en el orden del GPX.
//  - En cada nudo intermedio, cada calle de verdad (no aceras, carriles bici,
//    caminos ni aparcamientos) que sale de la rotonda es una salida.
//  - Las dos calzadas de una misma vía (entrada y salida separadas unos
//    metros con la misma dirección) cuentan como UNA salida.
//  - No se cuentan la otra calzada de la vía por la que entras ni la de la vía
//    por la que sales.
//  - Solo cuentan las calles por las que se puede SALIR respetando el sentido
//    de circulación, aunque la carrera recorra la rotonda en contrasentido.
//    El contrasentido solo se anota (rotonda a rotonda) para avisar en la app.

const ROAD_USES = new Set(['road', 'ramp', 'living_street', 'culdesac']);
const MERGE_METERS = 30;
const SAME_ROAD_DEGREES = 30;

const toRad = (v) => v * Math.PI / 180;

export function decodePolyline6(encoded) {
  const points = [];
  if (typeof encoded !== 'string') return points;
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0, shift = 0, byte;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && index < encoded.length);
      const delta = (result & 1) ? ~(result >> 1) : (result >> 1);
      if (axis === 0) lat += delta; else lng += delta;
    }
    points.push({ lat: lat / 1e6, lng: lng / 1e6 });
  }
  return points;
}

export function metersBetweenPoints(a, b) {
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function angleDiff(a, b) {
  const d = Math.abs((((Number(a) - Number(b)) % 360) + 540) % 360 - 180);
  return Number.isFinite(d) ? d : 180;
}

function isRoadBranch(edge) {
  if (!edge) return false;
  if (edge.use && !ROAD_USES.has(edge.use)) return false;
  if (edge.road_class === 'service_other') return false;
  if (edge.driveability === undefined) return true;
  // Solo son salidas las calles por las que se puede salir respetando el
  // sentido de circulación: `forward` (alejándose de la rotonda) o `both`.
  // Las de solo entrada (`backward`) nunca cuentan, se vaya como se vaya.
  return edge.driveability === 'forward' || edge.driveability === 'both';
}

// ¿Se recorre la rotonda en contra de su sentido? Lo dice el propio tramo:
// si solo se puede circular por él en sentido contrario al que lleva la ruta.
function ringAgainstTraffic(ring) {
  const known = ring.filter((e) => typeof e.traversability === 'string');
  if (!known.length) return null;
  const against = known.filter((e) => e.traversability === 'backward').length;
  return against * 2 > known.length;
}

// Agrupa los tramos consecutivos marcados como rotonda.
function roundaboutRuns(edges) {
  const runs = [];
  let current = null;
  edges.forEach((edge, index) => {
    if (edge.roundabout) {
      if (!current) { current = { start: index, end: index }; runs.push(current); } else current.end = index;
    } else current = null;
  });
  return runs;
}

export function computeRoundaboutExits(traceAttributes, { legal = true } = {}) {
  const edges = Array.isArray(traceAttributes?.edges) ? traceAttributes.edges : [];
  const shape = decodePolyline6(traceAttributes?.shape);
  const result = [];
  for (const run of roundaboutRuns(edges)) {
    const ring = edges.slice(run.start, run.end + 1);
    // Sentido real en ESTA rotonda; si Valhalla no lo indica, el del tramo.
    const against = ringAgainstTraffic(ring);
    const ringLegal = against === null ? legal : !against;
    const entry = edges[run.start - 1];
    const exit = edges[run.end + 1];
    if (!exit) continue; // la ruta termina dentro de la rotonda
    const ringMeters = ring.reduce((sum, e) => sum + (Number(e.length) || 0) * 1000, 0);
    const candidates = [];
    let along = 0;
    ring.forEach((edge, i) => {
      along += (Number(edge.length) || 0) * 1000;
      if (i === ring.length - 1) return; // nudo de salida: es tu propia salida
      for (const branch of edge.end_node?.intersecting_edges || []) {
        if (!isRoadBranch(branch)) continue;
        candidates.push({ along, heading: Number(branch.begin_heading) });
      }
    });

    // Fuera la otra calzada de la vía por la que entras y la de la vía por la que sales.
    const entryBack = entry ? Number(entry.end_heading) + 180 : null;
    const exitHeading = Number(exit.begin_heading);
    const filtered = candidates.filter((c) => {
      if (entryBack !== null && c.along <= MERGE_METERS && angleDiff(c.heading, entryBack) <= SAME_ROAD_DEGREES) return false;
      if (ringMeters - c.along <= MERGE_METERS && angleDiff(c.heading, exitHeading) <= SAME_ROAD_DEGREES) return false;
      return true;
    });

    // Las dos calzadas de una misma vía cuentan como una salida.
    const branches = [];
    for (const c of filtered.sort((a, b) => a.along - b.along)) {
      const last = branches[branches.length - 1];
      if (last && c.along - last.along <= MERGE_METERS && angleDiff(c.heading, last.heading) <= SAME_ROAD_DEGREES) continue;
      branches.push(c);
    }

    const startIndex = Number(ring[0].begin_shape_index);
    const point = shape[Number.isFinite(startIndex) ? startIndex : 0] || null;
    // Giro de cada salida que se deja atrás respecto al rumbo de entrada
    // (0 recto, 90 derecha, -90 izquierda): para dibujarlas en su ángulo real.
    const entryHeading = entry ? Number(entry.end_heading) : null;
    const relTurn = (h) => { let d = ((h - entryHeading) % 360 + 360) % 360; if (d > 180) d -= 360; return Math.round(d); };
    const passedTurns = Number.isFinite(entryHeading) ? branches.map((b) => relTurn(b.heading)).filter(Number.isFinite) : [];
    result.push({ exit: branches.length + 1, point, againstTraffic: !ringLegal, passedTurns });
  }
  return result;
}

// Sustituye roundabout_exit_count de las maniobras "entrar en rotonda" (tipo 26)
// por el recuento en el sentido del GPX, emparejando por posición.
export function applyRoundaboutExits(leg, roundabouts, maxMeters = 60) {
  if (!leg || !Array.isArray(leg.maneuvers) || !roundabouts?.length) return leg;
  const shape = decodePolyline6(leg.shape);
  const used = new Set();
  for (const maneuver of leg.maneuvers) {
    if (Number(maneuver.type) !== 26) continue;
    const point = shape[Number(maneuver.begin_shape_index) || 0];
    if (!point) continue;
    let best = null;
    roundabouts.forEach((r, i) => {
      if (used.has(i) || !r.point) return;
      const d = metersBetweenPoints(point, r.point);
      if (d <= maxMeters && (!best || d < best.d)) best = { i, d };
    });
    if (!best) continue;
    used.add(best.i);
    maneuver.valhalla_exit_count = maneuver.roundabout_exit_count;
    maneuver.roundabout_exit_count = roundabouts[best.i].exit;
    maneuver.exit_counted_along_route = true;
    maneuver.roundabout_against_traffic = Boolean(roundabouts[best.i].againstTraffic);
    if (roundabouts[best.i].passedTurns?.length === roundabouts[best.i].exit - 1) maneuver.roundabout_passed_turns = roundabouts[best.i].passedTurns;
  }
  return leg;
}
