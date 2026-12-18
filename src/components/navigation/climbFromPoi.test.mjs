import { test } from 'node:test';
import assert from 'node:assert/strict';
import { climbRangeForPoi, isMountainPoi } from './climbFromPoi.mjs';

// Llano 0-2 km, bache hasta 3, bajada a 4, subida 4-10 (300→900 m), bajada.
const pts = [];
for (let km = 0; km <= 14; km += 0.1) {
  let e = 300;
  if (km > 2 && km <= 3) e = 300 + (km - 2) * 60;
  else if (km > 3 && km <= 4) e = 360 - (km - 3) * 80;
  else if (km > 4 && km <= 10) e = 280 + (km - 4) * 100;
  else if (km > 10) e = 880 - (km - 10) * 80;
  pts.push({ distance: Math.round(km * 10) / 10, elevation: e });
}

test('la subida va del punto más bajo a la cima', () => {
  const r = climbRangeForPoi(pts, 9.9);
  assert.equal(r.endKm, 10);
  assert.equal(r.startKm, 4);
});

test('sin subida clara no marca nada', () => {
  assert.equal(climbRangeForPoi(pts.map((p) => ({ ...p, elevation: 300 })), 5), null);
});

test('reconoce los tipos de montaña', () => {
  assert.equal(isMountainPoi({}, { name: 'Premio de la Montaña 1ª categoría' }), true);
  assert.equal(isMountainPoi({}, { name: 'Puerto' }), true);
  assert.equal(isMountainPoi({ name: 'Alto de la Pandera' }, { name: 'Meta volante' }), true);
  assert.equal(isMountainPoi({}, { name: 'Avituallamiento' }), false);
  assert.equal(isMountainPoi({}, { name: 'Sprint especial' }), true);
});
