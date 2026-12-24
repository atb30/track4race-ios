import { applyRoundaboutExits, computeRoundaboutExits } from './roundaboutExits.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleLocation4RaceFunction } from './location4race.mjs';
import { handleRoutePlannerFunction } from './routePlanner.mjs';
import { canManageRunners, handleTeamRunnersFunction, teamsForUser, userCanManageDevice } from './teamRunners.mjs';
import { TraccarLive } from './liveTraccar.mjs';
import { ActiveRoutes, SseHub, allowedTeamIds, buildLookups, filterForUser, historyRecord, mapRunner, telemetryNumber } from './liveRunners.mjs';
import { RunnerHistory } from './runnerHistory.mjs';
import { LiveTrail } from './liveTrail.mjs';
import { ActivityStore, CURVE_DURATIONS, downsample, gapsIn, positionFromBatch, withTrainingLoad } from './activities.mjs';
import { DEVICE_ID, SensorControl } from './sensorControl.mjs';
import { DIRECTOR_QUICK, STAFF_QUICK, raceKeyOf, streamAudio } from './staffChat.mjs';
import { RaceChatStore } from './raceChat.mjs';
import { RaceStore } from './raceMode.mjs';
import { createRaceApi } from './raceApi.mjs';
import { SESSION_FIELDS, activeSession, checkSession, closeSession, openSession } from './sessions.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Carga un .env sencillo sin introducir otra dependencia en el servidor.
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const dataDir = path.join(root, 'data');
const dbFile = path.join(dataDir, 'db.json');
const sensorControl = new SensorControl({ file: path.join(dataDir, 'sensor-control.json') });
// Conversaciones dirección ↔ staff (Location4Race), con su histórico por carrera.
// Chat de carrera: una sala por equipo y track con la dirección y todo el staff.
const raceChat = new RaceChatStore({ file: path.join(dataDir, 'race-chat.json'), audioDir: path.join(dataDir, 'staff-audio') });
const raceStore = new RaceStore({ file: path.join(dataDir, 'races.json'), audioDir: path.join(dataDir, 'race-audio') });
const entities = ['AppConfig', 'GpsDevice', 'GpxTrack', 'LiveLocation', 'Poi', 'PoiType', 'Runner', 'RunnerLocation', 'Team', 'User'];
const port = Number(process.env.PORT || 3001);
const signingKey = process.env.SESSION_SECRET || 'replace-this-development-secret-before-production';
const passwordResetRequests = new Map();
// Orígenes autorizados a llamar a la API vía CORS: la propia web (same-origin,
// no estrictamente necesario pero no estorba) y la app iOS empaquetada con
// Capacitor, cuyo WebView sirve el contenido desde el esquema "capacitor://".
const ALLOWED_ORIGINS = new Set([
  'https://track4race.com',
  'capacitor://localhost',
  'http://localhost',
  // Orígenes extra separados por comas (pruebas o una web adicional).
  ...String(process.env.CORS_EXTRA_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean),
]);

function hash(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex')}`;
}
function verify(password, encoded) {
  const [salt, expected] = String(encoded || '').split(':');
  if (!salt || !expected) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash(password, salt).split(':')[1], 'hex'));
}
function sign(user, sid) {
  const payload = Buffer.from(JSON.stringify({ id: user.id, email: user.email, role: user.role, sid, exp: Date.now() + 1000 * 60 * 60 * 12 })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', signingKey).update(payload).digest('base64url')}`;
}
// Token firmado con cualquier contenido (p. ej. el de invitado del modo carrera).
function signPayload(data) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', signingKey).update(payload).digest('base64url')}`;
}
const bearer = (req) => req.headers.authorization?.replace(/^Bearer\s+/i, '');
function session(req) {
  return resolveSession(bearer(req)).user;
}
function sessionFromToken(token) {
  return resolveSession(token).user;
}
// Última actividad de cada sesión (en memoria; solo para el aviso al entrar).
const sessionLastSeen = new Map();
// Token válido y además sesión vigente del usuario (una sola por usuario).
// → { user } o { reason: 'missing' | 'invalid' | 'replaced' }
function resolveSession(token) {
  if (!token) return { reason: 'missing' };
  const payload = verifyToken(token);
  if (!payload) return { reason: 'invalid' };
  const account = readDbCached().db.User.find((u) => u.id === payload.id);
  const state = checkSession(account, payload);
  if (state !== 'ok') return { reason: state === 'unknown_user' ? 'invalid' : 'replaced' };
  sessionLastSeen.set(payload.sid, Date.now());
  return { user: payload };
}
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = crypto.createHmac('sha256', signingKey).update(payload).digest('base64url');
  if (Buffer.from(signature).length !== Buffer.from(expected).length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  let user;
  try { user = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  return user.exp > Date.now() ? user : null;
}
function initialDb() {
  const db = Object.fromEntries(entities.map((name) => [name, []]));
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) db.User.push({ id: crypto.randomUUID(), email: email.toLowerCase(), full_name: 'Administrador', role: 'admin', password_hash: hash(password), created_date: new Date().toISOString() });
  return db;
}
function readDb() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dbFile)) fs.writeFileSync(dbFile, JSON.stringify(initialDb(), null, 2));
  return JSON.parse(fs.readFileSync(dbFile, 'utf8'));
}
function writeDb(db) { fs.writeFileSync(dbFile, JSON.stringify(db, null, 2)); dbCache = null; }
// Copia en memoria de db.json para el vivo (mapear corredores a 2 s por
// dispositivo sin releer el archivo). Se renueva si el archivo cambia.
let dbCache = null;
function readDbCached() {
  let mtime = 0;
  try { mtime = fs.statSync(dbFile).mtimeMs; } catch { /* aún no existe */ }
  if (!dbCache || dbCache.mtime !== mtime) {
    const db = readDb();
    dbCache = { mtime, db, lookups: buildLookups(db, mtime) };
  }
  return dbCache;
}
function publicUser(user) { const { password_hash, ...safe } = user; for (const field of SESSION_FIELDS) delete safe[field]; return safe; }
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function requestAddress(req) { return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); }
function canRequestPasswordReset(req, email) {
  const key = `${requestAddress(req)}:${String(email).toLowerCase()}`;
  const now = Date.now(); const recent = (passwordResetRequests.get(key) || []).filter((time) => now - time < 15 * 60 * 1000);
  if (recent.length >= 3) return false;
  recent.push(now); passwordResetRequests.set(key, recent); return true;
}
async function sendPasswordResetEmail(email, token) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  const appUrl = String(process.env.APP_URL || '').replace(/\/$/, '');
  if (!apiKey || !from || !appUrl) throw new Error('El correo de recuperación no está configurado');
  const link = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [email], subject: 'Restablece tu contraseña de Track&Race',
      html: `<p>Hemos recibido una solicitud para restablecer tu contraseña.</p><p><a href="${link}">Crear una nueva contraseña</a></p><p>El enlace caduca en una hora. Si no lo solicitaste, puedes ignorar este correo.</p>`,
    }),
  });
  if (!response.ok) throw new Error('No se pudo enviar el correo de recuperación');
}
function matches(item, criteria = {}) {
  return Object.entries(criteria).every(([key, rule]) => {
    const value = item[key];
    if (rule && typeof rule === 'object') {
      if ('eq' in rule) return value === rule.eq;
      if ('neq' in rule) return value !== rule.neq;
      if ('in' in rule) return rule.in.includes(value);
    }
    return value === rule;
  });
}
function json(res, status, body) { const payload = JSON.stringify(body); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) }); res.end(payload); }
function sendFile(res, file) {
  const extension = path.extname(file);
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
  res.writeHead(200, { 'Content-Type': types[extension] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}
function metersBetween(a, b) {
  const toRad = (v) => v * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
// Quita puntos duplicados o demasiado juntos (ruido) sin perder la forma.
function resampleShape(points, minGapMeters) {
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    if (metersBetween(out[out.length - 1], points[i]) >= minGapMeters) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}
// Valhalla limita la longitud de cada traza (200 km y 16000 puntos por defecto):
// se trocea compartiendo el punto de corte para que no quede ningún hueco.
function splitShape(points, maxMeters, maxPoints) {
  const chunks = [];
  let current = [points[0]], length = 0;
  for (let i = 1; i < points.length; i++) {
    length += metersBetween(points[i - 1], points[i]);
    current.push(points[i]);
    if ((length >= maxMeters || current.length >= maxPoints) && i < points.length - 1) {
      chunks.push(current);
      current = [points[i]];
      length = 0;
    }
  }
  if (current.length > 1 || !chunks.length) chunks.push(current);
  return chunks;
}
function body(req) { return new Promise((resolve, reject) => { let raw = ''; req.on('data', (c) => raw += c); req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('JSON inválido')); } }); }); }
function assertAdmin(user) { if (user.role !== 'admin') throw Object.assign(new Error('Solo administradores'), { status: 403 }); }
// Un iPhone L4R-… o un tracker LilyGO (IMEI) solo puede hablar con el
// servidor si está dado de alta.
function isKnownL4RDevice(deviceId) {
  if (!DEVICE_ID.test(String(deviceId || ''))) return false;
  const db = readDb();
  const same = (v) => String(v || '').trim().toUpperCase() === deviceId;
  return db.GpsDevice.some((d) => same(d.device_imei) && d.is_active !== false)
    || db.Runner.some((r) => same(r.device_id));
}

// Miembro del staff dueño de un dispositivo (Runner con member_type 'staff').
function staffMemberFor(db, deviceId) {
  const same = (v) => String(v || '').trim().toUpperCase() === deviceId;
  return (db.Runner || []).find((r) => r.member_type === 'staff' && same(r.device_id) && r.is_active !== false) || null;
}

// Equipos cuyo chat de carrera ve este usuario: los pedidos (si tiene acceso) o,
// si no se piden, los suyos que tienen staff.
function raceChatTeams(db, user, requested) {
  const allowed = new Set(teamsForUser(db, user).map((t) => t.id));
  const asked = (Array.isArray(requested) ? requested : []).map(String).filter((id) => allowed.has(id));
  if (asked.length) return [...new Set(asked)].slice(0, 10);
  return [...new Set((db.Runner || []).filter((r) => r.member_type === 'staff' && r.is_active !== false && allowed.has(r.team_id)).map((r) => r.team_id))].slice(0, 10);
}

// ---- Chat de carrera: a qué carrera escribe cada miembro del staff -------------
// Por cercanía: la ruta activa de su equipo que pasa más cerca de su posición
// GPS. Para que no salte de chat donde se cruzan dos rutas, solo cambia si la
// otra está más de 1 km más cerca que la que ya tenía ese día.
const trackGeo = new Map(); // id → { stamp, pts: [[lat, lng], …] } (muestreo)
function trackPoints(track) {
  const stamp = `${track.updated_date || ''}:${track.waypoints?.length || 0}`;
  const cached = trackGeo.get(track.id);
  if (cached?.stamp === stamp) return cached.pts;
  const wps = (track.waypoints || []).filter((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
  const step = Math.max(1, Math.floor(wps.length / 3000));
  const pts = wps.filter((_, i) => i % step === 0).map((p) => [Number(p.lat), Number(p.lng)]);
  trackGeo.set(track.id, { stamp, pts });
  return pts;
}
function metersToTrack(pts, lat, lng) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  let best = Infinity;
  for (const [plat, plng] of pts) {
    const dx = (plng - lng) * kx, dy = (plat - lat) * ky;
    const d = dx * dx + dy * dy;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
// Igual que staffRaceKey() en la app: la carrera, o la ruta y el día.
const raceKeyForTrack = (track) => (track.race_id ? `race:${track.race_id}` : `route:${track.id}:${new Date().toISOString().slice(0, 10)}`);
const staffRouteChoice = new Map(); // dispositivo → { key, day }
function staffRaceRoom(db, member, deviceId, { create = false } = {}) {
  const lower = (v) => String(v || '').toLowerCase();
  const team = (db.Team || []).find((t) => t.id === member.team_id);
  const emails = new Set((team?.allowed_user_emails || []).map(lower));
  const tracks = (db.GpxTrack || []).filter((t) => (t.is_active === true || t.is_active === 'true')
    && (!t.allowed_user_emails?.length || t.allowed_user_emails.some((e) => emails.has(lower(e)))));
  const day = new Date().toISOString().slice(0, 10);
  const prev = staffRouteChoice.get(deviceId);
  const prevKey = prev?.day === day ? prev.key : null;
  let key = null;
  const live = liveRunnersFor().find((r) => String(r.device_imei || '').trim().toUpperCase() === deviceId);
  const lat = Number(live?.latitude), lng = Number(live?.longitude);
  if (tracks.length && Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng)) {
    const ranked = tracks.map((t) => ({ key: raceKeyForTrack(t), d: metersToTrack(trackPoints(t), lat, lng) })).sort((a, b) => a.d - b.d);
    const kept = prevKey && ranked.find((r) => r.key === prevKey);
    key = kept && kept.d - ranked[0].d < 1000 ? kept.key : ranked[0].key;
  } else if (prevKey) key = prevKey;
  else if (tracks.length === 1) key = raceKeyForTrack(tracks[0]);
  if (key) {
    staffRouteChoice.set(deviceId, { key, day });
    return raceChat.room(member.team_id, key, true);
  }
  // Sin rutas activas ni posición: la última sala del equipo.
  return raceChat.currentRoom(member.team_id, { recentOnly: true })
    || (create ? raceChat.room(member.team_id, 'general', true) : raceChat.currentRoom(member.team_id));
}

// ---- Modo carrera (organizador, equipos con código y mensajes) ----------------
const raceApi = createRaceApi({
  store: raceStore, readDb, writeDb, json, body,
  userFromToken: (token) => resolveSession(token).user || null,
  signToken: signPayload, verifyToken, hashPassword: (password) => hash(password), publicUser,
});
// Funciones que también puede usar un equipo que entró solo con el código.
const GUEST_FUNCTIONS = new Set(['getWeatherData', 'getValhallaRoute', 'getStreetViewMetadata', 'getGoogleMapsApiKey', 'getOpenWeatherApiKey']);

// ---- Corredores en vivo -----------------------------------------------------
const traccarLive = new TraccarLive({ url: process.env.TRACCAR_URL, user: process.env.TRACCAR_USER, password: process.env.TRACCAR_PASSWORD });
const sseHub = new SseHub({ heartbeatMs: 15000 });
const activeRoutes = new ActiveRoutes({ ttlMs: 120000 });
const runnerHistory = new RunnerHistory({
  file: path.join(dataDir, 'runner-locations.jsonl'),
  legacyRecords: () => readDbCached().db.RunnerLocation || [],
});

// Histórico de actividades por corredora (activities.mjs): todas las
// posiciones con `session` de Location4Race, se mire o no el mapa.
const activityStore = new ActivityStore({ dir: path.join(dataDir, 'activities') });
function activityOwner(traccarDevice, lookups) {
  if (!traccarDevice) return null;
  const appDevice = lookups.deviceByImei.get(String(traccarDevice.uniqueId).trim());
  if (!appDevice) return null;
  const runner = lookups.runnerById.get(appDevice.runner_id);
  return { uniqueId: traccarDevice.uniqueId, runnerId: appDevice.runner_id || null, teamId: appDevice.team_id || runner?.team_id || null };
}
function recordActivities(positions) {
  const { lookups } = readDbCached();
  for (const position of positions) {
    const device = traccarLive.devices.get(position.deviceId);
    activityStore.add(position, activityOwner(device, lookups));
  }
}
// Al arrancar, recupera de Traccar las posiciones de las últimas horas por si
// el servidor estuvo parado (los duplicados se descartan).
async function backfillActivities(hours = Number(process.env.ACTIVITY_BACKFILL_HOURS || 36)) {
  await traccarLive.ensureReady();
  const { lookups } = readDbCached();
  const to = Date.now();
  const from = to - hours * 3600 * 1000;
  for (const device of traccarLive.devices.values()) {
    if (!activityOwner(device, lookups)) continue;
    try {
      const positions = await traccarLive.positionsBetween(device.id, from, to);
      recordActivities(positions);
      // Las mismas posiciones rellenan el rastro tras un reinicio (solo las últimas horas).
      recordTrail(positions.filter((p) => to - Date.parse(p.fixTime || p.deviceTime || '') < liveTrail.keepMs));
    }
    catch (error) { console.warn(`Actividades (recuperar ${device.uniqueId}):`, error.message); }
  }
}

function liveRunnersFor(deviceIds = null) {
  const { lookups } = readDbCached();
  const now = Date.now();
  const ids = deviceIds || [...traccarLive.positions.keys()];
  const result = [];
  for (const deviceId of ids) {
    const runner = mapRunner(traccarLive.devices.get(deviceId), traccarLive.positions.get(deviceId), lookups, now);
    if (runner) result.push(withCoverage(runner));
  }
  return result;
}
// Cobertura de Location4Race: si estaba grabando y lo que tiene guardado sin
// enviar (lo cuenta la app en su informe de sensores).
function withCoverage(runner) {
  const state = sensorControl.state(String(runner.device_imei || '').trim().toUpperCase());
  const report = state.report;
  const reportedMs = Date.parse(state.reportedAt || '');
  return {
    ...runner,
    l4r_tracking: report?.tracking === true,
    l4r_report_ms: Number.isFinite(reportedMs) ? reportedMs : null,
    queued_reports: report?.queued || 0,
    oldest_queued_ms: report?.oldestQueued || null,
  };
}
function traccarIdForUniqueId(uniqueId) {
  for (const device of traccarLive.devices.values()) if (String(device.uniqueId).trim().toUpperCase() === uniqueId) return device.id;
  return null;
}
function broadcastDevices(deviceIds) {
  if (!sseHub.clients.size) return;
  sseHub.broadcastRunners(liveRunnersFor(deviceIds), readDbCached().lookups.teams);
}
// Rastro en memoria para las diferencias entre corredoras (ver liveTrail.mjs).
const liveTrail = new LiveTrail();
function recordTrail(positions) {
  const { lookups } = readDbCached();
  for (const position of positions || []) {
    const runner = mapRunner(traccarLive.devices.get(position.deviceId), position, lookups);
    if (runner?.fix_time_ms) liveTrail.add(runner.id, runner.fix_time_ms, Number(runner.latitude), Number(runner.longitude));
  }
}
function recordHistory(positions) {
  const routeIds = activeRoutes.list(sseHub.activeRouteIds());
  if (!routeIds.length) return;
  const { lookups } = readDbCached();
  for (const position of positions) {
    const runner = mapRunner(traccarLive.devices.get(position.deviceId), position, lookups);
    if (!runner) continue;
    for (const routeId of routeIds) runnerHistory.add(historyRecord(runner, routeId));
  }
}
if (traccarLive.configured && process.env.NODE_ENV !== 'test') {
  traccarLive.on('positions', broadcastDevices);
  traccarLive.on('devices', broadcastDevices);
  traccarLive.on('history', recordHistory);
  traccarLive.on('history', recordActivities);
  traccarLive.on('history', recordTrail);
  activityStore.init().start();
  traccarLive.start();
  backfillActivities().catch((error) => console.warn('Actividades:', error.message));
  runnerHistory.init().then(() => runnerHistory.start()).catch((error) => console.warn('Histórico:', error.message));
}

// Cierra los vivos (SSE) de un usuario cuya sesión ya no vale.
function closeReplacedStreams(userId, keepSid) {
  for (const client of [...sseHub.clients]) {
    if (client.user?.id !== userId || (keepSid && client.user.sid === keepSid)) continue;
    try { SseHub.write(client.res, 'session_replaced', { reason: keepSid ? 'replaced' : 'logout' }); client.res.end(); } catch { /* ya cerrado */ }
    sseHub.remove(client);
  }
}

// SSE: estado completo al conectar y luego solo cambios. EventSource no puede
// enviar cabeceras, así que el token llega como parámetro access_token.
function liveRunnersStream(req, res, url) {
  const user = session(req) || sessionFromToken(url.searchParams.get('access_token'));
  if (!user) return json(res, 401, { error: 'Autenticación requerida' });
  if (!traccarLive.configured) return json(res, 503, { error: 'Credenciales de Traccar no configuradas' });
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // que nginx/proxy no guarde la respuesta en búfer
  });
  res.flushHeaders?.();
  req.socket.setKeepAlive?.(true);
  req.socket.setNoDelay?.(true);
  req.socket.setTimeout?.(0);
  const client = { res, user, routeId: url.searchParams.get('route_id') || null };
  res.write('retry: 3000\n\n');
  traccarLive.ensureReady().catch(() => {}).finally(() => {
    if (res.writableEnded) return;
    SseHub.write(res, 'snapshot', {
      runners: filterForUser(liveRunnersFor(), user, readDbCached().lookups.teams),
      serverTime: Date.now(),
      traccarSocket: traccarLive.socketConnected,
    });
    sseHub.add(client);
  });
  req.on('close', () => sseHub.remove(client));
}

async function entityApi(req, res, user, entity, action) {
  if (!entities.includes(entity)) return json(res, 404, { error: 'Entidad desconocida' });
  // Corredores, equipos y dispositivos solo los cambia el admin por aquí; los
  // usuarios de un equipo gestionan los suyos con la función teamRunners.
  if (['GpsDevice', 'Runner', 'Team'].includes(entity) && ['create', 'update', 'delete'].includes(action)) assertAdmin(user);
  const input = await body(req); const db = readDb(); const collection = db[entity];
  if (action === 'list') {
    const source = entity === 'RunnerLocation' ? await runnerHistory.readAll() : collection;
    let results = source.filter((item) => matches(item, input.criteria));
    const sort = input.options?.sort || input.options;
    if (typeof sort === 'string') { const descending = sort.startsWith('-'); const field = sort.replace(/^-/, ''); results.sort((a, b) => (a[field] > b[field] ? 1 : -1) * (descending ? -1 : 1)); }
    // A route can contain hundreds of thousands of GPX coordinates. List screens
    // only need its metadata; the full geometry is fetched with `get` when needed.
    if (entity === 'GpxTrack') {
      results = results.map(({ waypoints, gpx_data, ...summary }) => summary);
    }
    return json(res, 200, entity === 'User' ? results.map(publicUser) : results);
  }
  if (action === 'get') { const item = collection.find((x) => x.id === input.id); return item ? json(res, 200, entity === 'User' ? publicUser(item) : item) : json(res, 404, { error: 'No encontrado' }); }
  if (action === 'create') {
    if (entity === 'User') assertAdmin(user);
    const now = new Date().toISOString(); const record = { ...input.data, id: crypto.randomUUID(), created_date: now, updated_date: now, created_by: user.email };
    if (entity === 'User') { if (!record.email || !record.password) return json(res, 400, { error: 'Email y contraseña obligatorios' }); record.email = record.email.toLowerCase(); record.password_hash = hash(record.password); delete record.password; record.role ||= 'user'; }
    collection.push(record); writeDb(db); return json(res, 201, entity === 'User' ? publicUser(record) : record);
  }
  if (action === 'update' || action === 'delete') {
    const index = collection.findIndex((x) => x.id === input.id); if (index < 0) return json(res, 404, { error: 'No encontrado' });
    if (entity === 'User') assertAdmin(user);
    if (action === 'delete') { collection.splice(index, 1); writeDb(db); return json(res, 200, { success: true }); }
    const changes = { ...input.data };
    if (entity === 'User') for (const field of SESSION_FIELDS) delete changes[field];
    const next = { ...collection[index], ...changes, id: collection[index].id, updated_date: new Date().toISOString() };
    if (entity === 'User' && input.data.password) { next.password_hash = hash(input.data.password); delete next.password; }
    collection[index] = next; writeDb(db); return json(res, 200, entity === 'User' ? publicUser(next) : next);
  }
  return json(res, 404, { error: 'Acción desconocida' });
}

// Alta de un dispositivo en Traccar (si ya existe, no se duplica). → { status, body }
async function registerTraccarDeviceRemote({ uniqueId, name: deviceName, category = 'gps' }) {
  const reply = (status, payload) => ({ status, body: payload });
  const normalizedId = String(uniqueId || '').trim();
  if (!normalizedId) return reply(400, { error: 'uniqueId es obligatorio' });
  const traccarUrl = process.env.TRACCAR_URL;
  const traccarUser = process.env.TRACCAR_USER;
  const traccarPassword = process.env.TRACCAR_PASSWORD;
  if (!traccarUrl || !traccarUser || !traccarPassword) return reply(503, { error: 'TRACCAR_URL, TRACCAR_USER y TRACCAR_PASSWORD no están configurados' });
  const baseUrl = String(traccarUrl).replace(/\/+$/, '').replace(/\/login\/?$/, '').replace(/\/api\/?$/, '');
  const auth = await fetch(`${baseUrl}/api/session`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ email: traccarUser, password: traccarPassword }) });
  if (!auth.ok) return reply(502, { error: `Autenticación Traccar fallida (${auth.status})` });
  const cookie = auth.headers.get('set-cookie');
  if (!cookie) return reply(502, { error: 'Traccar no devolvió sesión' });
  const headers = { Cookie: cookie, Accept: 'application/json', 'Content-Type': 'application/json' };
  const devicesResponse = await fetch(`${baseUrl}/api/devices`, { headers });
  if (!devicesResponse.ok) return reply(502, { error: `No se pueden consultar dispositivos Traccar (${devicesResponse.status})` });
  const devices = await devicesResponse.json();
  const existing = devices.find((device) => String(device.uniqueId).trim() === normalizedId);
  if (existing) return reply(200, { created: false, device: existing });
  const created = await fetch(`${baseUrl}/api/devices`, { method: 'POST', headers, body: JSON.stringify({ name: deviceName || normalizedId, uniqueId: normalizedId, category }) });
  if (!created.ok) return reply(502, { error: `No se puede crear el dispositivo Traccar (${created.status})`, detail: await created.text() });
  return reply(200, { created: true, device: await created.json() });
}

async function functionsApi(req, res, user, name) {
  if (name === 'getTraccarData') {
    // Respaldo del SSE: responde desde la caché en memoria del vivo (sin
    // iniciar sesión en Traccar en cada petición).
    const input = await body(req);
    if (!traccarLive.configured) return json(res, 503, { error: 'Credenciales de Traccar no configuradas' });
    try { await traccarLive.ensureReady(); } catch (error) { if (!traccarLive.ready) return json(res, 502, { error: error.message || 'No se pudieron obtener datos de Traccar' }); }
    const data = filterForUser(liveRunnersFor(), user, readDbCached().lookups.teams);
    if (input.route_id) {
      activeRoutes.touch(input.route_id);
      for (const runner of data) runnerHistory.add(historyRecord(runner, input.route_id));
    }
    // Keep the Base44-compatible envelope expected by the iOS/web clients:
    // getTraccarData() returns response.data.data for the runner list.
    return json(res, 200, { data: { data, summary: { total_traccar_devices: traccarLive.devices.size, matched_app_devices: data.length, onlineDevices: data.filter((item) => item.is_online).length, live_socket: traccarLive.socketConnected } } });
  }
  if (name === 'registerTraccarDevice') {
    assertAdmin(user);
    const result = await registerTraccarDeviceRemote(await body(req));
    return json(res, result.status, result.body);
  }
  if (name === 'runnerActivities') {
    // Histórico de actividades: admin ve todas; el resto, las de sus equipos.
    const input = await body(req);
    const db = readDbCached().db;
    const teamIds = allowedTeamIds(user, db.Team || []);
    const runner = input.runner_id ? (db.Runner || []).find((item) => item.id === input.runner_id) : null;
    if (input.runner_id && !runner) return json(res, 404, { error: 'Corredora no encontrada' });
    if (runner && teamIds && !teamIds.has(runner.team_id)) return json(res, 403, { error: 'No es de tu equipo' });
    const runnersById = new Map((db.Runner || []).map((item) => [item.id, item]));
    const visible = (entry) => !teamIds || teamIds.has(runnersById.get(entry.runner_id)?.team_id ?? entry.team_id);
    const present = (entry) => {
      const owner = runnersById.get(entry.runner_id);
      return { ...withTrainingLoad(entry, owner?.ftp_watts), runner_name: owner?.name || null };
    };
    const action = input.action || 'list';
    if (action === 'recompute') {
      assertAdmin(user);
      if (input.id) await activityStore.recompute(input.id); else await activityStore.recomputeAll();
      return json(res, 200, { success: true });
    }
    if (action === 'live') {
      // Actividad en curso (o la última de hoy) para la gráfica de Seguimiento.
      if (!runner) return json(res, 400, { error: 'Falta la corredora' });
      const since = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
      let entry = activityStore.list({ runnerId: runner.id, from: since }).filter(visible).sort((a, b) => (a.end < b.end ? 1 : -1))[0];
      if (!entry) return json(res, 200, { activity: null });
      if (entry.pending) entry = await activityStore.recompute(entry.id);
      const samples = await activityStore.readSamples(entry.id);
      const [bests] = await Promise.all([activityStore.bests([entry], [300, 1200])]);
      return json(res, 200, { activity: present(entry), ...downsample(samples, { maxTrack: 2, maxSeries: 400 }), gaps: gapsIn(samples), bests });
    }
    if (action === 'get') {
      let entry = activityStore.index[input.id];
      if (!entry || !visible(entry)) return json(res, 404, { error: 'Actividad no encontrada' });
      if (entry.pending) entry = await activityStore.recompute(entry.id);
      const samples = await activityStore.readSamples(entry.id);
      return json(res, 200, { activity: present(entry), ...downsample(samples) });
    }
    const entries = activityStore.list({ runnerId: input.runner_id || null, from: input.from || null, to: input.to || null }).filter(visible);
    // Las que siguen recibiendo posiciones se recalculan al pedirlas.
    for (const entry of entries) if (entry.pending) await activityStore.recompute(entry.id);
    if (action === 'bests') {
      const chosen = input.activity_id ? entries.filter((entry) => entry.id === input.activity_id) : entries;
      const durations = [...new Set((Array.isArray(input.durations) && input.durations.length ? input.durations : [5, 60, 300, 1200, 3600])
        .map(Number).filter((seconds) => Number.isFinite(seconds) && seconds >= 1 && seconds <= 6 * 3600).map(Math.round))].slice(0, 24);
      const weight = Number(runner?.weight_kg) || null;
      const withWkg = (list) => list.map((item) => ({ ...item, w_per_kg: weight && item.watts ? Math.round((item.watts / weight) * 100) / 100 : null }));
      const [bests, curve] = await Promise.all([activityStore.bests(chosen, durations), input.curve === false ? null : activityStore.bests(chosen, CURVE_DURATIONS)]);
      return json(res, 200, { bests: withWkg(bests), curve: curve && withWkg(curve), weight_kg: weight, ftp_watts: Number(runner?.ftp_watts) || null });
    }
    // list: actividades y totales del periodo.
    const activities = entries.map(present);
    const totals = activities.reduce((sum, entry) => ({
      activities: sum.activities + 1,
      distance_km: Math.round((sum.distance_km + (entry.distance_km || 0)) * 10) / 10,
      moving_s: sum.moving_s + (entry.moving_s || 0),
      elevation_gain_m: sum.elevation_gain_m + (entry.elevation_gain_m || 0),
      work_kj: sum.work_kj + (entry.work_kj || 0),
    }), { activities: 0, distance_km: 0, moving_s: 0, elevation_gain_m: 0, work_kj: 0 });
    return json(res, 200, { activities, totals, runner: runner ? { id: runner.id, name: runner.name, ftp_watts: Number(runner.ftp_watts) || null, weight_kg: Number(runner.weight_kg) || null } : null });
  }
  if (name === 'teamRunners') {
    // «Mi equipo»: corredores y dispositivos de los equipos del usuario (teamRunners.mjs).
    const result = await handleTeamRunnersFunction({ name, input: await body(req), user, readDb, writeDb, registerDevice: registerTraccarDeviceRemote });
    return json(res, result.status, result.body);
  }
  if (name === 'planRoute' || name === 'snapRouteToMap') {
    // Crear / editar rutas (planificador tipo plotaroute): ver routePlanner.mjs.
    const result = await handleRoutePlannerFunction({ name, input: await body(req), valhallaUrl: process.env.VALHALLA_URL });
    return json(res, result.status, result.body);
  }
  if (name === 'getValhallaRoute') {
    const valhallaUrl = String(process.env.VALHALLA_URL || 'http://valhalla:8002').replace(/\/$/, '');
    const input = await body(req);
    const raw = Array.isArray(input.shape) ? input.shape : Array.isArray(input.locations) ? input.locations : [];
    const points = raw.map((p) => ({ lat: Number(p.lat), lon: Number(p.lon ?? p.lng) })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
    if (points.length < 2) return json(res, 400, { error: 'Se necesitan al menos dos coordenadas válidas' });
    const costing = ['auto', 'bicycle', 'pedestrian'].includes(input.costing) ? input.costing : 'auto';
    // El GPX se envía como TRAZA (/trace_route + map_snap), no como paradas de
    // /route: Valhalla lo ajusta a las calles reales y devuelve las maniobras
    // del mapa (rotondas con su número de salida).
    const shape = resampleShape(points, 8);
    // Tramos de ~6 km: así un trozo de carrera en contrasentido solo afecta a
    // su tramo y el resto conserva el recuento normal de salidas.
    const chunks = splitShape(shape, 6000, 1500);
    // Cada tramo se pide primero con las normas de circulación (cuenta bien las
    // salidas de las rotondas). Si la carrera va en contrasentido o por calles
    // cortadas, Valhalla falla o da un rodeo (la ruta ajustada sale bastante
    // más larga que el GPX): entonces se repite ignorando sentidos únicos y
    // restricciones y se queda con la versión que mejor encaja con el GPX.
    const relaxedOptions = costing === 'auto' ? { auto: { ignore_oneways: true, ignore_restrictions: true, ignore_access: true, ignore_closures: true } } : null;
    const traceChunk = async (chunk, costingOptions) => {
      try {
        const remote = await fetch(`${valhallaUrl}/trace_route`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          shape: chunk, costing, ...(costingOptions ? { costing_options: costingOptions } : {}), shape_match: 'map_snap',
          trace_options: { search_radius: 30, gps_accuracy: 8, breakage_distance: 3000, interpolation_distance: 10 },
          directions_options: { units: 'kilometers', language: 'es-ES' }, roundabout_exits: true,
        }) });
        const result = await remote.json();
        const lengthKm = Number(result?.trip?.summary?.length);
        return { ok: remote.ok && Array.isArray(result?.trip?.legs), result, lengthKm };
      } catch (error) {
        if (error?.cause?.code === 'ECONNREFUSED' || error?.name === 'TypeError') throw error;
        return { ok: false, result: { error: String(error?.message || error) }, lengthKm: NaN };
      }
    };
    const chunkLengthKm = (chunk) => chunk.reduce((sum, p, i) => (i ? sum + metersBetween(chunk[i - 1], p) : 0), 0) / 1000;
    try {
      const legs = [];
      let summary = null;
      let relaxed = 0;
      for (const chunk of chunks) {
        const gpxKm = chunkLengthKm(chunk);
        const tolerance = Math.max(0.15, gpxKm * 0.03);
        let best = await traceChunk(chunk, null);
        const fits = (attempt) => attempt.ok && Number.isFinite(attempt.lengthKm) && Math.abs(attempt.lengthKm - gpxKm) <= tolerance;
        let usedRelaxed = false;
        if (!fits(best) && relaxedOptions) {
          const alternative = await traceChunk(chunk, relaxedOptions);
          const closer = alternative.ok && (!best.ok || Math.abs(alternative.lengthKm - gpxKm) < Math.abs(best.lengthKm - gpxKm));
          if (closer) { best = alternative; usedRelaxed = true; relaxed += 1; }
        }
        if (!best.ok) return json(res, 502, { error: 'Valhalla no pudo ajustar la ruta al mapa', details: best.result });
        // Salidas de rotonda contadas en el sentido del GPX (ver roundaboutExits.mjs).
        // Si falla, se quedan las de Valhalla.
        let roundabouts = [];
        try {
          const attrsResponse = await fetch(`${valhallaUrl}/trace_attributes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
            shape: chunk, costing, ...(usedRelaxed && relaxedOptions ? { costing_options: relaxedOptions } : {}), shape_match: 'map_snap',
            trace_options: { search_radius: 30, gps_accuracy: 8, breakage_distance: 3000, interpolation_distance: 10 },
          }) });
          if (attrsResponse.ok) roundabouts = computeRoundaboutExits(await attrsResponse.json(), { legal: !usedRelaxed });
        } catch { /* sin recuento propio */ }
        legs.push(...best.result.trip.legs.map((leg) => applyRoundaboutExits({ ...leg, relaxed: usedRelaxed }, roundabouts)));
        summary = best.result.trip.summary || summary;
      }
      return json(res, 200, { trip: { legs, summary, units: 'kilometers' }, engine: 'valhalla', mode: 'trace_route', chunks: chunks.length, relaxedChunks: relaxed });
    } catch {
      return json(res, 503, { error: 'Motor Valhalla no disponible', fallback: true });
    }
  }

  if (name === 'liveTrail') {
    // Rastro reciente de las corredoras pedidas (solo las que este usuario ve).
    const input = await body(req);
    const visible = new Set(filterForUser(liveRunnersFor(), user, readDbCached().lookups.teams).map((r) => r.id));
    const trails = {};
    for (const id of (Array.isArray(input.ids) ? input.ids : []).slice(0, 60)) {
      if (visible.has(id)) trails[id] = liveTrail.get(id, Number(input.since) || 0);
    }
    return json(res, 200, { trails, step_ms: liveTrail.stepMs, now: Date.now() });
  }
  if (name === 'raceChat') {
    // Chat de carrera de la dirección: una sala por equipo y track con todo el staff.
    const input = await body(req);
    const chatDb = readDb();
    const raceKey = raceKeyOf(input.race_key) || 'general';
    const teamIds = raceChatTeams(chatDb, user, input.team_ids);
    if (!teamIds.length) return json(res, 200, { teams: [], quick: DIRECTOR_QUICK, messages: [], summary: { unread: 0, last: null }, now: Date.now() });
    if (input.action === 'summary') {
      // Con la navegación abierta la sala de esa ruta ya queda activa.
      const rooms = teamIds.map((t) => raceChat.touch(t, raceKey));
      return json(res, 200, { summary: raceChat.summary(rooms), now: Date.now() });
    }
    if (input.action === 'send') {
      const sent = teamIds.map((t) => {
        const room = raceChat.touch(t, raceKey);
        return raceChat.forDirector(raceChat.send(room, {
          sender: 'director', author: user.full_name || user.email, kind: input.kind, text: input.text,
          audioBase64: input.audio_base64 || null, audioMime: input.audio_mime, audioDuration: input.audio_duration,
        }), room);
      });
      return json(res, 200, { message: sent[0], messages: sent });
    }
    const rooms = teamIds.map((t) => raceChat.touch(t, raceKey));
    if (input.read) raceChat.markDirector(rooms, input.read);
    const sinceMs = Number(input.since) || 0;
    const messages = rooms.flatMap((room) => raceChat.list(room, { sinceMs }).map((m) => raceChat.forDirector(m, room)))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const teams = teamIds.map((id) => ({ id, name: (chatDb.Team || []).find((t) => t.id === id)?.name || '' }));
    return json(res, 200, { teams, race_key: raceKey, quick: DIRECTOR_QUICK, messages, summary: raceChat.summary(rooms), now: Date.now() });
  }
  if (name === 'staffChat') {
    // Versiones anteriores de Track4Race (ventana por persona): ahora es el chat
    // de carrera del equipo de esa persona.
    const input = await body(req);
    const chatDb = readDb();
    if (input.action === 'summary') {
      const out = {};
      for (const raw of (Array.isArray(input.deviceIds) ? input.deviceIds : []).slice(0, 50)) {
        const id = String(raw || '').trim().toUpperCase();
        const member = DEVICE_ID.test(id) ? staffMemberFor(chatDb, id) : null;
        if (!member || !userCanManageDevice(chatDb, user, id)) continue;
        const room = raceChat.currentRoom(member.team_id, { recentOnly: true });
        out[id] = { ...raceChat.summary(room ? [room] : []), race_key: room?.race_key || '' };
      }
      return json(res, 200, { summary: out, quick: DIRECTOR_QUICK });
    }
    const deviceId = String(input.deviceId || '').trim().toUpperCase();
    const member = DEVICE_ID.test(deviceId) ? staffMemberFor(chatDb, deviceId) : null;
    if (!member) return json(res, 404, { error: 'Este dispositivo no es de un miembro del staff' });
    if (!userCanManageDevice(chatDb, user, deviceId)) return json(res, 403, { error: 'Solo administradores o el equipo de este miembro del staff' });
    const room = raceChat.touch(member.team_id, input.race_key);
    if (input.action === 'send') {
      const message = raceChat.send(room, {
        sender: 'director', author: user.full_name || user.email, kind: input.kind, text: input.text,
        audioBase64: input.audio_base64 || null, audioMime: input.audio_mime, audioDuration: input.audio_duration,
      });
      return json(res, 200, { message: raceChat.forDirector(message, room) });
    }
    if (input.read) raceChat.markDirector([room], input.read);
    const messages = raceChat.list(room, { sinceMs: Number(input.since) || 0 }).map((m) => raceChat.forDirector(m, room));
    return json(res, 200, { member: { id: member.id, name: member.name, role: member.staff_role || '', device_id: deviceId }, race_key: room.race_key, quick: DIRECTOR_QUICK, messages, now: Date.now() });
  }
  if (name === 'sensorControl') {
    // Panel de Track4Race: ver y mandar órdenes a los sensores de un iPhone.
    const input = await body(req);
    const deviceId = String(input.deviceId || '').trim().toUpperCase();
    if (!DEVICE_ID.test(deviceId)) return json(res, 400, { error: 'Este dispositivo no admite control de sensores (Location4Race o tracker LilyGO)' });
    // Admin o usuario del equipo del corredor al que pertenece el dispositivo.
    // Ver: el equipo del corredor. Dar órdenes (vincular, etc.): además con
    // permiso para gestionar corredores.
    const sensorDb = readDb();
    if (!userCanManageDevice(sensorDb, user, deviceId)) return json(res, 403, { error: 'Solo administradores o el equipo del corredor' });
    if (input.action && input.action !== 'get' && !canManageRunners(sensorDb, user)) return json(res, 403, { error: 'El administrador no te ha dado permiso para gestionar corredores' });
    if (input.action && input.action !== 'get') sensorControl.enqueue(deviceId, input.action, input.sensorIds, user.email);
    return json(res, 200, sensorControl.state(deviceId));
  }
  if (name === 'saveLocation4RaceDevice') {
    const result = await handleLocation4RaceFunction({ name, input: await body(req), user, readDb, writeDb });
    if (result.handled) return json(res, result.status, result.body);
  }
  if (name === 'getGoogleMapsApiKey') {
    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    return apiKey ? json(res, 200, { apiKey }) : json(res, 503, { error: 'GOOGLE_MAPS_API_KEY no configurada' });
  }
  if (name === 'getStreetViewMetadata') {
    const { latitude, longitude } = await body(req);
    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    if (!apiKey) return json(res, 503, { error: 'GOOGLE_MAPS_API_KEY no configurada' });
    if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
      return json(res, 400, { error: 'Coordenadas no válidas' });
    }
    const location = `${Number(latitude)},${Number(longitude)}`;
    const remote = await fetch(`https://maps.googleapis.com/maps/api/streetview/metadata?location=${encodeURIComponent(location)}&key=${encodeURIComponent(apiKey)}`);
    const metadata = await remote.json();
    if (!remote.ok) return json(res, remote.status, { error: metadata.error_message || 'No se pudo comprobar Street View' });
    return json(res, 200, {
      available: metadata.status === 'OK' && Boolean(metadata.pano_id),
      status: metadata.status,
      panoId: metadata.pano_id || null,
      location: metadata.location || null,
      date: metadata.date || null,
    });
  }
  if (name === 'getOpenWeatherApiKey') {
    const apiKey = process.env.OPENWEATHER_TILE_API_KEY;
    return apiKey ? json(res, 200, { apiKey }) : json(res, 503, { error: 'OPENWEATHER_TILE_API_KEY no configurada' });
  }
  if (name === 'getWeatherData') {
    const { latitude, longitude } = await body(req);
    if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
      return json(res, 400, { error: 'Coordenadas no válidas' });
    }
    const parameters = new URLSearchParams({
      latitude: String(Number(latitude)), longitude: String(Number(longitude)), timezone: 'auto', forecast_days: '1', wind_speed_unit: 'kmh',
      current: 'wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,rain,weather_code',
      hourly: 'precipitation_probability,precipitation,rain',
    });
    const remote = await fetch(`https://api.open-meteo.com/v1/forecast?${parameters}`);
    const forecast = await remote.json();
    if (!remote.ok) return json(res, remote.status, { error: forecast.reason || 'No se pudo consultar Open-Meteo' });
    const current = forecast.current || {};
    const hourly = forecast.hourly || {}; const times = hourly.time || [];
    const firstFutureIndex = Math.max(0, times.findIndex((time) => Date.parse(time) >= Date.now()));
    const nextHours = [0, 1, 2].map((offset) => firstFutureIndex + offset).filter((index) => index < times.length);
    const probability = Math.max(0, ...nextHours.map((index) => Number(hourly.precipitation_probability?.[index]) || 0));
    const rainMm = Math.max(0, ...nextHours.map((index) => Number(hourly.rain?.[index] ?? hourly.precipitation?.[index]) || 0));
    const intensity = rainMm >= 2.5 ? 'lluvia intensa' : rainMm >= 0.5 ? 'lluvia moderada' : rainMm > 0 ? 'lluvia ligera' : 'sin lluvia';
    return json(res, 200, {
      success: true,
      data: {
        wind: { speedKmh: Number(current.wind_speed_10m) || 0, direction: Number(current.wind_direction_10m) || 0, gustKmh: Number(current.wind_gusts_10m) || 0 },
        rain: { probability, intensity },
        source: 'Open-Meteo',
      },
    });
  }
  return json(res, 404, { error: `Función ${name} aún no migrada` });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    // CORS: necesario porque la app iOS (Capacitor) carga el bundle desde el
    // esquema "capacitor://localhost" y llama a esta API en otro origen. La
    // autenticación va por header Authorization (no cookies), así que no hace
    // falta Access-Control-Allow-Credentials.
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { status: 'ok' });
    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      // Una sola sesión por usuario: si ya hay otra abierta se avisa (409) y
      // solo se entra si el usuario elige desconectar la otra (force).
      const { email, password, force, device } = await body(req);
      const db = readDb(); const account = db.User.find((u) => u.email === String(email).toLowerCase());
      if (!account || !verify(password, account.password_hash)) return json(res, 401, { error: 'Email o contraseña incorrectos' });
      const current = activeSession(account, { lastSeen: sessionLastSeen });
      if (current && !force) return json(res, 409, { error: 'Ya hay una sesión abierta con este usuario', code: 'session_active', session: current });
      const previousSid = account.session_id;
      const sid = openSession(account, { device });
      writeDb(db);
      if (previousSid) { sessionLastSeen.delete(previousSid); closeReplacedStreams(account.id, sid); }
      return json(res, 200, { token: sign(account, sid), user: publicUser(account) });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const payload = verifyToken(bearer(req));
      if (payload?.sid) {
        const db = readDb(); const account = db.User.find((u) => u.id === payload.id);
        if (account && account.session_id === payload.sid) { closeSession(account); writeDb(db); }
        sessionLastSeen.delete(payload.sid);
        closeReplacedStreams(payload.id, null);
      }
      return json(res, 200, { success: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/forgot-password') {
      const { email } = await body(req); const normalizedEmail = String(email || '').trim().toLowerCase();
      if (!normalizedEmail || !canRequestPasswordReset(req, normalizedEmail)) return json(res, 200, { success: true });
      const db = readDb(); const account = db.User.find((user) => user.email === normalizedEmail);
      if (account) {
        const token = crypto.randomBytes(32).toString('base64url');
        account.password_reset_token_hash = sha256(token);
        account.password_reset_expires_at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
        writeDb(db);
        try { await sendPasswordResetEmail(account.email, token); } catch (error) { console.error('Password reset email failed:', error.message); }
      }
      return json(res, 200, { success: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/reset-password') {
      const { token, password } = await body(req);
      if (typeof password !== 'string' || password.length < 10) return json(res, 400, { error: 'La contraseña debe tener al menos 10 caracteres' });
      const db = readDb(); const tokenHash = sha256(String(token || ''));
      const account = db.User.find((user) => user.password_reset_token_hash === tokenHash && Date.parse(user.password_reset_expires_at || '') > Date.now());
      if (!account) return json(res, 400, { error: 'El enlace no es válido o ha caducado' });
      account.password_hash = hash(password);
      delete account.password_reset_token_hash; delete account.password_reset_expires_at;
      closeSession(account); // la sesión abierta con la contraseña antigua se cierra
      account.updated_date = new Date().toISOString(); writeDb(db);
      return json(res, 200, { success: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/live/runners') return liveRunnersStream(req, res, url);
    // Location4Race (iPhone del corredor): informe de sensores + órdenes pendientes.
    if (req.method === 'POST' && url.pathname === '/api/l4r/sensors') {
      const input = await body(req);
      const deviceId = String(input.device || '').trim().toUpperCase();
      if (!isKnownL4RDevice(deviceId)) return json(res, 404, { error: 'Dispositivo no autorizado' });
      const before = sensorControl.state(deviceId).report?.queued || 0;
      const commands = sensorControl.report(deviceId, input);
      // El mapa se entera al momento de que está recuperando datos (o ya no).
      if ((sensorControl.state(deviceId).report?.queued || 0) !== before) {
        const traccarId = traccarIdForUniqueId(deviceId);
        if (traccarId !== null) broadcastDevices([traccarId]);
      }
      return json(res, 200, { commands });
    }
    // Location4Race: puntos guardados sin cobertura, de golpe (hasta 600 por
    // envío). Van al histórico de actividades y al rastro, no a la posición en vivo.
    if (req.method === 'POST' && url.pathname === '/api/l4r/batch') {
      const input = await body(req);
      const deviceId = String(input.device || '').trim().toUpperCase();
      if (!isKnownL4RDevice(deviceId)) return json(res, 404, { error: 'Dispositivo no autorizado' });
      const reports = Array.isArray(input.reports) ? input.reports.slice(0, 600) : [];
      const traccarId = traccarIdForUniqueId(deviceId);
      const positions = reports.map((r) => positionFromBatch(r, traccarId)).filter(Boolean);
      const { lookups } = readDbCached();
      const owner = activityOwner(traccarId !== null ? traccarLive.devices.get(traccarId) : { uniqueId: deviceId }, lookups);
      for (const position of positions) activityStore.add(position, owner);
      if (traccarId !== null) recordTrail(positions);
      return json(res, 200, { accepted: positions.length, received: reports.length });
    }
    // Location4Race del staff: mensajes con la dirección del equipo.
    if (url.pathname === '/api/l4r/messages' && req.method === 'POST') {
      const input = await body(req);
      const deviceId = String(input.device || '').trim().toUpperCase();
      if (!isKnownL4RDevice(deviceId)) return json(res, 404, { error: 'Dispositivo no autorizado' });
      const member = staffMemberFor(readDb(), deviceId);
      if (!member) {
        const same = (v) => String(v || '').trim().toUpperCase() === deviceId;
        const rider = (readDb().Runner || []).find((r) => same(r.device_id) && r.is_active !== false);
        return json(res, 200, { staff: false, registered: true, name: rider?.name || '', messages: [] });
      }
      // Chat de la carrera que tiene más cerca (ver staffRaceRoom).
      const room = staffRaceRoom(readDb(), member, deviceId);
      const recent = Boolean(room && room.race_key !== 'general');
      if (input.delivered) raceChat.markDevice(room, deviceId, input.delivered, 'delivered');
      if (input.read) raceChat.markDevice(room, deviceId, input.read, 'read');
      const sinceMs = Number(input.since) || 0;
      const messages = raceChat.list(room, { sinceMs, limit: recent ? 500 : 50 }).map((m) => raceChat.forDevice(m, deviceId, room));
      return json(res, 200, { staff: true, name: member.name, role: member.staff_role || '', race_key: room?.race_key || '', quick: STAFF_QUICK, messages, now: Date.now() });
    }
    if (url.pathname === '/api/l4r/messages/send' && req.method === 'POST') {
      const input = await body(req);
      const deviceId = String(input.device || '').trim().toUpperCase();
      if (!isKnownL4RDevice(deviceId)) return json(res, 404, { error: 'Dispositivo no autorizado' });
      const member = staffMemberFor(readDb(), deviceId);
      if (!member) return json(res, 403, { error: 'Este dispositivo no es de un miembro del staff' });
      // Texto, respuesta rápida o mensaje de voz, al chat de carrera de su equipo.
      const room = staffRaceRoom(readDb(), member, deviceId, { create: true });
      const message = raceChat.send(room, {
        sender: 'staff', deviceId, author: member.name, role: member.staff_role || '', kind: input.kind, text: input.text,
        audioBase64: input.audio_base64 || null, audioMime: input.audio_mime, audioDuration: input.audio_duration,
      });
      return json(res, 200, { message: raceChat.forDevice(message, deviceId, room) });
    }
    const staffAudio = url.pathname.match(/^\/api\/(l4r\/messages|staff-chat|race-chat)\/audio\/([0-9a-f-]{36})$/);
    if (staffAudio && req.method === 'GET') {
      const found = raceChat.find(staffAudio[2]);
      if (!found) return json(res, 404, { error: 'Audio no encontrado' });
      if (staffAudio[1] === 'l4r/messages') {
        // Un miembro del staff oye los audios del chat de su equipo.
        const deviceId = String(url.searchParams.get('device') || '').trim().toUpperCase();
        const member = isKnownL4RDevice(deviceId) ? staffMemberFor(readDb(), deviceId) : null;
        if (!member || member.team_id !== found.room.team_id) return json(res, 403, { error: 'Sin acceso a este chat' });
      } else {
        const viewer = session(req) || sessionFromToken(url.searchParams.get('access_token'));
        const teams = viewer ? new Set(teamsForUser(readDb(), viewer).map((t) => t.id)) : new Set();
        if (!viewer || !teams.has(found.room.team_id)) return json(res, 403, { error: 'Sin acceso a este chat' });
      }
      const { message } = found;
      const file = raceChat.audioPath(message);
      if (!file || !fs.existsSync(file)) return json(res, 404, { error: 'Audio no encontrado' });
      return streamAudio(req, res, file, message.audio.mime);
    }
    if (url.pathname.startsWith('/api/race/') && await raceApi.handle(req, res, url)) return;
    const auth = resolveSession(bearer(req));
    const user = auth.user;
    const guestFn = !user && req.method === 'POST' && url.pathname.match(/^\/api\/functions\/([^/]+)$/);
    if (guestFn && GUEST_FUNCTIONS.has(guestFn[1]) && raceApi.guestFromToken(bearer(req))) {
      return await functionsApi(req, res, { id: null, email: null, role: 'race_guest' }, guestFn[1]);
    }
    if (url.pathname.startsWith('/api/') && !user) {
      return auth.reason === 'replaced'
        ? json(res, 401, { error: 'Tu sesión se ha cerrado porque se ha entrado con este usuario en otro dispositivo', code: 'session_replaced' })
        : json(res, 401, { error: 'Autenticación requerida', code: 'auth_required' });
    }
    if (req.method === 'GET' && url.pathname === '/api/auth/me') { const account = readDb().User.find((u) => u.id === user.id); return account ? json(res, 200, publicUser(account)) : json(res, 401, { error: 'Sesión no válida' }); }
    const entity = url.pathname.match(/^\/api\/entities\/([^/]+)\/([^/]+)$/);
    if (req.method === 'POST' && entity) return await entityApi(req, res, user, ...entity.slice(1));
    const fn = url.pathname.match(/^\/api\/functions\/([^/]+)$/);
    if (req.method === 'POST' && fn) return await functionsApi(req, res, user, fn[1]);
    const file = path.join(root, 'dist', url.pathname === '/' ? 'index.html' : url.pathname);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return sendFile(res, file);
    if (fs.existsSync(path.join(root, 'dist', 'index.html'))) return sendFile(res, path.join(root, 'dist', 'index.html'));
    return json(res, 404, { error: 'Compila la app con npm run build antes de iniciar el servidor.' });
  } catch (error) { json(res, error.status || 500, { error: error.message || 'Error interno' }); }
});
server.listen(port, () => console.log(`MIRAT independiente en http://localhost:${port}`));
