// Sesión única por usuario contra el servidor real: aviso al entrar si hay
// otra sesión, desconectar la otra (force), token antiguo rechazado y logout.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function hash(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex')}`;
}

test('una sola sesión por usuario', { timeout: 30000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 't4r-sessions-'));
  fs.mkdirSync(path.join(root, 'server')); fs.mkdirSync(path.join(root, 'data'));
  for (const f of fs.readdirSync(serverDir)) if (f.endsWith('.mjs') && fs.statSync(path.join(serverDir, f)).isFile()) fs.copyFileSync(path.join(serverDir, f), path.join(root, 'server', f));
  fs.writeFileSync(path.join(root, 'data', 'db.json'), JSON.stringify({
    AppConfig: [], GpsDevice: [], GpxTrack: [], LiveLocation: [], Poi: [], PoiType: [], Runner: [], RunnerLocation: [], Team: [],
    User: [{ id: 'u1', email: 'ana@x.es', role: 'user', password_hash: hash('secreto-largo-1') }],
  }));
  const port = 43000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
    env: { ...process.env, PORT: String(port), SESSION_SECRET: 'test-secret', NODE_ENV: 'test', TRACCAR_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) { if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) break; await sleep(100); }

  const post = (p, body, token) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body || {}) })
    .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const me = (token) => fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } }).then(async (r) => ({ status: r.status, body: await r.json() }));

  // 1) Primer inicio de sesión.
  const first = await post('/api/auth/login', { email: 'ana@x.es', password: 'secreto-largo-1', device: 'iPad' });
  assert.equal(first.status, 200);
  assert.equal(first.body.user.session_id, undefined, 'los datos de sesión no salen al cliente');
  assert.equal((await me(first.body.token)).status, 200);

  // 2) Segundo dispositivo: aviso de sesión abierta, sin entrar.
  const second = await post('/api/auth/login', { email: 'ana@x.es', password: 'secreto-largo-1', device: 'iPhone' });
  assert.equal(second.status, 409);
  assert.equal(second.body.code, 'session_active');
  assert.equal(second.body.session.device, 'iPad');
  assert.equal((await me(first.body.token)).status, 200, '«No entrar» deja la otra sesión como estaba');

  // Contraseña mala: nunca revela si hay sesión abierta.
  assert.equal((await post('/api/auth/login', { email: 'ana@x.es', password: 'mal' })).status, 401);

  // 3) Desconectar al otro y entrar.
  const forced = await post('/api/auth/login', { email: 'ana@x.es', password: 'secreto-largo-1', device: 'iPhone', force: true });
  assert.equal(forced.status, 200);
  const old = await me(first.body.token);
  assert.equal(old.status, 401);
  assert.equal(old.body.code, 'session_replaced');
  assert.equal((await me(forced.body.token)).status, 200);

  // 4) Cerrar sesión: se puede volver a entrar sin aviso y el token ya no vale.
  assert.equal((await post('/api/auth/logout', {}, forced.body.token)).status, 200);
  assert.equal((await me(forced.body.token)).status, 401);
  assert.equal((await post('/api/auth/login', { email: 'ana@x.es', password: 'secreto-largo-1' })).status, 200);
});
