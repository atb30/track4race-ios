// "Mi equipo": un usuario (no admin) ve los corredores de los equipos a los
// que está asociado (Team.allowed_user_emails) y, si el admin le ha dado
// permiso (User.can_manage_runners), puede añadirlos y borrarlos. Al guardar un
// corredor con su dispositivo, este se da de alta en Traccar y en Track4Race
// (GpsDevice), igual que hace el administrador en Corredores y equipos.
import crypto from 'node:crypto';

// member_type: 'rider' (corredora) o 'staff' (auxiliar, mecánico…, con staff_role).
const RUNNER_FIELDS = ['name', 'team_id', 'device_id', 'phone_number', 'notes', 'is_active', 'ftp_watts', 'weight_kg', 'member_type', 'staff_role'];
// FTP (W) y peso (kg): número positivo o vacío.
const positiveOrNull = (value) => { const number = Number(value); return value === '' || value === null || value === undefined || !Number.isFinite(number) || number <= 0 ? null : number; };
const sameId = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();

export function teamsForUser(db, user) {
  if (!user) return [];
  if (user.role === 'admin') return db.Team || [];
  const email = String(user.email || '').toLowerCase();
  return (db.Team || []).filter((team) => Array.isArray(team.allowed_user_emails) && team.allowed_user_emails.some((e) => String(e).toLowerCase() === email));
}

// ¿Puede este usuario manejar el dispositivo (p. ej. sus sensores)?
export function userCanManageDevice(db, user, deviceId) {
  if (user?.role === 'admin') return true;
  const ids = new Set(teamsForUser(db, user).map((t) => t.id));
  if (!ids.size) return false;
  return (db.Runner || []).some((r) => sameId(r.device_id, deviceId) && ids.has(r.team_id))
    || (db.GpsDevice || []).some((d) => sameId(d.device_imei, deviceId) && ids.has(d.team_id));
}

const fail = (status, error) => ({ handled: true, status, body: { error } });

// Permiso para añadir/editar/borrar corredores y dispositivos de sus equipos.
// Se lee de la base de datos (no del token) para que el admin lo pueda
// quitar o dar al momento.
export function canManageRunners(db, user) {
  if (user?.role === 'admin') return true;
  const account = (db.User || []).find((u) => u.id === user?.id);
  return account?.can_manage_runners === true;
}

function snapshot(db, teams, user) {
  const ids = new Set(teams.map((t) => t.id));
  const runners = (db.Runner || []).filter((r) => ids.has(r.team_id));
  const runnerIds = new Set(runners.map((r) => r.id));
  const devices = (db.GpsDevice || []).filter((d) => ids.has(d.team_id) || runnerIds.has(d.runner_id));
  return {
    teams: teams.map(({ id, name, color, description }) => ({ id, name, color, description })),
    runners,
    devices,
    canManage: canManageRunners(db, user),
  };
}

export async function handleTeamRunnersFunction({ name, input = {}, user, readDb, writeDb, registerDevice, now = () => new Date().toISOString() }) {
  if (name !== 'teamRunners') return { handled: false };
  const db = readDb();
  const teams = teamsForUser(db, user);
  const teamIds = new Set(teams.map((t) => t.id));
  const action = input.action || 'list';
  if (action === 'list') return { handled: true, status: 200, body: snapshot(db, teams, user) };
  if (!teams.length) return fail(403, 'No tienes ningún equipo asociado');
  if (!canManageRunners(db, user)) return fail(403, 'El administrador no te ha dado permiso para gestionar corredores');

  if (action === 'saveRunner') {
    const raw = input.runner || {};
    const data = {};
    for (const field of RUNNER_FIELDS) if (field in raw) data[field] = raw[field];
    data.name = String(data.name || '').trim();
    data.device_id = String(data.device_id || '').trim();
    data.is_active = data.is_active !== false;
    if ('ftp_watts' in data) data.ftp_watts = positiveOrNull(data.ftp_watts);
    if ('weight_kg' in data) data.weight_kg = positiveOrNull(data.weight_kg);
    if ('member_type' in data) data.member_type = data.member_type === 'staff' ? 'staff' : 'rider';
    if ('staff_role' in data) data.staff_role = String(data.staff_role || '').trim().slice(0, 40);
    if (!data.name) return fail(400, 'El nombre es obligatorio');
    if (!data.device_id) return fail(400, 'El ID del dispositivo es obligatorio');
    if (!teamIds.has(data.team_id)) return fail(403, 'Ese equipo no es tuyo');

    const existing = raw.id ? db.Runner.find((r) => r.id === raw.id) : null;
    if (raw.id && (!existing || !teamIds.has(existing.team_id))) return fail(404, 'Corredor no encontrado');

    // Un dispositivo solo puede ser de un corredor.
    const otherRunner = db.Runner.find((r) => r.id !== existing?.id && sameId(r.device_id, data.device_id));
    const deviceRecord = db.GpsDevice.find((d) => sameId(d.device_imei, data.device_id));
    const deviceOwnedElsewhere = deviceRecord && deviceRecord.runner_id && deviceRecord.runner_id !== existing?.id
      && db.Runner.some((r) => r.id === deviceRecord.runner_id);
    if (otherRunner || deviceOwnedElsewhere) return fail(409, 'Ese dispositivo ya está asignado a otro corredor');

    // Alta en Traccar (si falla, el corredor queda guardado y se avisa).
    let traccarWarning = null;
    try {
      const result = await registerDevice({ uniqueId: data.device_id, name: data.name, category: 'gps' });
      if (result.status >= 300) traccarWarning = result.body?.error || 'No se pudo dar de alta en Traccar';
    } catch (error) {
      traccarWarning = error?.message || 'No se pudo dar de alta en Traccar';
    }

    const stamp = now();
    let runner;
    if (existing) {
      const previousDevice = existing.device_id;
      Object.assign(existing, data, { updated_date: stamp });
      runner = existing;
      // Si cambia el dispositivo, el anterior deja de estar autorizado.
      if (previousDevice && !sameId(previousDevice, data.device_id)) {
        db.GpsDevice = db.GpsDevice.filter((d) => !(sameId(d.device_imei, previousDevice) && d.runner_id === existing.id));
      }
    } else {
      runner = { ...data, id: crypto.randomUUID(), created_date: stamp, updated_date: stamp, created_by: user.email };
      db.Runner.push(runner);
    }

    const team = teams.find((t) => t.id === data.team_id);
    const devicePayload = {
      device_imei: data.device_id,
      device_name: deviceRecord?.device_name || data.name,
      runner_id: runner.id,
      team_id: data.team_id,
      report_interval: deviceRecord?.report_interval || 30,
      is_active: data.is_active,
      color: deviceRecord?.color || team?.color || '#3b82f6',
      configuration_status: 'configured',
    };
    if (deviceRecord) Object.assign(deviceRecord, devicePayload, { updated_date: stamp });
    else db.GpsDevice.push({ ...devicePayload, id: crypto.randomUUID(), created_date: stamp, updated_date: stamp, created_by: user.email });

    writeDb(db);
    return { handled: true, status: 200, body: { runner, traccarWarning, ...snapshot(db, teams, user) } };
  }

  if (action === 'deleteRunner') {
    const runner = db.Runner.find((r) => r.id === input.id);
    if (!runner || !teamIds.has(runner.team_id)) return fail(404, 'Corredor no encontrado');
    db.Runner = db.Runner.filter((r) => r.id !== runner.id);
    // Su dispositivo deja de estar autorizado en Track4Race (en Traccar se conserva).
    db.GpsDevice = db.GpsDevice.filter((d) => d.runner_id !== runner.id);
    writeDb(db);
    return { handled: true, status: 200, body: { success: true, ...snapshot(db, teams, user) } };
  }

  return fail(400, 'Acción desconocida');
}
