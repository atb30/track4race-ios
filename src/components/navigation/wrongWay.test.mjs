import test from 'node:test';
import assert from 'node:assert/strict';
import { initialWrongWayState, updateWrongWay } from './wrongWay.mjs';

// Ruta recta hacia el norte de 2 km.
const route = Array.from({ length: 21 }, (_, i) => ({ lat: 40 + i * 0.0009, lng: -5, distance: i * 0.1 }));
const run = (samples) => samples.reduce((s, x) => updateWrongWay(s, x, route), initialWrongWayState());

test('en el sentido de la ruta no avisa', () => {
  const s = run([0, 1, 2, 3].map((i) => ({ distance: 500 + i * 30, heading: 2, speedKmh: 30, time: i * 3000 })));
  assert.equal(s.wrong, false);
});

test('rumbo al revés en marcha avisa tras dos lecturas', () => {
  let s = run([{ distance: 800, heading: 180, speedKmh: 25, time: 0 }]);
  assert.equal(s.wrong, false);
  s = updateWrongWay(s, { distance: 790, heading: 182, speedKmh: 25, time: 1000 }, route);
  assert.equal(s.wrong, true);
});

test('sin rumbo, si la distancia sobre la ruta baja también avisa', () => {
  const s = run([0, 1, 2, 3, 4].map((i) => ({ distance: 900 - i * 20, heading: -1, speedKmh: 20, time: i * 2000 })));
  assert.equal(s.wrong, true);
});

test('parado no avisa aunque el rumbo GPS sea raro', () => {
  const s = run([0, 1, 2].map((i) => ({ distance: 700, heading: 200, speedKmh: 1, time: i * 2000 })));
  assert.equal(s.wrong, false);
});

test('al dar la vuelta quita el aviso tras tres lecturas buenas', () => {
  let s = run([0, 1].map((i) => ({ distance: 800 - i * 10, heading: 180, speedKmh: 25, time: i * 1000 })));
  assert.equal(s.wrong, true);
  for (let i = 0; i < 3; i++) s = updateWrongWay(s, { distance: 790 + i * 15, heading: 0, speedKmh: 25, time: 3000 + i * 1000 }, route);
  assert.equal(s.wrong, false);
});
