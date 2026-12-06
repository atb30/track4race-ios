// Una sola sesión abierta por usuario.
//
// Cada inicio de sesión crea un identificador (sid) que se guarda en el
// usuario (User.session_id) y va dentro del token firmado. Un token solo vale
// si su sid es el sesión actual del usuario: al entrar en otro dispositivo
// (y elegir desconectar al otro), el token anterior deja de valer.
import crypto from 'node:crypto';

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // igual que la caducidad del token

export const newSessionId = () => crypto.randomBytes(16).toString('base64url');

// Campos de sesión que nunca se devuelven al cliente.
export const SESSION_FIELDS = ['session_id', 'session_started_at', 'session_device'];

// Sesión abierta del usuario (o null si no tiene o ya caducó).
export function activeSession(account, { now = Date.now(), lastSeen = new Map() } = {}) {
  if (!account?.session_id) return null;
  const started = Date.parse(account.session_started_at || '');
  if (!Number.isFinite(started) || now - started >= SESSION_TTL_MS) return null;
  const seen = lastSeen.get(account.session_id);
  return {
    since: account.session_started_at,
    device: account.session_device || null,
    last_seen: seen ? new Date(seen).toISOString() : null,
  };
}

// ¿Sigue valiendo el token (payload ya verificado) para esta cuenta?
// → 'ok' | 'replaced' (se entró en otro dispositivo o se cerró sesión) | 'unknown_user'
export function checkSession(account, payload) {
  if (!account) return 'unknown_user';
  if (!payload?.sid || payload.sid !== account.session_id) return 'replaced';
  return 'ok';
}

export function openSession(account, { device = '', now = Date.now() } = {}) {
  const sid = newSessionId();
  account.session_id = sid;
  account.session_started_at = new Date(now).toISOString();
  account.session_device = String(device || '').slice(0, 80) || null;
  return sid;
}

export function closeSession(account) {
  for (const field of SESSION_FIELDS) delete account[field];
}
