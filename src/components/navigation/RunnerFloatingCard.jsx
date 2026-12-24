import React, { useEffect, useState } from "react";
import { Battery, Gauge, Heart, RotateCw, X, Zap } from "lucide-react";
import LivePowerPanel from "@/components/tracking/LivePowerPanel";
import { coverageLabel, coverageStatus } from "@/lib/coverage";
import DraggablePanel from "./DraggablePanel";

const num = (value, digits = 0) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value).toFixed(digits));

function ageSeconds(runner, now) {
  const fix = Number(runner?.fix_time_ms) || Date.parse(runner?.last_update || "");
  return Number.isFinite(fix) && fix > 0 ? Math.max(0, Math.round((now - fix) / 1000)) : null;
}

function Metric({ icon: Icon, value, unit, color }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-center px-1">
      <Icon className="h-3.5 w-3.5" style={{ color }} aria-hidden="true" />
      <p className="mt-0.5 text-xl font-bold leading-none text-white tabular-nums">{value ?? "—"}</p>
      <p className="mt-0.5 text-[9px] font-medium uppercase tracking-wider text-slate-400">{unit}</p>
    </div>
  );
}

// Ficha flotante y compacta de un corredor sobre el mapa, en vivo: potencia,
// pulso, cadencia y velocidad en grande; progreso en la ruta debajo.
// Se mueve arrastrando cualquier parte, cambia de tamaño con la esquina y se
// cierra con la X (vuelve a la lista).
export default function RunnerFloatingCard({ runner, index = 0, onClose, language = "es" }) {
  const en = language === "en";
  const [now, setNow] = useState(() => Date.now());
  const [showPower, setShowPower] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!runner) return null;

  const color = runner.color || "#3b82f6";
  const age = ageSeconds(runner, now);
  const live = age !== null && age < 20;
  const ageText = age === null ? (en ? "no signal" : "sin señal") : live ? (en ? "live" : "en directo") : age < 60 ? `${age} s` : `${Math.round(age / 60)} min`;
  const covered = Number(runner.distanceOnTrack);
  const remaining = Number(runner.distanceToFinish);
  const total = Number.isFinite(covered) && Number.isFinite(remaining) ? covered + remaining : null;
  const progress = total ? Math.min(100, Math.max(0, (covered / total) * 100)) : null;
  const battery = num(runner.battery_level);
  const coverage = coverageStatus(runner, now);

  return (
    <DraggablePanel
      storageKey={`track4race:runner-card-v2:${runner.id}`}
      language={language}
      panelClassName="z-[1004]"
      defaultLayout={{ x: 12 + index * 22, y: 110 + index * 122, width: 300, scale: 1 }}
    >
      <div className="relative overflow-hidden rounded-2xl bg-slate-900/90 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-md">
        <span className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: color }} aria-hidden="true" />
        {/* Cabecera: nombre, equipo, estado y batería */}
        <div className="flex items-center gap-2 pl-4 pr-1.5 pt-1.5">
          <span className={`h-2 w-2 flex-shrink-0 rounded-full ${live ? "bg-emerald-400 animate-pulse" : age === null ? "bg-slate-500" : "bg-amber-400"}`} aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-sm font-semibold leading-tight">
            {runner.user_name || runner.device_name}
            <span className="ml-1.5 text-[11px] font-normal text-slate-400">{runner.team_name}</span>
          </p>
          <span className={`text-[10px] ${live ? "text-emerald-300" : "text-slate-400"}`}>{ageText}</span>
          {battery !== null && (
            <span className="flex items-center gap-0.5 text-[10px] text-slate-300"><Battery className="h-3 w-3" aria-hidden="true" />{battery}%</span>
          )}
          <button type="button" data-no-drag onClick={onClose} aria-label={en ? "Close" : "Cerrar"} className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        {/* Datos principales */}
        <div className="flex items-stretch divide-x divide-white/10 py-1.5 pl-2.5">
          <Metric icon={Zap} value={num(runner.power_watts)} unit="W" color="#facc15" />
          <Metric icon={Heart} value={num(runner.heart_rate_bpm)} unit="bpm" color="#f87171" />
          <Metric icon={RotateCw} value={num(runner.cadence_rpm)} unit="rpm" color="#60a5fa" />
          <Metric icon={Gauge} value={num(runner.speed, 1)} unit="km/h" color="#34d399" />
        </div>
        {/* Progreso en la ruta */}
        <div className="pb-2 pl-4 pr-7">
          <div className="h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full" style={{ width: `${progress ?? 0}%`, backgroundColor: color }} />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-slate-400 tabular-nums">
            <span>{Number.isFinite(covered) ? `${(covered / 1000).toFixed(1)} km` : "—"}</span>
            <span>{num(runner.elevationOnTrack ?? runner.elevation) !== null ? `${num(runner.elevationOnTrack ?? runner.elevation)} m` : ""}</span>
            <span>{Number.isFinite(remaining) ? `${en ? "to go" : "faltan"} ${(remaining / 1000).toFixed(1)} km` : ""}</span>
          </div>
          {/* Sin cobertura / recuperando y gráfica de vatios de la actividad */}
          {(coverage || runner.runner_id) && (
            <div className="mt-1.5 flex items-center gap-2 text-[10px]">
              {coverage && <span className={coverage.kind === "lost" ? "text-amber-300" : "text-sky-300"}>{coverageLabel(coverage, en)}</span>}
              {runner.runner_id && (
                <button type="button" data-no-drag onClick={() => setShowPower((v) => !v)} className="ml-auto rounded-full bg-white/10 px-2 py-0.5 font-semibold text-slate-100 hover:bg-white/20">
                  {showPower ? (en ? "Hide watts" : "Ocultar vatios") : (en ? "Watts chart" : "Gráfica de vatios")}
                </button>
              )}
            </div>
          )}
          {showPower && <div className="mt-1.5" data-no-drag><LivePowerPanel runner={runner} en={en} inline /></div>}
        </div>
      </div>
    </DraggablePanel>
  );
}
