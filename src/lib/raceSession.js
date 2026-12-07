// Modo carrera en la app: sesión de invitado (equipo que entra solo con el
// código) y llamadas a /api/race/*.
import { API_BASE_URL } from '@/lib/api-base';

const USER_TOKEN_KEY = 'mirat_access_token';
const GUEST_KEY = 'track4race:race-guest';

export function getGuestSession() {
  try {
    const value = JSON.parse(localStorage.getItem(GUEST_KEY) || 'null');
    return value?.token ? value : null;
  } catch { return null; }
}
export function setGuestSession(session) {
  try { localStorage.setItem(GUEST_KEY, JSON.stringify(session)); } catch { /* sin almacenamiento */ }
}
export function clearGuestSession() {
  try { localStorage.removeItem(GUEST_KEY); localStorage.removeItem('mirat_static_cache'); } catch { /* nada */ }
}
export const guestToken = () => getGuestSession()?.token || null;
// Token para las llamadas de carrera: el de la cuenta si hay sesión; si no, el de invitado.
export const raceAuthToken = () => localStorage.getItem(USER_TOKEN_KEY) || guestToken();

export async function raceRequest(route, data = {}, { token = raceAuthToken() } = {}) {
  const response = await fetch(`${API_BASE_URL}/api/race/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(data),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || 'Error de servidor'), { status: response.status, data: body });
  return body;
}

export const lookupRace = (code) => raceRequest('lookup', { code }, { token: null });
export async function joinRaceAsGuest(code, teamName, device) {
  const result = await raceRequest('join', { code, team_name: teamName, device }, { token: null });
  setGuestSession({ token: result.token, race_id: result.race.id, race_name: result.race.name, team_name: result.guest.team_name, guest_id: result.guest.id });
  return result;
}
export const guestMe = () => raceRequest('me', {}, { token: guestToken() });
export const raceState = (raceId, since) => raceRequest('state', { race_id: raceId, since });
export const raceStage = (raceId, stageId) => raceRequest('stage', { race_id: raceId, stage_id: stageId });
export const raceMark = (raceId, messageIds, type = 'seen') => raceRequest('mark', { race_id: raceId, message_ids: messageIds, type });
export const joinRaceWithAccount = (code, preview = false) => raceRequest('join-account', { code, preview });
export const myRaces = () => raceRequest('mine');
export const leaveRace = (raceId) => raceRequest('leave', { race_id: raceId });
export const raceAdmin = (action, data = {}) => raceRequest('admin', { action, ...data });
export const raceAudioUrl = (raceId, messageId) =>
  `${API_BASE_URL}/api/race/audio/${messageId}?race_id=${encodeURIComponent(raceId)}&access_token=${encodeURIComponent(raceAuthToken() || '')}`;

// Código desde un enlace (track4race.com/c/SALA-27) o texto suelto.
export function codeFromText(text) {
  const value = String(text || '').trim();
  const link = value.match(/\/c\/([A-Za-z0-9-]{2,17})/);
  return (link ? link[1] : value).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 17);
}
export const raceLink = (code) => `https://track4race.com/c/${code}`;

// Día corto en español: "12–14 abr".
export function raceDates(race, en = false) {
  const fmt = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(en ? 'en-GB' : 'es-ES', { day: 'numeric', month: 'short' });
  if (race?.starts_on && race?.ends_on && race.starts_on !== race.ends_on) return `${fmt(race.starts_on)} – ${fmt(race.ends_on)}`;
  if (race?.starts_on) return fmt(race.starts_on);
  return '';
}
