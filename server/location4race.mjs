import crypto from 'node:crypto';

const LOCATION4RACE_ID = /^L4R-[0-9A-F]{32}$/i;
const LOCATION4RACE_SOURCE = 'location4race';

function normalizeIdentifier(value) {
  return String(value || '').trim().toUpperCase();
}

function traccarConfig() {
  const endpoint = String(process.env.TRACCAR_URL || '').trim().replace(/\/$/, '');
  const username = String(process.env.TRACCAR_USER || '').trim();
  const password = String(process.env.TRACCAR_PASSWORD || '');
  if (!endpoint || !username || !password) return null;

  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw Object.assign(new Error('TRACCAR_URL no es una URL válida'), { status: 503 });
  }
  const localHttp = url.protocol === 'http:' && ['127.0.0.1', '::1', 'localhost', 'host.docker.internal'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) {
    throw Object.assign(new Error('Traccar debe configurarse mediante HTTPS o un túnel local seguro'), { status: 503 });
  }
  return { endpoint: url.toString().replace(/\/$/, ''), username, password };
}

async function traccarRequest(config, pathname, options = {}) {
  const response = await fetch(new URL(pathname, `${config.endpoint}/`), {
    ...options,
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`).toString('base64')}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.message || payload?.error || `Traccar respondió HTTP ${response.status}`;
    throw Object.assign(new Error(message), { status: response.status >= 500 ? 503 : 502 });
  }
  return payload;
}

function isVisibleDevice(device) {
  if (device.is_active === false || !device.runner_id || !device.team_id) return false;
  return device.source !== LOCATION4RACE_SOURCE || device.authorization_status === 'authorized';
}

function isRecent(date, minutes = 10) {
  const value = Date.parse(date || '');
  return Number.isFinite(value) && Date.now() - value < minutes * 60 * 1000;
}

function batteryLevel(position) {
  const value = position?.attributes?.batteryLevel ?? position?.attributes?.battery ?? null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

async function fetchTraccarOverview(db, user) {
  const config = traccarConfig();
  if (!config) {
    return {
      data: [],
      summary: {
        total_traccar_devices: 0,
        matched_app_devices: 0,
        onlineDevices: 0,
        devices_with_fresh_positions: 0,
        error: 'La conexión segura con Traccar todavía no está configurada.',
      },
    };
  }

  const [traccarDevices, positions] = await Promise.all([
    traccarRequest(config, '/api/devices'),
    traccarRequest(config, '/api/positions'),
  ]);
  const positionByDeviceId = new Map((Array.isArray(positions) ? positions : []).map((position) => [String(position.deviceId), position]));
  const runnerById = new Map(db.Runner.map((runner) => [runner.id, runner]));
  const teamById = new Map(db.Team.map((team) => [team.id, team]));
  const allowedTeamIds = user.role === 'admin'
    ? null
    : new Set(db.Team.filter((team) => Array.isArray(team.allowed_user_emails) && team.allowed_user_emails.includes(user.email)).map((team) => team.id));
  const appDevicesByIdentifier = new Map(
    db.GpsDevice.filter((device) => isVisibleDevice(device) && (!allowedTeamIds || allowedTeamIds.has(device.team_id)))
      .map((device) => [String(device.device_imei), device]),
  );

  const data = (Array.isArray(traccarDevices) ? traccarDevices : []).flatMap((traccarDevice) => {
    const device = appDevicesByIdentifier.get(String(traccarDevice.uniqueId));
    const runner = device && runnerById.get(device.runner_id);
    if (!device || !runner || runner.is_active === false) return [];
    const position = positionByDeviceId.get(String(traccarDevice.id));
    const positionTime = position?.fixTime || position?.deviceTime || traccarDevice.lastUpdate || null;
    return [{
      id: device.id,
      traccar_device_id: traccarDevice.id,
      device_imei: device.device_imei,
      device_name: device.device_name || traccarDevice.name,
      user_name: runner.name,
      runner_id: runner.id,
      team_id: device.team_id,
      team_name: teamById.get(device.team_id)?.name || 'Sin equipo',
      color: device.color || '#3b82f6',
      latitude: Number(position?.latitude),
      longitude: Number(position?.longitude),
      elevation: Number(position?.altitude) || 0,
      speed: Math.round((Number(position?.speed) || 0) * 1.852 * 10) / 10,
      battery_level: batteryLevel(position),
      last_update: positionTime,
      is_online: traccarDevice.status === 'online' || isRecent(positionTime, 2),
    }];
  }).filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude));

  return {
    data,
    summary: {
      total_traccar_devices: Array.isArray(traccarDevices) ? traccarDevices.length : 0,
      matched_app_devices: data.length,
      onlineDevices: data.filter((row) => row.is_online).length,
      devices_with_fresh_positions: data.filter((row) => isRecent(row.last_update)).length,
    },
  };
}

async function ensureTraccarDevice(identifier, name) {
  const config = traccarConfig();
  if (!config) throw Object.assign(new Error('Configura la conexión segura con Traccar antes de autorizar el dispositivo.'), { status: 503 });
  const devices = await traccarRequest(config, '/api/devices');
  const existing = (Array.isArray(devices) ? devices : []).find((device) => String(device.uniqueId) === identifier);
  if (existing) return existing;
  return traccarRequest(config, '/api/devices', {
    method: 'POST',
    body: JSON.stringify({ name, uniqueId: identifier }),
  });
}

function assertAdmin(user) {
  if (user.role !== 'admin') throw Object.assign(new Error('Solo administradores'), { status: 403 });
}

function deviceName(input, identifier) {
  const name = String(input.device_name || '').trim();
  return name || `Location4Race ${identifier.slice(-6)}`;
}

function interval(input, fallback = 30) {
  const value = Number(input.report_interval);
  return [10, 20, 30].includes(value) ? value : fallback;
}

export async function handleLocation4RaceFunction({ name, input, user, readDb, writeDb }) {
  if (name === 'getTraccarData') {
    const overview = await fetchTraccarOverview(readDb(), user);
    return { handled: true, status: 200, body: { data: overview } };
  }

  if (name !== 'saveLocation4RaceDevice') return { handled: false };
  assertAdmin(user);
  const identifier = normalizeIdentifier(input.identifier || input.device_imei);
  if (!LOCATION4RACE_ID.test(identifier)) {
    throw Object.assign(new Error('El identificador debe tener el formato L4R- seguido de 32 caracteres hexadecimales.'), { status: 400 });
  }
  const db = readDb();
  const current = input.id ? db.GpsDevice.find((device) => device.id === input.id) : null;
  const duplicate = db.GpsDevice.find((device) => String(device.device_imei).toUpperCase() === identifier && device.id !== current?.id);
  if (duplicate) throw Object.assign(new Error('Ese identificador ya está registrado.'), { status: 409 });
  if (current && current.source && current.source !== LOCATION4RACE_SOURCE) {
    throw Object.assign(new Error('Este dispositivo no es de tipo Location4Race.'), { status: 400 });
  }

  const now = new Date().toISOString();
  const record = {
    ...(current || { id: crypto.randomUUID(), created_date: now, created_by: user.email }),
    source: LOCATION4RACE_SOURCE,
    device_imei: identifier,
    device_name: deviceName(input, identifier),
    color: String(input.color || current?.color || '#3b82f6'),
    report_interval: interval(input, current?.report_interval || 30),
    is_active: input.is_active !== false,
    updated_date: now,
  };

  if (!input.authorize) {
    record.authorization_status = current?.authorization_status || 'pending';
    const index = current ? db.GpsDevice.findIndex((device) => device.id === current.id) : -1;
    if (index >= 0) db.GpsDevice[index] = record; else db.GpsDevice.push(record);
    writeDb(db);
    return { handled: true, status: current ? 200 : 201, body: { device: record, message: 'Identificador guardado como pendiente de autorización.' } };
  }

  const runner = db.Runner.find((candidate) => candidate.id === input.runner_id);
  const team = db.Team.find((candidate) => candidate.id === input.team_id);
  if (!runner || !team) throw Object.assign(new Error('Selecciona un corredor y un equipo válidos para autorizar el dispositivo.'), { status: 400 });

  const traccarDevice = await ensureTraccarDevice(identifier, record.device_name);
  for (const other of db.GpsDevice) {
    if (other.id !== record.id && other.runner_id === runner.id && other.is_active !== false) {
      other.runner_id = '';
      other.updated_date = now;
    }
  }
  record.runner_id = runner.id;
  record.team_id = team.id;
  record.authorization_status = 'authorized';
  record.authorized_at = now;
  record.authorized_by = user.email;
  record.traccar_device_id = traccarDevice.id;
  record.traccar_registered_at = now;
  const index = current ? db.GpsDevice.findIndex((device) => device.id === current.id) : -1;
  if (index >= 0) db.GpsDevice[index] = record; else db.GpsDevice.push(record);
  const runnerIndex = db.Runner.findIndex((candidate) => candidate.id === runner.id);
  db.Runner[runnerIndex] = { ...runner, device_id: identifier, updated_date: now };
  writeDb(db);
  return { handled: true, status: current ? 200 : 201, body: { device: record, message: 'Dispositivo autorizado, asociado y dado de alta en Traccar.' } };
}
