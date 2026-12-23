import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maneuverSignage, shieldStyle } from './roadSigns.mjs';

test('salida de autovía con número, matrículas y destino', () => {
  const s = maneuverSignage({
    streetNames: ['A-4'],
    sign: {
      exit_number_elements: [{ text: '0' }],
      exit_branch_elements: [{ text: 'E-5' }, { text: 'A-4' }],
      exit_toward_elements: [{ text: 'Aranjuez' }, { text: 'Madrid' }],
    },
  });
  assert.deepEqual(s, { shields: ['E-5', 'A-4'], exit: '0', title: 'Aranjuez / Madrid' });
});

test('calle normal: sin carteles, el nombre de la calle', () => {
  assert.deepEqual(maneuverSignage({ streetNames: ['Calle Toro'] }), { shields: [], exit: null, title: 'Calle Toro' });
});

test('carretera con nombre y matrícula juntos', () => {
  const s = maneuverSignage({ streetNames: ['CL 517', 'Carretera de Vitigudino'] });
  assert.deepEqual(s.shields, ['CL-517']);
  assert.equal(s.title, 'Carretera de Vitigudino');
});

test('colores', () => {
  assert.equal(shieldStyle('E-5').bg, '#3E8E3A');
  assert.equal(shieldStyle('A-4').bg, '#1D5FB4');
  assert.equal(shieldStyle('AP-36').bg, '#1D5FB4');
  assert.equal(shieldStyle('N-301').bg, '#D0393B');
  assert.equal(shieldStyle('CL-517').bg, '#E57A16');
  assert.equal(shieldStyle('SA-300').bg, '#F2C230');
});
