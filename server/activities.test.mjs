import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ActivityStore, bestAverage, normalizedPower, sampleFromPosition, secondSeries, summarize, withTrainingLoad } from './activities.mjs';

const T0 = Date.parse('2026-12-12T10:00:00Z');
const SESSION = T0 / 1000 - 60;

// Recorrido hacia el norte a 36 km/h (10 m/s), una posición cada 2 s.
function position(i, { power = 200, heartRate = 150, cadence = 90, altitude = 800 + i, session = SESSION } = {}) {
  return {
    deviceId: 7, fixTime: new Date(T0 + i * 2000).toISOString(),
    latitude: 40.9 + (i * 20) / 111195, longitude: -5.66, altitude, speed: 36 / 1.852,
    attributes: { session, power, heartRate, cadence },
  };
}

test('una posición sin session no es de una actividad', () => {
  assert.equal(sampleFromPosition({ ...position(0), attributes: { power: 200 } }), null);
  const parsed = sampleFromPosition(position(0));
  assert.equal(parsed.session, SESSION);
  assert.equal(parsed.sample.p, 200);
  assert.equal(Math.round(parsed.sample.sp), 36);
});

test('la serie por segundos rellena el intervalo de cada media', () => {
  const samples = [0, 1, 2].map((i) => sampleFromPosition(position(i, { power: 100 * (i + 1) })).sample);
  const { values } = secondSeries(samples, 'p');
  assert.deepEqual(values, [null, 100, 100, 200, 200, 300, 300]);
});

test('mejor media y potencia normalizada', () => {
  const values = [...new Array(60).fill(100), ...new Array(60).fill(300)];
  assert.equal(bestAverage(values, 60).watts, 300);
  assert.equal(bestAverage(values, 120).watts, 200);
  assert.equal(bestAverage(values, 121), null);
  assert.equal(normalizedPower(new Array(600).fill(250)), 250);
  // Variable: la normalizada supera a la media.
  const variable = Array.from({ length: 600 }, (_, i) => (Math.floor(i / 60) % 2 ? 400 : 100));
  assert.ok(normalizedPower(variable) > 250);
});

test('resumen de una actividad de 10 minutos', () => {
  const samples = Array.from({ length: 301 }, (_, i) => sampleFromPosition(position(i)).sample);
  const summary = summarize(samples.reverse()); // llegan desordenadas
  assert.equal(summary.elapsed_s, 600);
  assert.ok(Math.abs(summary.distance_km - 6) < 0.05, `distancia ${summary.distance_km}`);
  assert.equal(summary.moving_s, 600);
  assert.equal(summary.avg_speed_kmh, 36);
  assert.equal(summary.avg_power_w, 200);
  assert.equal(summary.normalized_power_w, 200);
  assert.equal(summary.avg_heart_rate_bpm, 150);
  assert.equal(summary.avg_cadence_rpm, 90);
  assert.equal(summary.best_power_w[300], 200);
  assert.equal(summary.best_power_w[3600], null);
  assert.ok(summary.elevation_gain_m >= 296 && summary.elevation_gain_m <= 300);
  const load = withTrainingLoad(summary, 250);
  assert.equal(load.intensity_factor, 0.8);
  assert.equal(load.tss, 11);
});

test('el almacén agrupa por session, descarta duplicados y calcula', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'activities-'));
  const store = new ActivityStore({ dir, recomputeDelayMs: 60000, logger: { warn() {} } }).init();
  const owner = { uniqueId: 'L4R-TEST', runnerId: 'r1', teamId: 't1' };
  for (let i = 0; i < 200; i += 1) store.add(position(i), owner);
  assert.equal(store.add(position(5), owner), false); // repetida
  for (let i = 0; i < 20; i += 1) store.add(position(i, { session: SESSION + 9999 }), owner);
  assert.equal(store.list().length, 2);
  await store.flush();
  // Llegan tarde posiciones de la cola del iPhone.
  for (let i = 200; i < 301; i += 1) store.add(position(i, { power: 300 }), owner);
  const id = `L4R-TEST-${SESSION}`;
  const entry = await store.recompute(id);
  store.stop();
  assert.equal(entry.samples, 301);
  assert.equal(entry.runner_id, 'r1');
  const [best5, best20] = await store.bests(store.list({ runnerId: 'r1' }), [180, 1200]);
  assert.equal(best5.watts, 300);
  assert.equal(best5.activity_id, id);
  assert.equal(best20.watts, null);
  // Tras reiniciar el servidor se conserva todo y no se duplica.
  const again = new ActivityStore({ dir, logger: { warn() {} } }).init();
  assert.equal(again.add(position(10), owner), false);
  assert.equal((await again.recompute(id)).samples, 301);
  again.stop();
});

test('lotes de Location4Race y huecos sin cobertura', async () => {
  const { positionFromBatch, gapsIn, sampleFromPosition } = await import('./activities.mjs');
  const now = Date.parse('2026-12-24T10:00:00Z');
  const p = positionFromBatch({ t: now - 60000, lat: 40.96, lon: -5.66, alt: 800, spd: 19.44, ses: 1766563200, pw: 250, hr: 150, cad: 90 }, 7, now);
  const parsed = sampleFromPosition(p);
  assert.equal(parsed.session, 1766563200);
  assert.equal(parsed.sample.p, 250);
  assert.equal(parsed.sample.hr, 150);
  assert.equal(Math.round(parsed.sample.sp), 36);
  assert.equal(positionFromBatch({ t: now + 3600000, lat: 1, lon: 1 }, 7, now), null); // del futuro
  assert.equal(positionFromBatch({ t: now, lat: 100, lon: 1 }, 7, now), null);
  assert.equal(positionFromBatch({ t: now, lat: 1, lon: 1, alt: null }, 7, now).altitude, null);
  const samples = [{ t: 0 }, { t: 2000 }, { t: 4000 }, { t: 400000 }, { t: 402000 }];
  assert.deepEqual(gapsIn(samples), [{ from: 4000, to: 400000 }]);
});
