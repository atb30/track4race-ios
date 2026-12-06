import test from 'node:test';
import assert from 'node:assert/strict';
import { costingFor, decodePolyline6, handleRoutePlannerFunction, interpolateElevations, sampleIndices, straightLine } from './routePlanner.mjs';

// Codificador de referencia (precisión 6) para construir respuestas falsas de Valhalla.
function encode6(coords) {
  let out = '', lastLat = 0, lastLon = 0;
  const enc = (value) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    let s = '';
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lon, lat] of coords) {
    const la = Math.round(lat * 1e6), lo = Math.round(lon * 1e6);
    out += enc(la - lastLat) + enc(lo - lastLon);
    lastLat = la; lastLon = lo;
  }
  return out;
}

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('decodifica la polilínea de Valhalla (precisión 6)', () => {
  const coords = [[-4.72, 41.65], [-4.7211, 41.6512], [-4.7305, 41.66]];
  const decoded = decodePolyline6(encode6(coords));
  assert.equal(decoded.length, 3);
  decoded.forEach((c, i) => { assert.ok(Math.abs(c[0] - coords[i][0]) < 1e-6); assert.ok(Math.abs(c[1] - coords[i][1]) < 1e-6); });
});

test('costing: bici de carretera por defecto, opciones de sentido único y vías principales', () => {
  const bike = costingFor('bike', {});
  assert.equal(bike.costing, 'bicycle');
  assert.equal(bike.costing_options.bicycle.bicycle_type, 'Road');
  assert.equal(bike.costing_options.bicycle.ignore_oneways, undefined);
  const against = costingFor('bike', { ignoreOneways: true, avoidMainRoads: true, bikeType: 'mtb' });
  assert.equal(against.costing_options.bicycle.ignore_oneways, true);
  assert.equal(against.costing_options.bicycle.bicycle_type, 'Mountain');
  assert.ok(against.costing_options.bicycle.use_roads < 0.5);
  assert.equal(costingFor('road', { avoidMainRoads: true }).costing_options.auto.use_highways, 0);
  assert.equal(costingFor('foot').costing, 'pedestrian');
});

test('línea recta densificada y muestreo de altitudes', () => {
  const line = straightLine([{ lat: 41.65, lon: -4.72 }, { lat: 41.651, lon: -4.72 }]);
  assert.ok(line.length >= 6); // ~111 m en tramos de 20 m
  const dist = [0, 10, 20, 30, 40, 50, 60];
  const idx = sampleIndices(dist, 400, 25);
  assert.deepEqual(idx, [0, 3, 6]);
  const ele = interpolateElevations(dist, idx, [100, 130, 130]);
  assert.equal(ele[0], 100); assert.equal(ele[1], 110); assert.equal(ele[3], 130); assert.equal(ele[6], 130);
});

test('planRoute con Valhalla: une los tramos, añade altitudes de Open-Meteo si Valhalla no tiene', async () => {
  const shape = [[-4.72, 41.65], [-4.721, 41.651], [-4.722, 41.652]];
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/route')) return reply(200, { trip: { legs: [{ shape: encode6(shape) }], summary: { length: 0.3 } } });
    if (url.endsWith('/height')) return reply(200, { height: init && JSON.parse(init.body).shape.map(() => 0) });
    if (url.startsWith('https://api.open-meteo.com/v1/elevation')) {
      const n = new URL(url).searchParams.get('latitude').split(',').length;
      return reply(200, { elevation: Array.from({ length: n }, (_, i) => 700 + i) });
    }
    throw new Error(`inesperado ${url}`);
  };
  const result = await handleRoutePlannerFunction({ name: 'planRoute', input: { points: [{ lat: 41.65, lng: -4.72 }, { lat: 41.652, lng: -4.722 }], mode: 'bike', options: { ignoreOneways: true } }, valhallaUrl: 'http://v:8002', fetchImpl });
  assert.equal(result.status, 200);
  assert.equal(result.body.coords.length, 3);
  assert.ok(result.body.coords.every((c) => Number.isFinite(c[2])));
  const routeCall = calls.find((c) => c.url.endsWith('/route'));
  assert.equal(routeCall.body.costing, 'bicycle');
  assert.equal(routeCall.body.costing_options.bicycle.ignore_oneways, true);
  assert.equal(routeCall.body.locations[0].type, 'break');
});

test('planRoute sin ruta posible → 422 no_route', async () => {
  const fetchImpl = async () => reply(400, { error_code: 442, error: 'No path could be found for input' });
  const result = await handleRoutePlannerFunction({ name: 'planRoute', input: { points: [{ lat: 41, lon: -4 }, { lat: 41.1, lon: -4 }], mode: 'road', elevation: false }, valhallaUrl: 'http://v', fetchImpl });
  assert.equal(result.status, 422);
  assert.equal(result.body.error, 'no_route');
});

test('línea recta no llama a Valhalla /route', async () => {
  const fetchImpl = async (url) => { if (url.includes('/route')) throw new Error('no debía llamar'); return reply(500, {}); };
  const result = await handleRoutePlannerFunction({ name: 'planRoute', input: { points: [{ lat: 41, lon: -4 }, { lat: 41.001, lon: -4 }], mode: 'straight' }, valhallaUrl: 'http://v', fetchImpl });
  assert.equal(result.status, 200);
  assert.equal(result.body.engine, 'straight');
  assert.ok(result.body.coords.length > 2);
});

test('otras funciones no se gestionan aquí', async () => {
  assert.deepEqual(await handleRoutePlannerFunction({ name: 'getWeatherData', input: {} }), { handled: false });
});

test('ruta directa (shortest) y rumbos en las paradas', async () => {
  assert.equal(costingFor('bike', { direct: true }).costing_options.bicycle.shortest, true);
  assert.equal(costingFor('foot', { direct: true }).costing_options.pedestrian.shortest, true);
  assert.equal(costingFor('bike', {}).costing_options.bicycle.shortest, undefined);
  const shape = [[-4.72, 41.65], [-4.7205, 41.6505]];
  const bodies = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    // Con rumbos no hay ruta (sentido único): debe repetir sin rumbos.
    if (body.locations[0].heading !== undefined) return reply(400, { error_code: 442 });
    return reply(200, { trip: { legs: [{ shape: encode6(shape) }] } });
  };
  const result = await handleRoutePlannerFunction({ name: 'planRoute', input: { points: [{ lat: 41.65, lng: -4.72, heading: 370 }, { lat: 41.6505, lng: -4.7205 }], mode: 'bike', options: { ignoreOneways: true }, elevation: false }, valhallaUrl: 'http://v', fetchImpl });
  assert.equal(result.status, 200);
  assert.equal(bodies[0].locations[0].heading, 10);
  assert.equal(bodies[1].locations[0].heading, undefined);
});

test('rodeo absurdo por sentidos únicos → se repite ignorándolos', async () => {
  // Tramo de ~110 m en línea recta; la ruta legal da una vuelta de ~2 km.
  const detour = [[-4.72, 41.65], [-4.73, 41.65], [-4.73, 41.66], [-4.72, 41.651]];
  const direct = [[-4.72, 41.65], [-4.72, 41.651]];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const relaxed = body.costing_options.bicycle.ignore_oneways === true;
    return reply(200, { trip: { legs: [{ shape: encode6(relaxed ? direct : detour) }] } });
  };
  const result = await handleRoutePlannerFunction({ name: 'planRoute', input: { points: [{ lat: 41.65, lng: -4.72 }, { lat: 41.651, lng: -4.72 }], mode: 'bike', elevation: false }, valhallaUrl: 'http://v', fetchImpl });
  assert.equal(result.status, 200);
  assert.equal(result.body.relaxed, true);
  assert.equal(result.body.coords.length, 2);
});
