import React from "react";
import { Loader2, Wind } from "lucide-react";
import { WIND_KIND_COLORS } from "@/lib/windAlongRoute.mjs";

const KIND_TEXT = { head: "en contra", cross: "lateral", tail: "a favor", calm: "en calma" };

function SplitBar({ totals }) {
  const sum = ["head", "cross", "tail", "calm"].reduce((acc, k) => acc + (totals?.[k] || 0), 0);
  if (!sum) return null;
  return (
    <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
      {["head", "cross", "tail", "calm"].map((k) => (totals[k] > 0 ? (
        <span key={k} style={{ width: `${(totals[k] / sum) * 100}%`, background: WIND_KIND_COLORS[k] }} />
      ) : null))}
    </div>
  );
}

function percentages(totals) {
  const sum = ["head", "cross", "tail", "calm"].reduce((acc, k) => acc + (totals?.[k] || 0), 0);
  if (!sum) return "";
  return ["head", "cross", "tail"]
    .filter((k) => totals[k] / sum >= 0.05)
    .map((k) => `${Math.round((totals[k] / sum) * 100)}% ${KIND_TEXT[k]}`)
    .join(" · ");
}

// Cómo te va a dar el viento en el sentido de la marcha: ahora, en los
// próximos 5 km y en toda la ruta.
export default function WindSummary({ wind }) {
  const { ahead, totals, source, status } = wind;
  if (!ahead) {
    return (
      <div className="flex items-center gap-2 rounded-2xl bg-slate-900/85 px-3 py-2 text-xs text-white shadow-xl backdrop-blur">
        {status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wind className="h-4 w-4" />}
        <span>{status === "loading" ? "Cargando viento de la ruta…" : status === "offline" ? "Sin conexión: no hay datos de viento." : "Viento no disponible."}</span>
      </div>
    );
  }
  const now = ahead.now;
  // Flecha relativa a tu marcha: arriba = hacia donde vas.
  const arrowRotation = now.rel + 180;
  const color = WIND_KIND_COLORS[now.kind];
  return (
    <div className="rounded-2xl bg-slate-900/85 px-3 py-2 text-white shadow-xl backdrop-blur">
      <div className="flex items-center gap-2.5">
        <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/5" title="Arriba = sentido de la marcha">
          <span className="absolute top-0.5 h-1 w-1 rounded-full bg-white/70" />
          <svg width="26" height="26" viewBox="0 0 24 24" style={{ transform: `rotate(${arrowRotation}deg)` }}>
            <path d="M12 2 L19 20 L12 15.5 L5 20 Z" fill={color} stroke="rgba(0,0,0,.4)" strokeWidth="0.8" />
          </svg>
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[12px] font-semibold" style={{ color }}>Te da {now.labelEs}</div>
          <div className="text-[11px] text-white/80">
            {Math.round(ahead.speed)} km/h{ahead.gust ? ` · rachas ${Math.round(ahead.gust)} km/h` : ""}
            {Math.abs(ahead.headKmh) >= 3 ? ` · ${ahead.headKmh > 0 ? "frena" : "empuja"} ~${Math.round(Math.abs(ahead.headKmh))} km/h` : ""}
          </div>
        </div>
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-[10px] text-white/70">
        <span className="w-[62px] shrink-0">Próx. 5 km</span>
        <SplitBar totals={ahead.totals} />
        <span className="w-[92px] shrink-0 truncate text-right">mayormente {KIND_TEXT[ahead.dominant]}</span>
      </div>
      {totals && (
        <div className="mt-1 flex items-center gap-2 text-[10px] text-white/70">
          <span className="w-[62px] shrink-0">Toda la ruta</span>
          <SplitBar totals={totals} />
          <span className="w-[92px] shrink-0" />
        </div>
      )}
      {totals && <div className="mt-0.5 text-right text-[10px] text-white/70">{percentages(totals)}</div>}
      <div className="mt-1 text-[9px] text-white/50">
        {source === "route" ? "Open-Meteo, a la hora estimada de paso por cada tramo" : "Parte general (sin detalle por tramo)"}
      </div>
    </div>
  );
}
