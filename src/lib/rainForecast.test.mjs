import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGrid, seriesForLocation, fetchRainForecast, sampleAt, wetSegments, renderFrame, colorFor, intensityLabel } from './rainForecast.mjs';

const route = Array.from({ length: 41 }, (_, i) => ({ lat: 40.9, lng: -5.7 + i * 0.005, distance: i * 0.42 }));

test('la rejilla cubre la ruta con margen y respeta el máximo de puntos', () => {
  const grid = buildGrid(route, { maxPoints: 324 });
  assert.ok(grid.rows * grid.cols <= 324);
  assert.ok(grid.south < 40.9 - 0.15 && grid.north > 40.9 + 0.15);
  assert.ok(grid.west < -5.7 && grid.east > -5.5);
  assert.ok(grid.lats[0] > grid.lats[grid.rows - 1]);
});

test('serie: usa 15 min (mm×4 = mm/h) y si no, la horaria', () => {
  const start = Date.parse('2026-12-06T10:00:00Z');
  const quarter = { minutely_15: { time: ['2026-12-06T10:15', '2026-12-06T10:30', '2026-12-06T10:45', '2026-12-06T11:00'], precipitation: [0.1, 0.5, 0, 0] } };
  const s = seriesForLocation(quarter, start, 2);
  assert.equal(s[0], 2); // 0.5 mm en 15 min = 2 mm/h
  assert.equal(s[1], 0);
  const hourly = { minutely_15: { time: ['2026-12-06T10:15'], precipitation: [null] }, hourly: { time: ['2026-12-06T11:00', '2026-12-06T12:00'], precipitation: [1.2, 3] } };
  const h = seriesForLocation(hourly, start, 4);
  assert.deepEqual(h, [1.2, 1.2, 3, 3]);
});

test('fetch en lotes, muestreo y tramos mojados de la ruta', async () => {
  const grid = buildGrid(route, { maxPoints: 100 });
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const lngs = new URL(url).searchParams.get('longitude').split(',').map(Number);
    // Lluvia de 4 mm/h al este de -5.6 en la franja +30 min.
    const body = lngs.map((lng) => ({ minutely_15: { time: ['2026-12-06T10:15', '2026-12-06T10:30', '2026-12-06T10:45', '2026-12-06T11:00'], precipitation: [0, 0, lng > -5.6 ? 1 : 0, 0] } }));
    return { ok: true, json: async () => (body.length === 1 ? body[0] : body) };
  };
  const forecast = await fetchRainForecast(grid, { now: Date.parse('2026-12-06T10:05:00Z'), steps: 3, batchSize: 40, fetchImpl });
  assert.equal(calls.length, Math.ceil((grid.rows * grid.cols) / 40));
  assert.equal(sampleAt(forecast, 0, 40.9, -5.55), 0);
  assert.ok(sampleAt(forecast, 1, 40.9, -5.52) > 3);
  const wet = wetSegments(forecast, route);
  assert.equal(wet.length, 1);
  assert.equal(wet[0].step, 1);
  assert.ok(wet[0].fromKm > 7 && wet[0].toKm === 16.8, JSON.stringify(wet[0]));
  const rgba = renderFrame(forecast, 1, 32, 32);
  assert.ok(rgba.some((v, i) => i % 4 === 3 && v > 0));
  assert.ok(renderFrame(forecast, 0, 16, 16).every((v) => v === 0));
});

test('colores y textos de intensidad', () => {
  assert.equal(colorFor(0.05), null);
  assert.ok(colorFor(6).color[2] > colorFor(6).color[0]);
  assert.equal(intensityLabel(0.3), 'débil');
  assert.equal(intensityLabel(2), 'moderada');
  assert.equal(intensityLabel(6, true), 'heavy');
});
