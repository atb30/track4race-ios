// Corredores en vivo: mapeo Traccar -> corredor de la app, filtro por equipos,
// difusión por SSE y registro del histórico.
import crypto from 'node:crypto';

export function telemetryNumber(attributes, keys) {
  for (const key of keys) {
    const value = Number(attributes?.[key]);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

// Índices de la base de datos para mapear rápido (se reconstruyen solo cuando
// cambia la base de datos: ver `version`).
export function buildLookups(db, version) {
  const appDevices = db.GpsDevice || [];
  return {
    version,
    deviceByImei: new Map(appDevices.map((device) => [String(device.device_imei).trim(), device])),
    runnerById: new Map((db.Runner || []).map((runner) => [runner.id, runner])),
    teamById: new Map((db.Team || []).map((team) => [team.id, team])),
    teams: db.Team || [],
  };
}

// Mismo resultado que el getTraccarData original, más rumbo y tiempos en ms.
export function mapRunner(traccarDevice, position, lookups, now = Date.now()) {
  if (!traccarDevice || !position) return null;
  const appDevice = lookups.deviceByImei.get(String(traccarDevice.uniqueId).trim());
  if (!appDevice) return null;
  const runner = lookups.runnerById.get(appDevice.runner_id);
  const team = lookups.teamById.get(appDevice.team_id || runner?.team_id);
  const lastUpdate = position.fixTime || position.deviceTime || position.serverTime;
  const fixMs = Date.parse(lastUpdate || '');
  const attributes = position.attributes || {};
  return {
    id: appDevice.id, user_name: runner?.name, device_name: traccarDevice.name,
    runner_id: runner?.id || null, member_type: runner?.member_type === 'staff' ? 'staff' : 'rider', staff_role: runner?.staff_role || '',
    latitude: position.latitude, longitude: position.longitude,
    speed: Number(position.speed || 0) * 1.852, elevation: position.altitude,
    bearing: Number.isFinite(Number(position.course)) ? Number(position.course) : null,
    last_update: lastUpdate, fix_time_ms: Number.isFinite(fixMs) ? fixMs : null,
    team_id: team?.id || 'unassigned', team_name: team?.name || 'Sin Equipo',
    color: appDevice.color || team?.color || '#3b82f6', device_imei: traccarDevice.uniqueId,
    power_watts: telemetryNumber(attributes, ['power', 'powerWatts', 'watts']),
    heart_rate_bpm: telemetryNumber(attributes, ['heartRate', 'heart_rate', 'pulse', 'bpm']),
    cadence_rpm: telemetryNumber(attributes, ['cadence', 'cadenceRpm', 'rpm']),
    battery_level: telemetryNumber(attributes, ['batteryLevel', 'battery']),
    is_online: traccarDevice.status === 'online',
    position_age_seconds: Number.isFinite(fixMs) ? Math.max(0, Math.round((now - fixMs) / 1000)) : null,
    has_fresh_position: Number.isFinite(fixMs) ? now - fixMs < 10 * 60 * 1000 : false,
  };
}

// Equipos visibles para un usuario: todos si es admin; si no, los equipos que
// le incluyen en allowed_user_emails (mismo criterio que la app).
export function allowedTeamIds(user, teams) {
  if (!user || user.role === 'admin') return null; // null = sin filtro
  return new Set(teams.filter((team) => Array.isArray(team.allowed_user_emails) && team.allowed_user_emails.includes(user.email)).map((team) => team.id));
}

export function filterForUser(runners, user, teams) {
  const allowed = allowedTeamIds(user, teams);
  return allowed ? runners.filter((runner) => allowed.has(runner.team_id)) : runners;
}

// Conexiones SSE abiertas.
export class SseHub {
  constructor({ heartbeatMs = 15000 } = {}) {
    this.clients = new Set();
    this.heartbeat = setInterval(() => this.broadcastRaw('ping', { t: Date.now() }), heartbeatMs);
    this.heartbeat.unref?.();
  }

  add(client) { this.clients.add(client); }
  remove(client) { this.clients.delete(client); }

  static write(res, event, data) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  broadcastRaw(event, data) {
    for (const client of this.clients) {
      try { SseHub.write(client.res, event, data); } catch { this.clients.delete(client); }
    }
  }

  // Envía a cada cliente solo los corredores que puede ver.
  broadcastRunners(runners, teams) {
    if (!runners.length) return;
    for (const client of this.clients) {
      const visible = filterForUser(runners, client.user, teams);
      if (!visible.length) continue;
      try { SseHub.write(client.res, 'update', { runners: visible, serverTime: Date.now() }); } catch { this.clients.delete(client); }
    }
  }

  activeRouteIds(now = Date.now()) {
    const ids = new Set();
    for (const client of this.clients) if (client.routeId) ids.add(client.routeId);
    return ids;
  }
}

// Rutas con alguien mirando (SSE o consultas a getTraccarData en los últimos 2 min).
export class ActiveRoutes {
  constructor({ ttlMs = 120000 } = {}) { this.ttlMs = ttlMs; this.seen = new Map(); }
  touch(routeId, now = Date.now()) { if (routeId) this.seen.set(routeId, now); }
  list(extra = [], now = Date.now()) {
    const ids = new Set(extra);
    for (const [id, at] of this.seen) {
      if (now - at <= this.ttlMs) ids.add(id); else this.seen.delete(id);
    }
    return [...ids];
  }
}

export function historyRecord(runner, routeId, now = new Date()) {
  const recordedAt = runner.last_update || now.toISOString();
  return {
    id: crypto.randomUUID(), runner_id: runner.id, route_id: routeId,
    day: String(recordedAt).slice(0, 10), recorded_at: recordedAt,
    latitude: runner.latitude, longitude: runner.longitude,
    power_watts: runner.power_watts, heart_rate_bpm: runner.heart_rate_bpm, cadence_rpm: runner.cadence_rpm,
    speed: runner.speed, elevation: runner.elevation, created_date: now.toISOString(),
  };
}
