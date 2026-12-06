import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight, Bike, Car, Combine, CornerUpLeft, Download, Eraser, Flag, Footprints, Loader2, Magnet, MapPinned, Milestone,
  Repeat, RotateCcw, Route, Ruler, Scissors, Search, Shrink, Spline, Trash2, Waypoints, X, Copy, Move,
} from "lucide-react";
import { GpxTrack } from "@/entities/all";

// Paneles del planificador: Auto-Plot, Herramientas, Guardar y elegir ruta.

export function Panel({ title, onClose, children, wide = false }) {
  return (
    <div className={`absolute inset-x-2 bottom-2 z-30 flex max-h-[78%] flex-col overflow-hidden rounded-2xl border border-[#E3E7ED] bg-white shadow-2xl sm:inset-x-auto sm:right-3 sm:top-3 sm:bottom-3 sm:max-h-none ${wide ? 'sm:w-[420px]' : 'sm:w-[360px]'}`}>
      <div className="flex items-center justify-between border-b border-[#E3E7ED] px-4 py-3">
        <h2 className="text-base font-bold text-[#111827]">{title}</h2>
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-[#F3F5F8]" aria-label="Cerrar"><X className="h-5 w-5" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl px-1 py-2">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-[#111827]">{label}</span>
        {hint && <span className="block text-xs text-[#5B6474]">{hint}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-[#0F3D7A]" />
    </label>
  );
}

export const AUTOPLOT_MODES = [
  { id: 'bike', icon: Bike, es: 'En bici', en: 'By bike' },
  { id: 'road', icon: Car, es: 'Por carretera', en: 'By road' },
  { id: 'foot', icon: Footprints, es: 'A pie', en: 'On foot' },
  { id: 'straight', icon: Spline, es: 'Desactivado (recta)', en: 'Off (straight)' },
];
const BIKE_TYPES = [
  { id: 'road', es: 'Carretera', en: 'Road' },
  { id: 'hybrid', es: 'Híbrida', en: 'Hybrid' },
  { id: 'gravel', es: 'Gravel', en: 'Gravel' },
  { id: 'mtb', es: 'MTB', en: 'MTB' },
];

export function AutoPlotPanel({ value, onChange, onClose, en }) {
  const L = (es, e) => (en ? e : es);
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <Panel title="Auto-Plot" onClose={onClose}>
      <p className="mb-3 text-xs text-[#5B6474]">{L('Cada vez que tocas el mapa se calcula la ruta desde el último punto con este modo.', 'Each tap on the map plots the route from the last point with this mode.')}</p>
      <div className="grid grid-cols-2 gap-2">
        {AUTOPLOT_MODES.map(({ id, icon: Icon, es, en: e }) => (
          <button key={id} type="button" onClick={() => set({ mode: id })}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold ${value.mode === id ? 'border-[#0F3D7A] bg-[#E3ECF8] text-[#0F3D7A]' : 'border-[#E3E7ED] text-[#111827] hover:bg-[#F3F5F8]'}`}>
            <Icon className="h-4 w-4 shrink-0" />{en ? e : es}
          </button>
        ))}
      </div>
      {value.mode === 'bike' && (
        <div className="mt-4">
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[#5B6474]">{L('Tipo de bici', 'Bike type')}</div>
          <div className="inline-flex w-full gap-1 rounded-xl bg-[#E9ECF1] p-[3px]">
            {BIKE_TYPES.map((b) => (
              <button key={b.id} type="button" onClick={() => set({ bikeType: b.id })}
                className={`flex-1 rounded-[9px] px-2 py-1.5 text-xs font-semibold ${value.bikeType === b.id ? 'bg-white text-[#111827] shadow-sm' : 'text-[#5B6474]'}`}>{en ? b.en : b.es}</button>
            ))}
          </div>
        </div>
      )}
      {value.mode !== 'straight' && (
        <div className="mt-3 divide-y divide-[#EEF1F5]">
          <Toggle label={L('Ruta más directa', 'Most direct route')} hint={L('Pasa justo por donde tocas, sin desviarse por calles paralelas', 'Goes exactly where you tap, without detours through side streets')} checked={value.direct !== false} onChange={(v) => set({ direct: v })} />
          {value.mode !== 'foot' && <Toggle label={L('Evitar vías principales', 'Avoid main roads')} hint={L('Autovías y carreteras con mucho tráfico', 'Motorways and busy roads')} checked={value.avoidMainRoads} onChange={(v) => set({ avoidMainRoads: v })} />}
          {value.mode !== 'foot' && <Toggle label={L('Evitar sin asfaltar', 'Avoid unpaved')} checked={value.avoidUnpaved} onChange={(v) => set({ avoidUnpaved: v })} />}
          {value.mode !== 'road' && <Toggle label={L('Preferir fuera de carretera', 'Prefer off-road')} hint={L('Caminos, pistas y senderos cuando los haya', 'Tracks and trails where available')} checked={value.preferOffRoad} onChange={(v) => set({ preferOffRoad: v })} />}
          {value.mode !== 'foot' && <Toggle label={L('Ignorar sentido único', 'Ignore one-way streets')} hint={L('Para carreras con calles cortadas o a contramano', 'For races on closed roads or against traffic')} checked={value.ignoreOneways} onChange={(v) => set({ ignoreOneways: v })} />}
        </div>
      )}
      <p className="mt-4 rounded-xl bg-[#F7F8FA] p-3 text-xs text-[#5B6474]">{L('Si no encuentra ruta hasta un punto, cambia de modo, quita opciones o usa «Desactivado» para trazar en línea recta.', 'If no route is found, switch mode, remove options or turn Auto-Plot off to plot a straight line.')}</p>
    </Panel>
  );
}

function ToolButton({ icon: Icon, label, hint, onClick, disabled, danger }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`flex items-start gap-3 rounded-xl border border-[#E3E7ED] px-3 py-2.5 text-left transition-colors disabled:opacity-40 ${danger ? 'hover:border-red-300 hover:bg-red-50' : 'hover:bg-[#F3F5F8]'}`}>
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${danger ? 'bg-red-50 text-red-600' : 'bg-[#E3ECF8] text-[#0F3D7A]'}`}><Icon className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-[#111827]">{label}</span>
        {hint && <span className="block text-xs leading-snug text-[#5B6474]">{hint}</span>}
      </span>
    </button>
  );
}

function Section({ title, children }) {
  return (
    <div className="mb-4">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#5B6474]">{title}</div>
      <div className="grid gap-2">{children}</div>
    </div>
  );
}

export function ToolsPanel({ en, hasRoute, closed, onTool, onClose, showKm, showArrows, onToggleKm, onToggleArrows, hasTrace }) {
  const L = (es, e) => (en ? e : es);
  const [laps, setLaps] = useState(1);
  const [backKm, setBackKm] = useState(1);
  return (
    <Panel title={L('Herramientas', 'Tools')} onClose={onClose}>
      <Section title={L('Terminar la ruta', 'Finish the route')}>
        <ToolButton icon={Flag} label={L('Volver al inicio', 'Back to start')} hint={L('Traza el camino más corto de vuelta a la salida', 'Plots the shortest way back to the start')} disabled={!hasRoute} onClick={() => onTool('backToStart')} />
        <ToolButton icon={ArrowLeftRight} label={L('Ida y vuelta', 'Same route back')} hint={L('Vuelve a la salida por el mismo camino', 'Returns to the start the same way')} disabled={!hasRoute} onClick={() => onTool('outAndBack')} />
        <ToolButton icon={CornerUpLeft} label={L('Volver pasando por un punto', 'Rejoin route home')} hint={L('Elige un punto del mapa y vuelve a la salida por él', 'Pick a point and return to the start through it')} disabled={!hasRoute} onClick={() => onTool('returnVia')} />
      </Section>
      <Section title={L('Editar', 'Edit')}>
        <ToolButton icon={Move} label={L('Remodelar ruta', 'Reshape route')} hint={L('Toca la ruta para fijar anclas y arrástralas, o arrastra la línea directamente', 'Tap the route to add anchors and drag them, or drag the line itself')} disabled={!hasRoute} onClick={() => onTool('reshape')} />
        <ToolButton icon={Waypoints} label={L('Retrazar tramo', 'Replot section')} hint={L('Elige inicio y fin de un tramo y trázalo de nuevo', 'Pick the start and end of a section and plot it again')} disabled={!hasRoute} onClick={() => onTool('replot')} />
        <ToolButton icon={Eraser} label={L('Borrar tramo', 'Delete section')} hint={L('Quita un tramo y une sus extremos', 'Removes a section and joins its ends')} disabled={!hasRoute} onClick={() => onTool('deleteSection')} />
        <ToolButton icon={Scissors} label={L('Recortar el inicio', 'Shorten start')} hint={L('La ruta empezará en el punto que elijas', 'The route will start at the point you pick')} disabled={!hasRoute} onClick={() => onTool('trimStart')} />
        <ToolButton icon={Scissors} label={L('Recortar el final', 'Shorten end')} hint={L('La ruta terminará en el punto que elijas', 'The route will end at the point you pick')} disabled={!hasRoute} onClick={() => onTool('trimEnd')} />
        <div className="flex items-center gap-2 rounded-xl border border-[#E3E7ED] px-3 py-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E3ECF8] text-[#0F3D7A]"><RotateCcw className="h-4 w-4" /></span>
          <span className="min-w-0 flex-1 text-sm font-semibold text-[#111827]">{L('Retroceder', 'Back')}</span>
          <input type="number" min="0.1" step="0.1" value={backKm} onChange={(e) => setBackKm(e.target.value)} className="w-16 rounded-lg border border-[#E3E7ED] px-2 py-1 text-sm" />
          <span className="text-xs text-[#5B6474]">km</span>
          <button type="button" disabled={!hasRoute} onClick={() => onTool('backKm', Number(backKm))} className="rounded-lg bg-[#0F3D7A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">OK</button>
        </div>
        <ToolButton icon={ArrowLeftRight} label={L('Invertir ruta', 'Reverse route')} hint={L('Cambia la salida por la meta', 'Swaps start and finish')} disabled={!hasRoute} onClick={() => onTool('reverse')} />
      </Section>
      <Section title={L('Vueltas y bucles', 'Laps and loops')}>
        <div className="flex items-center gap-2 rounded-xl border border-[#E3E7ED] px-3 py-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E3ECF8] text-[#0F3D7A]"><Repeat className="h-4 w-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-[#111827]">{L('Repetir la ruta', 'Repeat route')}</span>
            <span className="block text-xs text-[#5B6474]">{closed ? L('Vueltas extra al circuito', 'Extra laps of the circuit') : L('Se cerrará antes en la salida', 'It will be closed at the start first')}</span>
          </span>
          <input type="number" min="1" max="50" value={laps} onChange={(e) => setLaps(e.target.value)} className="w-14 rounded-lg border border-[#E3E7ED] px-2 py-1 text-sm" />
          <button type="button" disabled={!hasRoute} onClick={() => onTool('repeatRoute', Math.max(1, Math.min(50, Math.round(Number(laps) || 1))))} className="rounded-lg bg-[#0F3D7A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40">OK</button>
        </div>
        <ToolButton icon={Copy} label={L('Repetir un bucle', 'Repeat a loop')} hint={L('Elige inicio y fin de un bucle para darle otra vuelta', 'Pick the start and end of a loop to ride it again')} disabled={!hasRoute} onClick={() => onTool('repeatLoop')} />
        <ToolButton icon={Milestone} label={L('Mover la salida', 'Move start point')} hint={L('En rutas circulares: salida y meta en otro punto', 'Circular routes: put start/finish elsewhere')} disabled={!hasRoute || !closed} onClick={() => onTool('moveStart')} />
      </Section>
      <Section title={L('Ajustar y medir', 'Adjust and measure')}>
        <ToolButton icon={Magnet} label={L('Ajustar al mapa', 'Snap route to map')} hint={L('Pega a las calles los tramos importados o en línea recta', 'Aligns imported or straight sections with the roads')} disabled={!hasRoute} onClick={() => onTool('snap')} />
        <ToolButton icon={Shrink} label={L('Reducir puntos', 'Reduce points')} hint={L('Quita puntos sobrantes sin cambiar la forma', 'Removes redundant points keeping the shape')} disabled={!hasRoute} onClick={() => onTool('reduce')} />
        <ToolButton icon={Ruler} label={L('Medir tramo', 'Measure section')} hint={L('Distancia y desnivel entre dos puntos de la ruta', 'Distance and climbing between two points')} disabled={!hasRoute} onClick={() => onTool('measure')} />
      </Section>
      <Section title={L('Otras rutas', 'Other routes')}>
        <ToolButton icon={Combine} label={L('Combinar con otra ruta', 'Combine routes')} hint={L('Añade al final una ruta guardada', 'Appends a saved route')} onClick={() => onTool('combine')} />
        <ToolButton icon={Route} label={hasTrace ? L('Quitar ruta de guía', 'Remove trace') : L('Calcar otra ruta', 'Trace a route')} hint={L('Muestra una ruta guardada de fondo para seguirla', 'Shows a saved route underneath as a guide')} onClick={() => onTool(hasTrace ? 'clearTrace' : 'trace')} />
      </Section>
      <Section title={L('Mapa', 'Map')}>
        <Toggle label={L('Marcas de kilómetro', 'Distance markers')} checked={showKm} onChange={onToggleKm} />
        <Toggle label={L('Flechas de sentido', 'Direction arrows')} checked={showArrows} onChange={onToggleArrows} />
      </Section>
      <Section title={L('Archivo', 'File')}>
        <ToolButton icon={Download} label={L('Descargar GPX', 'Download GPX')} disabled={!hasRoute} onClick={() => onTool('exportGpx')} />
        <ToolButton icon={Trash2} danger label={L('Borrar todo', 'Clear')} hint={L('Quita la ruta del mapa (puedes deshacer)', 'Removes the route from the map (undo available)')} disabled={!hasRoute} onClick={() => onTool('clear')} />
      </Section>
    </Panel>
  );
}

export function SaveDialog({ en, initialName, initialDescription, isExisting, canUpdate, saving, onSave, onClose }) {
  const L = (es, e) => (en ? e : es);
  const [name, setName] = useState(initialName || '');
  const [description, setDescription] = useState(initialDescription || '');
  const valid = name.trim().length > 0;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-bold text-[#111827]">{L('Guardar ruta', 'Save route')}</h2>
        <label className="mb-1 block text-sm font-medium text-slate-700">{L('Nombre', 'Name')}</label>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={L('Ej: Vuelta a la Sierra', 'E.g. Mountain loop')} className="mb-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#1E5BB8]" />
        <label className="mb-1 block text-sm font-medium text-slate-700">{L('Descripción (opcional)', 'Description (optional)')}</label>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="mb-4 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#1E5BB8]" />
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          {(!isExisting || canUpdate) && (
            <button type="button" disabled={!valid || saving} onClick={() => onSave({ name: name.trim(), description, asNew: false })} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#0F3D7A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0B2F5E] disabled:opacity-50">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}{isExisting ? L('Guardar cambios', 'Save changes') : L('Guardar ruta', 'Save route')}
            </button>
          )}
          {isExisting && (
            <button type="button" disabled={!valid || saving} onClick={() => onSave({ name: name.trim(), description, asNew: true })} className="flex-1 rounded-xl border border-[#E3E7ED] px-4 py-2.5 text-sm font-semibold text-[#0F3D7A] hover:bg-[#F3F5F8] disabled:opacity-50">
              {L('Guardar como nueva', 'Save as new')}
            </button>
          )}
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-[#5B6474] hover:bg-[#F3F5F8]">{L('Cancelar', 'Cancel')}</button>
        </div>
        {isExisting && canUpdate && <p className="mt-3 text-xs text-[#5B6474]">{L('Al guardar cambios se actualiza la ruta para todos los que la usan; sus POIs se mantienen.', 'Saving changes updates the route for everyone using it; its POIs are kept.')}</p>}
      </div>
    </div>
  );
}

export function RoutePickerPanel({ en, user, excludeId, title, onPick, onClose }) {
  const L = (es, e) => (en ? e : es);
  const [routes, setRoutes] = useState(null);
  const [query, setQuery] = useState('');
  const [loadingId, setLoadingId] = useState(null);
  useEffect(() => {
    let cancelled = false;
    GpxTrack.list('-created_date').then((list) => {
      if (cancelled) return;
      const visible = (list || []).filter((r) => r.id !== excludeId && (user?.role === 'admin' || r.created_by === user?.email || (r.allowed_user_emails || []).includes(user?.email)));
      setRoutes(visible);
    }).catch(() => !cancelled && setRoutes([]));
    return () => { cancelled = true; };
  }, [excludeId, user]);
  const filtered = useMemo(() => (routes || []).filter((r) => !query || String(r.name || '').toLowerCase().includes(query.toLowerCase())), [routes, query]);
  const pick = async (route) => {
    setLoadingId(route.id);
    try { onPick(await GpxTrack.get(route.id)); } finally { setLoadingId(null); }
  };
  return (
    <Panel title={title} onClose={onClose}>
      <label className="mb-3 flex h-10 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3">
        <Search className="h-4 w-4 text-[#5B6474]" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={L('Buscar ruta…', 'Search route…')} className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none" />
      </label>
      {routes === null ? <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-[#0F3D7A]" /></div> : (
        <div className="grid gap-2">
          {filtered.length === 0 && <p className="py-4 text-center text-sm text-[#5B6474]">{L('No hay rutas', 'No routes')}</p>}
          {filtered.map((r) => (
            <button key={r.id} type="button" onClick={() => pick(r)} disabled={Boolean(loadingId)} className="flex items-center gap-3 rounded-xl border border-[#E3E7ED] px-3 py-2.5 text-left hover:bg-[#F3F5F8] disabled:opacity-60">
              <MapPinned className="h-4 w-4 shrink-0 text-[#0F3D7A]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[#111827]">{r.name}</span>
                <span className="block text-xs text-[#5B6474]">{Number(r.total_distance || 0).toFixed(1)} km · {Math.round(r.total_elevation_gain || 0)} m+</span>
              </span>
              {loadingId === r.id && <Loader2 className="h-4 w-4 animate-spin text-[#0F3D7A]" />}
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}

