import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGaps, formatGap, formatRaceTime, recordProgress, timeAtDistance } from './raceGaps.mjs';

const T0 = Date.parse('2026-12-17T10:00:00Z');

test('tiempo de carrera de la primera y segundos de las demás respecto a ella', () => {
  // A va a 10 m/s desde la salida; B sale 30 s más tarde a la misma velocidad.
  let history = {};
  for (let s = 0; s <= 600; s += 5) {
    const riders = [{ id: 'A', team_id: 't', distanceOnTrack: s * 10, fix_time_ms: T0 + s * 1000 }];
    if (s >= 30) riders.push({ id: 'B', team_id: 't', distanceOnTrack: (s - 30) * 10, fix_time_ms: T0 + s * 1000 });
    history = recordProgress(history, riders, T0 + s * 1000);
  }
  const now = T0 + 600 * 1000;
  const riders = [
    { id: 'A', team_id: 't', distanceOnTrack: 6000, fix_time_ms: now },
    { id: 'B', team_id: 't', distanceOnTrack: 5700, fix_time_ms: now },
  ];
  const gaps = computeGaps(riders, history, now);
  assert.equal(gaps.get('A').head, true);
  assert.ok(Math.abs(gaps.get('A').movingMs - 600_000) <= 30_000, String(gaps.get('A').movingMs));
  assert.equal(gaps.get('B').toHead.estimated, false);
  assert.ok(Math.abs(gaps.get('B').toHead.ms - 30_000) < 1500, String(gaps.get('B').toHead.ms));
  assert.equal(gaps.get('B').toPrev, undefined); // la anterior es la cabeza: no se repite
});

test('sin histórico: estimación por velocidad, marcada como aproximada', () => {
  const now = T0;
  const riders = [
    { id: 'A', team_id: 't', distanceOnTrack: 20000, speed: 36, fix_time_ms: now },
    { id: 'B', team_id: 't', distanceOnTrack: 19000, speed: 36, fix_time_ms: now },
  ];
  const gaps = computeGaps(riders, {}, now);
  assert.equal(gaps.get('A').movingMs, null);
  assert.equal(gaps.get('B').toHead.estimated, true);
  assert.ok(Math.abs(gaps.get('B').toHead.ms - 100_000) < 1000);
});

test('cabeza de carrera, primera de cada equipo y la anterior', () => {
  const riders = [
    { id: 'A', team_id: 'x', distanceOnTrack: 5000, speed: 36 },
    { id: 'B', team_id: 'y', distanceOnTrack: 4900, speed: 36 },
    { id: 'C', team_id: 'y', distanceOnTrack: 4800, speed: 36 },
    { id: 'D', team_id: 'x', distanceOnTrack: 4700, speed: 36 },
  ];
  const gaps = computeGaps(riders, {}, T0);
  assert.equal(gaps.get('A').head, true);
  assert.equal(gaps.get('B').teamLeader, true);
  assert.equal(gaps.get('B').toTeam, undefined);
  // C: de la cabeza (200 m → 20 s), de la 1ª de su equipo B (100 m → 10 s) y de la anterior (B, 10 s).
  assert.ok(Math.abs(gaps.get('C').toHead.ms - 20_000) < 500);
  assert.ok(Math.abs(gaps.get('C').toTeam.ms - 10_000) < 500);
  assert.ok(Math.abs(gaps.get('C').toPrev.ms - 10_000) < 500);
  // D es de la cabeza: sin «de su equipo» (sería lo mismo); anterior C a 100 m.
  assert.equal(gaps.get('D').toTeam, undefined);
  assert.ok(Math.abs(gaps.get('D').toPrev.ms - 10_000) < 500);
});

test('tiempo en movimiento sin contar paradas', () => {
  // Sale a 10 m/s, para 5 min en el km 3 y sigue.
  let history = {};
  let t = T0;
  for (let d = 0; d <= 3000; d += 50) { history = recordProgress(history, [{ id: 'A', distanceOnTrack: d, fix_time_ms: t }], t); t += 5000; }
  t += 300_000;
  for (let d = 3050; d <= 6000; d += 50) { history = recordProgress(history, [{ id: 'A', distanceOnTrack: d, fix_time_ms: t }], t); t += 5000; }
  const gaps = computeGaps([{ id: 'A', distanceOnTrack: 6000, fix_time_ms: t - 5000, speed: 0 }], history, t);
  assert.ok(Math.abs(gaps.get('A').movingMs - 600_000) < 15_000, String(gaps.get('A').movingMs));
});

test('interpolación y formatos', () => {
  assert.equal(timeAtDistance([[0, 0], [10_000, 100]], 50), 5000);
  assert.equal(timeAtDistance([[0, 0], [10_000, 100]], 150), null);
  assert.equal(formatGap(45_000), '+45 s');
  assert.equal(formatGap(83_000), '+1:23');
  assert.equal(formatRaceTime(5_025_000), '1:23:45');
});

test('rastro del servidor: abre a mitad de carrera y da el tiempo exacto', async () => {
  const { mergeTrail } = await import('./raceGaps.mjs');
  // A salió a las 10:00 a 10 m/s; B 60 s después. La pantalla se abre a los 20 min.
  const now = T0 + 1200_000;
  const trailA = []; const trailB = [];
  for (let s = -60; s <= 1200; s += 15) trailA.push([T0 + s * 1000, Math.max(0, s) * 10]);
  for (let s = -60; s <= 1200; s += 15) trailB.push([T0 + s * 1000, Math.max(0, s - 60) * 10]);
  // Un punto mal situado en la otra pasada de una ida y vuelta.
  trailA.splice(20, 0, [T0 + 240_000 + 1, 30000]);
  let history = mergeTrail({}, 'A', trailA);
  history = mergeTrail(history, 'B', trailB);
  const gaps = computeGaps([
    { id: 'A', team_id: 't', distanceOnTrack: 12000, fix_time_ms: now },
    { id: 'B', team_id: 't', distanceOnTrack: 11400, fix_time_ms: now },
  ], history, now);
  assert.ok(Math.abs(gaps.get('A').movingMs - 1200_000) < 16_000, String(gaps.get('A').movingMs));
  assert.equal(gaps.get('B').toHead.estimated, false);
  assert.ok(Math.abs(gaps.get('B').toHead.ms - 60_000) < 2000, String(gaps.get('B').toHead.ms));
});

test('rastro situado sobre la ruta', async () => {
  const { projectTrail } = await import('./raceGaps.mjs');
  // Ruta recta hacia el norte de 5 km, un punto cada 100 m.
  const wps = Array.from({ length: 51 }, (_, i) => ({ lat: 40 + (i * 100) / 110540, lng: -5, distance: i / 10 }));
  const trail = [[1, 40 + 1000 / 110540, -5 + 20 / 85000], [2, 40 + 2500 / 110540, -5], [3, 41, -5]];
  const out = projectTrail(trail, wps);
  assert.equal(out.length, 2);
  assert.ok(Math.abs(out[0][1] - 1000) < 5 && Math.abs(out[1][1] - 2500) < 5, JSON.stringify(out));
});
