import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRoundaboutExits, computeRoundaboutExits } from './roundaboutExits.mjs';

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

const shape = encodePolyline6([
  { lat: 40.9600, lng: -5.6600 }, // 0 llegada desde el sur
  { lat: 40.9610, lng: -5.6600 }, // 1 entrada en la rotonda
  { lat: 40.9612, lng: -5.6597 }, // 2
  { lat: 40.9614, lng: -5.6596 }, // 3 salida
  { lat: 40.9620, lng: -5.6580 }, // 4
]);

// Entras hacia el norte (0°) y sales hacia el noreste (60°). Rotonda de 80 m:
// el nudo intermedio está a 60 m de la entrada y 20 m antes de tu salida.
function attrs(middleBranches, exitNodeBranches = []) {
  return {
    shape,
    edges: [
      { begin_shape_index: 0, end_shape_index: 1, length: 0.11, begin_heading: 0, end_heading: 0, use: 'road' },
      { roundabout: true, begin_shape_index: 1, end_shape_index: 2, length: 0.06, begin_heading: 45, end_heading: 60,
        end_node: { intersecting_edges: middleBranches } },
      { roundabout: true, begin_shape_index: 2, end_shape_index: 3, length: 0.02, begin_heading: 60, end_heading: 80,
        end_node: { intersecting_edges: exitNodeBranches } },
      { begin_shape_index: 3, end_shape_index: 4, length: 0.15, begin_heading: 60, end_heading: 60, use: 'road' },
    ],
  };
}

test('sin calles intermedias es la 1.ª salida', () => {
  const [r] = computeRoundaboutExits(attrs([]));
  assert.equal(r.exit, 1);
});

test('una calle intermedia de verdad hace que sea la 2.ª', () => {
  const [r] = computeRoundaboutExits(attrs([{ begin_heading: 120, use: 'road', driveability: 'both' }]));
  assert.equal(r.exit, 2);
});

test('aceras, carriles bici y accesos de servicio no cuentan', () => {
  const [r] = computeRoundaboutExits(attrs([
    { begin_heading: 100, use: 'footway', driveability: 'none' },
    { begin_heading: 120, use: 'cycleway', driveability: 'none' },
    { begin_heading: 140, use: 'road', road_class: 'service_other', driveability: 'both' },
  ]));
  assert.equal(r.exit, 1);
});

test('la otra calzada de la vía por la que sales no cuenta (caso de la foto)', () => {
  // La calzada de entrada de la vía de salida llega 20 m antes con casi la misma dirección.
  const [legal] = computeRoundaboutExits(attrs([{ begin_heading: 65, use: 'road', driveability: 'backward' }]), { legal: true });
  const [contra] = computeRoundaboutExits(attrs([{ begin_heading: 65, use: 'road', driveability: 'backward' }]), { legal: false });
  assert.equal(legal.exit, 1);
  assert.equal(contra.exit, 1);
});

test('una calle que solo entra nunca es salida; una que solo sale, siempre', () => {
  const onlyIn = [{ begin_heading: 110, use: 'road', driveability: 'backward' }];
  const onlyOut = [{ begin_heading: 110, use: 'road', driveability: 'forward' }];
  assert.equal(computeRoundaboutExits(attrs(onlyIn), { legal: true })[0].exit, 1);
  assert.equal(computeRoundaboutExits(attrs(onlyIn), { legal: false })[0].exit, 1);
  assert.equal(computeRoundaboutExits(attrs(onlyOut), { legal: false })[0].exit, 2);
});

test('el sentido se decide rotonda a rotonda aunque el tramo se ajustara en contrasentido', () => {
  // Ramales de entrada y salida de una autovía (caso de la rotonda de la A-62):
  // recorriendo la rotonda a favor, el ramal de entrada no cuenta.
  const ramps = [
    { begin_heading: 110, use: 'road', driveability: 'backward' },
    { begin_heading: 160, use: 'road', driveability: 'forward' },
  ];
  const data = attrs(ramps);
  data.edges[1].traversability = 'forward';
  data.edges[2].traversability = 'forward';
  const [r] = computeRoundaboutExits(data, { legal: false });
  assert.equal(r.exit, 2);
  assert.equal(r.againstTraffic, false);
});

test('se sustituye el número de Valhalla en la maniobra de la rotonda', () => {
  const leg = { shape, maneuvers: [
    { type: 1, begin_shape_index: 0 },
    { type: 26, roundabout_exit_count: 2, begin_shape_index: 1 },
    { type: 27, begin_shape_index: 3 },
  ] };
  applyRoundaboutExits(leg, computeRoundaboutExits(attrs([])));
  assert.equal(leg.maneuvers[1].roundabout_exit_count, 1);
  assert.equal(leg.maneuvers[1].valhalla_exit_count, 2);
});
