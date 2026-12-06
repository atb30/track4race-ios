import React, { useState, useEffect } from "react";
import { Runner, Team, User, GpsDevice } from "@/entities/all"; import { base44 } from "@/api/base44Client";
import { getTraccarData } from "@/functions/getTraccarData";
import { useLiveRunners } from "@/lib/useLiveRunners";
import { registerTraccarDevice } from "@/functions/registerTraccarDevice";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Users, Plus, Edit, Trash2, UserCheck, Smartphone, FileText, Satellite, AlertTriangle, RefreshCw, Search, ChevronRight, Bluetooth } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { createPageUrl } from "@/utils";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import RunnerForm from "../components/runners/RunnerForm";
import TeamForm from "../components/runners/TeamForm";
import GpsDeviceForm from "../components/gps/GpsDeviceForm";
import GpsConfigurationGuide from "../components/gps/GpsConfigurationGuide";
import TraccarSyncPanel from "../components/gps/TraccarSyncPanel";
import SensorManagerDialog from "../components/gps/SensorManagerDialog";
import PairedSensors, { usePairedSensors } from "../components/gps/PairedSensors";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import LoadingScreen from "../components/common/LoadingScreen";
import { useLanguage } from "../lib/LanguageContext";

export default function RunnerManagement() {
  const { language } = useLanguage();
  const en = language === 'en';
  const [runners, setRunners] = useState([]);
  const [teams, setTeams] = useState([]);
  const [gpsDevices, setGpsDevices] = useState([]);
  const [liveGpsData, setLiveGpsData] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [userRole, setUserRole] = useState(null);
  const [showRunnerForm, setShowRunnerForm] = useState(false);
  const [showTeamForm, setShowTeamForm] = useState(false);
  const [showDeviceForm, setShowDeviceForm] = useState(false);
  const [editingRunner, setEditingRunner] = useState(null);
  const [editingTeam, setEditingTeam] = useState(null);
  const [editingDevice, setEditingDevice] = useState(null);
  const [showConfigGuide, setShowConfigGuide] = useState(false);
  const [traccarCredsMissing, setTraccarCredsMissing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(null);

  const urlParams = new URLSearchParams(window.location.search);
  const defaultTab = urlParams.get('tab') || 'runners';
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [runnerQuery, setRunnerQuery] = useState('');
  const [runnerTeam, setRunnerTeam] = useState('all');
  const [runnerState, setRunnerState] = useState('all');
  const [deviceQuery, setDeviceQuery] = useState('');
  const [sensorDialog, setSensorDialog] = useState(null); // { deviceId, title }
  const [sensorRefresh, setSensorRefresh] = useState(0);
  const pairedSensors = usePairedSensors([...runners.map((r) => r.device_id), ...gpsDevices.map((d) => d.device_imei)], sensorRefresh);
  const openSensors = (deviceId, title) => setSensorDialog({ deviceId: String(deviceId).toUpperCase(), title });

  const loadAllData = async () => {
    setIsLoading(true);
    try {
      const [runnersData, teamsData, devicesData, usersData, traccarResponse] = await Promise.all([
        Runner.list("-created_date"),
        Team.list("-created_date"),
        GpsDevice.list("-created_date"),
        User.list(),
        getTraccarData(),
      ]);
      setRunners(runnersData);
      setTeams(teamsData);
      setGpsDevices(devicesData);
      setAllUsers(usersData);
      setLiveGpsData(traccarResponse.data.data || []);
      setLastUpdate(new Date());
    } catch (error) {
      console.error("Error loading initial data:", error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const checkUserAndLoad = async () => {
      try {
        const user = await base44.auth.me();
        setUserRole(user.role);
        if (user.role !== 'admin') {
          window.location.href = createPageUrl("Navigation");
          return;
        }
        await loadAllData();
      } catch (error) {
        base44.auth.redirectToLogin(window.location.href);
      }
    };
    checkUserAndLoad();
  }, []);
  
  // Datos GPS en vivo por SSE; si cae, consulta getTraccarData cada 3 s.
  const pollLiveGps = React.useCallback(async () => (await getTraccarData())?.data?.data || [], []);
  const { runners: liveRunners, status: liveStatus } = useLiveRunners({ enabled: userRole === 'admin', poll: pollLiveGps });
  useEffect(() => {
    if (userRole !== 'admin') return;
    setLiveGpsData(liveRunners);
    setLastUpdate(new Date());
    setIsRefreshing(liveStatus !== 'live');
  }, [liveRunners, liveStatus, userRole]);

  const handleSaveRunner = async (data) => {
    const savedRunner = editingRunner
      ? await Runner.update(editingRunner.id, data)
      : await Runner.create(data);

    // The device ID generated by Location4Race must also exist in Track&Race's
    // GpsDevice registry. Create or relink that authorization automatically.
    const deviceId = data.device_id?.trim();
    if (deviceId) {
      // Register Location4Race devices in Traccar before authorizing them locally.
      try {
        await registerTraccarDevice({ uniqueId: deviceId, name: data.name || deviceId, category: 'gps' });
      } catch (error) {
        // Keep the local authorization usable if Traccar is temporarily unavailable.
        console.warn('Could not register device in Traccar; keeping local authorization:', error);
      }
      const existingDevices = await GpsDevice.list();
      const matchingDevice = existingDevices.find((device) => device.device_imei === deviceId);
      const runnerId = savedRunner?.id || editingRunner?.id;
      const devicePayload = {
        device_imei: deviceId,
        device_name: matchingDevice?.device_name || data.name,
        runner_id: runnerId,
        team_id: data.team_id,
        report_interval: matchingDevice?.report_interval || 30,
        is_active: data.is_active !== false,
        color: matchingDevice?.color || '#3b82f6',
        configuration_status: 'configured'
      };
      if (matchingDevice) {
        await GpsDevice.update(matchingDevice.id, devicePayload);
      } else {
        await GpsDevice.create(devicePayload);
      }
    }

    setShowRunnerForm(false);
    loadAllData();
  };
  const handleSaveTeam = async (data) => { await (editingTeam ? Team.update(editingTeam.id, data) : Team.create(data)); setShowTeamForm(false); loadAllData(); };
  const handleSaveDevice = async (data) => { await (editingDevice ? GpsDevice.update(editingDevice.id, data) : GpsDevice.create(data)); setShowDeviceForm(false); loadAllData(); };
  const handleDelete = async (entity, id, confirmMsg) => { if (confirm(confirmMsg)) { await entity.delete(id); loadAllData(); } };

  const getLiveDataForDevice = (imei) => liveGpsData.find(d => d.device_imei === imei);


  // IDs largos (L4R-…): principio y final, el completo al mantener/pasar el dedo.
  const shortId = (id) => { const v = String(id || ''); return v.length > 18 ? `${v.slice(0, 9)}…${v.slice(-5)}` : v; };
  const isL4R = (id) => /^L4R-[0-9A-F]{32}$/i.test(String(id || ''));
  const sensorButton = (deviceId, title) => isL4R(deviceId) ? (
    <Button variant="ghost" size="icon" title={en ? 'Bluetooth sensors' : 'Sensores Bluetooth'} aria-label={en ? 'Bluetooth sensors' : 'Sensores Bluetooth'} onClick={(e) => { e.stopPropagation(); setSensorDialog({ deviceId: String(deviceId).toUpperCase(), title }); }}><Bluetooth className="w-4 text-[#0F3D7A]"/></Button>
  ) : null;
  const initials = (name) => String(name || '?').split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const searchBox = (value, onChange, placeholder) => (
    <label className="flex h-10 min-w-[180px] flex-1 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3">
      <Search className="h-4 w-4 shrink-0 text-[#5B6474]" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none" style={{ height: '100%', border: 0, padding: 0 }} />
    </label>
  );
  const segmented = (value, onChange, options) => (
    <div className="inline-flex shrink-0 gap-1 rounded-xl bg-[#E9ECF1] p-[3px]" role="group">
      {options.map(([v, label]) => (
        <button key={v} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
          className={`whitespace-nowrap rounded-[9px] px-3 py-1.5 text-sm font-semibold transition-colors ${value === v ? 'bg-white text-[#111827] shadow-sm' : 'text-[#5B6474] hover:text-[#111827]'}`}>{label}</button>
      ))}
    </div>
  );
  const rq = runnerQuery.trim().toLowerCase();
  const visibleRunners = runners
    .filter((r) => runnerTeam === 'all' || r.team_id === runnerTeam)
    .filter((r) => runnerState === 'all' || (runnerState === 'active' ? r.is_active : !r.is_active))
    .filter((r) => !rq || `${r.name || ''} ${r.device_id || ''} ${r.phone_number || ''}`.toLowerCase().includes(rq))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
  const dq = deviceQuery.trim().toLowerCase();
  const visibleDevices = gpsDevices.filter((d) => !dq || `${d.device_name || ''} ${d.device_imei || ''} ${runners.find((r) => r.id === d.runner_id)?.name || ''}`.toLowerCase().includes(dq));

  if (isLoading || !userRole) {
    return <LoadingScreen message={en ? 'Loading runner management...' : 'Cargando gestión de corredores...'} />;
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6">
      <div className="mb-5">
        <h1 className="font-bold">{en ? 'Runners and Teams' : 'Corredores y equipos'}</h1>
        <p className="mt-1 text-sm text-[#5B6474]">{en ? 'Manage runners, teams and GPS devices' : 'Gestiona corredores, equipos y dispositivos GPS'}</p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid grid-cols-4 w-full sm:w-auto mb-4">
          <TabsTrigger value="runners"><UserCheck className="w-4 h-4 mr-2"/>{en ? 'Runners' : 'Corredores'}</TabsTrigger>
          <TabsTrigger value="devices"><Smartphone className="w-4 h-4 mr-2"/>{en ? 'Devices' : 'Dispositivos'}</TabsTrigger>
          <TabsTrigger value="teams"><Users className="w-4 h-4 mr-2"/>{en ? 'Teams' : 'Equipos'}</TabsTrigger>
          <TabsTrigger value="traccar"><Satellite className="w-4 h-4 mr-2"/>{en ? 'Traccar' : 'Traccar'}</TabsTrigger>
        </TabsList>

        <TabsContent value="runners">
          <Card>
             <div className="flex flex-wrap items-center gap-2 border-b border-[#EEF1F5] p-3">
               {searchBox(runnerQuery, setRunnerQuery, en ? 'Search runner or device…' : 'Buscar corredor o dispositivo…')}
               <select value={runnerTeam} onChange={(e) => setRunnerTeam(e.target.value)} aria-label={en ? 'Team' : 'Equipo'} className="h-10 rounded-xl border border-[#E3E7ED] bg-white px-3 text-sm">
                 <option value="all">{en ? 'All teams' : 'Todos los equipos'}</option>
                 {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
               </select>
               {segmented(runnerState, setRunnerState, [['all', en ? 'All' : 'Todos'], ['active', en ? 'Active' : 'Activos'], ['inactive', en ? 'Inactive' : 'Inactivos']])}
               <Button className="ml-auto h-10" onClick={() => { setEditingRunner(null); setShowRunnerForm(true); }}><Plus className="w-4 h-4 mr-2"/>{en ? 'Add runner' : 'Añadir corredor'}</Button>
             </div>
             <p className="px-4 pt-2 text-xs text-[#5B6474]">{visibleRunners.length === runners.length ? `${runners.length} ${en ? 'runners' : 'corredores'}` : `${visibleRunners.length} ${en ? 'of' : 'de'} ${runners.length} ${en ? 'runners' : 'corredores'}`} · {en ? 'tap a runner to edit it' : 'toca un corredor para editarlo'}</p>
             <div className="max-h-[min(55vh,520px)] overflow-auto overscroll-contain"><Table>
                <TableHeader><TableRow><TableHead>{en ? 'Name' : 'Nombre'}</TableHead><TableHead>{en ? 'Device' : 'Dispositivo'}</TableHead><TableHead>{en ? 'Team' : 'Equipo'}</TableHead><TableHead>{en ? 'Status' : 'Estado'}</TableHead><TableHead>{en ? 'Sensors' : 'Sensores'}</TableHead><TableHead>{en ? 'Actions' : 'Acciones'}</TableHead></TableRow></TableHeader>
                <TableBody>{visibleRunners.length === 0 && <TableRow><TableCell colSpan={6} className="py-10 text-center text-sm text-[#5B6474]">{en ? 'No runner matches the filters.' : 'Ningún corredor coincide con los filtros.'}</TableCell></TableRow>}{visibleRunners.map(r => { const team = teams.find(t=>t.id===r.team_id); return (<TableRow key={r.id} className="cursor-pointer" onClick={(e) => { if (!e.target.closest('button')) { setEditingRunner(r); setShowRunnerForm(true); } }}>
                    <TableCell className="font-medium"><div className="flex items-center gap-2.5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[2.5px] text-[11px] font-bold" style={{ borderColor: team?.color || '#C9CFD8' }}>{(r.name || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span><span>{r.name}</span></div></TableCell>
                    <TableCell className="font-mono text-xs text-[#5B6474]" title={r.device_id}>{shortId(r.device_id) || '—'}</TableCell>
                    <TableCell>{team && <span className="inline-flex items-center gap-1.5 text-sm"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: team.color }} />{team.name}</span>}</TableCell>
                      <TableCell><span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.is_active ? 'bg-[#E7F6EC] text-[#15803D]' : 'bg-[#F3F5F8] text-[#5B6474]'}`}>● {r.is_active ? (en ? 'Active' : 'Activo') : (en ? 'Inactive' : 'Inactivo')}</span></TableCell>
                    <TableCell><PairedSensors deviceId={r.device_id} states={pairedSensors} en={en} onOpen={() => openSensors(r.device_id, r.name)} /></TableCell>
                    <TableCell className="whitespace-nowrap">{sensorButton(r.device_id, r.name)}<Button variant="ghost" size="icon" onClick={() => { setEditingRunner(r); setShowRunnerForm(true); }}><Edit className="w-4"/></Button><Button variant="ghost" size="icon" onClick={() => handleDelete(Runner, r.id, en ? 'Delete runner?' : 'Eliminar corredor?')}><Trash2 className="w-4"/></Button></TableCell>
                </TableRow>);})}</TableBody>
             </Table></div>
          </Card>
        </TabsContent>

        <TabsContent value="devices">
          <Card>
            <div className="p-4 flex flex-wrap gap-3 justify-between items-center border-b border-[#EEF1F5]">
                <div>
                    <h2 className="text-lg font-semibold">{gpsDevices.length} {en ? 'GPS Devices' : 'Dispositivos GPS'}</h2>
                    {lastUpdate && <p className="text-xs text-slate-500">{en ? 'Locations updated' : 'Ubicaciones actualizadas'} {en ? `${Math.round((new Date() - lastUpdate) / 1000)}s ago` : `hace ${Math.round((new Date() - lastUpdate) / 1000)}s`} <RefreshCw className={`inline w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`}/></p>}
                </div>
                <div className="flex flex-wrap gap-2">
                    {searchBox(deviceQuery, setDeviceQuery, en ? 'Search device, IMEI or runner…' : 'Buscar dispositivo, IMEI o corredor…')}
                    <Button onClick={() => setShowConfigGuide(true)} variant="outline"><FileText className="w-4 h-4 mr-2" />{en ? 'Guide' : 'Guía'}</Button>
                    <Button onClick={() => { setEditingDevice(null); setShowDeviceForm(true); }}><Plus className="w-4 h-4 mr-2"/>{en ? 'Add Device' : 'Añadir Dispositivo'}</Button>
                </div>
            </div>
            <div className="max-h-[min(55vh,520px)] overflow-auto overscroll-contain"><Table>
                <TableHeader><TableRow><TableHead>{en ? 'Name' : 'Nombre'}</TableHead><TableHead>IMEI</TableHead><TableHead>{en ? 'Runner' : 'Corredor'}</TableHead><TableHead>{en ? 'Status' : 'Estado'}</TableHead><TableHead>{en ? 'Battery' : 'Batería'}</TableHead><TableHead>{en ? 'Sensors' : 'Sensores'}</TableHead><TableHead>{en ? 'Actions' : 'Acciones'}</TableHead></TableRow></TableHeader>
                <TableBody>{visibleDevices.map(d => {
                    const runner = runners.find(r => r.id === d.runner_id);
                    const liveData = getLiveDataForDevice(d.device_imei);
                    return (<TableRow key={d.id}>
                        <TableCell className="font-medium">{d.device_name}</TableCell>
                        <TableCell className="font-mono text-xs text-[#5B6474]" title={d.device_imei}>{shortId(d.device_imei)}</TableCell>
                        <TableCell>{runner?.name || 'N/A'}</TableCell>
                        <TableCell>{liveData ? <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${liveData.is_online ? 'bg-[#E7F6EC] text-[#15803D]' : 'bg-[#FDECEC] text-[#B42318]'}`}>● {liveData.is_online ? (en ? 'Online' : 'En línea') : 'Offline'}</span> : <span className="inline-flex rounded-full bg-[#F3F5F8] px-2.5 py-0.5 text-xs font-semibold text-[#5B6474]">N/A</span>}</TableCell>
                        <TableCell>{Number.isFinite(Number(liveData?.battery_level)) && liveData?.battery_level !== null ? (() => { const b = Math.max(0, Math.min(100, Number(liveData.battery_level))); const c = b >= 50 ? '#15803D' : b >= 20 ? '#B45309' : '#B42318'; return <span className="inline-flex items-center gap-2"><span className="h-1.5 w-11 rounded-full bg-[#EEF1F5]"><span className="block h-1.5 rounded-full" style={{ width: `${b}%`, backgroundColor: c }} /></span><span className="text-xs font-semibold tabular-nums">{b} %</span></span>; })() : <span className="text-xs text-slate-400">—</span>}</TableCell>
                        <TableCell><PairedSensors deviceId={d.device_imei} states={pairedSensors} en={en} onOpen={() => openSensors(d.device_imei, runner?.name || d.device_name)} /></TableCell>
                        <TableCell className="whitespace-nowrap">{sensorButton(d.device_imei, runner?.name || d.device_name)}<Button variant="ghost" size="icon" onClick={() => { setEditingDevice(d); setShowDeviceForm(true); }}><Edit className="w-4"/></Button><Button variant="ghost" size="icon" onClick={() => handleDelete(GpsDevice, d.id, en ? 'Delete device?' : 'Eliminar dispositivo?')}><Trash2 className="w-4"/></Button></TableCell>
                    </TableRow>);
                })}</TableBody>
            </Table></div>
          </Card>
        </TabsContent>

        <TabsContent value="teams">
            <Card>
                <div className="p-4 flex justify-between items-center"><h2 className="text-lg font-semibold">{teams.length} {en ? 'Teams' : 'Equipos'}</h2><Button onClick={() => { setEditingTeam(null); setShowTeamForm(true); }}><Plus className="w-4 h-4 mr-2"/>{en ? 'New Team' : 'Nuevo Equipo'}</Button></div>
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {teams.map(t => { const members = runners.filter(r => r.team_id === t.id); return (
                      <div key={t.id} className="flex flex-col rounded-2xl border border-[#E3E7ED] bg-white p-4" style={{ borderTop: `4px solid ${t.color || '#E3E7ED'}` }}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="flex items-center gap-2 font-semibold text-[#111827]"><span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: t.color }} /><span className="break-words">{t.name}</span></h3>
                            <p className="mt-0.5 text-sm text-slate-600">{t.description || (en ? 'No description' : 'Sin descripción')}</p>
                          </div>
                          <div className="flex shrink-0 gap-1"><Button variant="ghost" size="icon" onClick={() => { setEditingTeam(t); setShowTeamForm(true); }}><Edit className="w-4"/></Button><Button variant="ghost" size="icon" onClick={() => handleDelete(Team, t.id, en ? 'Delete team?' : 'Eliminar equipo?')}><Trash2 className="w-4"/></Button></div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {members.slice(0, 8).map((m) => (
                            <span key={m.id} title={m.name} className="flex h-7 w-7 items-center justify-center rounded-full border-2 text-[10px] font-bold" style={{ borderColor: t.color || '#C9CFD8' }}>{initials(m.name)}</span>
                          ))}
                          {members.length > 8 && <span className="flex h-7 items-center rounded-full bg-[#F3F5F8] px-2 text-[11px] font-semibold text-[#5B6474]">+{members.length - 8}</span>}
                          {members.length === 0 && <span className="text-xs text-[#5B6474]">{en ? 'No runners yet' : 'Todavía sin corredores'}</span>}
                        </div>
                        <button type="button" onClick={() => { setRunnerTeam(t.id); setRunnerState('all'); setRunnerQuery(''); setActiveTab('runners'); }}
                          className="mt-3 flex items-center justify-between rounded-xl bg-[#F3F5F8] px-3 py-2 text-sm font-semibold text-[#0F3D7A] hover:bg-[#E3ECF8]">
                          <span>{members.length} {en ? (members.length === 1 ? 'runner' : 'runners') : (members.length === 1 ? 'corredor' : 'corredores')}</span>
                          <span className="flex items-center gap-1">{en ? 'See runners' : 'Ver corredores'}<ChevronRight className="h-4 w-4" /></span>
                        </button>
                      </div>
                    ); })}
                </div>
            </Card>
        </TabsContent>
        
        <TabsContent value="traccar">
            <div className="space-y-6">
                <TraccarSyncPanel onTokenError={() => setTraccarCredsMissing(true)} />
                {traccarCredsMissing && <Alert variant="destructive"><AlertTriangle className="h-4 w-4" /><AlertTitle>{en ? 'Traccar credentials missing' : 'Faltan Credenciales de Traccar'}</AlertTitle><AlertDescription>{en ? 'An administrator must configure the `TRACCAR_URL`, `TRACCAR_USER`, and `TRACCAR_PASSWORD` secrets to use the import.' : 'Para usar la importación, un administrador debe configurar los secretos `TRACCAR_URL`, `TRACCAR_USER`, y `TRACCAR_PASSWORD`.'}</AlertDescription></Alert>}
            </div>
        </TabsContent>
      </Tabs>

      <AnimatePresence>
        {showRunnerForm && <RunnerForm runner={editingRunner} teams={teams} onSave={handleSaveRunner} onCancel={() => setShowRunnerForm(false)} />}
        {showTeamForm && <TeamForm team={editingTeam} onSave={handleSaveTeam} onCancel={() => setShowTeamForm(false)} allUsers={allUsers} />}
        {showDeviceForm && <GpsDeviceForm device={editingDevice} runners={runners} teams={teams} onSave={handleSaveDevice} onCancel={() => setShowDeviceForm(false)} />}
        {sensorDialog && <SensorManagerDialog key={sensorDialog.deviceId} deviceId={sensorDialog.deviceId} title={sensorDialog.title} language={language} onClose={() => { setSensorDialog(null); setSensorRefresh((n) => n + 1); }} />}
        {showConfigGuide && <GpsConfigurationGuide onCancel={() => setShowConfigGuide(false)} language={language} />}
      </AnimatePresence>
    </div>
  );
}

