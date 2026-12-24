// Control remoto de sensores Bluetooth de Location4Race y de los trackers
// LilyGO (identificados por el IMEI de su módem, 15 cifras).
//
// El administrador deja órdenes (buscar, vincular, olvidar…) para un
// dispositivo L4R-… y la app del iPhone las recoge cada pocos segundos al
// mandar su informe de sensores. El informe (Bluetooth, búsqueda, sensores
// encontrados y vinculados, últimas lecturas) se guarda para que el panel de
// Track4Race lo muestre casi en directo.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEVICE_ID = /^(L4R-[0-9A-F]{32}|\d{15})$/;
export const isTrackerId = (id) => /^\d{15}$/.test(String(id || ''));
export const ACTIONS = new Set(['scan', 'stopScan', 'pair', 'pairBest', 'forget', 'forgetAll']);
// UUID (iPhone) o dirección MAC Bluetooth (tracker LilyGO).
const SENSOR_ID = /^([0-9A-Fa-f-]{36}|([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2})$/;
const MAX_COMMANDS = 20;
const COMMAND_TTL_MS = 15 * 60 * 1000;

const clampText = (value, max = 80) => String(value ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, max);
const sensorKinds = (kinds) => (Array.isArray(kinds) ? kinds : []).filter((k) => ['heart', 'power', 'cadence'].includes(k)).slice(0, 3);

function cleanSensor(sensor) {
  if (!sensor || !SENSOR_ID.test(String(sensor.id || ''))) return null;
  const rssi = Number(sensor.rssi);
  return {
    id: String(sensor.id).toUpperCase(),
    name: clampText(sensor.name) || 'Sensor Bluetooth',
    kinds: sensorKinds(sensor.kinds),
    rssi: Number.isFinite(rssi) ? Math.max(-127, Math.min(20, Math.round(rssi))) : null,
    connected: sensor.connected === true,
  };
}

const cleanNumber = (value, max) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : null;
};

export function sanitizeReport(input = {}) {
  return {
    bluetooth: clampText(input.bluetooth, 24) || 'unknown',
    scanning: input.scanning === true,
    tracking: input.tracking === true,
    appVersion: clampText(input.appVersion, 24),
    platform: clampText(input.platform, 16),
    discovered: (Array.isArray(input.discovered) ? input.discovered : []).map(cleanSensor).filter(Boolean).slice(0, 40),
    paired: (Array.isArray(input.paired) ? input.paired : []).map(cleanSensor).filter(Boolean).slice(0, 10),
    // Puntos guardados sin enviar (sin cobertura) y hora del más antiguo.
    queued: cleanNumber(input.queued, 100000) ?? 0,
    oldestQueued: cleanNumber(input.oldestQueued, 4102444800000),
    telemetry: {
      heartRate: cleanNumber(input.telemetry?.heartRate, 250),
      cadence: cleanNumber(input.telemetry?.cadence, 250),
      power: cleanNumber(input.telemetry?.power, 3000),
    },
  };
}

export class SensorControl {
  constructor({ file = null, now = () => Date.now() } = {}) {
    this.file = file;
    this.now = now;
    this.devices = new Map();
    this.saveTimer = null;
    if (file && fs.existsSync(file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const [id, value] of Object.entries(saved || {})) if (DEVICE_ID.test(id)) this.devices.set(id, value);
      } catch { /* archivo dañado: se empieza de cero */ }
    }
  }

  entry(deviceId) {
    if (!this.devices.has(deviceId)) this.devices.set(deviceId, { commands: [], report: null, reportedAt: null });
    return this.devices.get(deviceId);
  }

  prune(entry) {
    const limit = this.now() - COMMAND_TTL_MS;
    entry.commands = entry.commands.filter((c) => Date.parse(c.createdAt) > limit).slice(-MAX_COMMANDS);
  }

  // Orden desde el panel (administrador).
  enqueue(deviceId, action, sensorIds = [], by = null) {
    if (!DEVICE_ID.test(deviceId)) throw Object.assign(new Error('Identificador de dispositivo no válido'), { status: 400 });
    if (!ACTIONS.has(action)) throw Object.assign(new Error('Acción no válida'), { status: 400 });
    const ids = (Array.isArray(sensorIds) ? sensorIds : []).map((id) => String(id).toUpperCase()).filter((id) => SENSOR_ID.test(id)).slice(0, 10);
    if ((action === 'pair' || action === 'forget') && !ids.length) throw Object.assign(new Error('Elige al menos un sensor'), { status: 400 });
    const entry = this.entry(deviceId);
    this.prune(entry);
    // Una búsqueda nueva sustituye a búsquedas pendientes.
    if (action === 'scan' || action === 'stopScan') entry.commands = entry.commands.filter((c) => c.action !== 'scan' && c.action !== 'stopScan');
    const command = { id: crypto.randomUUID(), action, sensorIds: ids, createdAt: new Date(this.now()).toISOString(), by };
    entry.commands.push(command);
    this.persist();
    return command;
  }

  // Informe de la app: confirma órdenes hechas y devuelve las pendientes.
  report(deviceId, input = {}) {
    if (!DEVICE_ID.test(deviceId)) throw Object.assign(new Error('Identificador de dispositivo no válido'), { status: 400 });
    const entry = this.entry(deviceId);
    const acks = new Set((Array.isArray(input.ack) ? input.ack : []).map(String));
    entry.commands = entry.commands.filter((c) => !acks.has(c.id));
    this.prune(entry);
    entry.report = sanitizeReport(input);
    entry.reportedAt = new Date(this.now()).toISOString();
    this.persist();
    return entry.commands.map(({ id, action, sensorIds }) => ({ id, action, sensorIds }));
  }

  state(deviceId) {
    const entry = this.devices.get(deviceId);
    if (!entry) return { deviceId, report: null, reportedAt: null, pending: [] };
    this.prune(entry);
    return { deviceId, report: entry.report, reportedAt: entry.reportedAt, pending: entry.commands.map(({ id, action, sensorIds, createdAt }) => ({ id, action, sensorIds, createdAt })) };
  }

  persist() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.devices)));
        fs.renameSync(tmp, this.file);
      } catch (error) { console.warn('No se pudo guardar el estado de sensores:', error.message); }
    }, 500);
    this.saveTimer.unref?.();
  }
}
