import React, { useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Wind, X } from "lucide-react";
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
const COLLAPSED_KEY = "track4race:wind-summary-collapsed";

export default function WindSummary({ wind, onClose }) {
  const { ahead, totals, source, status } = wind;
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; } });
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1"); } catch { /* sin almacenamiento */ } return !c; });
  if (!ahead) {
    return (
      <div className="flex items-center gap-2 rounded-2xl bg-slate-900/85 px-3 py-2 text-xs text-white shadow-xl backdrop-blur">
        {status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wind className="h-4 w-4" />}
        <span className="flex-1">{status === "loading" ? "Cargando viento de la ruta…" : status === "offline" ? "Sin conexión: no hay datos de viento." : "Viento no disponible."}</span>
        {onClose && <button type="button" onClick={onClose} className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10" aria-label="Cerrar aviso de viento"><X className="h-3.5 w-3.5" /></button>}
      </div>
    );
  }
  const now = ahead.now;
  // Flecha relativa a tu marcha: arriba = hacia donde vas.
  const arrowRotation = now.rel + 180;
  const color = WIND_KIND_COLORS[now.kind];
  const toggleButton = (
    <button
      type="button"
      onClick={toggle}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 active:scale-95"
      aria-label={collapsed ? "Ver más" : "Ver menos"}
    >
      {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
    </button>
  );
  const closeButton = onClose ? (
    <button
      type="button"
      onClick={onClose}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 active:scale-95"
      aria-label="Cerrar aviso de viento"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  ) : null;
  // Versión mínima: una línea con la flecha, cómo te da y la velocidad.
  if (collapsed) {
    return (
      <div className="flex items-center gap-2 rounded-full bg-slate-900/85 py-1 pl-1 pr-1.5 text-white shadow-xl backdrop-blur">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10">
          <svg width="18" height="18" viewBox="0 0 24 24" style={{ transform: `rotate(${arrowRotation}deg)` }}>
            <path d="M12 2 L19 20 L12 15.5 L5 20 Z" fill={color} />
          </svg>
        </div>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold" style={{ color }}>{KIND_TEXT[now.kind]}</span>
        <span className="text-[11px] text-white/85">{Math.round(ahead.speed)} km/h</span>
        {toggleButton}
        {closeButton}
      </div>
    );
  }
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
        {toggleButton}
        {closeButton}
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
