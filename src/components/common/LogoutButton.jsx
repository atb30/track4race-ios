import React, { useState } from 'react';
import { LogOut, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { useLanguage } from '@/lib/LanguageContext';

// Botón "Cerrar sesión" (icono visible en la barra superior). Cierra la
// sesión también en el servidor, así el usuario queda libre para entrar
// desde otro dispositivo, y vuelve a la pantalla de acceso.
export default function LogoutButton({ showLabel = false, className = '' }) {
  const { logout, user } = useAuth();
  const { language } = useLanguage() || {};
  const en = language === 'en';
  const [busy, setBusy] = useState(false);
  const label = en ? 'Sign out' : 'Cerrar sesión';
  const onClick = async () => {
    const who = user?.email ? ` (${user.email})` : '';
    if (!window.confirm(en ? `Sign out${who}?` : `¿Cerrar sesión${who}?`)) return;
    setBusy(true);
    try { await logout(true); } finally { setBusy(false); }
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={label}
      aria-label={label}
      className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-300 disabled:opacity-60 ${className}`}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
      {showLabel && <span className="hidden sm:inline">{label}</span>}
    </button>
  );
}
