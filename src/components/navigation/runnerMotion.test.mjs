import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunnerMotion } from './runnerMotion.mjs';

const route = Array.from({ length: 21 }, (_, i) => ({ lat: 40 + i * 0.0009, lng: -5, distance: i * 0.1 }));

test('la primera posición se muestra tal cual, la siguiente se interpola', () => {
  const m = createRunnerMotion(); m.setTrack(route);
  m.update([{ id: 'a', latitude: 40.0009, longitude: -5, speed: 36, bearing: 0, fix_time_ms: 1000 }], 0);
  assert.ok(Math.abs(m.position('a', 0).lat - 40.0009) < 1e-9);
  m.update([{ id: 'a', latitude: 40.0018, longitude: -5, speed: 36, bearing: 0, fix_time_ms: 3000 }], 100);
  const mid = m.position('a', 850).lat;
  assert.ok(mid > 40.0009 && mid < 40.0018, 'a medio camino');
  assert.ok(Math.abs(m.position('a', 1700).lat - 40.0018) < 1e-9, 'llega al destino');
});

test('sin datos más de 2 s, se adelanta sobre el GPX como mucho 5 s', () => {
  const m = createRunnerMotion(); m.setTrack(route);
  m.update([{ id: 'a', latitude: 40.0009 * 1 + 0.0009, longitude: -5, speed: 36, bearing: 0, fix_time_ms: 1 }], 0); // 200 m, 10 m/s
  const at2 = m.position('a', 2000).lat;
  const at4 = m.position('a', 4000).lat;
  const at7 = m.position('a', 7000).lat;
  const at20 = m.position('a', 20000).lat;
  assert.ok(at4 > at2, 'avanza');
  assert.ok(Math.abs((at7 - at2) / 0.0009 * 100 - 50) < 2, '5 s a 10 m/s = 50 m');
  assert.equal(at20, at7, 'no pasa de 5 s');
});

test('no se adelanta si va en sentido contrario a la ruta', () => {
  const m = createRunnerMotion(); m.setTrack(route);
  m.update([{ id: 'a', latitude: 40.0018, longitude: -5, speed: 36, bearing: 180, fix_time_ms: 1 }], 0);
  assert.equal(m.position('a', 6000).lat, m.position('a', 2000).lat);
});

test('ignora posiciones más antiguas y quita corredores que ya no están', () => {
  const m = createRunnerMotion(); m.setTrack(route);
  m.update([{ id: 'a', latitude: 40.0018, longitude: -5, fix_time_ms: 5000 }], 0);
  m.update([{ id: 'a', latitude: 40.0001, longitude: -5, fix_time_ms: 1000 }], 100);
  assert.ok(Math.abs(m.position('a', 3000).lat - 40.0018) < 1e-9);
  m.update([], 200);
  assert.equal(m.position('a', 300), null);
});
