import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import DraggablePanel from "./DraggablePanel";

const fmt = (value, digits = 0) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? "—" : Number(value).toFixed(digits));

function ageSeconds(runner, now) {
  const fix = Number(runner?.fix_time_ms) || Date.parse(runner?.last_update || "");
  return Number.isFinite(fix) && fix > 0 ? Math.max(0, Math.round((now - fix) / 1000)) : null;
}

// Ficha flotante de un corredor sobre el mapa: datos en vivo del dispositivo
// (velocidad, potencia, pulso, cadencia, distancia…). Se mueve con el asa,
// cambia de tamaño con la esquina y se cierra con la X (vuelve a la lista).
export default function RunnerFloatingCard({ runner, index = 0, onClose, language = "es" }) {
  const en = language === "en";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!runner) return null;
  const age = ageSeconds(runner, now);
  const ageText = age === null ? (en ? "No signal" : "Sin señal") : age < 60 ? `${age} s` : `${Math.round(age / 60)} min`;
  const ageClass = age === null ? "text-slate-400" : age < 20 ? "text-green-600" : age < 60 ? "text-amber-600" : "text-slate-500";
  const metrics = [
    { label: en ? "Speed" : "Velocidad", value: fmt(runner.speed, 1), unit: "km/h" },
    { label: en ? "Power" : "Potencia", value: fmt(runner.power_watts), unit: "W" },
    { label: en ? "Heart rate" : "Pulso", value: fmt(runner.heart_rate_bpm), unit: "bpm" },
    { label: en ? "Cadence" : "Cadencia", value: fmt(runner.cadence_rpm), unit: "rpm" },
    { label: en ? "Covered" : "Recorrido", value: runner.distanceOnTrack != null ? fmt(runner.distanceOnTrack / 1000, 1) : "—", unit: "km" },
    { label: en ? "To finish" : "Falta", value: runner.distanceToFinish != null ? fmt(runner.distanceToFinish / 1000, 1) : "—", unit: "km" },
    { label: en ? "Altitude" : "Altitud", value: fmt(runner.elevationOnTrack ?? runner.elevation), unit: "m" },
    { label: en ? "Battery" : "Batería", value: fmt(runner.battery_level), unit: "%" },
  ];
  return (
    <DraggablePanel
      storageKey={`track4race:runner-card:${runner.id}`}
      language={language}
      panelClassName="z-[1004]"
      defaultLayout={{ x: 12 + index * 26, y: 110 + index * 26, width: 240, scale: 1 }}
    >
      <div className="pointer-events-auto rounded-2xl border border-slate-200 bg-white/95 shadow-2xl backdrop-blur-sm overflow-hidden">
        <div className="flex items-center gap-2 px-3 pt-4 pb-2" style={{ borderTop: `4px solid ${runner.color || "#3b82f6"}` }}>
          <span className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: runner.color || "#3b82f6" }} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-slate-800">{runner.user_name || runner.device_name}</p>
            <p className="truncate text-[11px] text-slate-500">{runner.team_name}{runner.device_name && runner.user_name ? ` · ${runner.device_name}` : ""}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={en ? "Close" : "Cerrar"} className="rounded-full p-1 text-slate-500 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-px bg-slate-100">
          {metrics.map((m) => (
            <div key={m.label} className="bg-white px-3 py-1.5">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">{m.label}</p>
              <p className="text-lg font-bold leading-tight text-slate-800">{m.value}<span className="ml-1 text-xs font-medium text-slate-500">{m.value === "—" ? "" : m.unit}</span></p>
            </div>
          ))}
        </div>
        <p className={`px-3 py-1.5 text-[11px] ${ageClass}`}>{en ? "Last data" : "Último dato"}: {ageText}{runner.is_online === false ? (en ? " · offline" : " · desconectado") : ""}</p>
      </div>
    </DraggablePanel>
  );
}
