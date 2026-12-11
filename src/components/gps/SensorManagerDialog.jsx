import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Bluetooth, Heart, Loader2, RefreshCw, Search, Trash2, X, Zap, Gauge, Link2 } from "lucide-react";
import { sensorControl } from "@/functions/sensorControl";

const KIND = {
  heart: { es: "Pulso", en: "Heart rate", icon: Heart, cls: "bg-[#FDECEC] text-[#B42318]" },
  power: { es: "Potencia", en: "Power", icon: Zap, cls: "bg-[#E3ECF8] text-[#0F3D7A]" },
  cadence: { es: "Cadencia", en: "Cadence", icon: Gauge, cls: "bg-[#E7F6EC] text-[#15803D]" },
};
const BT = {
  poweredOn: { es: "Bluetooth activo", en: "Bluetooth on", ok: true },
  poweredOff: { es: "Bluetooth apagado en el iPhone", en: "Bluetooth is off on the iPhone" },
  unauthorized: { es: "Sin permiso de Bluetooth: la corredora debe permitirlo en Ajustes", en: "No Bluetooth permission on the iPhone" },
  unsupported: { es: "Este iPhone no admite Bluetooth LE", en: "Bluetooth LE not supported" },
  resetting: { es: "Bluetooth reiniciándose", en: "Bluetooth restarting" },
  unknown: { es: "Bluetooth sin activar todavía (se activa al buscar)", en: "Bluetooth not started yet" },
};

function Kinds({ kinds, en }) {
  if (!kinds?.length) return <span className="text-[11px] text-[#5B6474]">{en ? "Type unknown" : "Tipo desconocido"}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {kinds.map((k) => { const K = KIND[k]; if (!K) return null; const Icon = K.icon; return (
        <span key={k} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${K.cls}`}><Icon className="h-3 w-3" />{en ? K.en : K.es}</span>
      ); })}
    </span>
  );
}

function Signal({ rssi }) {
  if (rssi == null) return null;
  const bars = rssi >= -60 ? 4 : rssi >= -70 ? 3 : rssi >= -80 ? 2 : 1;
  return (
    <span className="flex items-end gap-[2px]" title={`${rssi} dBm`} aria-label={`Señal ${bars} de 4`}>
      {[1, 2, 3, 4].map((b) => <span key={b} className={`w-1 rounded-sm ${b <= bars ? 'bg-[#0F3D7A]' : 'bg-[#D9DEE6]'}`} style={{ height: 3 + b * 3 }} />)}
    </span>
  );
}

const ago = (iso, en) => {
  if (!iso) return null;
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return en ? `${s} s ago` : `hace ${s} s`;
  if (s < 3600) return en ? `${Math.round(s / 60)} min ago` : `hace ${Math.round(s / 60)} min`;
  if (s < 172800) return en ? `${Math.round(s / 3600)} h ago` : `hace ${Math.round(s / 3600)} h`;
  return en ? `${Math.round(s / 86400)} d ago` : `hace ${Math.round(s / 86400)} d`;
};

/**
 * Ventana para gestionar a distancia los sensores Bluetooth del iPhone de un
 * corredor (app Location4Race): buscar, vincular, quitar y volver a buscar.
 */
export default function SensorManagerDialog({ deviceId, title, language = "es", onClose }) {
  const en = language === "en";
  // Tracker LilyGO (IMEI) o iPhone con Location4Race (L4R-…).
  const tracker = /^\d{15}$/.test(String(deviceId || ""));
  const dev = tracker ? "tracker" : "iPhone";
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [selected, setSelected] = useState([]);

  const refresh = useCallback(async () => {
    try { setState(await sensorControl({ deviceId, action: "get" })); setError(null); }
    catch (e) { setError(e?.response?.data?.error || e?.message || "Error"); }
  }, [deviceId]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [refresh]);

  const send = async (action, sensorIds = []) => {
    setBusy(action);
    try { setState(await sensorControl({ deviceId, action, sensorIds })); setError(null); if (action === "pair") setSelected([]); }
    catch (e) { setError(e?.response?.data?.error || e?.message || "Error"); }
    finally { setBusy(null); }
  };

  const report = state?.report;
  const pending = state?.pending || [];
  const ageS = state?.reportedAt ? (Date.now() - Date.parse(state.reportedAt)) / 1000 : Infinity;
  const online = ageS < 45;
  const bt = BT[report?.bluetooth] || BT.unknown;
  const scanning = report?.scanning || pending.some((c) => c.action === "scan");
  const waiting = pending.length > 0;
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const t = report?.telemetry || {};

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <motion.div initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-[20px] border border-[#E3E7ED] bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}
        role="dialog" aria-label={en ? "Bluetooth sensors" : "Sensores Bluetooth"}>
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 border-b border-[#EEF1F5] px-5 py-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-bold text-[#111827]"><Bluetooth className="h-5 w-5 text-[#0F3D7A]" />{en ? "Sensors" : "Sensores"} · <span className="truncate">{title}</span></h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#5B6474]">
              <span className={`inline-flex items-center gap-1 font-semibold ${online ? 'text-[#15803D]' : 'text-[#B45309]'}`}>● {tracker ? (online ? (en ? "Tracker connected" : "Tracker conectado") : (en ? "Tracker not responding" : "Tracker sin respuesta")) : (online ? (en ? "App connected" : "App conectada") : (en ? "App not responding" : "App sin respuesta"))}</span>
              {state?.reportedAt && <span>{en ? "last contact" : "último contacto"} {ago(state.reportedAt, en)}</span>}
              {report?.appVersion && <span>· {tracker ? "LilyGO" : "Location4Race"} {report.appVersion}</span>}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={en ? "Close" : "Cerrar"} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F5F8] text-slate-600"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-sm text-[#B42318]">{error}</p>}
          {!state?.reportedAt ? (
            <p className="rounded-xl bg-[#FFF4E5] px-3 py-2 text-sm text-[#92400E]">
              {tracker
                ? (en ? "This tracker has not contacted Track4Race yet. It needs to be on, with coverage and the firmware with remote sensor control." : "Este tracker aún no ha contactado con Track4Race. Tiene que estar encendido, con cobertura y con el firmware que incluye el control de sensores.")
                : (en ? "This iPhone has not contacted Track4Race yet. It needs Location4Race 1.2 or later, open or tracking." : "Este iPhone aún no ha contactado con Track4Race. Necesita Location4Race 1.2 o posterior, abierta o con el seguimiento en marcha.")}
            </p>
          ) : (
            <p className={`rounded-xl px-3 py-2 text-sm ${bt.ok ? 'bg-[#F3F5F8] text-[#374151]' : 'bg-[#FFF4E5] text-[#92400E]'}`}>
              {en ? bt.en : bt.es}{!online && (tracker ? (en ? " · Orders will run when the tracker is back online." : " · Las órdenes se harán cuando el tracker vuelva a tener conexión.") : (en ? " · Orders will run when the app opens." : " · Las órdenes se harán cuando la corredora abra la app."))}
            </p>
          )}

          {/* Lecturas en directo */}
          {(t.heartRate != null || t.power != null || t.cadence != null) && (
            <div className="grid grid-cols-3 gap-2">
              {[[en ? 'Power' : 'Potencia', t.power, 'W'], [en ? 'Heart rate' : 'Pulso', t.heartRate, 'ppm'], [en ? 'Cadence' : 'Cadencia', t.cadence, 'rpm']].map(([label, v, u]) => (
                <div key={label} className="rounded-xl bg-[#F7F8FA] px-3 py-2"><div className="text-[11px] text-[#5B6474]">{label}</div><div className="text-lg font-bold tabular-nums">{v ?? '—'}<span className="ml-1 text-xs font-normal text-[#5B6474]">{v != null ? u : ''}</span></div></div>
              ))}
            </div>
          )}

          {/* Vinculados */}
          <section>
            <div className="mb-1.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5B6474]">{en ? "Paired sensors" : "Sensores vinculados"} · {report?.paired?.length || 0}</h3>
              {report?.paired?.length > 0 && (
                <button type="button" disabled={!!busy} onClick={() => { if (confirm(en ? `Remove all sensors from this ${dev}?` : `¿Quitar todos los sensores de este ${dev}?`)) send('forgetAll'); }} className="text-xs font-semibold text-[#B42318]">{en ? "Remove all" : "Quitar todos"}</button>
              )}
            </div>
            <div className="divide-y divide-[#EEF1F5] overflow-hidden rounded-2xl border border-[#E3E7ED]">
              {!report?.paired?.length ? (
                <p className="px-3 py-4 text-center text-sm text-[#5B6474]">{en ? "No sensors paired" : "Ningún sensor vinculado"}</p>
              ) : report.paired.map((s) => (
                <div key={s.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${s.connected ? 'bg-[#15803D]' : 'bg-[#C9CFD8]'}`} title={s.connected ? 'Conectado' : 'Esperando conexión'} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-[#111827]">{s.name}</div>
                    <div className="mt-0.5 flex items-center gap-2"><Kinds kinds={s.kinds} en={en} /><span className="text-[11px] text-[#5B6474]">{s.connected ? (en ? 'connected' : 'conectado') : (en ? 'waiting' : 'esperando conexión')}</span></div>
                  </div>
                  <button type="button" disabled={!!busy} onClick={() => send('forget', [s.id])} className="flex shrink-0 items-center gap-1 rounded-lg border border-[#E3E7ED] px-2.5 py-1.5 text-xs font-semibold text-[#B42318] hover:bg-[#FDECEC]"><Trash2 className="h-3.5 w-3.5" />{en ? "Remove" : "Quitar"}</button>
                </div>
              ))}
            </div>
          </section>

          {/* Buscar */}
          <section>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5B6474]">{en ? "Nearby sensors" : "Sensores cercanos"} · {report?.discovered?.length || 0}</h3>
              {scanning && <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F3D7A]"><Loader2 className="h-3.5 w-3.5 animate-spin" />{en ? "Searching…" : "Buscando…"}</span>}
            </div>
            <div className="divide-y divide-[#EEF1F5] overflow-hidden rounded-2xl border border-[#E3E7ED]">
              {!report?.discovered?.length ? (
                <p className="px-3 py-4 text-center text-sm text-[#5B6474]">
                  {scanning ? (en ? "Searching… wake the sensors (strap on, pedal stroke)." : "Buscando… despierta los sensores (banda puesta, una pedalada).") : (en ? "Tap “Search sensors”." : "Pulsa «Buscar sensores».")}
                </p>
              ) : report.discovered.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-[#F7F8FA]">
                  <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} className="h-4 w-4 accent-[#0F3D7A]" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-[#111827]">{s.name}</div>
                    <div className="mt-0.5"><Kinds kinds={s.kinds} en={en} /></div>
                  </div>
                  <Signal rssi={s.rssi} />
                </label>
              ))}
            </div>
          </section>
          {waiting && <p className="text-xs text-[#5B6474]">{en ? `Waiting for the ${dev} to confirm…` : `Esperando a que el ${dev} confirme…`}</p>}
        </div>

        {/* Acciones */}
        <div className="flex flex-wrap gap-2 border-t border-[#EEF1F5] bg-[#F7F8FA] px-5 py-3">
          <button type="button" disabled={!!busy} onClick={() => send(scanning ? 'stopScan' : 'scan')}
            className="flex h-10 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3 text-sm font-semibold text-[#111827]">
            {scanning ? <RefreshCw className="h-4 w-4" /> : <Search className="h-4 w-4" />}{scanning ? (en ? "Stop search" : "Parar búsqueda") : (en ? "Search sensors" : "Buscar sensores")}
          </button>
          <button type="button" disabled={!!busy || !report?.discovered?.length} onClick={() => send('pairBest')}
            className="flex h-10 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3 text-sm font-semibold text-[#0F3D7A] disabled:opacity-50" title={en ? 'Strongest signal of each type' : 'El de mejor señal de cada tipo'}>
            {en ? "Pair best" : "Vincular los mejores"}
          </button>
          <button type="button" disabled={!!busy || !selected.length} onClick={() => send('pair', selected)}
            className="ml-auto flex h-10 items-center gap-2 rounded-xl bg-[#0F3D7A] px-4 text-sm font-semibold text-white disabled:opacity-50">
            <Link2 className="h-4 w-4" />{en ? `Pair ${selected.length || ''}` : `Vincular ${selected.length || ''}`}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
