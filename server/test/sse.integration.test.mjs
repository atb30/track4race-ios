// Prueba de extremo a extremo: servidor real contra un Traccar simulado (REST
// + WebSocket). Comprueba snapshot, cambios en vivo, filtro de posiciones
// atrasadas, cabeceras SSE, respaldo getTraccarData, histórico y reconexión.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeTraccar } from './fakeTraccar.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sign(secret, user) {
  const payload = Buffer.from(JSON.stringify({ ...user, exp: Date.now() + 3600000 })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

function sseReader(response) {
  const events = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  (async () => {
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ done: true }));
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, index); buffer = buffer.slice(index + 2);
        const event = /^event: (.*)$/m.exec(chunk)?.[1];
        const data = /^data: (.*)$/m.exec(chunk)?.[1];
        if (event) events.push({ event, data: data ? JSON.parse(data) : null, at: Date.now() });
      }
    }
  })();
  return { events, cancel: () => reader.cancel().catch(() => {}) };
}

async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(50); }
  return null;
}

test('vivo por SSE de extremo a extremo', { timeout: 30000 }, async (t) => {
  const { server: traccar, state } = await startFakeTraccar();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 't4r-root-'));
  fs.mkdirSync(path.join(root, 'server')); fs.mkdirSync(path.join(root, 'data'));
  for (const f of fs.readdirSync(serverDir)) if (f.endsWith('.mjs') && fs.statSync(path.join(serverDir, f)).isFile()) fs.copyFileSync(path.join(serverDir, f), path.join(root, 'server', f));
  fs.writeFileSync(path.join(root, 'data', 'db.json'), JSON.stringify({
    AppConfig: [], GpxTrack: [], LiveLocation: [], Poi: [], PoiType: [], RunnerLocation: [],
    // Sesión única por usuario: el token lleva el sid de la sesión abierta.
    User: [
      { id: 'u1', email: 'admin@x.es', role: 'admin', session_id: 's1', session_started_at: new Date().toISOString() },
      { id: 'u2', email: 'nadie@x.es', role: 'user', session_id: 's2', session_started_at: new Date().toISOString() },
    ],
    GpsDevice: [{ id: 'dev-a', device_imei: '111', runner_id: 'r1', team_id: 't1' }],
    Runner: [{ id: 'r1', name: 'Ana', team_id: 't1' }],
    Team: [{ id: 't1', name: 'Rojo', allowed_user_emails: ['ok@x.es'] }],
  }));
  const port = 42000 + Math.floor(Math.random() * 1000);
  const secret = 'test-secret';
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
    env: { ...process.env, PORT: String(port), SESSION_SECRET: secret, NODE_ENV: 'production', TRACCAR_URL: `http://127.0.0.1:${traccar.address().port}`, TRACCAR_USER: 'u', TRACCAR_PASSWORD: 'p' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill(); traccar.close(); for (const s of state.sockets) s.destroy(); });
  const base = `http://127.0.0.1:${port}`;
  assert.ok(await waitFor(() => fetch(`${base}/health`).then((r) => r.ok).catch(() => false) && true, 8000));
  await waitFor(() => state.sockets.length > 0, 5000);
  assert.equal(state.sockets.length, 1, 'el servidor abre el WebSocket de Traccar con la cookie');

  const admin = sign(secret, { id: 'u1', email: 'admin@x.es', role: 'admin', sid: 's1' });
  const response = await fetch(`${base}/api/live/runners?access_token=${encodeURIComponent(admin)}&route_id=ROUTE1`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  const stream = sseReader(response);
  const snapshot = await waitFor(() => stream.events.find((e) => e.event === 'snapshot'));
  assert.ok(snapshot, 'llega el estado completo al conectar');
  assert.equal(snapshot.data.runners[0].id, 'dev-a');
  assert.equal(snapshot.data.runners[0].bearing, 90);

  const sentAt = Date.now();
  state.push([{ id: 2, deviceId: 7, latitude: 40.97, longitude: -5.65, speed: 12, course: 95, fixTime: new Date().toISOString(), attributes: { heartRate: 160 } }]);
  const update = await waitFor(() => stream.events.find((e) => e.event === 'update' && e.data.runners[0].latitude === 40.97));
  assert.ok(update, 'el cambio llega por SSE');
  assert.ok(update.at - sentAt < 500, `retraso ${update.at - sentAt} ms`);
  assert.equal(update.data.runners[0].heart_rate_bpm, 160);

  state.push([{ id: 3, deviceId: 7, latitude: 1, longitude: 1, fixTime: new Date(Date.now() - 60000).toISOString() }]);
  await sleep(400);
  assert.ok(!stream.events.some((e) => e.event === 'update' && e.data.runners[0].latitude === 1), 'la posición atrasada no se manda al vivo');

  const loginsBefore = state.logins;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${base}/api/functions/getTraccarData`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: '{}' });
    const body = await r.json();
    assert.equal(body.data.data[0].latitude, 40.97);
  }
  assert.equal(state.logins, loginsBefore, 'getTraccarData no vuelve a iniciar sesión');

  const outsider = sign(secret, { id: 'u2', email: 'nadie@x.es', role: 'user', sid: 's2' });
  const r2 = await fetch(`${base}/api/functions/getTraccarData`, { method: 'POST', headers: { Authorization: `Bearer ${outsider}`, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal((await r2.json()).data.data.length, 0, 'filtro por equipos');

  await sleep(3500);
  const historyFile = path.join(root, 'data', 'runner-locations.jsonl');
  const lines = fs.readFileSync(historyFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.route_id === 'ROUTE1' && l.latitude === 40.97));
  assert.ok(lines.some((l) => l.latitude === 1), 'la atrasada sí se guarda en el histórico');
  assert.equal(new Set(lines.map((l) => `${l.route_id}|${l.recorded_at}`)).size, lines.length, 'sin duplicados');

  for (const s of state.sockets) s.destroy();
  const reconnected = await waitFor(() => state.sockets.filter((s) => !s.destroyed).length > 0, 6000);
  assert.ok(reconnected, 'reconecta tras caerse el socket');
  await sleep(300);
  state.push([{ id: 4, deviceId: 7, latitude: 40.98, longitude: -5.64, fixTime: new Date().toISOString() }]);
  assert.ok(await waitFor(() => stream.events.find((e) => e.event === 'update' && e.data.runners[0].latitude === 40.98)), 'sigue llegando tras reconectar');
  stream.cancel();
});
