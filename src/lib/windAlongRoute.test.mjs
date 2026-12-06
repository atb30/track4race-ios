import test from 'node:test';
import assert from 'node:assert/strict';
import { relativeWind, samplePoints, fetchWindAlongRoute, windAtPoints, windAtTime, routeWindPieces, windAhead, etaForKm, cardinal } from './windAlongRoute.mjs';

// Ruta recta hacia el este (10 km) y luego hacia el norte (10 km).
const route = [];
for (let i = 0; i <= 100; i++) route.push({ lat: 41, lng: -5 + (i * 0.1) / (111.32 * Math.cos(41 * Math.PI / 180)), distance: i * 0.1 });
const corner = route[route.length - 1];
for (let i = 1; i <= 100; i++) route.push({ lat: corner.lat + (i * 0.1) / 111.2, lng: corner.lng, distance: 10 + i * 0.1 });

test('cómo da el viento según el sentido de la marcha', () => {
  assert.equal(relativeWind(90, 90, 20).kind, 'head'); // viene del este y voy al este
  assert.ok(relativeWind(90, 90, 20).headKmh > 19);
  assert.equal(relativeWind(270, 90, 20).kind, 'tail');
  const right = relativeWind(180, 90, 20); // viene del sur yendo al este -> por la derecha
  assert.equal(right.kind, 'cross');
  assert.match(right.labelEs, /derecha/);
  assert.match(relativeWind(45, 90, 20).labelEs, /3\/4 por la izquierda/);
  assert.equal(relativeWind(0, 90, 2).kind, 'calm');
  assert.equal(cardinal(225), 'SO');
});

test('interpolación horaria del viento (también la dirección por el norte)', () => {
  const s = [{ t: 0, speed: 10, gust: 20, dir: 350 }, { t: 3600000, speed: 20, gust: 30, dir: 10 }];
  const w = windAtTime(s, 1800000);
  assert.equal(w.speed, 15);
  assert.ok(w.dir < 1 || w.dir > 359);
});

test('pide la previsión de todos los puntos en una sola petición y usa la hora de paso', async () => {
  const pts = samplePoints(route, { stepKm: 2 });
  assert.equal(pts.length, 11);
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    const n = new URL(url).searchParams.get('latitude').split(',').length;
    const one = { hourly: { time: ['2026-12-06T10:00', '2026-12-06T11:00'], wind_speed_10m: [10, 30], wind_direction_10m: [90, 90], wind_gusts_10m: [20, 50] } };
    return { ok: true, json: async () => Array.from({ length: n }, () => one) };
  };
  const data = await fetchWindAlongRoute(pts, { fetchImpl });
  assert.equal(calls, 1);
  const now = Date.parse('2026-12-06T10:00:00Z');
  const samples = windAtPoints(data, { now, currentKm: 0, speedKmh: 20 });
  assert.equal(samples[0].speed, 10); // ahora
  assert.equal(samples[10].speed, 30); // km 20 a 20 km/h: dentro de 1 h
  assert.equal(etaForKm(5, { now, currentKm: 6, speedKmh: 20 }), now);

  const { pieces, totals } = routeWindPieces(route, samples);
  assert.ok(Math.abs(totals.head - 10) < 0.3, JSON.stringify(totals)); // tramo al este: de frente
  assert.ok(Math.abs(totals.cross - 10) < 0.3); // tramo al norte: lateral (derecha)
  assert.equal(pieces[0].kind, 'head');
  const ahead = windAhead(route, samples, 12, 5);
  assert.equal(ahead.dominant, 'cross');
  assert.match(ahead.now.labelEs, /derecha/);
});
