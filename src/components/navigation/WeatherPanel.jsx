import React from "react";
import { Wind, CloudRain } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";

const START_ICON = "https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/547c0e081_salida.png";
const FINISH_ICON = "https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/606446fa4_llegada.png";

const getWindColor = (speedKmh) => {
  if (speedKmh >= 40) return '#dc2626';
  if (speedKmh >= 25) return '#d97706';
  return '#0F3D7A';
};

const getCardinalDirection = (direction) => {
  const directions = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const index = Math.round(direction / 45) % 8;
  return directions[index];
};

function Cell({ label, icon, children, className = "" }) {
  return (
    <div className={`t4r-stat bg-white px-2.5 py-1.5 min-w-0 ${className}`}>
      <div className="t4r-stat-label flex items-center gap-1.5 text-[10px] sm:text-[11px] font-semibold uppercase tracking-wide text-[#5B6474]">
        {icon}{label}
      </div>
      {children}
    </div>
  );
}

const placeholder = (text, error = false) => (
  <div className={`t4r-stat-wait flex h-9 items-center text-xs ${error ? 'text-red-600' : 'text-[#5B6474]'}`}>{text}</div>
);

/**
 * Bloque de datos de la barra lateral (tema Track4Race): recorridos, faltan,
 * viento y lluvia en un único bloque con separadores finos. Mantiene los
 * iconos originales de salida y meta.
 */
export default function SidebarStats({ currentKm, remainingKm, totalKm, isFetchingWeather, windData, weatherError, rainForecast }) {
  const { language } = useLanguage(); const en = language === 'en';
  const progress = totalKm > 0 ? Math.min(100, Math.max(0, (currentKm / totalKm) * 100)) : 0;
  return (
    <div className="t4r-stats m-1.5 mb-1 overflow-hidden rounded-[14px] border border-[#E3E7ED] bg-[#E3E7ED]">
      <div className="grid grid-cols-2 gap-px">
        <Cell label={en ? 'Traveled' : 'Recorridos'} icon={<span className="h-2 w-2 rounded-sm bg-green-600" />}>
          <div className="flex items-center justify-between gap-1">
            <div className="min-w-0 whitespace-nowrap"><span className="t4r-stat-value font-bold tabular-nums text-[#111827]">{currentKm.toFixed(1)}</span><span className="ml-1 text-xs text-[#5B6474]">km</span></div>
            <img src={START_ICON} alt={en ? 'Start' : 'Salida'} className="t4r-stat-icon h-8 w-8 shrink-0 object-contain" />
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-[#EEF1F5]"><div className="h-1.5 rounded-full bg-[#0F3D7A]" style={{ width: `${progress}%` }} /></div>
        </Cell>
        <Cell label={en ? 'Remaining' : 'Faltan'} icon={<span className="h-2 w-2 rounded-sm bg-[#111827]" />}>
          <div className="flex items-center justify-between gap-1">
            <div className="min-w-0 whitespace-nowrap"><span className="t4r-stat-value font-bold tabular-nums text-[#111827]">{Math.max(0, remainingKm).toFixed(1)}</span><span className="ml-1 text-xs text-[#5B6474]">km</span></div>
            <img src={FINISH_ICON} alt={en ? 'Finish' : 'Meta'} className="t4r-stat-icon h-8 w-8 shrink-0 object-contain" />
          </div>
          <div className="mt-0.5 text-[10px] tabular-nums text-[#5B6474]">{Math.round(progress)} % {en ? 'done' : 'completado'}</div>
        </Cell>

        <Cell label={en ? 'Wind' : 'Viento'} icon={<Wind className="h-3 w-3" />}>
          {isFetchingWeather && !windData ? placeholder(en ? 'Loading...' : 'Cargando...')
            : weatherError ? placeholder(weatherError, true)
            : windData ? (
              <div className="flex items-center gap-2">
                <div className="t4r-stat-badge flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E3ECF8]">
                  {/* De dónde viene el viento → la flecha apunta hacia dónde sopla. */}
                  <svg viewBox="0 0 24 24" className="h-5 w-5" style={{ transform: `rotate(${(Number(windData.direction) + 180) % 360}deg)`, transition: 'transform .5s ease-out' }} aria-hidden="true">
                    <path d="M12 2 L19 20 L12 15.5 L5 20 Z" fill={getWindColor(windData.speedKmh)} />
                  </svg>
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="whitespace-nowrap"><span className="t4r-stat-value-sm font-bold tabular-nums" style={{ color: getWindColor(windData.speedKmh) }}>{windData.speedKmh.toFixed(0)}</span><span className="ml-1 text-[11px] text-[#5B6474]">km/h</span></div>
                  <div className="text-[11px] font-semibold text-[#111827]">{getCardinalDirection(windData.direction)} · {Math.round(windData.direction)}°</div>
                </div>
              </div>
            ) : placeholder(en ? 'Waiting for GPS...' : 'Esperando GPS...')}
        </Cell>
        <Cell label={en ? 'Rain (3h)' : 'Lluvia (3h)'} icon={<CloudRain className="h-3 w-3" />}>
          {isFetchingWeather && !rainForecast ? placeholder(en ? 'Calculating...' : 'Calculando...')
            : weatherError ? placeholder(weatherError, true)
            : rainForecast ? (
              <div className="flex items-center gap-2">
                <div className="t4r-stat-badge flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E3ECF8]">
                  <CloudRain className="h-5 w-5 text-[#0F3D7A]" />
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="whitespace-nowrap"><span className="t4r-stat-value-sm font-bold tabular-nums text-[#111827]">{rainForecast.probability.toFixed(0)}</span><span className="ml-0.5 text-[11px] text-[#5B6474]">%</span></div>
                  <div className="truncate text-[11px] font-semibold capitalize text-[#0F3D7A]">{rainForecast.probability > 0 ? rainForecast.intensity : (en ? 'no rain' : 'sin lluvia')}</div>
                </div>
              </div>
            ) : placeholder(en ? 'Waiting...' : 'Esperando...')}
        </Cell>
      </div>
      <div className="bg-white px-2 pb-1 text-right text-[9px] leading-none text-slate-400">
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="hover:text-slate-600">
          {en ? 'Weather data: Open-Meteo.com' : 'Datos meteorológicos: Open-Meteo.com'}
        </a>
      </div>
    </div>
  );
}
