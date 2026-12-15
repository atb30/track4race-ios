import test from 'node:test';
import assert from 'node:assert/strict';
import { computeProfileSegments, bandIndex, BANDS } from './profileSegments.mjs';

function route(parts, noise = 3, stepM = 10) {
  const wps = []; let d = 0, e = 500; let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (const [km, grade] of parts) {
    for (let m = 0; m < km * 1000; m += stepM) { wps.push({ distance: d / 1000, elevation: e + rnd() * noise }); d += stepM; e += (grade / 100) * stepM; }
  }
  wps.push({ distance: d / 1000, elevation: e });
  return wps;
}

test('bandas como en los libros de ruta: llano ±2 % y subidas por tramos', () => {
  assert.equal(BANDS[bandIndex(1.9)].es, 'Llano');
  assert.equal(BANDS[bandIndex(-1.9)].es, 'Llano');
  assert.equal(BANDS[bandIndex(3)].es, 'Subida suave (2-4 %)');
  assert.equal(BANDS[bandIndex(5)].es, 'Subida (4-7 %)');
  assert.equal(BANDS[bandIndex(8)].es, 'Dura (7-10 %)');
  assert.equal(BANDS[bandIndex(11)].es, 'Muy dura (10-12 %)');
  assert.equal(BANDS[bandIndex(13)].es, 'Durísima (12-15 %)');
  assert.equal(BANDS[bandIndex(18)].es, 'Extrema (+15 %)');
  assert.equal(BANDS[bandIndex(-10)].es, 'Bajada');
});

test('un perfil con ruido sale en pocos tramos reales, no en arcoíris', () => {
  const segs = computeProfileSegments(route([[4, 0.5], [3, 5.5], [2, -8], [3, 0.5]]));
  const names = segs.map((s) => BANDS[s.band].es);
  assert.deepEqual(names, ['Llano', 'Subida (4-7 %)', 'Bajada', 'Llano'], JSON.stringify(segs.map((s) => [s.fromKm.toFixed(2), s.toKm.toFixed(2), s.grade.toFixed(1)])));
  const climb = segs[1];
  assert.ok(Math.abs(climb.fromKm - 4) < 0.2 && Math.abs(climb.toKm - 7) < 0.2);
  assert.ok(Math.abs(climb.grade - 5.5) < 0.8);
});

test('un muro corto dentro de un puerto se ve solo con el detalle cercano', () => {
  const wps = route([[3, 5], [0.4, 13], [3, 5]], 1);
  const near = computeProfileSegments(wps, { visibleKm: 8 });
  assert.ok(near.some((s) => s.band === bandIndex(13)), JSON.stringify(near.map((s) => [s.fromKm.toFixed(2), s.toKm.toFixed(2), s.grade.toFixed(1)])));
  const far = computeProfileSegments(wps, { visibleKm: 150 });
  assert.ok(far.length <= near.length);
});
