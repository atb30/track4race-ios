import React, { useEffect, useMemo, useState } from "react";
import { Area, ComposedChart, Line, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, X } from "lucide-react";
import { runnerActivities } from "@/functions/runnerActivities";
import { coverageStatus, hhmm } from "@/lib/coverage";
import CoverageBadge from "./CoverageBadge";

// Gráfica de vatios (y pulso) de la carrera o entrenamiento en curso de una
// corredora. Los tramos sin cobertura salen sombreados y se rellenan solos
// cuando Location4Race manda lo que guardó.
export default function LivePowerPanel({ runner, en, onClose, inline = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const runnerId = runner?.runner_id;
  const queued = Number(runner?.queued_reports) || 0;

  useEffect(() => {
    if (!runnerId) return undefined;
    let cancelled = false;
    const load = () => runnerActivities({ action: 'live', runner_id: runnerId })
      .then((result) => { if (!cancelled) { setData(result); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e?.message || 'Error'); });
    load();
    const id = setInterval(load, 15000);
    return () => { cancelled = true; clearInterval(id); };
  }, [runnerId, queued > 1]);

  const activity = data?.activity;
  const series = useMemo(() => (data?.series || []).map((p) => ({ ...p, power: p.power ?? null, heart_rate: p.heart_rate ?? null })), [data]);
  const status = coverageStatus(runner);
  const gaps = [...(data?.gaps || [])];
  // Hueco del final mientras sigue sin cobertura.
  if (status?.kind === 'lost' && series.length) gaps.push({ from: series[series.length - 1].t, to: Date.now(), open: true });
  const domain = series.length ? [series[0].t, Math.max(series[series.length - 1].t, gaps.length ? gaps[gaps.length - 1].to : 0)] : ['auto', 'auto'];
  const best = (s) => data?.bests?.find((b) => b.seconds === s)?.watts;
  const name = runner?.user_name || runner?.device_name || (en ? 'Rider' : 'Corredora');

  return (
    <div className={inline ? 'rounded-xl bg-white p-2 text-left' : 'absolute inset-x-3 bottom-3 z-[6] rounded-2xl border border-[#E3E7ED] bg-white/95 p-3 shadow-lg backdrop-blur md:left-auto md:w-[520px]'}>
      {!inline && <div className="mb-1 flex items-center gap-2">
        <Activity className="h-4 w-4 text-[#0F3D7A]" />
        <span className="truncate text-sm font-bold text-[#111827]">{name}</span>
        <CoverageBadge runner={runner} en={en} />
        <button type="button" onClick={onClose} className="ml-auto rounded-lg p-1 text-[#5B6474] hover:bg-[#F3F5F8]" aria-label={en ? 'Close' : 'Cerrar'}><X className="h-4 w-4" /></button>
      </div>}
      {!runnerId && <p className="py-6 text-center text-xs text-[#5B6474]">{en ? 'This device has no rider assigned.' : 'Este dispositivo no tiene corredora asignada.'}</p>}
      {runnerId && !activity && <p className="py-6 text-center text-xs text-[#5B6474]">{error || (data ? (en ? 'No activity recorded today.' : 'Hoy no hay ninguna actividad grabada.') : (en ? 'Loading…' : 'Cargando…'))}</p>}
      {activity && (
        <>
          <div className="mb-1 grid grid-cols-4 gap-2 text-center">
            {[
              [en ? 'Avg' : 'Media', activity.avg_power_w, 'W'],
              ['NP', activity.normalized_power_w, 'W'],
              [en ? 'Best 5′' : 'Mejor 5′', best(300), 'W'],
              [en ? 'Best 20′' : 'Mejor 20′', best(1200), 'W'],
            ].map(([label, value, unit]) => (
              <div key={label} className="rounded-xl bg-[#F7F8FA] px-1 py-1.5">
                <div className="text-[10px] font-semibold uppercase text-[#5B6474]">{label}</div>
                <div className="text-base font-bold tabular-nums text-[#111827]">{value ?? '—'}<span className="ml-0.5 text-[10px] font-semibold text-[#5B6474]">{value ? unit : ''}</span></div>
              </div>
            ))}
          </div>
          <div className={inline ? "h-28" : "h-40"}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <XAxis dataKey="t" type="number" domain={domain} scale="time" tickFormatter={hhmm} tick={{ fontSize: 10 }} minTickGap={40} />
                <YAxis yAxisId="w" tick={{ fontSize: 10 }} width={40} />
                <YAxis yAxisId="hr" orientation="right" hide domain={[60, 'dataMax + 10']} />
                {gaps.map((g) => (
                  <ReferenceArea key={`${g.from}-${g.to}`} yAxisId="w" x1={g.from} x2={g.to} fill={g.open ? '#F59E0B' : '#9AA3AF'} fillOpacity={0.18}
                    label={{ value: g.open ? (en ? 'no signal' : 'sin cobertura') : `${en ? 'no data' : 'sin datos'} · ${Math.round((g.to - g.from) / 60000)} min`, fontSize: 9, fill: '#5B6474', position: 'insideTop' }} />
                ))}
                <Area yAxisId="w" type="monotone" dataKey="power" stroke="#0F3D7A" fill="#0F3D7A" fillOpacity={0.15} strokeWidth={1.5} connectNulls={false} isAnimationActive={false} dot={false} />
                <Line yAxisId="hr" type="monotone" dataKey="heart_rate" stroke="#DC2626" strokeWidth={1} dot={false} isAnimationActive={false} connectNulls={false} />
                <Tooltip labelFormatter={hhmm} formatter={(value, key) => [value, key === 'power' ? 'W' : 'ppm']} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-[10px] text-[#5B6474]">
            {en ? 'Since' : 'Desde'} {hhmm(Date.parse(activity.start))} · {activity.distance_km ?? 0} km · {en ? 'blue: watts, red: heart rate. Grey areas fill in when the phone sends what it saved.' : 'azul: vatios, rojo: pulso. Lo gris se rellena cuando el móvil manda lo que guardó.'}
          </p>
        </>
      )}
    </div>
  );
}
