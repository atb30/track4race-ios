import React from 'react';
import { Link } from 'react-router-dom';
import { Route, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { createPageUrl } from '@/utils';
import { useLanguage } from '@/lib/LanguageContext';

export default function NavigationLoadingScreen({ stage = 'checking', error, onRetry, overlay = false }) {
  const empty = stage === 'empty';
  const { language } = useLanguage(); const en = language === 'en';
  const failed = Boolean(error);
  const loading = !empty && !failed;
  const title = failed ? (en ? 'Navigation could not be prepared' : 'No se ha podido preparar la navegación') : empty ? (en ? 'No active routes' : 'No hay rutas activas') : stage === 'checking' ? (en ? 'Checking your routes…' : 'Comprobando tus rutas…') : (en ? 'Preparing the map…' : 'Preparando el mapa…');
  return (
    <div className={`${overlay ? 'fixed inset-0 z-[10000]' : 'min-h-screen'} bg-[#F3F5F8] flex items-center justify-center p-5`} aria-busy={loading}>
      <section className="flex w-full max-w-xs flex-col items-center gap-4 text-center" aria-label={en ? 'Preparing navigation' : 'Preparación de la navegación'}>
        <img src="/track4race.png" alt="Track4Race" className="h-14 w-auto object-contain" />
        <div role={failed ? 'alert' : 'status'} aria-live="polite" className="flex flex-col items-center gap-3">
          {loading ? <div className="t4r-loadbar" aria-hidden="true"><span /></div>
            : empty ? <Route className="h-6 w-6 text-[#0F3D7A]" aria-hidden="true" />
            : <AlertCircle className="h-6 w-6 text-amber-600" aria-hidden="true" />}
          <p className={loading ? 'text-[13px] font-medium text-[#5B6474]' : 'text-[15px] font-semibold text-[#111827]'}>{title}</p>
          {!loading && <p className="text-[13px] text-[#5B6474]">{error || (en ? 'Open the library and activate a route to start navigation.' : 'Abre la biblioteca y activa una ruta para empezar.')}</p>}
        </div>
        {!loading && <div className="mt-1 flex w-full flex-col gap-2">{failed && <Button size="sm" onClick={onRetry}>{en ? 'Try again' : 'Volver a intentar'}</Button>}<Button size="sm" asChild variant={failed ? 'outline' : 'default'}><Link to={createPageUrl('Routes')}><Route className="mr-2 h-4 w-4" />{en ? 'Route library' : 'Biblioteca de rutas'}</Link></Button></div>}
      </section>
    </div>
  );
}
