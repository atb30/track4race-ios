import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTrail } from '../liveTrail.mjs';

test('rastro: un punto cada 15 s, en orden aunque lleguen desordenados, y solo las últimas horas', () => {
  let now = 10 * 3600_000;
  const trail = new LiveTrail({ now: () => now });
  for (let s = 0; s < 120; s += 5) trail.add('A', now - 120_000 + s * 1000, 40 + s / 1e4, -5);
  assert.equal(trail.get('A').length, 8); // cada 15 s
  trail.add('A', now - 3600_000, 39, -5); // llega tarde, de hace una hora
  const list = trail.get('A');
  assert.equal(list[0][0], now - 3600_000);
  assert.ok(list.every((p, i) => i === 0 || p[0] > list[i - 1][0]));
  now += 7 * 3600_000;
  trail.add('A', now, 41, -5);
  assert.equal(trail.get('A').length, 1);
});
