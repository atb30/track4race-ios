import test from 'node:test';
import assert from 'node:assert/strict';
import { bearingDelta, routeBearingAt, smoothHeading, targetHeading, pointAtDistance } from './mapHeading.mjs';

// Tramo hacia el norte (0-500 m) y luego hacia el este (500-1000 m).
const north = Array.from({ length: 6 }, (_, i) => ({ lat: 40 + i * 0.0009, lng: -5, distance: i * 0.1 }));
const top = north[5];
const east = Array.from({ length: 5 }, (_, i) => ({ lat: top.lat, lng: -5 + (i + 1) * 0.00118, distance: 0.6 + i * 0.1 }));
const track = [...north, ...east];

test('el giro entre 350° y 10° es de 20°, no de 340°', () => {
  assert.equal(bearingDelta(350, 10), 20);
  assert.equal(bearingDelta(10, 350), -20);
});

test('el punto interpolado cae entre dos waypoints', () => {
  const p = pointAtDistance(track, 250);
  assert.ok(Math.abs(p.lat - (40 + 0.00225)) < 1e-6);
});

test('la ruta da rumbo norte y luego este', () => {
  assert.ok(Math.abs(bearingDelta(0, routeBearingAt(track, 200))) < 2);
  assert.ok(Math.abs(bearingDelta(90, routeBearingAt(track, 800))) < 3);
});

test('sobre la ruta manda la ruta, no el GPS', () => {
  const h = targetHeading({ waypoints: track, position: { distance: 200, distanceFromTrack: 5, heading: 180 }, speedKmh: 30 });
  assert.ok(Math.abs(bearingDelta(0, h)) < 2);
});

test('fuera de ruta usa el GPS solo en marcha', () => {
  assert.equal(targetHeading({ waypoints: track, position: { distance: 0, heading: 120 }, speedKmh: 20 }), 120);
  assert.equal(targetHeading({ waypoints: track, position: { distance: 0, heading: 120 }, speedKmh: 2 }), null);
  assert.equal(targetHeading({ waypoints: track, position: { distance: 0, heading: -1 }, speedKmh: 20 }), null);
});

test('el suavizado ignora temblores y no da tirones', () => {
  assert.equal(smoothHeading(90, 92), 90);
  const next = smoothHeading(0, 180);
  assert.ok(next > 0 && next <= 35);
  assert.equal(smoothHeading(null, 45), 45);
  assert.equal(smoothHeading(45, null), 45);
});
