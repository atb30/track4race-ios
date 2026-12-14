// Carga los datos de demostración en un servidor Track4Race recién arrancado.
// Uso: node scripts/docs/seed.mjs <api> <adminEmail> <adminPassword>  → imprime JSON con ids y cuentas.
import fs from 'node:fs';
import { buildGpx, trackDataFromPoints } from '../../src/lib/gpxTrackData.mjs';
import { route, routePoints, riders, team, pointAt } from './demoData.mjs';

const [api, adminEmail, adminPassword] = process.argv.slice(2);
async function call(path, body, token) {
  const r = await fetch(api + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const login = async (email, password) => (await call('/api/auth/login', { email, password, force: true, device: 'Ordenador · navegador' })).token;
const admin = await login(adminEmail, adminPassword);
const entity = (name, action, input) => call(`/api/entities/${name}/${action}`, input, admin);

const accounts = {
  admin: { email: adminEmail, password: adminPassword },
  director: { email: 'director@equipo-demo.es', password: 'DemoDirector2026!' },
  organizer: { email: 'organizacion@vuelta-demo.es', password: 'DemoOrganiza2026!' },
};
await entity('User', 'create', { data: { email: accounts.director.email, password: accounts.director.password, full_name: 'Marta Sánchez (Directora deportiva)', role: 'user', can_upload_routes: true, can_manage_runners: true } });

// Tipos de punto de interés (iconos sencillos de demostración).
const icon = (color, letter) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="${color}" stroke="white" stroke-width="3"/><text x="20" y="26" font-family="Arial" font-weight="700" font-size="17" fill="white" text-anchor="middle">${letter}</text></svg>`);
const types = {};
for (const [key, name, color, letter] of [
  ['feed', 'Avituallamiento', '#16A34A', 'A'], ['sprint', 'Meta volante', '#2563EB', 'S'], ['kom', 'Puerto de montaña', '#DC2626', 'M'],
  ['danger', 'Zona peligrosa', '#F59E0B', '!'], ['bottle', 'Zona de bidones', '#0891B2', 'B'], ['finish', 'Último kilómetro', '#111827', '1'],
]) types[key] = (await entity('PoiType', 'create', { data: { name, description: '', color, icon_url: icon(color, letter), show_in_profile: true } })).id;

// Rutas: la etapa (ruta real de ejemplo), la vuelta y un reconocimiento corto.
const reverse = trackDataFromPoints([...routePoints].reverse());
const shortPts = routePoints.slice(0, 200);
const tracks = {};
for (const [key, name, description, data, pts, active] of [
  ['stage1', 'Etapa 1 · Salamanca – San Cristóbal', 'Etapa en línea, 13,8 km. Salida neutralizada en la avenida de la Merced.', route, routePoints, true],
  ['stage2', 'Etapa 2 · San Cristóbal – Salamanca', 'Recorrido inverso de la etapa 1.', reverse, [...routePoints].reverse(), false],
  ['recon', 'Reconocimiento · Final de etapa', 'Últimos kilómetros para reconocer la llegada.', trackDataFromPoints(shortPts), shortPts, false],
]) {
  tracks[key] = (await entity('GpxTrack', 'create', { data: { name, description, gpx_data: buildGpx(name, pts.map((p) => [p.lng, p.lat, p.elevation])), ...data, is_active: active, allowed_user_emails: [accounts.director.email] } })).id;
}

// Puntos de interés de la etapa 1.
for (const [type, name, km] of [['sprint', 'Meta volante · Villares', 3.0], ['bottle', 'Zona de bidones', 4.6], ['feed', 'Avituallamiento', 6.4], ['danger', 'Curva peligrosa · bajada', 8.2], ['kom', 'Alto de San Cristóbal (3.ª)', 9.7], ['finish', 'Último kilómetro', 12.8]]) {
  const p = pointAt(km);
  await entity('Poi', 'create', { data: { name, description: '', gpx_track_id: tracks.stage1, poi_type_id: types[type], distance_from_start: km * 1000, latitude: p.lat, longitude: p.lng, elevation: Math.round(p.elevation) } });
}

// Equipo, corredoras y dispositivos.
const teamId = (await entity('Team', 'create', { data: { ...team, description: 'Equipo de demostración', is_active: true, allowed_user_emails: [accounts.director.email] } })).id;
const colors = ['#2563EB', '#16A34A', '#DC2626', '#9333EA'];
const runners = [];
for (const [i, r] of riders.entries()) {
  const runner = await entity('Runner', 'create', { data: { name: r.name, device_id: r.device, team_id: teamId, phone_number: '', notes: r.kind, is_active: true, ftp_watts: r.ftp, weight_kg: r.weight } });
  runners.push(runner.id);
  await entity('GpsDevice', 'create', { data: { device_imei: r.device, device_name: r.name, runner_id: runner.id, team_id: teamId, report_interval: r.kind === 'LilyGO' ? 1 : 1, is_active: true, color: colors[i], configuration_status: 'configured' } });
}

// Carrera con sus etapas, organizadora y mensajes.
await call('/api/race/admin', { action: 'create-organizer', email: accounts.organizer.email, password: accounts.organizer.password, full_name: 'Organización Vuelta Demo' }, admin);
const today = new Date().toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const race = (await call('/api/race/admin', { action: 'create', race: { name: 'Vuelta Demo a La Armuña', code: 'ARMUNA26', organizer_name: 'Organización Vuelta Demo', starts_on: today, ends_on: tomorrow, organizer_emails: [accounts.organizer.email] } }, admin)).race;
await call('/api/race/admin', { action: 'update', race_id: race.id, patch: { stage_ids: [tracks.stage1, tracks.stage2], current_stage_id: tracks.stage1 } }, admin);
const org = await login(accounts.organizer.email, accounts.organizer.password);
for (const [kind, text, km] of [
  ['info', 'Salida neutralizada hasta el km 0,5. Paso controlado por la avenida de la Merced.', 0.5],
  ['warn', 'Obras en la SA-605 a la altura de Villares: estrechamiento de calzada.', 3.2],
  ['urg', 'Caída en el km 8. Ambulancia en ruta: circulad por la izquierda.', 8.0],
  ['info', 'Grupo de 3 corredoras con 25 s de ventaja sobre el pelotón.', null],
]) await call('/api/race/admin', { action: 'send', race_id: race.id, message: { kind, text, ...(km !== null ? { km } : {}) } }, org);

// El equipo entra en la carrera con su cuenta.
const director = await login(accounts.director.email, accounts.director.password);
await call('/api/race/join-account', { code: race.code }, director).catch((e) => console.error(e.message));

fs.writeFileSync(process.env.SEED_OUT || 'seed.json', JSON.stringify({ accounts, tracks, teamId, runners, race: { id: race.id, code: race.code } }, null, 2));
console.log('seed ok');
