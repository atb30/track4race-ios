import React, { useEffect, useMemo, useState } from "react";
import { Heart, Zap, Gauge } from "lucide-react";
import { sensorControl } from "@/functions/sensorControl";

// Sensores Bluetooth vinculados en el iPhone Location4Race de cada corredor,
// según el último informe que mandó la app.
const KINDS = [
  { key: "power", es: "Potencia", en: "Power", icon: Zap, on: "bg-[#E3ECF8] text-[#0F3D7A] border-[#C7D7EE]" },
  { key: "cadence", es: "Cadencia", en: "Cadence", icon: Gauge, on: "bg-[#E7F6EC] text-[#15803D] border-[#CDEBD7]" },
  { key: "heart", es: "Pulso", en: "Heart rate", icon: Heart, on: "bg-[#FDECEC] text-[#B42318] border-[#F6D2D0]" },
];

// Dispositivos con control remoto de sensores: iPhone con Location4Race (L4R-…)
// o tracker LilyGO (IMEI de 15 cifras).
export const isL4RDevice = (id) => /^(L4R-[0-9A-F]{32}|\d{15})$/i.test(String(id || "").trim());
export const isTrackerDevice = (id) => /^\d{15}$/.test(String(id || ""));

// Estado de sensores de varios dispositivos; se refresca cada 30 s y cuando cambia `refreshKey`.
export function usePairedSensors(deviceIds, refreshKey) {
  const ids = useMemo(
    () => [...new Set((deviceIds || []).filter(isL4RDevice).map((id) => String(id).trim().toUpperCase()))].sort(),
    [deviceIds]
  );
  const idsKey = ids.join(",");
  const [states, setStates] = useState({});

  useEffect(() => {
    if (!ids.length) return undefined;
    let cancelled = false;
    const load = async () => {
      const results = await Promise.all(ids.map((deviceId) => sensorControl({ deviceId }).catch(() => null)));
      if (cancelled) return;
      setStates((prev) => {
        const next = { ...prev };
        results.forEach((state, i) => { if (state) next[ids[i]] = state; });
        return next;
      });
    };
    load();
    const timer = setInterval(load, 30000);
    return () => { cancelled = true; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, refreshKey]);

  return states;
}

export default function PairedSensors({ deviceId, states, en, onOpen }) {
  if (!isL4RDevice(deviceId)) return <span className="text-xs text-slate-400">—</span>;
  const state = states[String(deviceId).trim().toUpperCase()];
  if (!state) return <span className="text-xs text-slate-400">…</span>;
  const paired = state.report?.paired || [];
  if (!state.report) {
    return <span className="text-xs text-[#5B6474]">{isTrackerDevice(deviceId) ? (en ? "Tracker not connected yet" : "Tracker sin conectar aún") : (en ? "App not connected yet" : "App sin conectar aún")}</span>;
  }

  const chips = KINDS.map((k) => {
    const sensors = paired.filter((s) => s.kinds?.includes(k.key));
    const connected = sensors.some((s) => s.connected);
    const label = en ? k.en : k.es;
    const title = sensors.length
      ? `${label}: ${sensors.map((s) => s.name).join(", ")} · ${connected ? (en ? "connected" : "conectado") : (en ? "paired, not connected" : "vinculado, sin conexión")}`
      : `${label}: ${en ? "not paired" : "sin vincular"}`;
    const Icon = k.icon;
    return (
      <span key={k.key} title={title} aria-label={title}
        className={`relative inline-flex h-7 w-7 items-center justify-center rounded-full border ${sensors.length ? k.on : "border-dashed border-[#D9DEE6] bg-white text-[#C2C8D2]"}`}>
        <Icon className="h-3.5 w-3.5" />
        {sensors.length > 0 && (
          <span className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white ${connected ? "bg-[#16A34A]" : "bg-[#F59E0B]"}`} />
        )}
      </span>
    );
  });

  // Sensores sin tipo conocido (p. ej. vinculados antes de que la app lo detectara).
  const unknown = paired.filter((s) => !s.kinds?.length).length;

  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen?.(); }}
      className="inline-flex items-center gap-1 rounded-full p-0.5 hover:bg-[#F3F5F8]"
      title={en ? "Bluetooth sensors" : "Sensores Bluetooth"}>
      {chips}
      {unknown > 0 && <span className="ml-0.5 text-[11px] font-semibold text-[#5B6474]">+{unknown}</span>}
    </button>
  );
}
