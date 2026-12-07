import assert from 'node:assert/strict';
import test from 'node:test';
import { qrMatrix, qrSvg } from './qrcode.mjs';

test('QR: tamaño según la longitud y patrones de posición', () => {
  const m = qrMatrix('https://track4race.com/c/SALA-27');
  assert.equal(m.length, 29); // versión 3
  // esquina superior izquierda: anillo negro de 7×7 con centro negro
  assert.deepEqual(m[0].slice(0, 7), [true, true, true, true, true, true, true]);
  assert.deepEqual(m[1].slice(0, 7), [true, false, false, false, false, false, true]);
  assert.equal(m[3][3], true);
  assert.equal(qrMatrix('y'.repeat(200)).length, 57); // versión 10
  assert.throws(() => qrMatrix('z'.repeat(400)));
  assert.match(qrSvg('A'), /^<svg[^>]+viewBox="0 0 29 29"/);
});
