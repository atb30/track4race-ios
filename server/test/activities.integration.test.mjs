// Actividades de extremo a extremo: Traccar simulado manda posiciones de
// Location4Race con `session` (en directo, atrasadas y recuperadas al
// arrancar) y la API runnerActivities devuelve resumen, detalle y mejores
// potencias, respetando los equipos.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeTraccar } from './fakeTraccar.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (secret, user) => {
  const payload = Buffer.from(JSON.stringify({ ...user, exp: Date.now() + 3600000 })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
};
async function waitFor(fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); }
  return null;
}

const T0 = Date.now() - 3600 * 1000;
const SESSION = Math.floor(T0 / 1000) - 30;
const pos = (i, power) => ({
  id: 1000 + i, deviceId: 7, fixTime: new Date(T0 + i * 2000).toISOString(),
  latitude: 40.9 + (i * 20) / 111195, longitude: -5.66, altitude: 800, speed: 36 / 1.852, course: 0,
  attributes: { session: SESSION, power, heartRate: 150, cadence: 90 },
});

test('histórico de actividades de extremo a extremo', { timeout: 30000 }, async (t) => {
  const { server: traccar, state } = await startFakeTraccar();
  // Lo que ya estaba en Traccar antes de arrancar (se recupera al iniciar).
  state.archive = Array.from({ length: 100 }, (_, i) => pos(i, 200));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 't4r-act-'));
  fs.mkdirSync(path.join(root, 'server')); fs.mkdirSync(path.join(root, 'data'));
  for (const f of fs.readdirSync(serverDir)) if (f.endsWith('.mjs') && fs.statSync(path.join(serverDir, f)).isFile()) fs.copyFileSync(path.join(serverDir, f), path.join(root, 'server', f));
  fs.writeFileSync(path.join(root, 'data', 'db.json'), JSON.stringify({
    AppConfig: [], GpxTrack: [], LiveLocation: [], Poi: [], PoiType: [], RunnerLocation: [],
    User: [
      { id: 'u1', email: 'admin@x.es', role: 'admin', session_id: 's1', session_started_at: new Date().toISOString() },
      { id: 'u2', email: 'otro@x.es', role: 'user', session_id: 's2', session_started_at: new Date().toISOString() },
    ],
    GpsDevice: [{ id: 'dev-a', device_imei: '111', runner_id: 'r1', team_id: 't1' }],
    Runner: [{ id: 'r1', name: 'Ana', team_id: 't1', ftp_watts: 250, weight_kg: 50 }],
    Team: [{ id: 't1', name: 'Rojo', allowed_user_emails: [] }],
  }));
  const port = 43000 + Math.floor(Math.random() * 1000);
  const secret = 'test-secret';
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
    env: { ...process.env, PORT: String(port), SESSION_SECRET: secret, NODE_ENV: 'production', TRACCAR_URL: `http://127.0.0.1:${traccar.address().port}`, TRACCAR_USER: 'u', TRACCAR_PASSWORD: 'p' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = ''; child.stderr.on('data', (d) => { stderr += d; });
  t.after(() => { child.kill(); traccar.close(); for (const s of state.sockets) s.destroy(); });
  const base = `http://127.0.0.1:${port}`;
  assert.ok(await waitFor(() => fetch(`${base}/health`).then((r) => r.ok).catch(() => false), 8000), stderr);
  await waitFor(() => state.sockets.length > 0);

  // En directo, en un solo lote de varias posiciones, y luego atrasadas y repetidas.
  state.push(Array.from({ length: 100 }, (_, i) => pos(200 + i, 200)));
  await sleep(300);
  state.push(Array.from({ length: 100 }, (_, i) => pos(100 + i, 300)));
  state.push([pos(50, 200), pos(250, 200)]);

  const call = (token, input) => fetch(`${base}/api/functions/runnerActivities`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(input),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const admin = sign(secret, { id: 'u1', email: 'admin@x.es', role: 'admin', sid: 's1' });

  const list = await waitFor(async () => {
    const r = await call(admin, { action: 'list', runner_id: 'r1' });
    return r.body.activities?.[0]?.samples === 300 ? r : null;
  });
  assert.ok(list, 'la actividad junta directo, atrasadas y recuperadas sin duplicar');
  const activity = list.body.activities[0];
  assert.equal(activity.id, `111-${SESSION}`);
  assert.equal(activity.runner_name, 'Ana');
  assert.ok(Math.abs(activity.distance_km - 5.98) < 0.05, `distancia ${activity.distance_km}`);
  assert.equal(activity.avg_heart_rate_bpm, 150);
  assert.ok(activity.normalized_power_w > activity.avg_power_w - 1);
  assert.ok(activity.intensity_factor > 0.8 && activity.tss > 0);
  assert.equal(list.body.totals.activities, 1);

  const detail = await call(admin, { action: 'get', id: activity.id });
  assert.equal(detail.status, 200);
  assert.ok(detail.body.track.length > 10 && detail.body.series.length > 10);

  const bests = await call(admin, { action: 'bests', runner_id: 'r1', durations: [60, 180, 480] });
  assert.deepEqual(bests.body.bests.map((b) => b.watts), [300, 300, 242]);
  assert.equal(bests.body.bests[0].w_per_kg, 6);
  assert.ok(bests.body.curve.length > 5);

  // Un usuario de otro equipo no ve nada.
  const other = sign(secret, { id: 'u2', email: 'otro@x.es', role: 'user', sid: 's2' });
  assert.equal((await call(other, { action: 'list', runner_id: 'r1' })).status, 403);
  assert.equal((await call(other, { action: 'list' })).body.activities.length, 0);
});
