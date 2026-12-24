import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { ArrowLeft, Bluetooth, Edit, Loader2, MapPin, Plus, Search, Trash2, TrendingUp, Users } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { createPageUrl } from "@/utils";
import { useLanguage } from "@/lib/LanguageContext";
import { useLiveRunners } from "@/lib/useLiveRunners";
import { getTraccarData } from "@/functions/getTraccarData";
import RunnerForm from "@/components/runners/RunnerForm";
import SensorManagerDialog from "@/components/gps/SensorManagerDialog";
import PairedSensors, { isL4RDevice, usePairedSensors } from "@/components/gps/PairedSensors";
import LogoutButton from "@/components/common/LogoutButton";
import TeamLiveMap from "@/components/runners/TeamLiveMap";
import CoverageBadge from "@/components/tracking/CoverageBadge";
import RunnerFloatingCard from "@/components/navigation/RunnerFloatingCard";

// «Mi equipo»: un usuario no administrador gestiona los corredores de los
// equipos a los que está asociado. Al guardar un corredor, su dispositivo se
// da de alta en Traccar y en Track4Race y aparece en el seguimiento (que ya
// muestra a cada usuario solo los corredores de sus equipos).

const invoke = async (data) => (await base44.functions.invoke('teamRunners', data)).data;
const sameId = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();
const shortId = (id) => { const v = String(id || ''); return v.length > 18 ? `${v.slice(0, 9)}…${v.slice(-5)}` : v; };

export default function MyTeam() {
  const { language } = useLanguage() || {};
  const en = language === 'en';
  const L = (es, e) => (en ? e : es);
  const [data, setData] = useState(null); // { teams, runners, devices }
  const [loadError, setLoadError] = useState(null);
  const [query, setQuery] = useState('');
  const [teamFilter, setTeamFilter] = useState('all');
  const [editing, setEditing] = useState(null); // null | 'new' | runner
  const [formError, setFormError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [sensorDialog, setSensorDialog] = useState(null);
  const [sensorRefresh, setSensorRefresh] = useState(0);
  const [deletingId, setDeletingId] = useState(null);
  const [mapFocus, setMapFocus] = useState(null); // { device } para centrar el mapa
  // Fichas en directo abiertas (mismas que en navegación), por id de corredor.
  const [openCards, setOpenCards] = useState([]);

  const load = useCallback(async () => {
    try { setData(await invoke({ action: 'list' })); setLoadError(null); }
    catch (error) { setLoadError(error?.message || L('No se pudo cargar tu equipo', 'Could not load your team')); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [en]);
  useEffect(() => { load(); }, [load]);

  const teams = data?.teams || [];
  const runners = data?.runners || [];
  // Añadir/editar/borrar solo si el admin le ha dado permiso.
  const canManage = Boolean(data?.canManage);

  // Estado en vivo (en línea, batería) de sus corredores.
  const pollLive = useCallback(async () => (await getTraccarData())?.data?.data || [], []);
  const { runners: live } = useLiveRunners({ enabled: runners.length > 0, poll: pollLive });
  const liveFor = (deviceId) => live.find((d) => sameId(d.device_imei, deviceId));
  const pairedSensors = usePairedSensors(runners.map((r) => r.device_id), sensorRefresh);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => runners
    .filter((r) => teamFilter === 'all' || r.team_id === teamFilter)
    .filter((r) => !q || `${r.name || ''} ${r.device_id || ''} ${r.phone_number || ''}`.toLowerCase().includes(q))
    // Primero las que están en línea; dentro de cada grupo, por nombre.
    .map((r) => ({ r, online: Boolean(live.find((d) => sameId(d.device_imei, r.device_id))?.is_online) }))
    .sort((a, b) => (Number(b.online) - Number(a.online)) || String(a.r.name || '').localeCompare(String(b.r.name || ''), 'es'))
    .map(({ r }) => r), [runners, teamFilter, q, live]);
  // Dispositivos en vivo de los corredores que se ven en la lista (para el mapa).
  const mapDevices = useMemo(() => visible
    .map((r) => {
      const d = live.find((x) => sameId(x.device_imei, r.device_id));
      return d ? { ...d, id: r.id, device_name: r.name || d.device_name, color: d.color || teams.find((t) => t.id === r.team_id)?.color } : null;
    })
    .filter(Boolean), [visible, live, teams]);
  const hasPosition = (d) => d && Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude)) && (Number(d.latitude) !== 0 || Number(d.longitude) !== 0);

  const save = async (form) => {
    setFormError(null);
    try {
      const result = await invoke({ action: 'saveRunner', runner: { ...form, ...(editing && editing !== 'new' ? { id: editing.id } : {}) } });
      setData({ teams: result.teams, runners: result.runners, devices: result.devices, canManage: result.canManage });
      setEditing(null);
      setNotice(result.traccarWarning
        ? { tone: 'warn', text: L(`Corredor guardado, pero no se pudo dar de alta en el tracker: ${result.traccarWarning}. Vuelve a guardarlo más tarde.`, `Runner saved, but it could not be registered in the tracker: ${result.traccarWarning}. Save it again later.`) }
        : { tone: 'ok', text: L('Corredor guardado y dado de alta en el seguimiento.', 'Runner saved and registered for tracking.') });
    } catch (error) {
      setFormError(error?.data?.error || error?.message || L('No se pudo guardar', 'Could not save'));
    }
  };

  const remove = async (runner) => {
    if (!window.confirm(L(`¿Eliminar a ${runner.name}? Su dispositivo dejará de aparecer en el seguimiento.`, `Delete ${runner.name}? Their device will no longer appear in tracking.`))) return;
    setDeletingId(runner.id);
    try {
      const result = await invoke({ action: 'deleteRunner', id: runner.id });
      setData({ teams: result.teams, runners: result.runners, devices: result.devices, canManage: result.canManage });
    } catch (error) {
      setNotice({ tone: 'warn', text: error?.data?.error || error?.message || L('No se pudo eliminar', 'Could not delete') });
    } finally { setDeletingId(null); }
  };

  const teamOf = (id) => teams.find((t) => t.id === id);

  // Abre la ficha en directo de un corredor y centra el mapa en él (desde la lista o el mapa).
  const openCard = (r, { scroll = false } = {}) => {
    if (!r || r.member_type === 'staff') return;
    const liveData = liveFor(r.device_id);
    if (!liveData) { setNotice({ tone: 'warn', text: L(`${r.name} no tiene datos en directo ahora mismo.`, `${r.name} has no live data right now.`) }); return; }
    setOpenCards((ids) => (ids.includes(r.id) ? ids : [...ids, r.id]));
    if (hasPosition(liveData)) setMapFocus({ device: mapDevices.find((d) => d.id === r.id) || liveData });
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const cards = openCards.map((id, index) => {
    const r = runners.find((x) => x.id === id);
    const d = r && liveFor(r.device_id);
    if (!d) return null;
    const team = teamOf(r.team_id);
    const card = { ...d, id: r.id, user_name: d.user_name || r.name, team_name: d.team_name || team?.name, color: d.color || team?.color };
    return <RunnerFloatingCard key={`card-${id}`} runner={card} index={index} language={language} onClose={() => setOpenCards((ids) => ids.filter((x) => x !== id))} />;
  });

  return (
    <div className="mx-auto max-w-5xl px-3 py-3 sm:px-4 md:max-w-none" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))' }}>
      <div className="mb-3 flex items-center gap-3">
        <Link to={createPageUrl('Navigation')} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E3E7ED] bg-white text-[#0F3D7A]" aria-label={L('Volver al mapa', 'Back to map')}><ArrowLeft className="h-5 w-5" /></Link>
        <div className="min-w-0 flex-1">
          <h1 className="font-bold leading-tight">{L('Mi equipo', 'My team')}</h1>
          <p className="hidden text-xs text-[#5B6474] sm:block">{L('Tus corredores y sus dispositivos de seguimiento', 'Your runners and their tracking devices')}</p>
        </div>
        {/* Equipos y número de corredores de cada uno, arriba a la derecha */}
        {teams.length > 0 && (
          <div className="flex max-w-[55%] flex-wrap justify-end gap-1.5">
            {teams.map((t) => (
              <span key={t.id} className="inline-flex items-center gap-1.5 rounded-full border border-[#E3E7ED] bg-white px-2.5 py-1 text-xs font-semibold text-[#111827] sm:text-sm">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: t.color || '#C9CFD8' }} />{t.name}
                <span className="font-normal text-[#5B6474]">{runners.filter((r) => r.team_id === t.id).length}</span>
              </span>
            ))}
          </div>
        )}
        <LogoutButton />
      </div>

      {!data && !loadError && <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-[#0F3D7A]" /></div>}
      {loadError && <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{loadError}</p>}

      {data && teams.length === 0 && (
        <div className="rounded-2xl border border-[#E3E7ED] bg-white p-8 text-center">
          <Users className="mx-auto mb-3 h-10 w-10 text-slate-400" />
          <p className="font-semibold text-[#111827]">{L('No tienes ningún equipo asociado', 'You have no team')}</p>
          <p className="mt-1 text-sm text-[#5B6474]">{L('Pide al administrador que te añada a un equipo.', 'Ask the administrator to add you to a team.')}</p>
        </div>
      )}

      {data && teams.length > 0 && (
        <>
          {!canManage && (
            <p className="mb-2 rounded-lg bg-[#F7F8FA] px-3 py-1.5 text-xs text-[#5B6474]">
              {L('Puedes ver tus corredores. Para añadir, editar o borrar corredores y dispositivos, pide permiso al administrador.', 'You can view your runners. To add, edit or delete runners and devices, ask the administrator for permission.')}
            </p>
          )}

          {notice && (
            <div className={`mb-4 flex items-start justify-between gap-3 rounded-xl border p-3 text-sm ${notice.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
              <span>{notice.text}</span>
              <button type="button" className="font-semibold underline" onClick={() => setNotice(null)}>{L('Cerrar', 'Close')}</button>
            </div>
          )}

          {/* Mapa grande a la izquierda y lista a la derecha (en móvil, uno encima del otro). */}
          <div className="md:flex md:items-start md:gap-4">
          {runners.length > 0 && (
            <div className="md:sticky md:top-4 md:min-w-0 md:flex-1">
              <TeamLiveMap devices={mapDevices} focus={mapFocus} en={en} className="h-[55vh] min-h-[300px] sm:h-[60vh] md:mb-0 md:h-[calc(100dvh-90px)] md:min-h-[440px]" onRunnerClick={(id) => openCard(runners.find((x) => x.id === id))}>
                {cards}
              </TeamLiveMap>
            </div>
          )}
          <div className="md:flex md:h-[calc(100dvh-90px)] md:min-h-[440px] md:w-[340px] md:shrink-0 md:flex-col lg:w-[400px]">
          <div className="rounded-2xl border border-[#E3E7ED] bg-white md:flex md:min-h-0 md:flex-1 md:flex-col">
            <div className="flex flex-wrap items-center gap-2 border-b border-[#EEF1F5] p-3">
              <label className="flex h-10 min-w-[180px] flex-1 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3">
                <Search className="h-4 w-4 shrink-0 text-[#5B6474]" />
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={L('Buscar corredor o dispositivo…', 'Search runner or device…')} className="min-w-0 flex-1 bg-transparent text-sm outline-none" style={{ height: '100%', border: 0, padding: 0 }} />
              </label>
              {teams.length > 1 && (
                <select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} className="h-10 rounded-xl border border-[#E3E7ED] bg-white px-3 text-sm" aria-label={L('Equipo', 'Team')}>
                  <option value="all">{L('Todos mis equipos', 'All my teams')}</option>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              )}
              {canManage && <button type="button" onClick={() => { setFormError(null); setEditing('new'); }} className="ml-auto inline-flex h-10 items-center gap-2 rounded-xl bg-[#0F3D7A] px-4 text-sm font-semibold text-white hover:bg-[#0B2F5E]">
                <Plus className="h-4 w-4" />{L('Añadir corredor', 'Add runner')}
              </button>}
            </div>

            {visible.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#5B6474]">{runners.length ? L('Ningún corredor coincide con la búsqueda.', 'No runner matches.') : L('Todavía no tienes corredores. Añade el primero con su dispositivo.', 'No runners yet. Add the first one with its device.')}</p>
            ) : (
              <ul className="divide-y divide-[#EEF1F5] md:min-h-0 md:flex-1 md:overflow-y-auto">
                {visible.map((r) => {
                  const team = teamOf(r.team_id);
                  const liveData = liveFor(r.device_id);
                  const battery = Number(liveData?.battery_level);
                  return (
                    <li
                      key={r.id}
                      onClick={(e) => {
                        if (e.target.closest('button, a, input')) return;
                        // En el móvil el mapa está encima de la lista: se sube a él.
                        openCard(r, { scroll: !window.matchMedia('(min-width: 768px)').matches });
                      }}
                      title={r.member_type === 'staff' ? undefined : L('Toca para ver sus datos en directo', 'Tap to see live data')}
                      className={`flex flex-wrap items-center gap-3 px-3 py-3 sm:px-4 ${r.member_type === 'staff' ? '' : 'cursor-pointer hover:bg-[#F8FAFC]'} ${openCards.includes(r.id) ? 'bg-[#E3ECF8]' : ''}`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-[2.5px] text-[11px] font-bold" style={{ borderColor: team?.color || '#C9CFD8' }}>
                        {String(r.name || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#111827]">{r.name}</span>{r.member_type === 'staff' && <span className="rounded-full bg-[#FDECEC] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#B42318]">Staff{r.staff_role ? ` · ${r.staff_role}` : ''}</span>}
                          {r.is_active === false && <span className="rounded-full bg-[#F3F5F8] px-2 py-0.5 text-[11px] font-semibold text-[#5B6474]">{L('Inactivo', 'Inactive')}</span>}
                          {liveData && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${liveData.is_online ? 'bg-[#E7F6EC] text-[#15803D]' : 'bg-[#FDECEC] text-[#B42318]'}`}>● {liveData.is_online ? L('En línea', 'Online') : 'Offline'}</span>}
                          {Number.isFinite(battery) && liveData?.battery_level !== null && <span className="text-xs tabular-nums text-[#5B6474]">🔋 {Math.round(battery)} %</span>}
                          {liveData && <CoverageBadge runner={liveData} en={en} />}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-[#5B6474]">
                          <span className="font-mono" title={r.device_id}>{shortId(r.device_id)}</span>
                          {teams.length > 1 && team && <span>{team.name}</span>}
                          {r.phone_number && <span>{r.phone_number}</span>}
                        </div>
                        {isL4RDevice(r.device_id) && <div className="mt-1"><PairedSensors deviceId={r.device_id} states={pairedSensors} en={en} onOpen={canManage ? () => setSensorDialog({ deviceId: String(r.device_id).trim().toUpperCase(), title: r.name }) : undefined} /></div>}
                      </div>
                      {hasPosition(liveData) && <button type="button" onClick={() => { setMapFocus({ device: mapDevices.find((d) => sameId(d.device_imei, r.device_id)) || liveData }); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="rounded-lg p-2 text-[#0F3D7A] hover:bg-[#F3F5F8]" title={L('Ver en el mapa', 'Show on map')} aria-label={L('Ver en el mapa', 'Show on map')}><MapPin className="h-4 w-4" /></button>}
                      <Link to={`/RunnerActivities?runner=${encodeURIComponent(r.id)}&from=MyTeam`} className="rounded-lg p-2 text-[#0F3D7A] hover:bg-[#F3F5F8]" title={L('Actividades', 'Activities')} aria-label={L('Actividades', 'Activities')}><TrendingUp className="h-4 w-4" /></Link>
                      {canManage && <div className="flex shrink-0 items-center gap-1">
                        {isL4RDevice(r.device_id) && (
                          <button type="button" onClick={() => setSensorDialog({ deviceId: String(r.device_id).trim().toUpperCase(), title: r.name })} className="rounded-lg p-2 text-[#0F3D7A] hover:bg-[#F3F5F8]" title={L('Sensores Bluetooth', 'Bluetooth sensors')} aria-label={L('Sensores Bluetooth', 'Bluetooth sensors')}><Bluetooth className="h-4 w-4" /></button>
                        )}
                        <button type="button" onClick={() => { setFormError(null); setEditing(r); }} className="rounded-lg p-2 text-slate-700 hover:bg-[#F3F5F8]" aria-label={L('Editar', 'Edit')}><Edit className="h-4 w-4" /></button>
                        <button type="button" onClick={() => remove(r)} disabled={deletingId === r.id} className="rounded-lg p-2 text-red-600 hover:bg-red-50 disabled:opacity-50" aria-label={L('Eliminar', 'Delete')}>
                          {deletingId === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                        </button>
                      </div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {canManage && <p className="mt-3 text-xs text-[#5B6474]">
            {L('El ID del dispositivo es el IMEI del GPS o el identificador L4R-… que muestra la app Location for Race. Al guardar, el dispositivo queda dado de alta en el tracker y el corredor aparece en tu seguimiento.', 'The device ID is the GPS IMEI or the L4R-… identifier shown by the Location for Race app. When saved, the device is registered in the tracker and the runner appears in your tracking.')}
          </p>}
          </div>
          </div>
        </>
      )}

      <AnimatePresence>
        {editing && (
          <div>
            <RunnerForm runner={editing === 'new' ? null : editing} teams={teams} defaultTeamId={teams.length === 1 ? teams[0].id : ''} onSave={save} onCancel={() => setEditing(null)} />
            {formError && (
              <div className="fixed inset-x-0 bottom-4 z-[10001] flex justify-center px-4">
                <p className="max-w-md rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 shadow-lg">{formError}</p>
              </div>
            )}
          </div>
        )}
        {sensorDialog && <SensorManagerDialog key={sensorDialog.deviceId} deviceId={sensorDialog.deviceId} title={sensorDialog.title} language={language} onClose={() => { setSensorDialog(null); setSensorRefresh((n) => n + 1); }} />}
      </AnimatePresence>
    </div>
  );
}
