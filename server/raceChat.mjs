// Chat de carrera: una sala por equipo y carrera (track) donde escriben la
// dirección (Track4Race) y todos los miembros del staff de ese equipo
// (Location4Race en iPhone, Android o reloj). Todos ven todos los mensajes.
//
// Las apps Location4Race ya publicadas esperan una conversación «staff ↔
// dirección»: a cada dispositivo se le devuelve la sala desde su punto de vista
// (sus mensajes como `from: 'staff'` y los demás —dirección u otros del
// staff— como `from: 'director'` con el nombre de quien escribe).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { raceKeyOf } from './staffChat.mjs';

const MAX_TEXT = 500;
const MAX_PER_ROOM = 3000;
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const AUDIO_TYPES = { 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a' };
// La carrera en curso de un equipo es la sala con actividad en las últimas 12 h.
const CURRENT_TTL_MS = 12 * 60 * 60 * 1000;
const GENERAL = 'general';

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const fail = (status, error) => Object.assign(new Error(error), { status });
const keyOf = (teamId, raceKey) => `${teamId}|${raceKey || GENERAL}`;

export class RaceChatStore {
  constructor({ file = null, audioDir = null, now = () => Date.now() } = {}) {
    this.file = file;
    this.audioDir = audioDir;
    this.now = now;
    this.rooms = new Map(); // "equipo|carrera" → { team_id, race_key, last_activity, messages }
    this.saveTimer = null;
    if (file && fs.existsSync(file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const room of saved?.rooms || []) if (room?.team_id && Array.isArray(room.messages)) this.rooms.set(keyOf(room.team_id, room.race_key), room);
      } catch (error) { console.warn('No se pudo leer el chat de carrera:', error.message); }
    }
  }

  room(teamId, raceKey, create = false) {
    const key = keyOf(teamId, raceKeyOf(raceKey));
    if (!this.rooms.has(key) && create) this.rooms.set(key, { team_id: teamId, race_key: raceKeyOf(raceKey) || GENERAL, last_activity: 0, messages: [] });
    return this.rooms.get(key) || null;
  }

  // La dirección tiene abierta la carrera: pasa a ser la sala en curso del equipo.
  touch(teamId, raceKey) {
    const room = this.room(teamId, raceKey, true);
    const now = this.now();
    if (now - room.last_activity > 60_000) { room.last_activity = now; this.persist(); }
    return room;
  }

  // Sala en curso de un equipo; si no hay ninguna reciente, la última que tuvo.
  currentRoom(teamId, { recentOnly = false } = {}) {
    let best = null;
    for (const room of this.rooms.values()) if (room.team_id === teamId && (!best || room.last_activity > best.last_activity)) best = room;
    if (best && recentOnly && this.now() - best.last_activity > CURRENT_TTL_MS) return null;
    return best;
  }

  send(room, { sender, deviceId = null, author = '', role = '', kind = 'text', text = '', audioBase64 = null, audioMime = '', audioDuration = null } = {}) {
    if (sender !== 'director' && sender !== 'staff') throw fail(400, 'Remitente no válido');
    const body = clean(text, MAX_TEXT);
    const audio = audioBase64 ? this.saveAudio(audioBase64, audioMime, audioDuration) : null;
    if (!body && !audio) throw fail(400, 'Escribe o graba un mensaje');
    const message = {
      id: crypto.randomUUID(),
      sender,
      device_id: deviceId,
      author: clean(author, 80),
      role: clean(role, 40),
      kind: audio ? 'voice' : (kind === 'quick' ? 'quick' : 'text'),
      text: body,
      audio,
      created_at: new Date(this.now()).toISOString(),
      director_delivered_at: null,
      director_read_at: null,
      delivered_by: {},
      read_by: {},
    };
    room.messages.push(message);
    room.last_activity = this.now();
    while (room.messages.length > MAX_PER_ROOM) this.removeAudio(room.messages.shift());
    this.persist();
    return message;
  }

  list(room, { sinceMs = 0, limit = 500 } = {}) {
    if (!room) return [];
    return room.messages.filter((m) => !sinceMs || Date.parse(m.created_at) > sinceMs).slice(-limit);
  }

  // Un dispositivo del staff ha recibido o leído mensajes de los demás.
  markDevice(room, deviceId, ids, field) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
    if (!room || !wanted.size) return 0;
    const stamp = new Date(this.now()).toISOString();
    let changed = 0;
    for (const m of room.messages) {
      if (!wanted.has(m.id) || m.device_id === deviceId) continue;
      if (field === 'read' && !m.read_by[deviceId]) { m.read_by[deviceId] = stamp; changed++; }
      if (!m.delivered_by[deviceId]) { m.delivered_by[deviceId] = stamp; changed++; }
    }
    if (changed) this.persist();
    return changed;
  }

  // La dirección ha leído mensajes del staff.
  markDirector(rooms, ids) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
    if (!wanted.size) return 0;
    const stamp = new Date(this.now()).toISOString();
    let changed = 0;
    for (const room of rooms) for (const m of room.messages) {
      if (!wanted.has(m.id) || m.sender !== 'staff' || m.director_read_at) continue;
      m.director_read_at = stamp;
      m.director_delivered_at ||= stamp;
      changed++;
    }
    if (changed) this.persist();
    return changed;
  }

  summary(rooms) {
    const all = rooms.flatMap((room) => room.messages).sort((a, b) => a.created_at.localeCompare(b.created_at));
    const last = all[all.length - 1] || null;
    return {
      unread: all.filter((m) => m.sender === 'staff' && !m.director_read_at).length,
      last: last ? { id: last.id, sender: last.sender, author: last.author, kind: last.kind, text: last.text, created_at: last.created_at } : null,
    };
  }

  find(id) {
    for (const room of this.rooms.values()) {
      const message = room.messages.find((m) => m.id === id);
      if (message) return { room, message };
    }
    return null;
  }

  // Cómo lo ve la dirección (Track4Race).
  forDirector(m, room) {
    const reads = Object.values(m.read_by || {});
    return {
      id: m.id, from: m.sender, device_id: m.device_id, author: m.author, role: m.role, kind: m.kind, text: m.text,
      audio: m.audio ? { mime: m.audio.mime, duration: m.audio.duration } : null,
      created_at: m.created_at, team_id: room.team_id, race_key: room.race_key,
      delivered_at: m.sender === 'staff' ? (m.director_delivered_at || m.created_at) : (Object.values(m.delivered_by || {}).sort()[0] || null),
      read_at: m.sender === 'staff' ? m.director_read_at : (reads.sort()[0] || null),
      read_count: m.sender === 'director' ? reads.length : undefined,
    };
  }

  // Cómo lo ve un dispositivo del staff (compatible con las apps publicadas).
  forDevice(m, deviceId, room) {
    const mine = m.device_id === deviceId;
    const otherStaff = m.sender === 'staff' && !mine;
    return {
      id: m.id, device_id: deviceId, from: mine ? 'staff' : 'director',
      author: otherStaff ? `${m.author}${m.role ? ` · ${m.role}` : ''}` : m.author,
      kind: m.kind, text: m.text,
      audio: m.audio ? { mime: m.audio.mime, duration: m.audio.duration } : null,
      race_key: room.race_key, created_at: m.created_at,
      delivered_at: mine ? (m.director_delivered_at || (Object.keys(m.delivered_by || {}).length ? Object.values(m.delivered_by).sort()[0] : null)) : (m.delivered_by?.[deviceId] || null),
      read_at: mine ? (m.director_read_at || null) : (m.read_by?.[deviceId] || null),
    };
  }

  saveAudio(base64, mime, duration) {
    const type = String(mime || '').split(';')[0].trim().toLowerCase();
    const ext = AUDIO_TYPES[type];
    if (!ext) throw fail(400, 'Formato de audio no admitido');
    const bytes = Buffer.from(String(base64 || ''), 'base64');
    if (!bytes.length) throw fail(400, 'El audio está vacío');
    if (bytes.length > MAX_AUDIO_BYTES) throw fail(413, 'El audio es demasiado largo (máximo unos 3 minutos)');
    if (!this.audioDir) throw fail(500, 'Sin carpeta para audios');
    fs.mkdirSync(this.audioDir, { recursive: true });
    const file = `${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(this.audioDir, file), bytes);
    const seconds = Number(duration);
    return { file, mime: type, duration: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 10) / 10 : null };
  }

  audioPath(message) { return message?.audio?.file && this.audioDir ? path.join(this.audioDir, path.basename(message.audio.file)) : null; }
  removeAudio(message) { const p = this.audioPath(message); if (p) { try { fs.unlinkSync(p); } catch { /* ya no está */ } } }

  serialize() { return JSON.stringify({ rooms: [...this.rooms.values()] }); }

  persist() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, this.serialize());
        fs.renameSync(tmp, this.file);
      } catch (error) { console.warn('No se pudo guardar el chat de carrera:', error.message); }
    }, 300);
    this.saveTimer.unref?.();
  }

  flush() {
    if (!this.file) return;
    clearTimeout(this.saveTimer); this.saveTimer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, this.serialize());
  }
}
