import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Flag, LogIn, MonitorSmartphone, Users } from 'lucide-react';
import RaceCodeEntry from '@/components/race/RaceCodeEntry';
import AuthLayout from '@/components/AuthLayout';
import { base44, LOGOUT_REASON_KEY } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { useLanguage } from '@/lib/LanguageContext';

function readLogoutReason() {
  try {
    const reason = sessionStorage.getItem(LOGOUT_REASON_KEY);
    sessionStorage.removeItem(LOGOUT_REASON_KEY);
    return reason;
  } catch { return null; }
}

function formatWhen(iso, en) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return en ? 'just now' : 'hace un momento';
  if (minutes < 60) return en ? `${minutes} min ago` : `hace ${minutes} min`;
  return date.toLocaleString(en ? 'en-GB' : 'es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function Login() {
  const { isAuthenticated, checkUserAuth } = useAuth();
  const { language } = useLanguage(); const en = language === 'en';
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Otra sesión abierta con este usuario: { device, since, last_seen }
  const [otherSession, setOtherSession] = useState(null);
  const [logoutReason] = useState(readLogoutReason);
  // Pestañas: «Mi cuenta» (usuario y contraseña) | «Carrera» (código o QR).
  // Un enlace de carrera (/c/CÓDIGO → /login?race=CÓDIGO) abre «Carrera».
  const [params] = useSearchParams();
  const raceCode = params.get('race') || '';
  const [tab, setTab] = useState(raceCode ? 'race' : 'account');
  if (isAuthenticated) return <Navigate to="/" replace />;

  async function signIn(force = false) {
    setLoading(true); setError('');
    try {
      await base44.auth.login(email, password, { force });
      setOtherSession(null);
      await checkUserAuth();
      navigate('/');
    } catch (e) {
      if (e?.status === 409 && e?.data?.code === 'session_active') setOtherSession(e.data.session || {});
      else setError(en ? 'Unable to sign in. Check your email and password and try again.' : 'No se ha podido iniciar sesión. Comprueba el email y la contraseña e inténtalo de nuevo.');
    } finally {
      setLoading(false);
    }
  }

  const since = formatWhen(otherSession?.since, en);
  const lastSeen = formatWhen(otherSession?.last_seen, en);

  return (
    <AuthLayout icon={LogIn} title="Track&Race">
      <div className="mb-5 flex gap-1 rounded-[13px] bg-[#E9ECF1] p-1" role="tablist" aria-label={en ? 'How to sign in' : 'Cómo entrar'}>
        {[['account', en ? 'My account' : 'Mi cuenta', Users], ['race', en ? 'Race' : 'Carrera', Flag]].map(([key, text, Icon]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`flex h-10 flex-1 items-center justify-center gap-2 rounded-[10px] text-sm font-bold transition-colors ${tab === key ? 'bg-white text-[#111827] shadow-sm' : 'text-[#5B6474] hover:text-[#111827]'}`}>
            <Icon className="h-4 w-4" />{text}
          </button>
        ))}
      </div>
      {tab === 'race' ? (
        <RaceCodeEntry mode="guest" initialCode={raceCode} en={en} onDone={async () => { await checkUserAuth(); navigate('/'); }} />
      ) : (<>
      {logoutReason === 'replaced' && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {en ? 'Your session was closed because someone signed in with your user on another device.' : 'Se ha cerrado tu sesión porque alguien ha entrado con tu usuario en otro dispositivo.'}
        </p>
      )}
      <form onSubmit={(event) => { event.preventDefault(); signIn(false); }} className="space-y-4">
        <label className="block text-sm font-medium">Email<input className="mt-1 w-full rounded-md border p-2" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label className="block text-sm font-medium">{en ? 'Password' : 'Contraseña'}<input className="mt-1 w-full rounded-md border p-2" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <div className="text-right"><Link className="text-sm text-primary underline" to="/forgot-password">{en ? 'Forgot your password?' : '¿Has olvidado tu contraseña?'}</Link></div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="w-full rounded-md bg-primary p-2 text-primary-foreground disabled:opacity-50" disabled={loading}>{loading ? (en ? 'Signing in…' : 'Entrando…') : (en ? 'Sign in' : 'Entrar')}</button>
      </form>
      </>)}

      {otherSession && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E3ECF8] text-[#0F3D7A]"><MonitorSmartphone className="h-6 w-6" /></span>
            <h2 className="mb-2 text-center text-lg font-bold text-[#111827]">{en ? 'This user is already signed in' : 'Ya hay alguien conectado con este usuario'}</h2>
            <p className="mb-3 text-center text-sm text-[#5B6474]">
              {en ? 'Only one person can use the same user at a time.' : 'Solo puede haber una persona conectada a la vez con el mismo usuario.'}
            </p>
            {(otherSession.device || since || lastSeen) && (
              <div className="mb-4 rounded-xl bg-[#F7F8FA] p-3 text-sm text-[#111827]">
                {otherSession.device && <div><span className="text-[#5B6474]">{en ? 'Device' : 'Dispositivo'}:</span> {otherSession.device}</div>}
                {since && <div><span className="text-[#5B6474]">{en ? 'Signed in' : 'Conectado'}:</span> {since}</div>}
                {lastSeen && <div><span className="text-[#5B6474]">{en ? 'Last activity' : 'Última actividad'}:</span> {lastSeen}</div>}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <button type="button" disabled={loading} onClick={() => signIn(true)} className="w-full rounded-xl bg-[#0F3D7A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0B2F5E] disabled:opacity-50">
                {loading ? (en ? 'Signing in…' : 'Entrando…') : (en ? 'Disconnect the other user and sign in' : 'Desconectar al otro usuario y entrar')}
              </button>
              <button type="button" disabled={loading} onClick={() => setOtherSession(null)} className="w-full rounded-xl border border-[#E3E7ED] px-4 py-2.5 text-sm font-semibold text-[#5B6474] hover:bg-[#F3F5F8]">
                {en ? 'Do not sign in' : 'No entrar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AuthLayout>
  );
}
