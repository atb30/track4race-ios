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
  assert.equal(gaps.get('A').leader, true);
  assert.ok(Math.abs(gaps.get('A').raceTimeMs - 570_000) <= 30_000, String(gaps.get('A').raceTimeMs));
  assert.equal(gaps.get('B').estimated, false);
  assert.ok(Math.abs(gaps.get('B').gapMs - 30_000) < 1500, String(gaps.get('B').gapMs));
});

test('sin histórico: estimación por velocidad, marcada como aproximada', () => {
  const now = T0;
  const riders = [
    { id: 'A', team_id: 't', distanceOnTrack: 20000, speed: 36, fix_time_ms: now },
    { id: 'B', team_id: 't', distanceOnTrack: 19000, speed: 36, fix_time_ms: now },
  ];
  const gaps = computeGaps(riders, {}, now);
  assert.equal(gaps.get('A').raceTimeMs, null);
  assert.equal(gaps.get('B').estimated, true);
  assert.ok(Math.abs(gaps.get('B').gapMs - 100_000) < 1000);
});

test('cada equipo con su primera', () => {
  const riders = [
    { id: 'A', team_id: 'x', distanceOnTrack: 5000 },
    { id: 'B', team_id: 'y', distanceOnTrack: 4900 },
    { id: 'C', team_id: 'x', distanceOnTrack: 4800 },
  ];
  const gaps = computeGaps(riders, {}, T0);
  assert.equal(gaps.get('A').leader, true);
  assert.equal(gaps.get('B').leader, true);
  assert.equal(gaps.get('C').leader, false);
});

test('interpolación y formatos', () => {
  assert.equal(timeAtDistance([[0, 0], [10_000, 100]], 50), 5000);
  assert.equal(timeAtDistance([[0, 0], [10_000, 100]], 150), null);
  assert.equal(formatGap(45_000), '+45 s');
  assert.equal(formatGap(83_000), '+1:23');
  assert.equal(formatRaceTime(5_025_000), '1:23:45');
});
