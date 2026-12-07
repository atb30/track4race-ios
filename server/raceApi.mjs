// Rutas HTTP del modo carrera (/api/race/...). Ver raceMode.mjs.
//
// Quién entra:
//   · /api/race/lookup y /api/race/join: sin sesión (código de la carrera).
//   · el resto: sesión de usuario o token de invitado (Authorization: Bearer,
//     o ?access_token= para el audio).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DEFAULT_QUICK_MESSAGES, accessUntil, raceSummary } from './raceMode.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });

export function createRaceApi({ store, readDb, writeDb, json, body, userFromToken, signToken, verifyToken, hashPassword, publicUser, now = () => Date.now() }) {
  const attempts = new Map();
  // Máx. 20 intentos de código por IP cada 10 min (evita probar códigos a ciegas).
  function limited(req) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const t = now();
    const recent = (attempts.get(ip) || []).filter((x) => t - x < 10 * 60 * 1000);
    recent.push(t); attempts.set(ip, recent);
    return recent.length > 20;
  }

  const tracksOf = (race, db = readDb()) => race.stage_ids.map((id) => db.GpxTrack.find((t) => t.id === id)).filter(Boolean)
    .map(({ waypoints, gpx_data, ...summary }) => summary);
  const summary = (race, db) => raceSummary(race, tracksOf(race, db));

  // Token de invitado: firmado como los de usuario, pero sin `id` de usuario,
  // así que no sirve para el resto de la API.
  const guestToken = (guest, race) => signToken({ kind: 'race_guest', gid: guest.id, rid: race.id, exp: accessUntil(race) });
  function guestFromToken(token) {
    const payload = verifyToken(token);
    if (!payload || payload.kind !== 'race_guest') return null;
    const guest = store.guest(payload.gid);
    const race = guest && store.race(guest.race_id);
    if (!guest || guest.revoked || !race || !store.isOpen(race)) return null;
    return { guest, race };
  }
  function who(req, url) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || url.searchParams.get('access_token');
    const g = guestFromToken(token);
    if (g) return { guest: g.guest, guestRace: g.race, user: null };
    const user = userFromToken(token);
    return user ? { user, guest: null } : null;
  }
  function raceFor(identity, raceId) {
    const race = store.race(raceId || identity.guestRace?.id);
    if (!race) throw fail(404, 'Carrera no encontrada');
    const actor = store.actorFor(race, identity);
    if (!actor) throw fail(403, 'No tienes acceso a esta carrera');
    store.touch(actor.key);
    return { race, actor };
  }
  function organizerRace(identity, raceId) {
    if (!identity.user) throw fail(403, 'Solo la organización');
    const race = store.race(raceId);
    if (!race) throw fail(404, 'Carrera no encontrada');
    if (!store.isOrganizer(race, identity.user)) throw fail(403, 'Solo la organización de esta carrera');
    store.touch(`u:${String(identity.user.email).toLowerCase()}`);
    return race;
  }

  // Las etapas de una carrera las ven sus organizadores y los equipos con cuenta unidos.
  function syncTrackAccess(race, db) {
    const emails = [...race.organizer_emails, ...race.member_emails];
    let changed = false;
    for (const track of db.GpxTrack) {
      const inRace = race.stage_ids.includes(track.id);
      if (inRace) {
        if (track.race_id !== race.id) { track.race_id = race.id; changed = true; }
        const stageNumber = race.stage_ids.indexOf(track.id) + 1;
        if (track.race_stage !== stageNumber) { track.race_stage = stageNumber; changed = true; }
        if (track.race_name !== race.name) { track.race_name = race.name; changed = true; }
        const allowed = new Set((track.allowed_user_emails || []).map((e) => String(e).toLowerCase()));
        let added = false;
        for (const e of emails) if (!allowed.has(e)) { allowed.add(e); added = true; }
        if (added) { track.allowed_user_emails = [...allowed]; changed = true; }
      } else if (track.race_id === race.id) {
        delete track.race_id; delete track.race_stage; delete track.race_name; changed = true;
      }
    }
    return changed;
  }

  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/race/')) return false;
    const route = url.pathname.slice('/api/race/'.length);
    try {
      // ---------- sin sesión ----------
      if (req.method === 'POST' && route === 'lookup') {
        if (limited(req)) throw fail(429, 'Demasiados intentos. Espera unos minutos');
        const { code } = await body(req);
        const race = store.raceByCode(code);
        if (!race || race.archived) throw fail(404, 'No hay ninguna carrera con ese código');
        if (!store.isOpen(race)) throw fail(410, 'Esta carrera ya ha terminado');
        json(res, 200, { race: summary(race) }); return true;
      }
      if (req.method === 'POST' && route === 'join') {
        if (limited(req)) throw fail(429, 'Demasiados intentos. Espera unos minutos');
        const { code, team_name, device } = await body(req);
        const race = store.raceByCode(code);
        if (!race || race.archived) throw fail(404, 'No hay ninguna carrera con ese código');
        const guest = store.joinGuest(race, { team_name, device });
        json(res, 200, { token: guestToken(guest, race), guest: { id: guest.id, team_name: guest.team_name }, race: summary(race) }); return true;
      }

      const identity = who(req, url);
      if (!identity) throw fail(401, 'Autenticación requerida');

      // ---------- audio de un mensaje (GET, para <audio src>) ----------
      const audio = route.match(/^audio\/([0-9a-f-]{36})$/);
      if (req.method === 'GET' && audio) {
        const raceId = url.searchParams.get('race_id');
        const { race } = raceFor(identity, raceId);
        const m = store.message(race.id, audio[1]);
        const file = m && !m.retracted ? store.audioPath(m) : null;
        if (!file || !fs.existsSync(file)) throw fail(404, 'Audio no encontrado');
        const stat = fs.statSync(file);
        const headers = { 'Content-Type': m.audio.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400' };
        // Safari pide el audio por trozos (Range): sin esto no lo reproduce.
        const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
        if (range) {
          const start = range[1] ? Number(range[1]) : 0;
          const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
          res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
          fs.createReadStream(file, { start, end }).pipe(res);
        } else {
          res.writeHead(200, { ...headers, 'Content-Length': stat.size });
          fs.createReadStream(file).pipe(res);
        }
        return true;
      }
      if (req.method !== 'POST') throw fail(404, 'Ruta no encontrada');
      const input = await body(req);

      // ---------- equipos (invitados y cuentas) ----------
      if (route === 'me') {
        if (!identity.guest) throw fail(400, 'Solo para equipos con código');
        const { race } = raceFor(identity);
        json(res, 200, { guest: { id: identity.guest.id, team_name: identity.guest.team_name }, race: summary(race) }); return true;
      }
      if (route === 'state') {
        const { race, actor } = raceFor(identity, input.race_id);
        const messages = store.messagesFor(race, { since: input.since }).map((m) => store.publicMessage(m, actor.key));
        json(res, 200, { race: summary(race), messages, role: actor.kind, server_time: new Date(now()).toISOString() }); return true;
      }
      if (route === 'stage') {
        const { race } = raceFor(identity, input.race_id);
        const stageId = String(input.stage_id || race.current_stage_id || race.stage_ids[0] || '');
        if (!race.stage_ids.includes(stageId)) throw fail(404, 'Etapa no encontrada');
        const db = readDb();
        const track = db.GpxTrack.find((t) => t.id === stageId);
        if (!track) throw fail(404, 'Etapa no encontrada');
        const pois = db.Poi.filter((p) => p.gpx_track_id === stageId);
        json(res, 200, { track, pois, poiTypes: db.PoiType }); return true;
      }
      if (route === 'mark') {
        const { race, actor } = raceFor(identity, input.race_id);
        const ids = Array.isArray(input.message_ids) ? input.message_ids.slice(0, 50) : [input.message_id];
        for (const id of ids) store.mark(race, String(id), actor.key, input.type === 'ack' ? 'ack' : 'seen');
        json(res, 200, { success: true }); return true;
      }
      if (route === 'leave') {
        if (identity.guest) { store.revokeGuest(identity.guest.race_id, identity.guest.id); json(res, 200, { success: true }); return true; }
        const race = store.race(input.race_id);
        if (!race) throw fail(404, 'Carrera no encontrada');
        store.removeMember(race, identity.user.email);
        const db = readDb();
        const email = String(identity.user.email).toLowerCase();
        if (!store.isOrganizer(race, identity.user)) {
          for (const t of db.GpxTrack) if (race.stage_ids.includes(t.id)) t.allowed_user_emails = (t.allowed_user_emails || []).filter((e) => String(e).toLowerCase() !== email);
          writeDb(db);
        }
        json(res, 200, { success: true }); return true;
      }

      // ---------- usuarios con cuenta ----------
      if (!identity.user) throw fail(403, 'Necesitas una cuenta de Track4Race');
      const user = identity.user;
      if (route === 'join-account') {
        if (limited(req)) throw fail(429, 'Demasiados intentos. Espera unos minutos');
        const race = store.raceByCode(input.code);
        if (!race || race.archived) throw fail(404, 'No hay ninguna carrera con ese código');
        if (!store.isOpen(race)) throw fail(410, 'Esta carrera ya ha terminado');
        if (input.preview) { json(res, 200, { race: summary(race), joined: store.isMember(race, user) }); return true; }
        store.addMember(race, user.email);
        const db = readDb();
        if (syncTrackAccess(race, db)) writeDb(db);
        json(res, 200, { race: summary(race, db), joined: true }); return true;
      }
      if (route === 'mine') {
        const db = readDb();
        const races = store.racesForUser(user).filter((r) => !r.archived || store.isOrganizer(r, user))
          .map((r) => ({ ...summary(r, db), role: store.isOrganizer(r, user) ? 'organizer' : 'member' }));
        json(res, 200, { races }); return true;
      }

      // ---------- organización ----------
      if (route === 'admin') {
        const action = String(input.action || '');
        const db = () => readDb();
        if (action === 'list') {
          const d = db();
          const races = store.data.races.filter((r) => store.isOrganizer(r, user))
            .map((r) => ({ ...summary(r, d), organizer_emails: r.organizer_emails, quick_messages: r.quick_messages, archived: r.archived, member_count: r.member_emails.length, stage_ids: r.stage_ids }));
          json(res, 200, { races, is_admin: user.role === 'admin' }); return true;
        }
        if (action === 'create') {
          // El administrador y los organizadores crean carreras; el organizador
          // queda como organizador de la suya (no puede poner a otros).
          if (user.role !== 'admin' && user.role !== 'organizer') throw fail(403, 'Solo el administrador o un organizador crean carreras');
          const raceInput = { ...(input.race || {}) };
          if (user.role !== 'admin') raceInput.organizer_emails = [user.email];
          const race = store.createRace(raceInput, user.email);
          json(res, 200, { race: { ...summary(race), organizer_emails: race.organizer_emails, quick_messages: race.quick_messages, stage_ids: race.stage_ids } }); return true;
        }
        if (action === 'create-organizer') {
          // Usuario y contraseña propios para el organizador (rol 'organizer').
          if (user.role !== 'admin') throw fail(403, 'Solo el administrador crea usuarios');
          const email = String(input.email || '').trim().toLowerCase();
          const password = String(input.password || '');
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fail(400, 'Email no válido');
          if (password.length < 10) throw fail(400, 'La contraseña debe tener al menos 10 caracteres');
          const d = db();
          if (d.User.some((u) => u.email === email)) throw fail(409, 'Ya existe un usuario con ese email');
          const t = new Date(now()).toISOString();
          const account = { id: crypto.randomUUID(), email, full_name: String(input.full_name || '').trim().slice(0, 80) || email, role: 'organizer', can_upload_routes: true, password_hash: hashPassword(password), created_date: t, updated_date: t, created_by: user.email };
          d.User.push(account); writeDb(d);
          json(res, 200, { user: publicUser(account) }); return true;
        }
        const race = organizerRace(identity, input.race_id);
        if (action === 'update') {
          const patch = { ...(input.patch || {}) };
          if (user.role !== 'admin') delete patch.organizer_emails; // solo el admin cambia quién organiza
          if (Array.isArray(patch.stage_ids)) {
            // Solo rutas que existen y que el organizador puede usar (suyas, o cualquiera si es admin).
            const d = db();
            patch.stage_ids = patch.stage_ids.filter((id) => {
              const t = d.GpxTrack.find((x) => x.id === id);
              if (!t) return false;
              if (user.role === 'admin' || t.race_id === race.id) return true;
              return String(t.created_by || '').toLowerCase() === String(user.email).toLowerCase();
            });
          }
          store.updateRace(race.id, patch);
          const d = db();
          if (syncTrackAccess(race, d)) writeDb(d);
          json(res, 200, { race: { ...summary(race, d), organizer_emails: race.organizer_emails, quick_messages: race.quick_messages, archived: race.archived, stage_ids: race.stage_ids } }); return true;
        }
        if (action === 'regenerate-code') {
          store.updateRace(race.id, { code: store.uniqueCode(race.name) });
          json(res, 200, { code: race.code }); return true;
        }
        if (action === 'reset-quick-messages') {
          store.updateRace(race.id, { quick_messages: DEFAULT_QUICK_MESSAGES });
          json(res, 200, { quick_messages: race.quick_messages }); return true;
        }
        if (action === 'delete') {
          if (user.role !== 'admin') throw fail(403, 'Solo el administrador borra carreras');
          store.updateRace(race.id, { stage_ids: [] });
          const d = db(); if (syncTrackAccess(race, d)) writeDb(d);
          store.deleteRace(race.id);
          json(res, 200, { success: true }); return true;
        }
        if (action === 'participants') {
          json(res, 200, { ...store.participants(race), organizers: race.organizer_emails }); return true;
        }
        if (action === 'revoke-guest') { store.revokeGuest(race.id, String(input.guest_id)); json(res, 200, { success: true }); return true; }
        if (action === 'remove-member') {
          store.removeMember(race, input.email);
          const d = db(); const email = String(input.email || '').toLowerCase();
          if (!race.organizer_emails.includes(email)) {
            for (const t of d.GpxTrack) if (race.stage_ids.includes(t.id)) t.allowed_user_emails = (t.allowed_user_emails || []).filter((e) => String(e).toLowerCase() !== email);
            writeDb(d);
          }
          json(res, 200, { success: true }); return true;
        }
        if (action === 'send') {
          const m = store.addMessage(race, input.message || {}, user.email);
          json(res, 200, { message: store.organizerMessage(m) }); return true;
        }
        if (action === 'edit-message') { json(res, 200, { message: store.organizerMessage(store.editMessage(race, String(input.message_id), input.patch || {})) }); return true; }
        if (action === 'retract-message') { json(res, 200, { message: store.organizerMessage(store.retractMessage(race, String(input.message_id))) }); return true; }
        if (action === 'messages') {
          const messages = store.messagesFor(race).map((m) => store.organizerMessage(m)).reverse();
          const p = store.participants(race);
          json(res, 200, { messages, audience: p.guests.filter((g) => !g.revoked).length + p.members.length }); return true;
        }
        throw fail(400, 'Acción desconocida');
      }
      throw fail(404, 'Ruta no encontrada');
    } catch (error) {
      if (!res.headersSent) json(res, error.status || 500, { error: error.message || 'Error interno' });
      return true;
    }
  }

  return { handle, guestFromToken };
}
