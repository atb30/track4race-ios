import React, { createContext, useContext, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { clearGuestSession, getGuestSession, guestMe } from '@/lib/raceSession';

// Usuario "de invitado" del modo carrera: role 'race_guest', sin email.
async function guestUser() {
  const session = getGuestSession();
  if (!session) return null;
  try {
    const { guest, race } = await guestMe();
    return { id: `race-guest:${guest.id}`, role: 'race_guest', email: null, full_name: guest.team_name, team_name: guest.team_name, race };
  } catch (error) {
    // Acceso quitado o carrera terminada: fuera. Sin conexión: se mantiene.
    if (error?.status === 401 || error?.status === 403 || error?.status === 404 || error?.status === 410) { clearGuestSession(); return null; }
    return { id: `race-guest:${session.guest_id}`, role: 'race_guest', email: null, full_name: session.team_name, team_name: session.team_name, race: { id: session.race_id, name: session.race_name, stages: [] }, offline: true };
  }
}

const AuthContext = createContext();
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const checkUserAuth = async () => {
    setIsLoadingAuth(true);
    try { setUser(await base44.auth.me()); } catch {
      // Sin cuenta: ¿equipo que entró en una carrera con el código?
      setUser(await guestUser());
    } finally { setIsLoadingAuth(false); }
  };
  useEffect(() => { checkUserAuth(); }, []);
  const logout = async (redirect = true) => { clearGuestSession(); await base44.auth.logout(redirect); setUser(null); };
  return <AuthContext.Provider value={{ user, isAuthenticated: Boolean(user), isLoadingAuth, isLoadingPublicSettings: false, authError: user ? null : { type: 'auth_required' }, appPublicSettings: null, logout, navigateToLogin: base44.auth.redirectToLogin, checkUserAuth, checkAppState: checkUserAuth, authChecked: !isLoadingAuth }}>{children}</AuthContext.Provider>;
}
export const useAuth = () => {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth debe utilizarse dentro de AuthProvider');
  return value;
};
