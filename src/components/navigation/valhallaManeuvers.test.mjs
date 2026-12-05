import test from 'node:test';
import assert from 'node:assert/strict';
import { buildValhallaManeuvers, decodePolyline6, valhallaTurnType } from './valhallaManeuvers.mjs';

function encodePolyline6(points) {
  let out = '', prevLat = 0, prevLng = 0;
  const enc = (value) => {
    let v = value < 0 ? ~(value << 1) : value << 1, s = '';
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    return s + String.fromCharCode(v + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e6), lng = Math.round(p.lng * 1e6);
    out += enc(lat - prevLat) + enc(lng - prevLng);
    prevLat = lat; prevLng = lng;
  }
  return out;
}

// Ruta recta hacia el norte de 1 km con puntos cada ~100 m.
const waypoints = Array.from({ length: 11 }, (_, i) => ({ lat: 41.6 + i * 0.0009, lng: -4.7, distance: i * 0.1 }));

test('polyline6 se decodifica sin perder precisión', () => {
  const pts = [{ lat: 41.652251, lng: -4.724532 }, { lat: 41.6531, lng: -4.72 }];
  const decoded = decodePolyline6(encodePolyline6(pts));
  assert.equal(decoded.length, 2);
  assert.ok(Math.abs(decoded[1].lat - 41.6531) < 1e-6 && Math.abs(decoded[1].lng + 4.72) < 1e-6);
});

test('los tipos de Valhalla se traducen sin confundir rotondas con ferris ni giros', () => {
  assert.deepEqual(valhallaTurnType({ type: 26, roundabout_exit_count: 3 }), { type: 'roundabout', direction: null, exit: 3 });
  assert.equal(valhallaTurnType({ type: 27 }), null); // salida de rotonda: ya anunciada al entrar
  assert.equal(valhallaTurnType({ type: 28 }), null); // ferry, no rotonda
  assert.deepEqual(valhallaTurnType({ type: 10 }), { type: 'normal', direction: 'right' });
  assert.deepEqual(valhallaTurnType({ type: 15 }), { type: 'normal', direction: 'left' });
  assert.equal(valhallaTurnType({ type: 8 }), null); // "continúa" no se anuncia
});

test('cada maniobra se coloca en su punto real del GPX', () => {
  const shape = waypoints.map((w) => ({ lat: w.lat, lng: w.lng }));
  const response = { trip: { legs: [{ shape: encodePolyline6(shape), maneuvers: [
    { type: 1, begin_shape_index: 0, length: 0.3 },
    { type: 26, roundabout_exit_count: 2, begin_shape_index: 3, length: 0.05 },
    { type: 27, begin_shape_index: 3, length: 0.35 },
    { type: 15, begin_shape_index: 7, length: 0.3 },
    { type: 4, begin_shape_index: 10, length: 0 },
  ] }] } };
  const result = buildValhallaManeuvers(response, waypoints);
  assert.equal(result.length, 2);
  assert.equal(result[0].turnType.type, 'roundabout');
  assert.equal(result[0].turnType.exit, 2);
  assert.ok(Math.abs(result[0].distance - 300) < 5, `rotonda a ${result[0].distance} m`);
  assert.equal(result[1].turnType.direction, 'left');
  assert.ok(Math.abs(result[1].distance - 700) < 5, `giro a ${result[1].distance} m`);
});

test('en un ida y vuelta no se engancha al paso equivocado', () => {
  // Ida 0→500 m y vuelta por el mismo sitio 500→1000 m.
  const out = Array.from({ length: 6 }, (_, i) => ({ lat: 41.6 + i * 0.0009, lng: -4.7, distance: i * 0.1 }));
  const back = Array.from({ length: 5 }, (_, i) => ({ lat: 41.6 + (4 - i) * 0.0009, lng: -4.7, distance: 0.6 + i * 0.1 }));
  const track = [...out, ...back];
  const shape = track.map((w) => ({ lat: w.lat, lng: w.lng }));
  const response = { trip: { legs: [{ shape: encodePolyline6(shape), maneuvers: [
    { type: 1, begin_shape_index: 0, length: 0.8 },
    { type: 10, begin_shape_index: 8, length: 0.2 }, // en la vuelta, a 800 m
  ] }] } };
  const [turn] = buildValhallaManeuvers(response, track);
  assert.ok(Math.abs(turn.distance - 800) < 5, `giro a ${turn.distance} m (debería ser 800, no 200)`);
});

test('los tramos en contrasentido quedan marcados', () => {
  const shape = waypoints.map((w) => ({ lat: w.lat, lng: w.lng }));
  const response = { trip: { legs: [{ relaxed: true, shape: encodePolyline6(shape), maneuvers: [
    { type: 1, begin_shape_index: 0, length: 0.3 },
    { type: 26, roundabout_exit_count: 1, begin_shape_index: 3, length: 0.7 },
  ] }] } };
  const [roundabout] = buildValhallaManeuvers(response, waypoints);
  assert.equal(roundabout.againstTraffic, true);
});

test('la rotonda sigue activa hasta su salida', () => {
  const shape = waypoints.map((w) => ({ lat: w.lat, lng: w.lng }));
  const response = { trip: { legs: [{ shape: encodePolyline6(shape), maneuvers: [
    { type: 1, begin_shape_index: 0, length: 0.3 },
    { type: 26, roundabout_exit_count: 3, begin_shape_index: 3, length: 0.1, bearing_before: 0 },
    { type: 27, begin_shape_index: 4, length: 0.6, bearing_after: 270 },
  ] }] } };
  const [r] = buildValhallaManeuvers(response, waypoints);
  assert.ok(Math.abs(r.roundaboutEndDistance - 400) < 5, `fin de rotonda a ${r.roundaboutEndDistance}`);
  assert.equal(r.turnType.relativeTurn, -90);
});
