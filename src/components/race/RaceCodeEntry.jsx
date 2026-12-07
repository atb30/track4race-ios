import React, { useEffect, useState } from "react";
import { CheckCircle2, ChevronRight, Info, Loader2, Lock, Users } from "lucide-react";
import QrScanButton from "./QrScanButton";
import { codeFromText, joinRaceAsGuest, joinRaceWithAccount, lookupRace, raceDates } from "@/lib/raceSession";
import { deviceLabel } from "@/api/base44Client";

// Entrar en una carrera con su código:
//   mode="guest"   → equipo sin cuenta (código + nombre del equipo)
//   mode="account" → equipo con cuenta: añade las etapas a su biblioteca
export default function RaceCodeEntry({ mode = "guest", initialCode = "", en = false, onDone }) {
  const [code, setCode] = useState(codeFromText(initialCode));
  const [team, setTeam] = useState(() => { try { return localStorage.getItem("track4race:last-team-name") || ""; } catch { return ""; } });
  const [race, setRace] = useState(null);
  const [alreadyJoined, setAlreadyJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const find = async (value = code) => {
    const c = codeFromText(value);
    if (c.length < 3) { setError(en ? "Type the race code" : "Escribe el código de la carrera"); return; }
    setBusy(true); setError(""); setRace(null);
    try {
      if (mode === "account") {
        const r = await joinRaceWithAccount(c, true);
        setRace(r.race); setAlreadyJoined(Boolean(r.joined));
      } else {
        setRace((await lookupRace(c)).race);
      }
      setCode(c);
    } catch (e) {
      setError(e.message || (en ? "Race not found" : "No se ha encontrado la carrera"));
    } finally { setBusy(false); }
  };

  // Enlace o QR con el código: se busca directamente.
  useEffect(() => { if (initialCode) find(initialCode); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [initialCode]);

  const enter = async () => {
    setBusy(true); setError("");
    try {
      if (mode === "account") {
        const r = await joinRaceWithAccount(code);
        onDone?.(r.race);
      } else {
        if (team.trim().length < 2) { setError(en ? "Type your team name" : "Escribe el nombre de tu equipo"); setBusy(false); return; }
        try { localStorage.setItem("track4race:last-team-name", team.trim()); } catch { /* nada */ }
        const r = await joinRaceAsGuest(code, team.trim(), deviceLabel());
        onDone?.(r.race);
      }
    } catch (e) {
      setError(e.message || (en ? "Could not enter the race" : "No se ha podido entrar en la carrera"));
      setBusy(false);
    }
  };

  const label = "block text-[13px] font-semibold text-[#111827]";
  const input = "mt-1.5 h-12 w-full rounded-[13px] border border-[#E3E7ED] bg-white px-3.5 text-[15px] outline-none focus:border-[#1E5BB8] focus:ring-2 focus:ring-[#1E5BB8]/20";

  return (
    <div className="space-y-4">
      {!race ? (
        <form onSubmit={(e) => { e.preventDefault(); find(); }} className="space-y-4">
          <label className={label}>{en ? "Race code" : "Código de la carrera"}
            <input value={code} onChange={(e) => setCode(codeFromText(e.target.value))} placeholder="ABCD-12" autoCapitalize="characters" autoComplete="off"
              className={`${input} font-mono text-xl font-bold tracking-[0.12em] placeholder:font-normal placeholder:tracking-normal placeholder:text-[#9AA3AF]`} />
          </label>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button disabled={busy} className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#0F3D7A] text-[15px] font-bold text-white hover:bg-[#0B2F5E] disabled:opacity-60">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <>{en ? "Find race" : "Buscar carrera"}<ChevronRight className="h-5 w-5" /></>}
          </button>
          <div className="flex items-center gap-3 text-xs text-[#5B6474]"><span className="h-px flex-1 bg-[#E3E7ED]" />{en ? "or" : "o"}<span className="h-px flex-1 bg-[#E3E7ED]" /></div>
          <QrScanButton en={en} onCode={(c) => { setCode(c); find(c); }} />
          <p className="text-center text-[12.5px] leading-relaxed text-[#5B6474]">
            {mode === "account"
              ? (en ? "The organisers give you the code. The stages are added to your routes." : "El código te lo da la organización. Las etapas se añaden a tus rutas.")
              : (en ? "The organisers give you the code. You don't need an account." : "El código te lo da la organización. No necesitas cuenta.")}
          </p>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-[13px] font-bold text-[#15803D]"><CheckCircle2 className="h-[18px] w-[18px]" />{en ? "Race found" : "Carrera encontrada"}</div>
          <div className="rounded-[18px] border border-[#E3E7ED] bg-white p-4">
            <div className="text-xs text-[#5B6474]">{mode === "account" ? (en ? "You are joining" : "Te vas a unir a") : (en ? "You are entering" : "Vas a entrar en")}</div>
            <div className="mt-0.5 text-[22px] font-bold leading-tight text-[#111827]" style={{ fontFamily: "'Space Grotesk', Inter, sans-serif" }}>{race.name}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-[#F3F5F8] px-2.5 py-0.5 text-[11px] font-bold">{race.stages.length} {race.stages.length === 1 ? (en ? "stage" : "etapa") : (en ? "stages" : "etapas")}</span>
              {raceDates(race, en) && <span className="rounded-full bg-[#F3F5F8] px-2.5 py-0.5 text-[11px] font-bold">{raceDates(race, en)}</span>}
              {race.organizer_name && <span className="rounded-full bg-[#E3ECF8] px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D7A]">{en ? "Organiser" : "Organiza"}: {race.organizer_name}</span>}
            </div>
            {race.stages.length > 0 && (
              <ul className="mt-3">
                {race.stages.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 border-t border-[#EEF1F5] py-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#E3ECF8] text-sm font-extrabold text-[#0F3D7A]">{s.number}</span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold">{s.name}</div>
                      <div className="text-xs text-[#5B6474]">{[s.total_distance && `${Number(s.total_distance).toFixed(0)} km`, s.total_elevation_gain && `▲ ${Math.round(s.total_elevation_gain).toLocaleString("es-ES")} m`].filter(Boolean).join(" · ")}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {mode === "guest" && (
            <label className={label}>{en ? "Team name" : "Nombre del equipo"}
              <span className="relative block">
                <Users className="pointer-events-none absolute left-3.5 top-1/2 mt-[3px] h-[18px] w-[18px] -translate-y-1/2 text-[#5B6474]" />
                <input value={team} onChange={(e) => setTeam(e.target.value)} maxLength={60} placeholder={en ? "Your team" : "Tu equipo"} className={`${input} pl-10`} />
              </span>
            </label>
          )}
          <div className="flex gap-2.5 rounded-xl bg-[#E3ECF8] p-3 text-[12.5px] leading-relaxed text-[#0F3D7A]">
            {mode === "account" ? <Lock className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>
              {mode === "account"
                ? (en ? "Your runners stay private: only you see them. The organisers don't." : "Tus corredores siguen siendo privados: solo los ves tú. La organización no los ve.")
                : (en ? "You will see the route, POIs and the organisers' messages. Access expires when the race ends." : "Verás el recorrido, los POIs y los mensajes de la organización. El acceso caduca al terminar la carrera.")}
            </span>
          </div>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button type="button" disabled={busy || (mode === "account" && alreadyJoined)} onClick={enter}
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#0F3D7A] text-[15px] font-bold text-white hover:bg-[#0B2F5E] disabled:opacity-60">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : mode === "account"
              ? (alreadyJoined ? (en ? "Already in your routes" : "Ya está en tus rutas") : (en ? `Add ${race.stages.length === 1 ? "the stage" : `the ${race.stages.length} stages`}` : `Añadir ${race.stages.length === 1 ? "la etapa" : `las ${race.stages.length} etapas`}`))
              : <>{en ? "Enter the race" : "Entrar en la carrera"}<ChevronRight className="h-5 w-5" /></>}
          </button>
          <button type="button" onClick={() => { setRace(null); setError(""); }} className="w-full text-center text-sm font-semibold text-[#1E5BB8]">{en ? "Use another code" : "Usar otro código"}</button>
        </div>
      )}
    </div>
  );
}
