import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TraccarLive } from '../liveTraccar.mjs';
import { ActiveRoutes, buildLookups, filterForUser, historyRecord, mapRunner } from '../liveRunners.mjs';
import { RunnerHistory } from '../runnerHistory.mjs';

const db = {
  GpsDevice: [{ id: 'dev-a', device_imei: '111', runner_id: 'r1', team_id: 't1', color: '#ff0000' }, { id: 'dev-b', device_imei: '222', runner_id: 'r2' }],
  Runner: [{ id: 'r1', name: 'Ana', team_id: 't1' }, { id: 'r2', name: 'Bea', team_id: 't2' }],
  Team: [{ id: 't1', name: 'Rojo', allowed_user_emails: ['u@x.es'] }, { id: 't2', name: 'Azul', color: '#0000ff', allowed_user_emails: [] }],
};
const lookups = buildLookups(db, 1);

test('mapeo igual que getTraccarData, con rumbo y velocidad en km/h', () => {
  const r = mapRunner({ id: 1, uniqueId: '111', name: 'iPhone', status: 'online' },
    { deviceId: 1, latitude: 40, longitude: -5, speed: 10, course: 270, altitude: 800, fixTime: '2026-12-06T10:00:00.000Z', attributes: { power: 250, heartRate: 150, cadence: 90 } },
    lookups, Date.parse('2026-12-06T10:00:03.000Z'));
  assert.equal(r.id, 'dev-a'); assert.equal(r.user_name, 'Ana'); assert.equal(r.team_name, 'Rojo'); assert.equal(r.color, '#ff0000');
  assert.equal(Math.round(r.speed * 100) / 100, 18.52); assert.equal(r.bearing, 270);
  assert.equal(r.power_watts, 250); assert.equal(r.heart_rate_bpm, 150); assert.equal(r.cadence_rpm, 90);
  assert.equal(r.is_online, true); assert.equal(r.position_age_seconds, 3);
  assert.equal(mapRunner({ id: 9, uniqueId: '999' }, { deviceId: 9 }, lookups), null);
});

test('filtro por equipos: admin ve todo, usuario solo sus equipos', () => {
  const runners = [{ id: 'a', team_id: 't1' }, { id: 'b', team_id: 't2' }];
  assert.equal(filterForUser(runners, { role: 'admin' }, db.Team).length, 2);
  assert.deepEqual(filterForUser(runners, { role: 'user', email: 'u@x.es' }, db.Team).map((r) => r.id), ['a']);
  assert.equal(filterForUser(runners, { role: 'user', email: 'otro@x.es' }, db.Team).length, 0);
});

test('las posiciones con fixTime más antiguo no pisan el vivo, pero van al histórico', () => {
  const live = new TraccarLive({ url: 'http://t', user: 'u', password: 'p' });
  const seen = { positions: [], history: [] };
  live.on('positions', (ids) => seen.positions.push(...ids));
  live.on('history', (list) => seen.history.push(...list));
  live.applyPositions([{ id: 2, deviceId: 1, fixTime: '2026-12-06T10:00:10Z', latitude: 2 }]);
  live.applyPositions([{ id: 1, deviceId: 1, fixTime: '2026-12-06T10:00:02Z', latitude: 1 }]);
  assert.equal(live.positions.get(1).latitude, 2);
  assert.deepEqual(seen.positions, [1]);
  assert.equal(seen.history.length, 2);
});

test('sesión reutilizada: un solo login para varias peticiones y renovación al caducar', async () => {
  let logins = 0; let expired = false;
  const fetchImpl = async (url) => {
    if (url.endsWith('/api/session')) { logins += 1; return new Response('{}', { status: 200, headers: { 'set-cookie': `JSESSIONID=s${logins}; Path=/; HttpOnly` } }); }
    if (expired) { expired = false; return new Response('', { status: 401 }); }
    return new Response('[]', { status: 200 });
  };
  const live = new TraccarLive({ url: 'http://t/api', user: 'u', password: 'p', fetchImpl });
  await live.requestJson('/api/devices'); await live.requestJson('/api/positions');
  assert.equal(logins, 1); assert.equal(live.cookie, 'JSESSIONID=s1');
  expired = true; await live.requestJson('/api/devices');
  assert.equal(logins, 2); assert.equal(live.cookie, 'JSESSIONID=s2');
});

test('rutas activas caducan', () => {
  const routes = new ActiveRoutes({ ttlMs: 1000 });
  routes.touch('x', 0);
  assert.deepEqual(routes.list([], 500), ['x']);
  assert.deepEqual(routes.list(['y'], 5000), ['y']);
});

test('histórico en lotes, sin duplicados y legible', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't4r-'));
  const file = path.join(dir, 'h.jsonl');
  const legacy = [{ route_id: 'R', runner_id: 'dev-a', recorded_at: new Date().toISOString(), latitude: 0 }];
  const history = new RunnerHistory({ file, legacyRecords: () => legacy });
  await history.init();
  const runner = { id: 'dev-a', latitude: 1, longitude: 2, last_update: legacy[0].recorded_at };
  assert.equal(history.add(historyRecord(runner, 'R')), false, 'ya estaba en db.json');
  const fresh = { ...runner, last_update: new Date(Date.now() + 2000).toISOString() };
  assert.equal(history.add(historyRecord(fresh, 'R')), true);
  assert.equal(history.add(historyRecord(fresh, 'R')), false);
  await history.flush();
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1);
  const all = await history.readAll();
  assert.equal(all.length, 2);
  const reloaded = new RunnerHistory({ file, legacyRecords: () => [] });
  await reloaded.init();
  assert.equal(reloaded.add(historyRecord(fresh, 'R')), false, 'tras reiniciar sigue detectando duplicados');
});
