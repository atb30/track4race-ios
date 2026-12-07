// Modo carrera: un organizador publica su carrera (etapas = rutas GPX con sus
// POIs) y los equipos la siguen:
//   · con su cuenta de Track4Race, uniéndose con el código (ven además a sus
//     propios corredores, como siempre), o
//   · sin cuenta, solo con el código y el nombre del equipo (acceso de
//     invitado que caduca al terminar la carrera).
// El organizador manda mensajes de texto o de voz que salen en todas las
// pantallas en directo.
//
// Este módulo guarda carreras, invitados y mensajes (data/races.json y los
// audios en data/race-audio/) y decide quién puede ver qué. Las rutas y POIs
// siguen en db.json: aquí solo se enlazan.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MESSAGE_KINDS = new Set(['info', 'warn', 'urg']);
const CODE_RE = /^[A-Z0-9]{2,8}-?[A-Z0-9]{0,8}$/;
const MAX_TEXT = 500;
const MAX_AUDIO_BYTES = 3 * 1024 * 1024; // ~3 min de voz en AAC/Opus
const AUDIO_TYPES = { 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a' };
export const ONLINE_MS = 45 * 1000;
export const DEFAULT_QUICK_MESSAGES = [
  { text: 'Carrera neutralizada', kind: 'warn' },
  { text: 'Carrera reanudada', kind: 'info' },
  { text: 'Caída. Precaución', kind: 'urg' },
  { text: 'Paso a nivel cerrado', kind: 'urg' },
  { text: 'Avituallamiento próximo', kind: 'info' },
  { text: 'Último kilómetro', kind: 'info' },
];

const clean = (value, max = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanEmail = (value) => clean(value, 200).toLowerCase();
const emailList = (value) => [...new Set((Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/)).map(cleanEmail).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))].slice(0, 20);
const isoDay = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null);
export const normalizeCode = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 17);
const fail = (status, message) => Object.assign(new Error(message), { status });

// Fin del acceso: el día de fin (o de inicio) a las 23:59 de Madrid, más un
// margen de 6 h para la vuelta a casa. Sin fechas: 3 días desde la creación.
export function accessUntil(race) {
  const day = race.ends_on || race.starts_on;
  if (day) return Date.parse(`${day}T23:59:00+01:00`) + 6 * 3600 * 1000;
  return Date.parse(race.created_at || 0) + 3 * 24 * 3600 * 1000;
}

export class RaceStore {
  constructor({ file = null, audioDir = null, now = () => Date.now() } = {}) {
    this.file = file;
    this.audioDir = audioDir;
    this.now = now;
    this.data = { races: [], guests: [], messages: [] };
    this.seen = new Map(); // participante → última petición (ms), en memoria
    this.saveTimer = null;
    if (file && fs.existsSync(file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const key of Object.keys(this.data)) if (Array.isArray(saved?.[key])) this.data[key] = saved[key];
      } catch { /* archivo dañado: se empieza de cero */ }
    }
  }

  // ---- carreras --------------------------------------------------------
  race(id) { return this.data.races.find((r) => r.id === id) || null; }
  raceByCode(code) {
    const c = normalizeCode(code);
    return c ? this.data.races.find((r) => normalizeCode(r.code) === c) || null : null;
  }
  isOpen(race) { return Boolean(race) && race.archived !== true && this.now() < accessUntil(race); }

  uniqueCode(name) {
    const letters = String(name || 'CARRERA').normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4).padEnd(4, 'X');
    for (let i = 0; i < 200; i++) {
      const code = `${letters}-${crypto.randomInt(10, 99)}`;
      if (!this.raceByCode(code)) return code;
    }
    return `${letters}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  createRace(input = {}, by = null) {
    const name = clean(input.name, 80);
    if (!name) throw fail(400, 'Ponle un nombre a la carrera');
    const code = input.code ? normalizeCode(input.code) : this.uniqueCode(name);
    if (!CODE_RE.test(code)) throw fail(400, 'El código solo puede tener letras, números y un guion');
    if (this.raceByCode(code)) throw fail(409, 'Ese código ya lo usa otra carrera');
    const race = {
      id: crypto.randomUUID(), name, code,
      organizer_name: clean(input.organizer_name, 80),
      starts_on: isoDay(input.starts_on), ends_on: isoDay(input.ends_on),
      organizer_emails: emailList(input.organizer_emails),
      member_emails: [],
      stage_ids: [], current_stage_id: null,
      quick_messages: DEFAULT_QUICK_MESSAGES,
      archived: false,
      created_at: new Date(this.now()).toISOString(), created_by: by,
    };
    this.data.races.push(race);
    this.persist(true);
    return race;
  }

  updateRace(id, patch = {}) {
    const race = this.race(id);
    if (!race) throw fail(404, 'Carrera no encontrada');
    if ('name' in patch) { const n = clean(patch.name, 80); if (!n) throw fail(400, 'Ponle un nombre a la carrera'); race.name = n; }
    if ('organizer_name' in patch) race.organizer_name = clean(patch.organizer_name, 80);
    if ('starts_on' in patch) race.starts_on = isoDay(patch.starts_on);
    if ('ends_on' in patch) race.ends_on = isoDay(patch.ends_on);
    if ('organizer_emails' in patch) race.organizer_emails = emailList(patch.organizer_emails);
    if ('archived' in patch) race.archived = patch.archived === true;
    if ('code' in patch) {
      const code = normalizeCode(patch.code);
      if (!CODE_RE.test(code)) throw fail(400, 'El código solo puede tener letras, números y un guion');
      const other = this.raceByCode(code);
      if (other && other.id !== race.id) throw fail(409, 'Ese código ya lo usa otra carrera');
      race.code = code;
    }
    if ('quick_messages' in patch && Array.isArray(patch.quick_messages)) {
      race.quick_messages = patch.quick_messages
        .map((q) => ({ text: clean(q?.text, 60), kind: MESSAGE_KINDS.has(q?.kind) ? q.kind : 'info' }))
        .filter((q) => q.text).slice(0, 12);
    }
    if ('stage_ids' in patch && Array.isArray(patch.stage_ids)) {
      race.stage_ids = [...new Set(patch.stage_ids.map(String))].slice(0, 30);
      if (race.current_stage_id && !race.stage_ids.includes(race.current_stage_id)) race.current_stage_id = null;
    }
    if ('current_stage_id' in patch) {
      const s = patch.current_stage_id ? String(patch.current_stage_id) : null;
      if (s && !race.stage_ids.includes(s)) throw fail(400, 'Esa etapa no es de esta carrera');
      race.current_stage_id = s;
    }
    race.updated_at = new Date(this.now()).toISOString();
    this.persist(true);
    return race;
  }

  deleteRace(id) {
    const race = this.race(id);
    if (!race) throw fail(404, 'Carrera no encontrada');
    for (const m of this.data.messages.filter((x) => x.race_id === id)) this.removeAudio(m);
    this.data.races = this.data.races.filter((r) => r.id !== id);
    this.data.guests = this.data.guests.filter((g) => g.race_id !== id);
    this.data.messages = this.data.messages.filter((m) => m.race_id !== id);
    this.persist(true);
    return race;
  }

  // ---- quién es quién ---------------------------------------------------
  isOrganizer(race, user) {
    if (!race || !user) return false;
    if (user.role === 'admin') return true;
    return race.organizer_emails.includes(cleanEmail(user.email));
  }
  isMember(race, user) { return Boolean(race && user?.email && race.member_emails.includes(cleanEmail(user.email))); }

  // Actor de una petición de carrera: invitado (token de invitado) o usuario.
  // → { key, kind: 'guest'|'member'|'organizer', label } o null si no puede verla.
  actorFor(race, { user = null, guest = null } = {}) {
    if (!race) return null;
    if (guest) return guest.race_id === race.id && !guest.revoked && this.isOpen(race) ? { key: `g:${guest.id}`, kind: 'guest', label: guest.team_name } : null;
    if (!user) return null;
    if (this.isOrganizer(race, user)) return { key: `u:${cleanEmail(user.email)}`, kind: 'organizer', label: user.full_name || user.email };
    if (this.isMember(race, user)) return { key: `u:${cleanEmail(user.email)}`, kind: 'member', label: user.full_name || user.email };
    return null;
  }

  racesForUser(user) {
    if (!user) return [];
    return this.data.races.filter((r) => user.role === 'admin' || this.isOrganizer(r, user) || this.isMember(r, user));
  }

  // ---- invitados ---------------------------------------------------------
  joinGuest(race, { team_name, device } = {}) {
    if (!this.isOpen(race)) throw fail(410, 'Esta carrera ya ha terminado');
    const team = clean(team_name, 60);
    if (team.length < 2) throw fail(400, 'Escribe el nombre de tu equipo');
    const guest = { id: crypto.randomUUID(), race_id: race.id, team_name: team, device: clean(device, 60), created_at: new Date(this.now()).toISOString(), revoked: false };
    this.data.guests.push(guest);
    this.persist(true);
    return guest;
  }
  guest(id) { return this.data.guests.find((g) => g.id === id) || null; }
  revokeGuest(raceId, guestId) {
    const g = this.data.guests.find((x) => x.id === guestId && x.race_id === raceId);
    if (!g) throw fail(404, 'Equipo no encontrado');
    g.revoked = true;
    this.persist(true);
    return g;
  }

  addMember(race, email) {
    const e = cleanEmail(email);
    if (!race.member_emails.includes(e)) { race.member_emails.push(e); this.persist(true); }
  }
  removeMember(race, email) {
    const e = cleanEmail(email);
    race.member_emails = race.member_emails.filter((m) => m !== e);
    this.persist(true);
  }

  touch(key) { if (key) this.seen.set(key, this.now()); }
  lastSeen(key) { return this.seen.get(key) || null; }

  participants(race) {
    const now = this.now();
    const view = (key, extra) => { const seen = this.lastSeen(key); return { ...extra, key, last_seen: seen ? new Date(seen).toISOString() : null, online: Boolean(seen && now - seen < ONLINE_MS) }; };
    const guests = this.data.guests.filter((g) => g.race_id === race.id)
      .map((g) => view(`g:${g.id}`, { kind: 'guest', id: g.id, team_name: g.team_name, device: g.device, joined_at: g.created_at, revoked: g.revoked }));
    const members = race.member_emails.map((email) => view(`u:${email}`, { kind: 'member', email }));
    return { guests, members };
  }

  // ---- mensajes ------------------------------------------------------------
  addMessage(race, input = {}, by = null) {
    const kind = MESSAGE_KINDS.has(input.kind) ? input.kind : 'info';
    const text = clean(input.text, MAX_TEXT);
    const transcript = clean(input.transcript, MAX_TEXT);
    let audio = null;
    if (input.audio_base64) audio = this.saveAudio(input.audio_base64, input.audio_mime, input.audio_duration);
    if (!text && !audio) throw fail(400, 'Escribe o graba un mensaje');
    const stage = input.stage_id && race.stage_ids.includes(String(input.stage_id)) ? String(input.stage_id) : race.current_stage_id;
    const km = Number(input.km);
    const message = {
      id: crypto.randomUUID(), race_id: race.id, stage_id: stage || null, kind, text,
      transcript: audio ? transcript : '',
      audio,
      km: Number.isFinite(km) && km >= 0 && km < 1000 ? Math.round(km * 10) / 10 : null,
      poi_id: input.poi_id ? clean(input.poi_id, 64) : null,
      // Urgentes: con sonido y fijos hasta que el equipo confirma (salvo que se diga otra cosa).
      sound: input.sound !== undefined ? input.sound === true : kind !== 'info' || Boolean(audio),
      sticky: input.sticky !== undefined ? input.sticky === true : kind === 'urg',
      created_at: new Date(this.now()).toISOString(), updated_at: null, by,
      retracted: false, seen: {}, acked: {},
    };
    this.data.messages.push(message);
    this.persist(true);
    return message;
  }

  saveAudio(base64, mime, duration) {
    const type = String(mime || '').split(';')[0].trim().toLowerCase();
    const ext = AUDIO_TYPES[type];
    if (!ext) throw fail(400, 'Formato de audio no admitido');
    const bytes = Buffer.from(String(base64).replace(/^data:[^,]*,/, ''), 'base64');
    if (!bytes.length) throw fail(400, 'El audio está vacío');
    if (bytes.length > MAX_AUDIO_BYTES) throw fail(413, 'El audio es demasiado largo (máximo unos 3 minutos)');
    if (!this.audioDir) throw fail(500, 'Sin carpeta para audios');
    fs.mkdirSync(this.audioDir, { recursive: true });
    const file = `${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(this.audioDir, file), bytes);
    const secs = Number(duration);
    return { file, mime: type, bytes: bytes.length, duration: Number.isFinite(secs) && secs > 0 && secs < 600 ? Math.round(secs * 10) / 10 : null };
  }
  audioPath(message) { return message?.audio?.file && this.audioDir ? path.join(this.audioDir, path.basename(message.audio.file)) : null; }
  removeAudio(message) { const p = this.audioPath(message); if (p) { try { fs.unlinkSync(p); } catch { /* ya no está */ } } }

  message(raceId, id) { return this.data.messages.find((m) => m.id === id && m.race_id === raceId) || null; }

  editMessage(race, id, patch = {}) {
    const m = this.message(race.id, id);
    if (!m) throw fail(404, 'Mensaje no encontrado');
    if ('text' in patch) { const t = clean(patch.text, MAX_TEXT); if (!t && !m.audio) throw fail(400, 'El mensaje no puede quedar vacío'); m.text = t; }
    if ('transcript' in patch && m.audio) m.transcript = clean(patch.transcript, MAX_TEXT);
    if ('kind' in patch && MESSAGE_KINDS.has(patch.kind)) m.kind = patch.kind;
    m.updated_at = new Date(this.now()).toISOString();
    this.persist(true);
    return m;
  }

  retractMessage(race, id) {
    const m = this.message(race.id, id);
    if (!m) throw fail(404, 'Mensaje no encontrado');
    m.retracted = true;
    m.updated_at = new Date(this.now()).toISOString();
    this.removeAudio(m);
    m.audio = null;
    this.persist(true);
    return m;
  }

  mark(race, id, actorKey, type) {
    const m = this.message(race.id, id);
    if (!m || m.retracted) return null;
    const at = new Date(this.now()).toISOString();
    m.seen[actorKey] ||= at;
    if (type === 'ack') m.acked[actorKey] ||= at;
    this.persist();
    return m;
  }

  // Lo que ve un equipo de cada mensaje (sin quién lo ha visto).
  publicMessage(m, actorKey) {
    return {
      id: m.id, stage_id: m.stage_id, kind: m.kind, text: m.text, transcript: m.transcript,
      audio: m.audio ? { duration: m.audio.duration, mime: m.audio.mime } : null,
      km: m.km, poi_id: m.poi_id, sound: m.sound, sticky: m.sticky,
      created_at: m.created_at, updated_at: m.updated_at, retracted: m.retracted,
      seen_by_me: Boolean(actorKey && m.seen[actorKey]), acked_by_me: Boolean(actorKey && m.acked[actorKey]),
    };
  }

  // Para el organizador: con recuentos de visto / confirmado.
  organizerMessage(m) {
    return { ...this.publicMessage(m, null), by: m.by, seen_count: Object.keys(m.seen).length, acked_count: Object.keys(m.acked).length, seen: m.seen, acked: m.acked };
  }

  // Mensajes de una carrera cambiados desde `since` (ISO). Los retirados se
  // devuelven para que desaparezcan de las pantallas.
  messagesFor(race, { since = null } = {}) {
    const from = since ? Date.parse(since) : 0;
    return this.data.messages
      .filter((m) => m.race_id === race.id)
      .filter((m) => !from || Date.parse(m.updated_at || m.created_at) > from || Date.parse(m.created_at) > from)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  }

  persist(now = false) {
    if (!this.file) return;
    const write = () => {
      this.saveTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.data));
        fs.renameSync(tmp, this.file);
      } catch (error) { console.warn('No se pudo guardar las carreras:', error.message); }
    };
    if (now) { if (this.saveTimer) { clearTimeout(this.saveTimer); } write(); return; }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(write, 1000);
    this.saveTimer.unref?.();
  }
}

// Resumen público de una carrera (lo que se ve antes de entrar).
export function raceSummary(race, tracks = []) {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const stages = race.stage_ids.map((id, i) => byId.get(id) && stageSummary(byId.get(id), i + 1)).filter(Boolean);
  return {
    id: race.id, name: race.name, code: race.code, organizer_name: race.organizer_name || '',
    starts_on: race.starts_on, ends_on: race.ends_on,
    access_until: new Date(accessUntil(race)).toISOString(),
    current_stage_id: race.current_stage_id, stages,
  };
}
export function stageSummary(track, number) {
  return {
    id: track.id, number, name: track.name, description: track.description || '',
    total_distance: Number(track.total_distance) || null, total_elevation_gain: Number(track.total_elevation_gain) || null,
    date: track.race_date || null,
  };
}
