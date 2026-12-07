import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RaceStore, normalizeCode } from '../raceMode.mjs';
import { createRaceApi } from '../raceApi.mjs';

const KEY = 'test-key';
const sign = (data) => { const p = Buffer.from(JSON.stringify(data)).toString('base64url'); return `${p}.${crypto.createHmac('sha256', KEY).update(p).digest('base64url')}`; };
const verify = (token) => {
  const [p, s] = String(token || '').split('.');
  if (!p || !s || crypto.createHmac('sha256', KEY).update(p).digest('base64url') !== s) return null;
  const data = JSON.parse(Buffer.from(p, 'base64url').toString());
  return data.exp > Date.now() ? data : null;
};

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'race-'));
  const db = {
    User: [
      { id: 'admin', email: 'admin@x.es', role: 'admin' },
      { id: 'org', email: 'org@x.es', role: 'organizer' },
      { id: 'team', email: 'team@x.es', role: 'user' },
      { id: 'other', email: 'other@x.es', role: 'user' },
    ],
    GpxTrack: [
      { id: 't1', name: 'Etapa 1', created_by: 'org@x.es', total_distance: 120, waypoints: [{ lat: 40, lng: -5 }] },
      { id: 't2', name: 'Etapa 2', created_by: 'org@x.es', total_distance: 98, waypoints: [] },
      { id: 'mine', name: 'Ruta del equipo', created_by: 'team@x.es' },
    ],
    Poi: [{ id: 'p1', gpx_track_id: 't1', name: 'Meta volante' }, { id: 'p2', gpx_track_id: 'mine', name: 'Privado' }],
    PoiType: [{ id: 'pt', name: 'Meta' }],
  };
  const store = new RaceStore({ file: path.join(dir, 'races.json'), audioDir: path.join(dir, 'audio') });
  const tokens = Object.fromEntries(db.User.map((u) => [u.id, sign({ ...u, exp: Date.now() + 3600e3 })]));
  const json = (res, status, b) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  const body = (req) => new Promise((resolve) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => resolve(raw ? JSON.parse(raw) : {})); });
  const api = createRaceApi({
    store, readDb: () => db, writeDb: () => {}, json, body,
    userFromToken: (token) => { const d = verify(token); return d && d.id ? d : null; },
    signToken: sign, verifyToken: verify, hashPassword: (p) => `hashed:${p}`, publicUser: ({ password_hash, ...u }) => u,
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!(await api.handle(req, res, url))) json(res, 404, {});
  });
  return new Promise((resolve) => server.listen(0, () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (route, data = {}, token = null) => {
      const r = await fetch(`${base}/api/race/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(data) });
      return { status: r.status, body: await r.json() };
    };
    resolve({ db, store, tokens, call, base, close: () => server.close(), dir });
  }));
}

test('códigos: normalización', () => {
  assert.equal(normalizeCode(' sala-27 '), 'SALA-27');
  assert.equal(normalizeCode('sa la__27'), 'SALA27');
});

test('carrera completa: crear, etapas, invitado, cuenta, mensajes y voz', async () => {
  const t = await setup();
  try {
    // Crean carreras el admin y los organizadores (el organizador queda como el único organizador de la suya)
    assert.equal((await t.call('admin', { action: 'create', race: { name: 'Vuelta' } }, t.tokens.team)).status, 403);
    const own = await t.call('admin', { action: 'create', race: { name: 'Mi carrera', organizer_emails: 'otro@x.es' } }, t.tokens.org);
    assert.equal(own.status, 200);
    assert.deepEqual(own.body.race.organizer_emails, ['org@x.es']);
    const listOrg = await t.call('admin', { action: 'list' }, t.tokens.org);
    assert.equal(listOrg.body.races.length, 1);
    const created = await t.call('admin', { action: 'create', race: { name: 'Vuelta Prueba', starts_on: '2099-04-12', ends_on: '2099-04-14', organizer_emails: 'org@x.es' } }, t.tokens.admin);
    assert.equal(created.status, 200);
    const race = created.body.race;
    assert.match(race.code, /^VUEL-\d{2}$/);

    // El organizador solo puede añadir sus rutas (no la del equipo)
    const upd = await t.call('admin', { action: 'update', race_id: race.id, patch: { stage_ids: ['t1', 't2', 'mine'], current_stage_id: 't1' } }, t.tokens.org);
    assert.equal(upd.status, 200);
    assert.deepEqual(upd.body.race.stage_ids, ['t1', 't2']);
    assert.equal(t.db.GpxTrack[0].race_id, race.id);
    assert.ok(t.db.GpxTrack[0].allowed_user_emails.includes('org@x.es'));

    // Otro usuario no puede gestionarla
    assert.equal((await t.call('admin', { action: 'participants', race_id: race.id }, t.tokens.other)).status, 403);

    // Invitado con código
    assert.equal((await t.call('lookup', { code: 'nope-00' })).status, 404);
    const look = await t.call('lookup', { code: race.code.toLowerCase() });
    assert.equal(look.body.race.stages.length, 2);
    const joined = await t.call('join', { code: race.code, team_name: 'Club Ejemplo' });
    assert.equal(joined.status, 200);
    const guest = joined.body.token;

    // El token de invitado no sirve como usuario, y el de usuario sin unirse no ve la carrera
    assert.equal((await t.call('mine', {}, guest)).status, 403);
    assert.equal((await t.call('state', { race_id: race.id }, t.tokens.other)).status, 403);

    // Etapa: solo las de la carrera, con sus POIs
    const stage = await t.call('stage', { race_id: race.id, stage_id: 't1' }, guest);
    assert.equal(stage.status, 200);
    assert.deepEqual(stage.body.pois.map((p) => p.id), ['p1']);
    assert.equal((await t.call('stage', { race_id: race.id, stage_id: 'mine' }, guest)).status, 404);

    // Equipo con cuenta se une con el código
    const prev = await t.call('join-account', { code: race.code, preview: true }, t.tokens.team);
    assert.equal(prev.body.joined, false);
    assert.equal((await t.call('join-account', { code: race.code }, t.tokens.team)).status, 200);
    assert.ok(t.db.GpxTrack[1].allowed_user_emails.includes('team@x.es'));
    const mine = await t.call('mine', {}, t.tokens.team);
    assert.equal(mine.body.races[0].role, 'member');

    // Mensaje de texto urgente y de voz
    const sent = await t.call('admin', { action: 'send', race_id: race.id, message: { kind: 'urg', text: 'Paso a nivel cerrado km 64', km: 64 } }, t.tokens.org);
    assert.equal(sent.status, 200);
    assert.equal(sent.body.message.sticky, true);
    const voice = await t.call('admin', { action: 'send', race_id: race.id, message: { kind: 'info', audio_base64: Buffer.from('fake-audio').toString('base64'), audio_mime: 'audio/mp4', audio_duration: 4.2, transcript: 'Viento fuerte' } }, t.tokens.org);
    assert.equal(voice.status, 200);
    assert.equal(voice.body.message.audio.duration, 4.2);

    const state = await t.call('state', { race_id: race.id }, guest);
    assert.equal(state.body.messages.length, 2);
    assert.equal(state.body.role, 'guest');
    assert.equal(state.body.messages[0].acked_by_me, false);

    // Audio con el token del invitado (y con Range, como Safari)
    const audioUrl = `${t.base}/api/race/audio/${voice.body.message.id}?race_id=${race.id}&access_token=${encodeURIComponent(guest)}`;
    const a = await fetch(audioUrl, { headers: { Range: 'bytes=0-3' } });
    assert.equal(a.status, 206);
    assert.equal(await a.text(), 'fake');

    // Confirmar
    await t.call('mark', { race_id: race.id, message_id: sent.body.message.id, type: 'ack' }, guest);
    const after = await t.call('state', { race_id: race.id }, guest);
    assert.equal(after.body.messages[0].acked_by_me, true);
    const list = await t.call('admin', { action: 'messages', race_id: race.id }, t.tokens.org);
    assert.equal(list.body.messages.find((m) => m.id === sent.body.message.id).acked_count, 1);
    assert.equal(list.body.audience, 2);

    // Solo cambios desde `since`; retirar
    const since = after.body.server_time;
    await new Promise((r) => setTimeout(r, 5));
    await t.call('admin', { action: 'retract-message', race_id: race.id, message_id: voice.body.message.id }, t.tokens.org);
    const delta = await t.call('state', { race_id: race.id, since }, guest);
    assert.equal(delta.body.messages.length, 1);
    assert.equal(delta.body.messages[0].retracted, true);

    // Quitar acceso al invitado
    const parts = await t.call('admin', { action: 'participants', race_id: race.id }, t.tokens.org);
    assert.equal(parts.body.guests[0].online, true);
    await t.call('admin', { action: 'revoke-guest', race_id: race.id, guest_id: parts.body.guests[0].id }, t.tokens.org);
    assert.equal((await t.call('state', { race_id: race.id }, guest)).status, 401);

    // Crear usuario organizador
    const orgUser = await t.call('admin', { action: 'create-organizer', email: 'nuevo@x.es', password: 'contraseña-larga' }, t.tokens.admin);
    assert.equal(orgUser.body.user.role, 'organizer');
    assert.equal(orgUser.body.user.password_hash, undefined);
  } finally { t.close(); }
});

test('una carrera terminada no deja entrar', async () => {
  const t = await setup();
  try {
    const race = t.store.createRace({ name: 'Antigua', starts_on: '2020-01-01', ends_on: '2020-01-02' });
    assert.equal((await t.call('lookup', { code: race.code })).status, 410);
    assert.equal((await t.call('join', { code: race.code, team_name: 'X equipo' })).status, 410);
  } finally { t.close(); }
});
