// Histórico de una corredora: actividades (Location4Race), detalle de cada
// una y análisis de mejores potencias a las duraciones que se elijan.
// Datos: función runnerActivities (server/activities.mjs).
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { MapContainer, Polyline, TileLayer, CircleMarker, useMap } from "react-leaflet";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowLeft, ChevronRight, Loader2, Plus, TrendingUp, X } from "lucide-react";
import { runnerActivities } from "@/functions/runnerActivities";
import { useLanguage } from "@/lib/LanguageContext";

const NAVY = "#0F3D7A";
const DURATIONS_KEY = "t4r:power-durations";
const DEFAULT_DURATIONS = [5, 60, 300, 1200, 3600];
const DEFAULT_ON = [60, 300, 1200];

const num = (value, digits = 0) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? "—"
  : Number(value).toLocaleString("es-ES", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const hms = (seconds) => {
  if (!Number.isFinite(seconds)) return "—";
  const s = Math.round(seconds); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
};
export const durationLabel = (s) => (s < 60 ? `${s} s` : s % 3600 === 0 && s >= 3600 ? `${s / 3600} h`
  : s % 60 === 0 ? `${s / 60} min` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} min`);

function periodRange(period) {
  const now = new Date();
  if (period === "30d") return { from: new Date(now - 30 * 86400000).toISOString() };
  if (period === "season") return { from: new Date(now.getFullYear(), 0, 1).toISOString() };
  return {};
}

function loadDurations() {
  try {
    const saved = JSON.parse(localStorage.getItem(DURATIONS_KEY) || "null");
    if (saved && Array.isArray(saved.list) && Array.isArray(saved.on)) return saved;
  } catch { /* sin almacenamiento */ }
  return { list: DEFAULT_DURATIONS, on: DEFAULT_ON };
}

function Segmented({ options, value, onChange }) {
  return (
    <div className="flex rounded-xl bg-[#E4E9F1] p-[3px]" role="group">
      {options.map(([id, label]) => (
        <button key={id} type="button" onClick={() => onChange(id)} aria-pressed={value === id}
          className={`h-9 flex-1 rounded-[10px] px-2 text-[13px] font-bold ${value === id ? "bg-white text-[#0F3D7A] shadow-sm" : "text-[#4A5468]"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value, unit, strong }) {
  return (
    <div className={`rounded-2xl border px-3 py-2.5 ${strong ? "border-[#0F3D7A] bg-[#0F3D7A] text-white" : "border-[#E3E8F0] bg-white"}`}>
      <div className={`text-[11px] font-semibold ${strong ? "text-[#C9D6EC]" : "text-[#5B6474]"}`}>{label}</div>
      <div className="mt-0.5 text-lg font-extrabold tabular-nums">{value} {unit && <span className="text-[11px] font-semibold">{unit}</span>}</div>
    </div>
  );
}

function FitBounds({ track }) {
  const map = useMap();
  useEffect(() => { if (track.length > 1) map.fitBounds(track, { padding: [16, 16] }); }, [map, track]);
  return null;
}

function Header({ title, subtitle, onBack, backLabel }) {
  return (
    <div className="mb-4">
      <button type="button" onClick={onBack} className="-ml-2 mb-1 flex h-11 items-center gap-1 rounded-lg px-2 text-[15px] font-semibold text-[#0F3D7A] hover:bg-[#EEF2F8]">
        <ArrowLeft className="h-5 w-5" /> {backLabel}
      </button>
      <h1 className="text-2xl font-extrabold tracking-tight text-[#0F1B2D]">{title}</h1>
      {subtitle && <p className="text-sm text-[#5B6474]">{subtitle}</p>}
    </div>
  );
}

export default function RunnerActivities() {
  const { language } = useLanguage();
  const L = (es, en) => (language === "en" ? en : es);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const runnerId = params.get("runner");
  const activityId = params.get("activity");
  const view = params.get("view") || "list";
  // Pantalla de la que se vino (Mi equipo o Corredores), para volver a ella sin depender del historial.
  const from = ["MyTeam", "RunnerManagement"].includes(params.get("from")) ? params.get("from") : null;
  const go = (next) => setParams(Object.fromEntries(Object.entries({ runner: runnerId, from, ...next }).filter(([, v]) => v)));

  const [period, setPeriod] = useState("30d");
  const [list, setList] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!runnerId) return;
    setError(null); setList(null);
    runnerActivities({ action: "list", runner_id: runnerId, ...periodRange(period) })
      .then(setList).catch((e) => setError(e.message));
  }, [runnerId, period]);

  useEffect(() => {
    if (!activityId) { setDetail(null); return; }
    setDetail(null);
    runnerActivities({ action: "get", id: activityId }).then(setDetail).catch((e) => setError(e.message));
  }, [activityId]);

  const runner = list?.runner;
  const backToRunners = () => navigate(createPageUrl(from || "MyTeam"));

  if (!runnerId) return <div className="p-6 text-sm text-[#5B6474]">{L("Elige una corredora en Corredores o Mi equipo.", "Pick a runner in Runners or My team.")}</div>;

  return (
    <div className="min-h-full bg-[#F3F5F9]">
      <div className="mx-auto max-w-3xl px-4 pb-10 pt-4">
        {error && <div className="mb-3 rounded-xl bg-[#FDECEC] px-3 py-2 text-sm text-[#B42318]">{error}</div>}
        {view === "power"
          ? <PowerView L={L} runner={runner} runnerId={runnerId} activityId={activityId} onBack={() => go(activityId ? { activity: activityId } : {})} />
          : activityId
            ? <ActivityView L={L} runner={runner} detail={detail} onBack={() => go({})} onPower={() => go({ activity: activityId, view: "power" })} />
            : <ListView L={L} runner={runner} list={list} period={period} setPeriod={setPeriod} onBack={backToRunners}
                onOpen={(id) => go({ activity: id })} onPower={() => go({ view: "power" })} />}
      </div>
    </div>
  );
}

function activityTitle(entry, L) {
  const d = new Date(entry.start);
  return {
    date: d.toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" }),
    time: d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }),
    title: entry.distance_km >= 1 ? `${num(entry.distance_km, 1)} km · ${hms(entry.moving_s)}` : L("Actividad corta", "Short activity"),
  };
}

function ListView({ L, runner, list, period, setPeriod, onBack, onOpen, onPower }) {
  const totals = list?.totals;
  const details = [runner?.weight_kg && `${num(runner.weight_kg, 1)} kg`, runner?.ftp_watts && `FTP ${runner.ftp_watts} W`].filter(Boolean).join(" · ");
  return (
    <>
      <Header title={runner?.name || "…"} subtitle={details || L("Sin FTP ni peso: añádelos en su ficha para IF, TSS y W/kg.", "No FTP or weight: add them for IF, TSS and W/kg.")}
        onBack={onBack} backLabel={L("Corredores", "Runners")} />
      <Segmented value={period} onChange={setPeriod} options={[["30d", L("Últimos 30 días", "Last 30 days")], ["season", L("Temporada", "Season")], ["all", L("Todo", "All")]]} />
      <div className="mt-3 grid grid-cols-4 gap-2">
        {[[num(totals?.distance_km, 0), "km"], [totals ? `${Math.round(totals.moving_s / 3600)} h` : "—", L("en movimiento", "moving")],
          [num(totals?.elevation_gain_m), L("m desnivel", "m climb")], [totals?.activities ?? "—", L("actividades", "activities")]].map(([v, l]) => (
          <div key={l} className="rounded-2xl border border-[#E3E8F0] bg-white px-2 py-2.5 text-center">
            <div className="text-lg font-extrabold tabular-nums">{v}</div><div className="text-[11px] text-[#5B6474]">{l}</div>
          </div>
        ))}
      </div>
      <button type="button" onClick={onPower} className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-[#0F3D7A] px-4 py-3 text-left text-white">
        <TrendingUp className="h-5 w-5" />
        <span className="flex-1"><span className="block text-[15px] font-bold">{L("Análisis de potencia", "Power analysis")}</span>
          <span className="block text-xs opacity-85">{L("Mejores 5 min, 20 min o las duraciones que elijas", "Best 5 min, 20 min or any duration")}</span></span>
        <ChevronRight className="h-5 w-5" />
      </button>
      <h2 className="mb-2 mt-5 text-xs font-bold tracking-wider text-[#5B6474]">{L("ACTIVIDADES", "ACTIVITIES")}</h2>
      {!list ? <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-[#0F3D7A]" /></div>
        : !list.activities.length ? <p className="rounded-2xl bg-white px-4 py-8 text-center text-sm text-[#5B6474]">
            {L("Sin actividades en este periodo. Se guardan solas cuando la corredora pulsa Iniciar en Location4Race (versión 1.2 o posterior).", "No activities in this period. They are saved when the runner taps Start in Location4Race (1.2 or later).")}</p>
        : <ul className="space-y-2">
            {list.activities.map((a) => { const t = activityTitle(a, L); return (
              <li key={a.id}>
                <button type="button" onClick={() => onOpen(a.id)} className="w-full rounded-2xl border border-[#E3E8F0] bg-white px-4 py-3 text-left hover:border-[#9FB0CC]">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[15px] font-bold text-[#0F1B2D]">{t.title}</span>
                    <span className="shrink-0 text-xs text-[#5B6474]">{t.date} · {t.time}</span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-4 text-xs text-[#5B6474]">
                    <span><b className="text-sm text-[#0F1B2D]">{num(a.avg_power_w)}</b> W</span>
                    <span><b className="text-sm text-[#0F1B2D]">{num(a.normalized_power_w)}</b> W NP</span>
                    <span><b className="text-sm text-[#0F1B2D]">{num(a.avg_heart_rate_bpm)}</b> lpm</span>
                    <span><b className="text-sm text-[#0F1B2D]">{num(a.avg_cadence_rpm)}</b> rpm</span>
                  </div>
                </button>
              </li>); })}
          </ul>}
    </>
  );
}

function ActivityView({ L, runner, detail, onBack, onPower }) {
  const a = detail?.activity;
  const chart = useMemo(() => (detail?.series || []).map((p) => ({ ...p, min: Math.round((p.t - (detail.series[0]?.t || 0)) / 60000) })), [detail]);
  if (!a) return (<><Header title="…" onBack={onBack} backLabel={runner?.name || L("Actividades", "Activities")} />
    <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-[#0F3D7A]" /></div></>);
  const t = activityTitle(a, L);
  const stats = [
    [L("Distancia", "Distance"), num(a.distance_km, 1), "km"], [L("En movimiento", "Moving time"), hms(a.moving_s)], [L("Desnivel", "Climb"), num(a.elevation_gain_m), "m"],
    [L("Potencia media", "Avg power"), num(a.avg_power_w), "W", true], [L("Normalizada", "Normalized"), num(a.normalized_power_w), "W", true], [L("Vel. media", "Avg speed"), num(a.avg_speed_kmh, 1), "km/h"],
    [L("Pulso medio", "Avg HR"), num(a.avg_heart_rate_bpm), "lpm"], [L("Pulso máx.", "Max HR"), num(a.max_heart_rate_bpm), "lpm"], [L("Cadencia media", "Avg cadence"), num(a.avg_cadence_rpm), "rpm"],
    ["IF", num(a.intensity_factor, 2)], ["TSS", num(a.tss)], [L("Trabajo", "Work"), num(a.work_kj), "kJ"],
  ];
  const track = detail.track || [];
  return (
    <>
      <Header title={t.title} subtitle={`${t.date} · ${L("salida", "start")} ${t.time} · ${L("total", "total")} ${hms(a.elapsed_s)}`} onBack={onBack} backLabel={runner?.name || L("Actividades", "Activities")} />
      {track.length > 1 && (
        <div className="h-56 overflow-hidden rounded-2xl border border-[#E3E8F0]">
          <MapContainer center={track[0]} zoom={12} className="h-full w-full" scrollWheelZoom={false} attributionControl={false}>
            <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            <Polyline positions={track} pathOptions={{ color: NAVY, weight: 4 }} />
            <CircleMarker center={track[0]} radius={7} pathOptions={{ color: "#fff", fillColor: "#1E9E60", fillOpacity: 1, weight: 2 }} />
            <CircleMarker center={track[track.length - 1]} radius={7} pathOptions={{ color: "#fff", fillColor: "#0F1B2D", fillOpacity: 1, weight: 2 }} />
            <FitBounds track={track} />
          </MapContainer>
        </div>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2">{stats.map(([label, value, unit, strong]) => <Stat key={label} label={label} value={value} unit={unit} strong={strong} />)}</div>
      {chart.length > 2 && (
        <div className="mt-3 rounded-2xl border border-[#E3E8F0] bg-white p-3">
          <div className="mb-1 flex gap-4 text-[11px] font-bold"><span className="text-[#0F3D7A]">— {L("Potencia", "Power")} (W)</span><span className="text-[#C2253A]">— {L("Pulso", "Heart rate")} (lpm)</span></div>
          <ResponsiveContainer width="100%" height={170}>
            <LineChart data={chart} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="#EEF1F6" vertical={false} />
              <XAxis dataKey="min" tick={{ fontSize: 10 }} unit=" min" minTickGap={30} />
              <YAxis yAxisId="p" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="hr" orientation="right" tick={{ fontSize: 10 }} hide />
              <Tooltip formatter={(v, n) => [v, n === "power" ? "W" : "lpm"]} labelFormatter={(m) => `${m} min`} />
              <Line yAxisId="p" dataKey="power" stroke={NAVY} dot={false} strokeWidth={1.5} isAnimationActive={false} connectNulls />
              <Line yAxisId="hr" dataKey="heart_rate" stroke="#C2253A" dot={false} strokeWidth={1.5} isAnimationActive={false} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <button type="button" onClick={onPower} className="mt-4 h-14 w-full rounded-2xl bg-[#0F3D7A] text-[15px] font-bold text-white">{L("Mejores potencias de esta actividad", "Best powers of this activity")}</button>
    </>
  );
}

function PowerView({ L, runner, runnerId, activityId, onBack }) {
  const [period, setPeriod] = useState(activityId ? "activity" : "30d");
  const [durations, setDurations] = useState(loadDurations);
  const [draft, setDraft] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const save = (next) => { setDurations(next); try { localStorage.setItem(DURATIONS_KEY, JSON.stringify(next)); } catch { /* sin almacenamiento */ } };
  const selected = useMemo(() => durations.list.filter((s) => durations.on.includes(s)).sort((a, b) => a - b), [durations]);

  useEffect(() => {
    setData(null); setError(null);
    const range = period === "activity" ? { activity_id: activityId } : periodRange(period);
    runnerActivities({ action: "bests", runner_id: runnerId, durations: selected.length ? selected : [60], ...range })
      .then(setData).catch((e) => setError(e.message));
  }, [runnerId, activityId, period, selected]);

  const toggle = (s) => save({ ...durations, on: durations.on.includes(s) ? durations.on.filter((x) => x !== s) : [...durations.on, s] });
  const remove = (s) => save({ list: durations.list.filter((x) => x !== s), on: durations.on.filter((x) => x !== s) });
  const add = (e) => {
    e.preventDefault();
    const minutes = Number(String(draft).replace(",", "."));
    if (!(minutes > 0)) return;
    const s = Math.max(1, Math.round(minutes * 60));
    save({ list: [...new Set([...durations.list, s])].sort((a, b) => a - b), on: [...new Set([...durations.on, s])] });
    setDraft("");
  };
  const rows = selected.length ? (data?.bests || []) : [];
  const max = Math.max(1, ...rows.map((r) => r.watts || 0));
  const curve = (data?.curve || []).filter((p) => p.watts).map((p) => ({ ...p, label: durationLabel(p.seconds) }));
  const periods = [...(activityId ? [["activity", L("Esta actividad", "This activity")]] : []), ["30d", L("30 días", "30 days")], ["season", L("Temporada", "Season")], ["all", L("Todo", "All")]];

  return (
    <>
      <Header title={L("Mejores potencias", "Best powers")} subtitle={runner?.weight_kg ? `${runner.name} · ${num(runner.weight_kg, 1)} kg` : runner?.name}
        onBack={onBack} backLabel={activityId ? L("Actividad", "Activity") : runner?.name || L("Actividades", "Activities")} />
      <Segmented value={period} onChange={setPeriod} options={periods} />
      <div className="mt-3 flex flex-wrap gap-2">
        {durations.list.map((s) => { const on = durations.on.includes(s); return (
          <span key={s} className={`inline-flex h-9 items-center rounded-full border-[1.5px] border-[#0F3D7A] ${on ? "bg-[#0F3D7A] text-white" : "bg-white text-[#0F3D7A]"}`}>
            <button type="button" onClick={() => toggle(s)} aria-pressed={on} className="h-full pl-3.5 pr-2 text-[13px] font-bold">{durationLabel(s)}</button>
            {!DEFAULT_DURATIONS.includes(s) && <button type="button" onClick={() => remove(s)} aria-label={L(`Quitar ${durationLabel(s)}`, `Remove ${durationLabel(s)}`)} className="pr-2.5"><X className="h-3.5 w-3.5" /></button>}
            {DEFAULT_DURATIONS.includes(s) && <span className="pr-1.5" />}
          </span>); })}
      </div>
      <form onSubmit={add} className="mt-3 flex items-center gap-2">
        <label htmlFor="dur" className="text-[13px] font-semibold text-[#4A5468]">{L("Otra duración", "Other duration")}</label>
        <input id="dur" type="number" inputMode="decimal" min="0.1" step="any" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="8"
          className="h-10 w-20 rounded-[10px] border-[1.5px] border-[#C9D2E0] bg-white px-2.5 text-[15px] font-semibold" />
        <span className="text-[13px] text-[#4A5468]">min</span>
        <button type="submit" className="ml-auto inline-flex h-10 items-center gap-1 rounded-[10px] bg-[#0F3D7A] px-3.5 text-[13px] font-bold text-white"><Plus className="h-4 w-4" />{L("Añadir", "Add")}</button>
      </form>
      {error && <div className="mt-3 rounded-xl bg-[#FDECEC] px-3 py-2 text-sm text-[#B42318]">{error}</div>}
      <div className="mt-3 rounded-2xl border border-[#E3E8F0] bg-white px-4 py-1">
        {!data ? <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-[#0F3D7A]" /></div>
          : !rows.length ? <p className="py-6 text-center text-sm text-[#5B6474]">{L("Elige al menos una duración.", "Pick at least one duration.")}</p>
          : rows.map((r, i) => (
            <div key={r.seconds} className={`flex items-center gap-3 py-2.5 ${i < rows.length - 1 ? "border-b border-[#EEF1F6]" : ""}`}>
              <div className="w-16 text-sm font-bold text-[#0F3D7A]">{durationLabel(r.seconds)}</div>
              <div className="min-w-0 flex-1">
                <div className="h-2 rounded bg-[#E4ECF8]"><div className="h-2 rounded bg-[#0F3D7A]" style={{ width: `${Math.round(((r.watts || 0) / max) * 100)}%` }} /></div>
                <div className="mt-1 truncate text-[11px] text-[#5B6474]">{r.start ? new Date(r.start).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }) : L("Sin datos suficientes", "Not enough data")}</div>
              </div>
              <div className="w-20 text-right">
                <div className="text-lg font-extrabold tabular-nums">{num(r.watts)} <span className="text-[11px] font-semibold">W</span></div>
                <div className="text-[11px] text-[#5B6474]">{r.w_per_kg ? `${num(r.w_per_kg, 1)} W/kg` : "—"}</div>
              </div>
            </div>))}
      </div>
      {curve.length > 2 && (
        <div className="mt-3 rounded-2xl border border-[#E3E8F0] bg-white p-3">
          <div className="mb-1 text-xs font-bold text-[#5B6474]">{L("Curva de potencia", "Power curve")}</div>
          <ResponsiveContainer width="100%" height={180}>
            <LineChart data={curve} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="#EEF1F6" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" minTickGap={18} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip formatter={(v) => [`${v} W`, L("Mejor", "Best")]} />
              <Line dataKey="watts" stroke={NAVY} strokeWidth={2.5} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </>
  );
}
