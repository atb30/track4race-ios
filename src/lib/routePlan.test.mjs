import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendSegment, distanceAt, duplicateSection, flatten, isClosed, kmMarkers, nearestOnRoute, outAndBack, planFromTrack,
  positionAtDistance, replaceRange, repeatRoute, reversePlan, rotateStart, routeStats, sectionStats, simplifyCoords, splitAt,
  startPlan, toRoutePlan, trimEnd, trimStart,
} from './routePlan.mjs';
import { buildGpx, trackDataFromPoints } from './gpxTrackData.mjs';

// Línea recta hacia el norte desde (lng, lat) con n puntos cada ~111 m.
const line = (lng, lat0, lat1, n = 11, ele = (i) => 100 + i) =>
  Array.from({ length: n }, (_, i) => [lng, lat0 + ((lat1 - lat0) * i) / (n - 1), ele(i)]);

function threeLegPlan() {
  let plan = startPlan({ lng: -4, lat: 41 });
  plan = appendSegment(plan, line(-4, 41, 41.01), 'bike');
  plan = appendSegment(plan, line(-4, 41.01, 41.02), 'bike');
  plan = appendSegment(plan, line(-4, 41.02, 41.03), 'straight');
  return plan;
}

test('añadir tramos: anclas y tramos cuadran y la traza no repite uniones', () => {
  const plan = threeLegPlan();
  assert.equal(plan.anchors.length, 4);
  assert.equal(plan.segments.length, 3);
  const flat = flatten(plan);
  assert.equal(flat.coords.length, 31);
  assert.deepEqual(flat.anchorIdx, [0, 10, 20, 30]);
  assert.ok(Math.abs(flat.dist[30] - 3336) < 5);
});

test('remodelar: partir un tramo no cambia la ruta y crea un ancla', () => {
  const plan = threeLegPlan();
  const pos = nearestOnRoute(plan, { lng: -3.9999, lat: 41.0153 });
  assert.equal(pos.seg, 1);
  const before = flatten(plan);
  const { plan: split, anchor } = splitAt(plan, pos);
  assert.equal(anchor, 2);
  assert.equal(split.anchors.length, 5);
  const after = flatten(split);
  assert.ok(Math.abs(after.dist.at(-1) - before.dist.at(-1)) < 0.01);
  // Tocar encima de un ancla existente no crea otra.
  const onAnchor = splitAt(split, nearestOnRoute(split, { lng: -4, lat: 41.01 }));
  assert.equal(onAnchor.plan, split);
  assert.equal(onAnchor.anchor, 1);
});

test('arrastrar un ancla = sustituir sus dos tramos vecinos', () => {
  const plan = threeLegPlan();
  const r1 = line(-4, 41, 41.011, 5), r2 = line(-4, 41.011, 41.02, 5);
  const moved = replaceRange(plan, 0, 2, [plan.anchors[0], { lng: -4, lat: 41.011 }, plan.anchors[2]], [{ mode: 'bike', coords: r1 }, { mode: 'bike', coords: r2 }]);
  assert.equal(moved.anchors.length, 4);
  assert.equal(moved.segments[0].coords, r1);
  assert.equal(moved.segments[2], plan.segments[2]);
  // Borrar un ancla intermedia: une sus vecinas con un tramo.
  const deleted = replaceRange(plan, 0, 2, [plan.anchors[0], plan.anchors[2]], [{ mode: 'bike', coords: line(-4, 41, 41.02, 3) }]);
  assert.equal(deleted.anchors.length, 3);
  assert.equal(deleted.segments.length, 2);
  // Borrar la salida.
  const noStart = replaceRange(plan, 0, 1, [plan.anchors[1]], []);
  assert.equal(noStart.anchors.length, 3);
  assert.equal(noStart.segments.length, 2);
});

test('invertir, ida y vuelta, cerrar y repetir vueltas', () => {
  const plan = threeLegPlan();
  const rev = reversePlan(plan);
  assert.deepEqual(rev.anchors[0], plan.anchors[3]);
  assert.deepEqual(rev.segments[0].coords[0], plan.segments[2].coords.at(-1));
  const oab = outAndBack(plan);
  assert.equal(oab.anchors.length, 7);
  assert.ok(isClosed(oab));
  assert.ok(Math.abs(flatten(oab).dist.at(-1) - 2 * flatten(plan).dist.at(-1)) < 1);
  const laps = repeatRoute(oab, 2);
  assert.equal(laps.segments.length, 18);
  assert.ok(Math.abs(flatten(laps).dist.at(-1) - 3 * flatten(oab).dist.at(-1)) < 1);
});

test('recortar, repetir bucle y mover la salida de una circular', () => {
  const plan = threeLegPlan();
  assert.equal(trimStart(plan, 1).anchors.length, 3);
  assert.equal(trimEnd(plan, 1).segments.length, 1);
  const dup = duplicateSection(plan, 1, 2, { mode: 'bike', coords: line(-4, 41.02, 41.01, 3) });
  assert.equal(dup.anchors.length, plan.anchors.length + 2);
  assert.equal(dup.segments.length, dup.anchors.length - 1);
  const loop = outAndBack(plan);
  const rotated = rotateStart(loop, 3);
  assert.equal(rotated.anchors.length, loop.anchors.length);
  assert.deepEqual(rotated.anchors[0], loop.anchors[3]);
  assert.ok(Math.abs(flatten(rotated).dist.at(-1) - flatten(loop).dist.at(-1)) < 1);
});

test('posición por distancia, medir tramo y marcas de km', () => {
  const plan = threeLegPlan();
  const flat = flatten(plan);
  const pos = positionAtDistance(plan, flat, 1500);
  assert.equal(pos.seg, 1);
  assert.ok(Math.abs(distanceAt(flat, pos) - 1500) < 1);
  const stats = sectionStats(flat, 0, 1112);
  assert.ok(Math.abs(stats.distanceM - 1112) < 1);
  assert.equal(kmMarkers(flat, 1).length, 3);
  const all = routeStats(flat);
  // Cada tramo sube de 100 a 110 m; en las uniones se pasa de 110 a 101 m.
  assert.equal(all.gain, 28);
  assert.equal(all.loss, 18);
});

test('guardar y volver a cargar conserva las anclas y los modos', () => {
  const plan = threeLegPlan();
  const flat = flatten(plan);
  const waypoints = flat.coords.map(([lng, lat, elevation]) => ({ lat, lng, elevation }));
  const reloaded = planFromTrack(waypoints, toRoutePlan(plan, flat));
  assert.equal(reloaded.anchors.length, 4);
  assert.deepEqual(reloaded.segments.map((s) => s.mode), ['bike', 'bike', 'straight']);
  // Sin plan guardado (GPX subido): salida y meta con un tramo fijo.
  const imported = planFromTrack(waypoints, null);
  assert.equal(imported.anchors.length, 2);
  assert.equal(imported.segments[0].mode, 'fixed');
  // Plan guardado incoherente: se ignora.
  assert.equal(planFromTrack(waypoints, { v: 1, anchors: [0, 99], modes: [] }).anchors.length, 2);
});

test('simplificar quita puntos alineados', () => {
  assert.equal(simplifyCoords(line(-4, 41, 41.01, 50), 2).length, 2);
});

test('datos de ruta y GPX generado', () => {
  const plan = threeLegPlan();
  const flat = flatten(plan);
  const data = trackDataFromPoints(flat.coords.map(([lng, lat, elevation]) => ({ lat, lng, elevation })));
  assert.ok(Math.abs(data.total_distance - 3.336) < 0.01);
  const gpx = buildGpx('Vuelta <test> & más', flat.coords);
  assert.match(gpx, /Vuelta &lt;test&gt; &amp; más/);
  assert.equal((gpx.match(/<trkpt /g) || []).length, flat.coords.length);
});

test('partir en dos distancias y rellenar altitudes que faltan', async () => {
  const { splitBetween, fillElevationGaps, anchorDistances } = await import('./routePlan.mjs');
  const plan = threeLegPlan();
  const { plan: split, ia, ib } = splitBetween(plan, 2500, 500);
  assert.equal(split.anchors.length, 6);
  const d = anchorDistances(flatten(split));
  assert.ok(Math.abs(d[ia] - 500) < 1);
  assert.ok(Math.abs(d[ib] - 2500) < 1);
  const filled = fillElevationGaps([[0, 0, 100], [0, 0.001, null], [0, 0.002, null], [0, 0.003, 130], [0, 0.004, null]]);
  assert.deepEqual(filled.map((c) => c[2]), [100, 110, 120, 130, 130]);
});

test('rumbos de llegada/salida y partir una traza por un punto', async () => {
  const { arrivalBearing, departureBearing, headingInto, headingOutOf, splitCoordsNear } = await import('./routePlan.mjs');
  const north = line(-4, 41, 41.01);
  assert.ok(Math.abs(arrivalBearing(north)) < 1 || Math.abs(arrivalBearing(north) - 360) < 1);
  assert.ok(Math.abs(departureBearing([...north].reverse()) - 180) < 1);
  const plan = threeLegPlan();
  assert.ok(headingInto(plan, 2) < 1 || headingInto(plan, 2) > 359);
  assert.ok(headingOutOf(plan, 0) < 1 || headingOutOf(plan, 0) > 359);
  const parts = splitCoordsNear(north, { lng: -4, lat: 41.0051 });
  assert.equal(parts[0].length + parts[1].length, north.length + 1);
  assert.deepEqual(parts[0].at(-1), parts[1][0]);
});
