import React from "react";
import { CloudRain, Loader2, Pause, Play } from "lucide-react";
import { RAIN_SCALE, intensityLabel } from "@/lib/rainForecast.mjs";

const STEP_LABELS = ["Ahora", "+30", "+1h", "+1h30", "+2h"];

function clock(ms) {
  return new Date(ms).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

function formatKm(km) {
  return km < 10 ? km.toFixed(1).replace(".", ",") : String(Math.round(km));
}

// Resumen de la franja: en qué kilómetros de la ruta llueve y con qué fuerza.
function stepSummary(wet, step) {
  const segments = wet.filter((w) => w.step === step);
  if (!segments.length) return null;
  const max = Math.max(...segments.map((w) => w.maxMmh));
  const ranges = segments.slice(0, 3).map((w) => (w.toKm - w.fromKm < 0.3 ? `km ${formatKm(w.fromKm)}` : `km ${formatKm(w.fromKm)}–${formatKm(w.toKm)}`));
  return { text: ranges.join(", ") + (segments.length > 3 ? "…" : ""), label: intensityLabel(max) };
}

export default function RainTimeline({ rain, step, playing, onStep, onTogglePlay, className = "" }) {
  const { status, forecast, wet } = rain;
  const steps = forecast?.steps || STEP_LABELS.length;
  const summary = forecast ? stepSummary(wet, step) : null;
  const firstWet = forecast ? wet.reduce((min, w) => Math.min(min, w.step), Infinity) : Infinity;

  let message;
  if (!forecast) {
    if (status === "offline") message = "Sin conexión: la previsión de lluvia necesita internet.";
    else if (status === "error") message = "No se pudo cargar la previsión de lluvia.";
    else message = "Cargando previsión de lluvia…";
  }

  const legend = `linear-gradient(90deg, ${RAIN_SCALE.map((s) => `rgba(${s.color.join(",")},${s.alpha})`).join(", ")})`;

  return (
    <div
      className={`absolute left-1/2 z-[1001] -translate-x-1/2 rounded-2xl bg-slate-900/85 px-3 py-2 text-white shadow-xl backdrop-blur ${className}`}
      style={{ width: "min(380px, calc(100% - 120px))", minWidth: 250 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {message ? (
        <div className="flex items-center gap-2 text-xs">
          {status === "loading" || status === "idle" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudRain className="h-4 w-4" />}
          <span>{message}</span>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500 text-white active:scale-95"
              aria-label={playing ? "Pausar" : "Reproducir"}
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
            </button>
            <div className="flex flex-1 gap-1">
              {Array.from({ length: steps }, (_, i) => {
                const hasRain = wet.some((w) => w.step === i);
                const active = i === step;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onStep(i)}
                    className={`relative flex flex-1 flex-col items-center rounded-lg py-1 text-[10px] leading-tight transition-colors ${active ? "bg-white text-slate-900" : "bg-white/10 text-white/80"}`}
                  >
                    <span className="font-semibold">{STEP_LABELS[i] || `+${i * 30}`}</span>
                    <span className={active ? "text-slate-500" : "text-white/50"}>{clock(forecast.startMs + i * forecast.stepMinutes * 60000)}</span>
                    {hasRain && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-sky-400" />}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-1.5 text-[11px] leading-snug">
            {summary ? (
              <span><CloudRain className="mr-1 inline h-3.5 w-3.5 text-sky-300" />Lluvia {summary.label} en la ruta: {summary.text}</span>
            ) : (
              <span className="text-white/75">
                Sin lluvia sobre la ruta en esta franja
                {Number.isFinite(firstWet) && firstWet !== step ? ` · llega a la ruta en ${STEP_LABELS[firstWet] === "Ahora" ? "este momento" : STEP_LABELS[firstWet]}` : ""}
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[9px] text-white/60">
            <span>débil</span>
            <span className="h-1.5 flex-1 rounded-full" style={{ background: legend }} />
            <span>fuerte</span>
            <span className="ml-1">Previsión: Open-Meteo{status === "stale" ? " (sin actualizar)" : ""}</span>
          </div>
        </>
      )}
    </div>
  );
}
