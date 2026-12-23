import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeTurnFromBearings, roundaboutIconGeometry } from './roundaboutIcon.mjs';

test('giro relativo entre rumbos', () => {
  assert.equal(relativeTurnFromBearings(0, 90), 90);
  assert.equal(relativeTurnFromBearings(350, 10), 20);
  assert.equal(relativeTurnFromBearings(10, 300), -70);
  assert.equal(relativeTurnFromBearings(null, 10), null);
});

test('recto sale por arriba, derecha por la derecha, izquierda por la izquierda', () => {
  assert.equal(roundaboutIconGeometry(2, 0).exitAngle, -90);
  assert.equal(roundaboutIconGeometry(1, 90).exitAngle, 0);
  assert.equal(roundaboutIconGeometry(3, -90).exitAngle, -180);
});

test('se dibujan las salidas que dejas atrás, entre la entrada y la tuya', () => {
  const g = roundaboutIconGeometry(3, -90);
  assert.equal(g.passedAngles.length, 2);
  assert.ok(g.passedAngles.every((a) => a < 90 && a > g.exitAngle));
  assert.equal(roundaboutIconGeometry(1, 60).passedAngles.length, 0);
});

test('sin datos de ángulo usa una posición típica para cada salida', () => {
  assert.equal(roundaboutIconGeometry(2).exitAngle, -90);
  assert.ok(roundaboutIconGeometry(1).exitAngle > -30);
});

test('la media vuelta no se monta sobre la entrada', () => {
  const g = roundaboutIconGeometry(4, 180);
  assert.ok(g.exitAngle >= -225 && g.exitAngle <= 45);
});

test('casi media vuelta con salidas intermedias va por el camino largo', () => {
  assert.ok(roundaboutIconGeometry(2, 170).exitAngle < -180);
});

test('las salidas que se dejan atrás van en su ángulo real', async () => {
  const { roundaboutIconGeometry } = await import('./roundaboutIcon.mjs');
  // 3.ª salida a la izquierda; antes, una a la derecha (85°) y otra casi recta (10°).
  const g = roundaboutIconGeometry(3, -90, [85, 10]);
  assert.equal(g.exitAngle, -180);
  assert.deepEqual(g.passedAngles, [-5, -80]);
  // Sin ángulos: repartidas por igual.
  assert.equal(roundaboutIconGeometry(3, -90).passedAngles.length, 2);
});
