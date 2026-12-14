// Conversaciones entre la dirección (Track4Race) y el staff del equipo
// (Location4Race en iPhone o reloj). Cada miembro del staff es un «corredor»
// con member_type 'staff' y su dispositivo L4R-…; la conversación se guarda por
// dispositivo y cada mensaje lleva la carrera o la ruta en la que se envió
// (race_key), para ver el histórico de esa carrera aunque se pierda cobertura.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_TEXT = 500;
const MAX_PER_DEVICE = 3000;
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const AUDIO_TYPES = { 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a' };
// Una carrera dura como mucho un día: los mensajes del staff se asignan a la
// carrera de la última conversación si fue hace menos de 12 horas.
const RACE_KEY_TTL_MS = 12 * 60 * 60 * 1000;

export const DIRECTOR_QUICK = [
  'Ven al coche', 'Bidones para el grupo', 'Rueda delantera', 'Rueda trasera',
  'Prepara el avituallamiento', 'Adelántate a meta', 'Espérame en el siguiente cruce', 'Llámame',
];
export const STAFF_QUICK = [
  'Recibido', 'Voy', 'Ya estoy en posición', 'Bidones entregados',
  'Necesito ayuda', 'Sin cobertura aquí', 'Llámame',
];

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const fail = (status, error) => Object.assign(new Error(error), { status });
export const raceKeyOf = (value) => clean(value, 80).replace(/[^\w:.-]/g, '');

export class StaffChatStore {
  constructor({ file = null, audioDir = null, now = () => Date.now() } = {}) {
    this.file = file;
    this.audioDir = audioDir;
    this.now = now;
    this.devices = new Map(); // deviceId → [mensaje, …] en orden
    this.saveTimer = null;
    if (file && fs.existsSync(file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const [deviceId, messages] of Object.entries(saved || {})) if (Array.isArray(messages)) this.devices.set(deviceId, messages);
      } catch (error) { console.warn('No se pudo leer el histórico de mensajes del staff:', error.message); }
    }
  }

  messagesOf(deviceId) {
    if (!this.devices.has(deviceId)) this.devices.set(deviceId, []);
    return this.devices.get(deviceId);
  }

  // Carrera en curso de la conversación: la de su último mensaje reciente.
  currentRaceKey(deviceId) {
    const list = this.devices.get(deviceId) || [];
    const last = [...list].reverse().find((m) => m.race_key);
    return last && this.now() - Date.parse(last.created_at) < RACE_KEY_TTL_MS ? last.race_key : '';
  }

  send(deviceId, { from, author = '', kind = 'text', text = '', raceKey = '', audioBase64 = null, audioMime = '', audioDuration = null } = {}) {
    if (from !== 'director' && from !== 'staff') throw fail(400, 'Remitente no válido');
    const body = clean(text, MAX_TEXT);
    const audio = audioBase64 ? this.saveAudio(audioBase64, audioMime, audioDuration) : null;
    if (!body && !audio) throw fail(400, 'Escribe o graba un mensaje');
    const message = {
      id: crypto.randomUUID(),
      device_id: deviceId,
      from,
      author: clean(author, 80),
      kind: audio ? 'voice' : (kind === 'quick' ? 'quick' : 'text'),
      text: body,
      audio,
      race_key: raceKeyOf(raceKey) || this.currentRaceKey(deviceId),
      created_at: new Date(this.now()).toISOString(),
      delivered_at: null,
      read_at: null,
    };
    const list = this.messagesOf(deviceId);
    list.push(message);
    while (list.length > MAX_PER_DEVICE) this.removeAudio(list.shift());
    this.persist();
    return message;
  }

  // Mensajes de un dispositivo, opcionalmente de una carrera y desde una fecha.
  list(deviceId, { raceKey = '', sinceMs = 0, limit = 500 } = {}) {
    const key = raceKeyOf(raceKey);
    return (this.devices.get(deviceId) || [])
      .filter((m) => (!key || m.race_key === key) && (!sinceMs || Date.parse(m.created_at) > sinceMs))
      .slice(-limit);
  }

  // El otro lado ha recibido (delivered) o leído (read) los mensajes.
  mark(deviceId, ids, field, readerSide) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(String));
    if (!wanted.size || (field !== 'delivered_at' && field !== 'read_at')) return 0;
    const stamp = new Date(this.now()).toISOString();
    let changed = 0;
    for (const m of this.devices.get(deviceId) || []) {
      if (!wanted.has(m.id) || m.from === readerSide) continue;
      if (!m[field]) { m[field] = stamp; changed++; }
      if (field === 'read_at' && !m.delivered_at) m.delivered_at = stamp;
    }
    if (changed) this.persist();
    return changed;
  }

  // Resumen para la lista de navegación: último mensaje y sin leer por la dirección.
  summary(deviceIds) {
    const out = {};
    for (const deviceId of deviceIds) {
      const list = this.devices.get(deviceId) || [];
      const last = list[list.length - 1] || null;
      out[deviceId] = {
        unread: list.filter((m) => m.from === 'staff' && !m.read_at).length,
        last: last ? { id: last.id, from: last.from, kind: last.kind, text: last.text, created_at: last.created_at } : null,
        race_key: this.currentRaceKey(deviceId),
      };
    }
    return out;
  }

  message(deviceId, id) { return (this.devices.get(deviceId) || []).find((m) => m.id === id) || null; }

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

  persist() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.devices)));
        fs.renameSync(tmp, this.file);
      } catch (error) { console.warn('No se pudo guardar el histórico de mensajes del staff:', error.message); }
    }, 300);
    this.saveTimer.unref?.();
  }

  flush() {
    if (!this.file) return;
    clearTimeout(this.saveTimer); this.saveTimer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.devices)));
  }
}

// Mensaje tal y como lo ven las apps (sin rutas de archivo).
export function publicMessage(message) {
  if (!message) return null;
  const { audio, ...rest } = message;
  return { ...rest, audio: audio ? { mime: audio.mime, duration: audio.duration } : null };
}

// Envía un audio guardado, con Range (Safari y AVPlayer piden por trozos).
export function streamAudio(req, res, file, mime) {
  const stat = fs.statSync(file);
  const headers = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400' };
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
}
