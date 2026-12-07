import { API_BASE_URL } from '@/lib/api-base';

const TOKEN_KEY = 'mirat_access_token';
export const LOGOUT_REASON_KEY = 'track4race:logout-reason';

// Sesión única por usuario: si el servidor dice que otra persona ha entrado
// con este usuario en otro dispositivo, se sale a la pantalla de acceso con
// el aviso (lo muestra Login).
export function handleSessionReplaced(status, body) {
  if (status !== 401 || body?.code !== 'session_replaced') return false;
  localStorage.removeItem(TOKEN_KEY);
  try { sessionStorage.setItem(LOGOUT_REASON_KEY, 'replaced'); } catch { /* sin almacenamiento */ }
  if (!window.location.pathname.startsWith('/login')) window.location.assign('/login');
  return true;
}

// Nombre corto del dispositivo para el aviso de "sesión abierta en…".
export function deviceLabel() {
  const ua = navigator.userAgent || '';
  const native = Boolean(window.Capacitor?.isNativePlatform?.());
  const kind = /iPad/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document) ? 'iPad'
    : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'Ordenador';
  return `${kind} · ${native ? 'app' : 'navegador'}`;
}

// Equipo que entró solo con el código de una carrera (ver lib/raceSession.js):
// su token sirve para unas pocas funciones (tiempo, navegación).
function guestRaceToken() {
  try { return JSON.parse(localStorage.getItem('track4race:race-guest') || 'null')?.token || null; } catch { return null; }
}

async function request(path, options = {}) {
  const token = localStorage.getItem(TOKEN_KEY) || (path.startsWith('/api/functions/') ? guestRaceToken() : null);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  handleSessionReplaced(response.status, body);
  if (!response.ok) throw Object.assign(new Error(body.error || 'Error de servidor'), { status: response.status, data: body });
  return body;
}

export const base44 = {
  auth: {
    me: () => request('/api/auth/me'),
    // Si ya hay otra sesión abierta con este usuario lanza un error con
    // status 409 y data.session; con { force: true } desconecta la otra.
    async login(email, password, { force = false } = {}) {
      const result = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password, force, device: deviceLabel() }) });
      localStorage.setItem(TOKEN_KEY, result.token);
      return result.user;
    },
    forgotPassword: (email) => request('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
    resetPassword: (token, password) => request('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) }),
    // Cierra la sesión también en el servidor (libera el usuario para otro dispositivo).
    async logout(redirect) {
      const token = localStorage.getItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
      if (token) {
        await fetch(`${API_BASE_URL}/api/auth/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: '{}', keepalive: true }).catch(() => {});
      }
      if (redirect) window.location.assign('/login');
    },
    redirectToLogin() { window.location.assign('/login'); },
  },
  functions: {
    async invoke(name, data = {}) {
      const result = await request(`/api/functions/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(data) });
      return { data: result };
    },
  },
  appLogs: { logUserInApp: async () => undefined },
};
