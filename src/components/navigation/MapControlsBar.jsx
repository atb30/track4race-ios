import React from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Plus, MapPin, Layers, ChevronDown, Settings, Milestone, BarChart3, Users, Wind, ArrowRight, Check, CloudRain, Navigation as NavIcon } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";

export default function MapControlsBar({
  showPois, setShowPois,
  showRainRadar, setShowRainRadar,
  mapType, setMapType,
  showKmMarkers, setShowKmMarkers,
  showElevationProfile, setShowElevationProfile,
  showRunners, setShowRunners,
  showWindArrowsOnMap, setShowWindArrowsOnMap,
  showRouteArrows, setShowRouteArrows,
  showTurnByTurn, setShowTurnByTurn,
  onAddPoi, addPoiDisabled = false, addPoiTitle, addPoiLabel,
  open = true, onToggle, endAction = null
}) {
  // Barra plegable: oculta, solo asoma la pestaña «Menú». Se abre tocándola o
  // deslizando hacia abajo y se cierra deslizando hacia arriba (o con la pestaña).
  const swipe = React.useRef(null);
  // Abierta, se esconde sola a los 6 s sin tocarla (cada toque reinicia la cuenta).
  const hideTimer = React.useRef(null);
  const onToggleRef = React.useRef(onToggle);
  onToggleRef.current = onToggle;
  const scheduleHide = React.useCallback(() => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      // Con un desplegable abierto (Calles, ajustes…) se espera a que se cierre.
      if (document.querySelector('[role="menu"]')) { scheduleHide(); return; }
      onToggleRef.current?.();
    }, 6000);
  }, []);
  React.useEffect(() => {
    if (open && onToggle) scheduleHide();
    else window.clearTimeout(hideTimer.current);
    return () => window.clearTimeout(hideTimer.current);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const swipeStart = (e) => { swipe.current = { y: e.clientY, x: e.clientX }; };
  const swipeEnd = (e, fromTab) => {
    const s0 = swipe.current;
    swipe.current = null;
    if (!s0 || !onToggle) return;
    const dy = e.clientY - s0.y, dx = e.clientX - s0.x;
    if (Math.abs(dy) > 30 && Math.abs(dy) > Math.abs(dx)) {
      if (dy > 0 && !open) onToggle();
      if (dy < 0 && open) onToggle();
      return;
    }
    if (fromTab && Math.abs(dy) < 10 && Math.abs(dx) < 10) onToggle();
  };
  const { language } = useLanguage(); const en = language === 'en';
  // Tema Track4Race: fichas en una sola barra blanca. Activas en azul claro,
  // Navegación activa en azul marino.
  const chip = (active, strong = false) =>
    `t4r-chip h-9 px-3 rounded-xl border-0 shadow-none flex items-center gap-1.5 text-xs font-semibold ${
      active ? (strong ? 'bg-[#0F3D7A] text-white hover:bg-[#0B2F5E] hover:text-white' : 'bg-[#E3ECF8]/90 text-[#0F3D7A] hover:bg-[#D5E2F4]') : 'bg-transparent text-slate-700 hover:bg-white/80 hover:text-slate-900'
    }`;
  const mobileChip = (active, strong = false) =>
    `h-8 px-3 rounded-full shadow-md border text-xs font-semibold ${
      active ? (strong ? 'bg-[#0F3D7A] text-white border-[#0F3D7A]' : 'bg-[#E3ECF8] text-[#0F3D7A] border-[#C9D8EF]') : 'bg-white/95 text-slate-700 border-slate-200'
    }`;
  const mapTypeItems = (withExtras) => (
    <>
      <DropdownMenuItem onClick={() => setMapType('vector')} className="cursor-pointer focus:bg-slate-100 text-xs font-semibold">
        {en ? 'Streets (rotates with heading)' : 'Calles (gira con el rumbo)'}{mapType === 'vector' ? ' ✓' : ''}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setMapType('google')} className="cursor-pointer focus:bg-slate-100 text-xs">
        {en ? 'Roads' : 'Carreteras'}{mapType === 'google' ? ' ✓' : ''}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setMapType('satellite')} className="cursor-pointer focus:bg-slate-100 text-xs">
        {en ? 'Satellite' : 'Satélite'}{mapType === 'satellite' ? ' ✓' : ''}
      </DropdownMenuItem>
      {withExtras && (
        <DropdownMenuItem onClick={() => setMapType('hybrid')} className="cursor-pointer focus:bg-slate-100 text-xs">
          {en ? 'Hybrid' : 'Híbrido'}{mapType === 'hybrid' ? ' ✓' : ''}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => setMapType('terrain')} className="cursor-pointer focus:bg-slate-100 text-xs">
        {en ? 'Terrain' : 'Terreno'}{mapType === 'terrain' ? ' ✓' : ''}
      </DropdownMenuItem>
      {withExtras && (
        <DropdownMenuItem onClick={() => setMapType('street')} className="cursor-pointer focus:bg-slate-100 text-xs">
          OpenStreetMap{mapType === 'street' ? ' ✓' : ''}
        </DropdownMenuItem>
      )}
    </>
  );
  const mapTypeLabel = { vector: en ? 'Streets' : 'Calles', google: en ? 'Roads' : 'Carreteras', satellite: en ? 'Satellite' : 'Satélite', hybrid: en ? 'Hybrid' : 'Híbrido', terrain: en ? 'Terrain' : 'Terreno', street: 'OSM' }[mapType] || (en ? 'Map' : 'Mapa');
  const check = (on) => on && <Check className="w-3 h-3 text-[#0F3D7A]" />;

  return (
    <div
      className="navigation-controls-bar absolute top-0 left-0 z-[1002] flex w-[95vw] max-w-5xl flex-col items-center transition-transform duration-300 ease-out"
      style={{ transform: `translateY(${open ? '0px' : 'calc(-100% + 32px)'})` }}
      onPointerDown={(e) => { if (open) scheduleHide(); if (!e.target.closest('[data-menu-tab]')) swipeStart(e); }}
      onPointerUp={(e) => { if (!e.target.closest('[data-menu-tab]')) swipeEnd(e, false); }}
    >
      <div className="w-full pt-2">
      {/* Móvil: lo esencial */}
      <div className="lg:hidden flex flex-wrap items-center justify-center gap-1">
        <Button variant="ghost" size="sm" onClick={() => setShowPois(!showPois)} className={mobileChip(showPois)}>
          <MapPin className="w-3 h-3 mr-1" />POI
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowRainRadar(!showRainRadar)} className={mobileChip(showRainRadar)}>
          <CloudRain className="w-3 h-3 mr-1" />{en ? 'Rain' : 'Lluvia'}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className={mobileChip(false)}>
              <Layers className="w-3 h-3 mr-1" />{mapTypeLabel}<ChevronDown className="w-2 h-2 ml-1" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="bg-white border-slate-200 text-slate-800 z-[2001]" align="center">
            {mapTypeItems(false)}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className={mobileChip(showTurnByTurn, true)}>
              <NavIcon className="w-3 h-3 mr-1" />Recon
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="bg-white border-slate-200 text-slate-800 z-[2001]" align="center">
            <DropdownMenuItem onClick={() => setShowTurnByTurn(!showTurnByTurn)} className="cursor-pointer focus:bg-slate-100 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2"><NavIcon className="w-3 h-3" /><span>{en ? 'Turn-by-turn' : 'Instrucciones'}</span></div>{check(showTurnByTurn)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setShowKmMarkers(!showKmMarkers)} className="cursor-pointer focus:bg-slate-100 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2"><Milestone className="w-3 h-3" /><span>{en ? 'Km markers' : 'Marcadores Km'}</span></div>{check(showKmMarkers)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setShowElevationProfile(!showElevationProfile)} className="cursor-pointer focus:bg-slate-100 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2"><BarChart3 className="w-3 h-3" /><span>{en ? 'Elevation profile' : 'Perfil Elevación'}</span></div>{check(showElevationProfile)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setShowRunners(!showRunners)} className="cursor-pointer focus:bg-slate-100 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2"><Users className="w-3 h-3" /><span>{en ? 'Runner GPS' : 'GPS Corredores'}</span></div>{check(showRunners)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setShowWindArrowsOnMap(!showWindArrowsOnMap)} className="cursor-pointer focus:bg-slate-100 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2"><Wind className="w-3 h-3" /><span>{en ? 'Wind on map' : 'Viento en Mapa'}</span></div>{check(showWindArrowsOnMap)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setShowRouteArrows(!showRouteArrows)} className="cursor-pointer focus:bg-slate-100 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2"><ArrowRight className="w-3 h-3" /><span>{en ? 'Route arrows' : 'Flechas Ruta'}</span></div>{check(showRouteArrows)}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {endAction && <div className="ml-1 flex items-center">{endAction}</div>}
      </div>

      {/* iPad / escritorio: todas las capas en una barra */}
      <div className="controls-items hidden lg:flex items-center gap-1 rounded-2xl border border-white/60 bg-white/60 p-1 shadow-md backdrop-blur-md">
        {/* Capas: se deslizan si algún día no caben; Navegación queda siempre a la vista. */}
        <div className="t4r-chips flex min-w-0 flex-1 items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-9 px-3 rounded-xl bg-[#0F3D7A] text-white hover:bg-[#0B2F5E] hover:text-white flex items-center gap-1.5 text-xs font-semibold">
              <Layers className="w-4 h-4" /><span>{mapTypeLabel}</span><ChevronDown className="w-3 h-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="bg-white border-slate-200 text-slate-800 z-[2001]" align="start">
            {mapTypeItems(true)}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="mx-1 h-6 w-px bg-slate-200" aria-hidden="true" />
        <Button variant="ghost" size="sm" onClick={() => setShowKmMarkers(!showKmMarkers)} className={chip(showKmMarkers)} title={en ? 'Km markers' : 'Marcadores de kilómetros'}>
          <Milestone className="w-3.5 h-3.5" /><span>Km</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowPois(!showPois)} className={chip(showPois)} title={en ? 'Points of interest' : 'Puntos de interés'}>
          <MapPin className="w-3.5 h-3.5" /><span>POI</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowElevationProfile(!showElevationProfile)} className={chip(showElevationProfile)} title={en ? 'Elevation profile' : 'Perfil de elevación'}>
          <BarChart3 className="w-3.5 h-3.5" /><span>{en ? 'Profile' : 'Perfil'}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowRunners(!showRunners)} className={chip(showRunners)} title={en ? 'Runners on the map' : 'Corredores en el mapa'}>
          <Users className="w-3.5 h-3.5" /><span>GPS</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowWindArrowsOnMap(!showWindArrowsOnMap)} className={chip(showWindArrowsOnMap)} title={en ? 'Wind on the map' : 'Viento en el mapa'}>
          <Wind className="w-3.5 h-3.5" /><span>{en ? 'Wind' : 'Viento'}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowRainRadar(!showRainRadar)} className={chip(showRainRadar)} title={en ? 'Rain forecast' : 'Previsión de lluvia'}>
          <CloudRain className="w-3.5 h-3.5" /><span>{en ? 'Rain' : 'Lluvia'}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setShowRouteArrows(!showRouteArrows)} className={chip(showRouteArrows)} title={en ? 'Route arrows' : 'Flechas de dirección'}>
          <ArrowRight className="w-3.5 h-3.5" /><span>{en ? 'Arrows' : 'Flechas'}</span>
        </Button>
        </div>
        {/* Añadir POI: solo en modo navegación, entre las capas y Navegación */}
        {showTurnByTurn && onAddPoi && (
          <Button variant="ghost" size="sm" onClick={onAddPoi} disabled={addPoiDisabled} title={addPoiTitle} className="t4r-addpoi shrink-0 h-9 px-3 rounded-xl border-0 flex items-center gap-1.5 text-xs font-semibold bg-[#0F3D7A] text-white hover:bg-[#0B2F5E] hover:text-white disabled:bg-[#9DB2CF] disabled:opacity-100">
            <Plus className="w-3.5 h-3.5" /><span>{addPoiLabel || (en ? 'Add POI' : 'Añadir POI')}</span>
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setShowTurnByTurn(!showTurnByTurn)} className={`${chip(showTurnByTurn, true)} shrink-0`} title={en ? 'Recon: turn-by-turn directions' : 'Recon: instrucciones paso a paso'}>
          <NavIcon className="w-3.5 h-3.5" /><span>Recon</span>
        </Button>
        {endAction && <div className="ml-1 flex shrink-0 items-center border-l border-slate-300/70 pl-2">{endAction}</div>}
      </div>
      </div>
      {onToggle && (
        <button
          type="button"
          data-menu-tab
          onPointerDown={swipeStart}
          onPointerUp={(e) => swipeEnd(e, true)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
          aria-expanded={open}
          aria-label={open ? (en ? 'Hide menu' : 'Ocultar menú') : (en ? 'Show menu' : 'Mostrar menú')}
          style={{ touchAction: 'none' }}
          className="mt-1 flex h-7 min-w-[150px] items-center justify-center gap-2 rounded-b-2xl rounded-t-md border border-white/70 bg-white/70 px-10 text-[11px] font-bold uppercase tracking-[0.2em] text-[#0F3D7A] shadow-md backdrop-blur-sm"
        >
          {en ? 'Menu' : 'Menú'}
          <ChevronDown className={`h-3 w-3 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      )}
    </div>
  );
}
