import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { useLanguage } from "../lib/LanguageContext";
import { User, Team } from "@/entities/all"; import { base44 } from "@/api/base44Client";
import { getTraccarData } from "@/functions/getTraccarData";
import { useLiveRunners } from "@/lib/useLiveRunners";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Users, RefreshCw, Search } from "lucide-react";
import VectorMapView from "../components/navigation/VectorMapView";
import LivePowerPanel from "@/components/tracking/LivePowerPanel";
import CoverageBadge from "@/components/tracking/CoverageBadge";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";

// Estado de un corredor en palabras: en directo, hace X, sin datos.
function runnerStatus(runner, en) {
  const ageMin = runner.last_update ? (Date.now() - new Date(runner.last_update).getTime()) / 60000 : null;
  if (runner.is_online && (ageMin == null || ageMin < 1)) return { label: en ? 'Live' : 'En directo', tone: 'ok' };
  if (ageMin == null || !Number.isFinite(ageMin)) return { label: en ? 'No data' : 'Sin datos', tone: 'off' };
  if (ageMin < 60) return { label: en ? `${Math.max(1, Math.round(ageMin))} min ago` : `hace ${Math.max(1, Math.round(ageMin))} min`, tone: ageMin < 5 ? 'warn' : 'off' };
  const hours = Math.round(ageMin / 60);
  return { label: en ? `${hours} h ago` : `hace ${hours} h`, tone: 'off' };
}
const TONES = { ok: 'bg-[#E7F6EC] text-[#15803D]', warn: 'bg-[#FFF4E5] text-[#B45309]', off: 'bg-[#F3F5F8] text-[#5B6474]' };

function Battery({ level }) {
  if (level === null || level === undefined || !Number.isFinite(Number(level))) return null;
  const value = Math.max(0, Math.min(100, Number(level)));
  const color = value >= 50 ? '#15803D' : value >= 20 ? '#B45309' : '#B42318';
  return (
    <span className="inline-flex items-center gap-1" title={`Batería ${value} %`}>
      <span className="relative h-2.5 w-5 rounded-[3px] border border-[#9AA3AF]"><span className="absolute inset-y-0 left-0 rounded-[2px]" style={{ width: `${value}%`, backgroundColor: color }} /></span>
      <span className="tabular-nums">{value}%</span>
    </span>
  );
}

// Lista de corredores agrupada por equipo. Tocar uno lo centra en el mapa.
function RunnerList({ runners, onSelectRunner, selectedRunnerId, en }) {
  if (!runners || runners.length === 0) {
    return (
      <div className="flex-1 p-6 text-center text-slate-500">
        <Users className="w-8 h-8 mx-auto mb-2 opacity-50" />
        <p className="text-sm">{en ? 'No active devices' : 'No hay dispositivos activos'}</p>
      </div>
    );
  }
  const groups = [];
  const byTeam = new Map();
  for (const runner of runners) {
    const key = runner.team_id || runner.team_name || '—';
    if (!byTeam.has(key)) { const g = { key, name: runner.team_name || (en ? 'No team' : 'Sin equipo'), color: runner.color, runners: [] }; byTeam.set(key, g); groups.push(g); }
    byTeam.get(key).runners.push(runner);
  }
  return (
    <div className="flex-1 overflow-y-auto overscroll-contain">
      {groups.map((group) => (
        <div key={group.key}>
          <div className="sticky top-0 z-[1] flex items-center gap-2 bg-[#F7F8FA] px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5B6474]">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: group.color || '#9AA3AF' }} />
            {group.name}
            <span className="ml-auto tabular-nums normal-case tracking-normal">{group.runners.length}</span>
          </div>
          {group.runners.map((runner) => {
            const status = runnerStatus(runner, en);
            const selected = selectedRunnerId === runner.id;
            const name = runner.device_name || runner.user_name || (en ? 'Runner' : 'Corredor');
            return (
              <button
                type="button"
                key={runner.id}
                onClick={() => onSelectRunner(runner)}
                className={`flex w-full items-center gap-3 border-b border-[#EEF1F5] px-4 py-2.5 text-left transition-colors ${selected ? 'bg-[#E3ECF8]' : 'bg-white hover:bg-[#F7F8FA]'}`}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-[2.5px] text-[11px] font-bold text-[#111827]" style={{ borderColor: runner.color || '#9AA3AF' }}>
                  {name.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-[#111827]">{name}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${TONES[status.tone]}`}>{status.label}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#5B6474]">
                    <span className="tabular-nums">{Math.round(Number(runner.speed) || 0)} km/h</span>
                    {Number.isFinite(Number(runner.elevation)) && <span className="tabular-nums">{Math.round(Number(runner.elevation))} m</span>}
                    {runner.power_watts != null && <span className="tabular-nums">{Math.round(runner.power_watts)} W</span>}
                    {runner.heart_rate_bpm != null && <span className="tabular-nums">{Math.round(runner.heart_rate_bpm)} bpm</span>}
                    <Battery level={runner.battery_level} />
                  </span>
                  <CoverageBadge runner={runner} en={en} className="mt-1" />
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export default function CompanionTracking() {
  const { language } = useLanguage();
  const en = language === 'en';
  const [allRunners, setAllRunners] = useState([]);
  const [filteredRunners, setFilteredRunners] = useState([]);
  const [teams, setTeams] = useState([]);
  const [accessibleTeams, setAccessibleTeams] = useState([]);
  const [selectedTeamId, setSelectedTeamId] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [userRole, setUserRole] = useState(null);
  const [isFetching, setIsFetching] = useState(false);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [apiError, setApiError] = useState(null);
  const [lastUpdateTime, setLastUpdateTime] = useState(null);
  const [summaryInfo, setSummaryInfo] = useState(null);
  const [runnerQuery, setRunnerQuery] = useState('');
  const trackingMapRef = useRef(null);
  const fittedRef = useRef(false);
  const runnersRef = useRef([]);
  
  const loadData = useCallback(async () => { // Removed 'force' parameter from here
    setIsFetching(true);
    setApiError(null);
    try {
      const response = await getTraccarData(); // Changed to call without the 'force' object
      
      // Check if there's an error in the response
      if (response.data?.summary?.error) {
        throw new Error(response.data.summary.error);
      }

      const { data: runnersData, summary } = response.data;

      // This check is needed since the user object is not available here
      const user = await base44.auth.me();
      let userAccessibleTeams = await Team.list();
      let finalRunners = runnersData || []; // Handle empty data

      if (user.role !== 'admin') {
          userAccessibleTeams = userAccessibleTeams.filter(team => team.allowed_user_emails && team.allowed_user_emails.includes(user.email));
          const accessibleTeamIds = new Set(userAccessibleTeams.map(t => t.id));
          finalRunners = finalRunners.filter(runner => accessibleTeamIds.has(runner.team_id));
      }
      
      setAllRunners(finalRunners);
      setTeams(await Team.list()); // Fetch all teams for admin filter
      setAccessibleTeams(userAccessibleTeams);
      setSummaryInfo(summary);
      setLastUpdateTime(new Date());

    } catch (err) {
      console.error("Error loading Traccar data:", err);
      setApiError(en ? 'Unable to load tracking data. The server may be temporarily unavailable.' : 'Error al cargar datos de Traccar. El servidor puede estar temporalmente inaccesible.');
      // Se conservan los últimos corredores conocidos: un error no vacía la lista.
      setSummaryInfo({
        total_traccar_devices: 0,
        matched_app_devices: 0,
        onlineDevices: 0,
        devices_with_fresh_positions: 0
      });
    } finally {
      setIsFetching(false);
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      try {
        const user = await base44.auth.me();
        setUserRole(user.role);
        await loadData();
      } catch (error) {
        base44.auth.redirectToLogin(window.location.href);
      }
    };
    init();
  }, [loadData]);

  // Posiciones en vivo por SSE (respaldo: getTraccarData cada 3 s si cae).
  const pollRunners = useCallback(async () => (await getTraccarData())?.data?.data || [], []);
  const { runners: liveRunners } = useLiveRunners({ enabled: Boolean(userRole), poll: pollRunners });
  useEffect(() => {
    if (!userRole || !liveRunners.length) return;
    if (userRole === 'admin') { setAllRunners(liveRunners); setLastUpdateTime(new Date()); return; }
    const accessibleTeamIds = new Set(accessibleTeams.map((team) => team.id));
    setAllRunners(liveRunners.filter((runner) => accessibleTeamIds.has(runner.team_id)));
    setLastUpdateTime(new Date());
  }, [liveRunners, userRole, accessibleTeams]);

  useEffect(() => {
    let filtered = allRunners;
    if (selectedTeamId !== 'all') {
      filtered = allRunners.filter(runner => runner.team_id === selectedTeamId);
    }
    setFilteredRunners([...filtered].sort((a, b) => String(a.device_name || a.user_name || '').localeCompare(String(b.device_name || b.user_name || ''))));
  }, [allRunners, selectedTeamId]);

  // Encuadra a todos los corredores con posición (al abrir y con "Ver todos").
  const fitAllRunners = useCallback((force = false) => {
    const map = trackingMapRef.current;
    const points = runnersRef.current.filter((r) => Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)) && (Number(r.latitude) !== 0 || Number(r.longitude) !== 0));
    if (!map || !points.length || (fittedRef.current && !force)) return;
    fittedRef.current = true;
    if (points.length === 1) { map.easeTo({ center: [Number(points[0].longitude), Number(points[0].latitude)], zoom: 13 }); return; }
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const r of points) { const lat = Number(r.latitude), lng = Number(r.longitude); west = Math.min(west, lng); east = Math.max(east, lng); south = Math.min(south, lat); north = Math.max(north, lat); }
    map.fitBounds([[west, south], [east, north]], { padding: 70, maxZoom: 14, duration: 600 });
  }, []);
  useEffect(() => { fittedRef.current = false; }, [selectedTeamId]);
  useEffect(() => { runnersRef.current = filteredRunners; fitAllRunners(); }, [filteredRunners, fitAllRunners]);

  const handleSelectRunner = (runner) => {
    const map = trackingMapRef.current;
    if (map && Number.isFinite(Number(runner.latitude)) && Number.isFinite(Number(runner.longitude))) {
      map.easeTo({ center: [Number(runner.longitude), Number(runner.latitude)], zoom: Math.max(map.getZoom(), 14), duration: 600 });
    }
    setSelectedPoint({ 
      lat: runner.latitude, 
      lng: runner.longitude, 
      name: runner.device_name || runner.user_name, 
      id: runner.id,
      runner: runner // Pasamos toda la info del runner
    });
  };

  const handleManualRefresh = () => loadData(); // Changed to call without argument

  if (isLoading) {
    return (
      <div className="h-screen flex items-center justify-center">
        <div className="text-center py-12">
          <div className="w-12 h-12 border-4 border-slate-300 border-t-blue-600 rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-slate-500">{en ? 'Connecting to Traccar...' : 'Conectando con Traccar...'}</p>
        </div>
      </div>
    );
  }

  if (userRole !== 'admin' && accessibleTeams.length === 0) {
    return (
      <div className="h-screen flex items-center justify-center text-center max-w-md mx-auto px-6">
        <div>
            <Users className="w-16 h-16 mx-auto mb-6 text-slate-400" />
            <h2 className="text-xl font-semibold text-slate-800 mb-3">{en ? 'No team access' : 'Sin acceso a equipos'}</h2>
            <p className="text-slate-500 mb-6 text-sm">{en ? 'You do not have permission to track any team.' : 'No tienes permisos para ver el seguimiento de ningún equipo.'}</p>
            <Link to={createPageUrl("Navigation")}><Button className="bg-[#0F3D7A] hover:bg-[#0B2F5E] text-white"><ArrowLeft className="w-4 h-4 mr-2" />{en ? 'Back' : 'Volver'}</Button></Link>
        </div>
      </div>
    );
  }

  const onlineCount = filteredRunners.filter((r) => runnerStatus(r, en).tone === 'ok').length;
  const query = runnerQuery.trim().toLowerCase();
  const listedRunners = query
    ? filteredRunners.filter((r) => `${r.device_name || ''} ${r.user_name || ''} ${r.team_name || ''} ${r.device_imei || ''}`.toLowerCase().includes(query))
    : filteredRunners;

  return (
    <div className="flex flex-col bg-[#F3F5F8]" style={{ height: '100%', minHeight: 0 }}>
      <main className="flex-1 flex flex-row-reverse overflow-hidden min-h-0">
        {/* Panel derecho: resumen, filtros y corredores por equipo */}
        <aside className="w-[340px] max-w-[45%] shrink-0 border-l border-[#E3E7ED] bg-white flex flex-col min-h-0">
          <div className="space-y-2.5 border-b border-[#EEF1F5] p-3">
            <div className="flex items-center justify-between gap-2">
              <h1 className="!text-lg font-bold">{en ? 'Live tracking' : 'Seguimiento en directo'}</h1>
              <Button onClick={handleManualRefresh} variant="outline" size="sm" disabled={isFetching} className="h-8 rounded-lg border-[#E3E7ED] px-2.5 text-xs" title={en ? 'Refresh now' : 'Actualizar ahora'}>
                <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isFetching ? 'animate-spin' : ''}`} />
                {en ? 'Refresh' : 'Actualizar'}
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
              <span className="rounded-full bg-[#E7F6EC] px-2 py-0.5 text-[#15803D]">● {onlineCount} {en ? 'live' : 'en directo'}</span>
              <span className="rounded-full bg-[#F3F5F8] px-2 py-0.5 text-[#5B6474]">{filteredRunners.length - onlineCount} {en ? 'no signal' : 'sin señal'}</span>
              {lastUpdateTime && <span className="rounded-full bg-[#F3F5F8] px-2 py-0.5 text-[#5B6474]">{en ? 'Updated' : 'Actualizado'} {lastUpdateTime.toLocaleTimeString(en ? 'en-GB' : 'es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>}
            </div>
            <div className="flex gap-2">
              <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#E3E7ED] px-2.5">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#5B6474]" />
                <input
                  type="search"
                  value={runnerQuery}
                  onChange={(e) => setRunnerQuery(e.target.value)}
                  placeholder={en ? 'Search runner…' : 'Buscar corredor…'}
                  aria-label={en ? 'Search runner' : 'Buscar corredor'}
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                  style={{ height: '100%', border: 0, padding: 0 }}
                />
              </label>
              <Select value={selectedTeamId} onValueChange={setSelectedTeamId}>
                <SelectTrigger className="h-9 w-[44%] text-sm" aria-label={en ? 'Filter by team' : 'Filtrar por equipo'}><SelectValue placeholder={en ? 'Team' : 'Equipo'} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{en ? 'All teams' : 'Todos los equipos'}</SelectItem>
                  {(userRole === 'admin' ? teams : accessibleTeams).map(team => (
                    <SelectItem key={team.id} value={team.id}>
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: team.color }}></div>
                        {team.name}
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {summaryInfo && userRole === 'admin' && (
              <p className="text-[11px] text-[#5B6474]">
                {summaryInfo.matched_app_devices}/{summaryInfo.total_traccar_devices} {en ? 'devices linked in Traccar' : 'dispositivos vinculados en Traccar'}
              </p>
            )}
            {apiError && <div className="bg-red-50 border border-red-200 rounded-lg p-2 text-xs text-red-600">{apiError}</div>}
          </div>
          <RunnerList runners={listedRunners} onSelectRunner={handleSelectRunner} selectedRunnerId={selectedPoint?.id} en={en} />
          {userRole !== 'admin' && (
            <div className="border-t border-[#EEF1F5] p-3">
              <Link to={createPageUrl("Navigation")}>
                <Button variant="outline" className="w-full border-[#E3E7ED]"><ArrowLeft className="w-4 h-4 mr-2" />{en ? 'Back to map' : 'Volver al mapa'}</Button>
              </Link>
            </div>
          )}
        </aside>

        {/* Mapa de calles (el mismo de la navegación) */}
        <div className="flex-1 relative min-w-0">
          <VectorMapView
            runners={listedRunners}
            selectedPoint={selectedPoint}
            showDistanceCircles={false}
            profileVisible={false}
            onMapReady={(adapter) => { trackingMapRef.current = adapter?.raw || null; fitAllRunners(); }}
          />
          <button
            type="button"
            onClick={() => { setSelectedPoint(null); fitAllRunners(true); }}
            className="absolute left-3 top-3 z-[5] flex h-10 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white/90 px-3 text-sm font-semibold text-[#0F3D7A] shadow-md backdrop-blur"
          >
            <Users className="h-4 w-4" />
            {en ? 'Show all' : 'Ver todos'}
          </button>
          {selectedPoint && (
            <LivePowerPanel
              key={selectedPoint.id}
              runner={listedRunners.find((r) => r.id === selectedPoint.id) || selectedPoint.runner}
              en={en}
              onClose={() => setSelectedPoint(null)}
            />
          )}
        </div>
      </main>
    </div>
  );
}
