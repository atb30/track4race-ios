import test from 'node:test';
import assert from 'node:assert/strict';
import { SensorControl, sanitizeReport } from '../sensorControl.mjs';

const DEV = 'L4R-' + 'A'.repeat(32);
const S1 = '12345678-1234-1234-1234-1234567890AB';

test('órdenes: se encolan, se entregan y se confirman', () => {
  let t = Date.parse('2026-12-06T10:00:00Z');
  const sc = new SensorControl({ now: () => t });
  const scan = sc.enqueue(DEV, 'scan');
  sc.enqueue(DEV, 'pair', [S1.toLowerCase()]);
  let pending = sc.report(DEV, { bluetooth: 'poweredOn' });
  assert.equal(pending.length, 2);
  assert.equal(pending[1].sensorIds[0], S1);
  pending = sc.report(DEV, { ack: [scan.id], scanning: true, discovered: [{ id: S1, name: 'HRM', kinds: ['heart', 'x'], rssi: -60 }] });
  assert.equal(pending.length, 1);
  const state = sc.state(DEV);
  assert.equal(state.report.discovered[0].kinds.join(), 'heart');
  assert.equal(state.report.scanning, true);
  t += 20 * 60 * 1000;
  assert.equal(sc.state(DEV).pending.length, 0, 'las órdenes caducan');
});

test('validación', () => {
  const sc = new SensorControl();
  assert.throws(() => sc.enqueue('XYZ', 'scan'));
  assert.throws(() => sc.enqueue(DEV, 'borrar-todo'));
  assert.throws(() => sc.enqueue(DEV, 'pair', []));
  const scanAgain = sc.enqueue(DEV, 'scan'); sc.enqueue(DEV, 'scan');
  assert.equal(sc.state(DEV).pending.filter((c) => c.action === 'scan').length, 1);
  assert.ok(scanAgain.id);
  const r = sanitizeReport({ telemetry: { heartRate: 999, power: 250 }, discovered: [{ id: 'mal' }] });
  assert.equal(r.telemetry.heartRate, null);
  assert.equal(r.telemetry.power, 250);
  assert.equal(r.discovered.length, 0);
});

test('tracker LilyGO: IMEI como dispositivo y MAC como sensor', () => {
  const sc = new SensorControl();
  const IMEI = '861234567890123';
  const MAC = 'c4:7f:51:12:34:56';
  sc.enqueue(IMEI, 'scan');
  const pair = sc.enqueue(IMEI, 'pair', [MAC]);
  assert.equal(pair.sensorIds[0], MAC.toUpperCase());
  const pending = sc.report(IMEI, { platform: 'lilygo', discovered: [{ id: MAC.toUpperCase(), name: 'Assioma', kinds: ['power', 'cadence'], rssi: -70 }] });
  assert.equal(pending.length, 2);
  const state = sc.state(IMEI);
  assert.equal(state.report.discovered[0].id, MAC.toUpperCase());
  assert.equal(state.report.platform, 'lilygo');
  assert.throws(() => sc.enqueue('12345', 'scan'), 'un IMEI tiene 15 cifras');
});
