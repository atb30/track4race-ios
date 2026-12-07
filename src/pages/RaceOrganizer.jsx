import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Calendar, Check, ChevronRight, CheckCircle2, Copy, Eye, Flag, Info, Loader2, MapPin, Megaphone, Mic,
  Pencil, Plus, Printer, RefreshCw, Send, Smartphone, Trash2, Undo2, Upload, UserPlus, Users, X,
} from "lucide-react";
import { GpxTrack } from "@/entities/all";
import { useAuth } from "@/lib/AuthContext";
import { useLanguage } from "@/lib/LanguageContext";
import { createPageUrl } from "@/utils";
import { raceAdmin, raceAudioUrl, raceDates, raceLink } from "@/lib/raceSession";
import { qrDataUrl, qrSvg } from "@/lib/qrcode.mjs";
import { KIND_STYLE, VoicePlayer, timeAgo } from "@/components/race/RaceMessageViews";
import { recorderSupported, startRecording } from "@/components/race/VoiceRecorder";
import LoadingScreen from "@/components/common/LoadingScreen";

// Panel del organizador de una carrera: etapas y POIs, mensajes en directo
// (texto, rápidos y voz) y acceso de los equipos (código, QR y lista).
const card = "rounded-[18px] border border-[#E3E7ED] bg-white p-4 sm:p-5";
const inputCls = "h-11 w-full rounded-xl border border-[#E3E7ED] bg-white px-3 text-[15px] outline-none focus:border-[#1E5BB8] focus:ring-2 focus:ring-[#1E5BB8]/20";
const btn = "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3.5 text-sm font-semibold text-[#111827] hover:bg-[#F3F5F8] disabled:opacity-50";
const btnPrimary = "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#0F3D7A] px-4 text-sm font-bold text-white hover:bg-[#0B2F5E] disabled:opacity-50";
const heading = { fontFamily: "'Space Grotesk', Inter, sans-serif" };

// Estado de una carrera según sus fechas (día de Madrid).
export function raceStatus(race) {
  if (race?.archived) return "archived";
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
  if (!race?.starts_on) return "draft";
  if (race.starts_on > today) return "upcoming";
  if ((race.ends_on || race.starts_on) < today) return "finished";
  return "live";
}
const STATUS = {
  live: { es: "En curso", en: "Live", cls: "bg-[#E7F6EC] text-[#15803D]", dot: true },
  upcoming: { es: "Próxima", en: "Upcoming", cls: "bg-[#E3ECF8] text-[#0F3D7A]" },
  draft: { es: "Sin fechas", en: "No dates", cls: "bg-[#F3F5F8] text-[#5B6474]" },
  finished: { es: "Terminada", en: "Finished", cls: "bg-[#F3F5F8] text-[#5B6474]" },
  archived: { es: "Archivada", en: "Archived", cls: "bg-[#F3F5F8] text-[#5B6474]" },
};

export default function RaceOrganizer() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const en = language === "en";
  const [races, setRaces] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  // ?race=ID abre una carrera; sin él, la pantalla de inicio con todas.
  const [params, setParams] = useSearchParams();
  const raceId = params.get("race");
  const [tab, setTab] = useState(() => params.get("tab") || "messages");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await raceAdmin("list");
      setRaces(r.races); setIsAdmin(r.is_admin); setError("");
    } catch (e) { setError(e.message); setRaces([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const race = useMemo(() => (raceId && races?.find((r) => r.id === raceId)) || null, [races, raceId]);
  const openRace = (id, t) => { if (t) setTab(t); setParams(id ? { race: id } : {}); };
  const replaceRace = (updated) => setRaces((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));

  if (races === null) return <LoadingScreen message={en ? "Loading your races…" : "Cargando tus carreras…"} />;

  if (!race) {
    return (
      <>
        <RacesHome races={races} en={en} isAdmin={isAdmin} user={user} error={error} onOpen={openRace} onCreate={() => setCreating(true)} />
        {creating && <CreateRace en={en} isAdmin={isAdmin} onClose={() => setCreating(false)} onCreated={(r) => { setCreating(false); load().then(() => openRace(r.id, "race")); }} />}
      </>
    );
  }

  const status = STATUS[raceStatus(race)];
  const tabs = [["race", en ? "Race" : "Carrera", Flag], ["messages", en ? "Messages" : "Mensajes", Megaphone], ["teams", en ? "Teams" : "Equipos", Users]];
  return (
    <div className="mx-auto max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
      <button type="button" onClick={() => openRace(null)} className="mb-2 inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E5BB8]"><ArrowLeft className="h-4 w-4" />{en ? "My races" : "Mis carreras"}</button>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${status.cls}`}>{status.dot ? "● " : ""}{en ? status.en : status.es}</span>
          </div>
          <h1 className="truncate text-2xl font-bold sm:text-[28px]" style={heading}>{race.name}</h1>
          <p className="text-sm text-[#5B6474]">{[raceDates(race, en), `${race.stages.length} ${race.stages.length === 1 ? (en ? "stage" : "etapa") : (en ? "stages" : "etapas")}`, `${en ? "Code" : "Código"} ${race.code}`].filter(Boolean).join(" · ")}</p>
        </div>
      </div>

      {error && <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="mb-4 inline-flex gap-1 rounded-[13px] bg-[#E9ECF1] p-1" role="tablist">
        {tabs.map(([key, label, Icon]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`flex h-10 items-center gap-2 rounded-[10px] px-3.5 text-sm font-bold sm:px-4 ${tab === key ? "bg-white text-[#111827] shadow-sm" : "text-[#5B6474] hover:text-[#111827]"}`}>
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
      </div>
      {tab === "race" && <RaceSetup race={race} en={en} user={user} isAdmin={isAdmin} onChange={replaceRace} onDeleted={() => { openRace(null); load(); }} />}
      {tab === "messages" && <Messages race={race} en={en} onRaceChange={replaceRace} />}
      {tab === "teams" && <Teams race={race} en={en} onChange={replaceRace} />}
    </div>
  );
}

// ============================================================ Inicio: mis carreras
function RacesHome({ races, en, isAdmin, user, error, onOpen, onCreate }) {
  const order = { live: 0, upcoming: 1, draft: 2, finished: 3, archived: 4 };
  const sorted = [...races].sort((a, b) => order[raceStatus(a)] - order[raceStatus(b)] || String(a.starts_on || "").localeCompare(String(b.starts_on || "")));
  const live = sorted.filter((r) => raceStatus(r) === "live");
  const rest = sorted.filter((r) => raceStatus(r) !== "live");
  const first = String(user?.full_name || "").split(" ")[0];
  return (
    <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6 sm:py-8">
      <div className="text-xs font-bold uppercase tracking-wider text-[#15803D]">{isAdmin ? (en ? "Race administration" : "Administración de carreras") : (en ? "Race organiser" : "Organizador de carreras")}</div>
      <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]" style={heading}>{isAdmin ? (en ? "Races" : "Carreras") : first ? (en ? `Hi, ${first}` : `Hola, ${first}`) : (en ? "My races" : "Mis carreras")}</h1>
      <p className="mt-1 text-sm text-[#5B6474]">{en ? "Create a race or open the one you are running." : "Crea una carrera o entra en la que tienes en curso."}</p>
      {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {live[0] ? (
          <button type="button" onClick={() => onOpen(live[0].id, "messages")} className="flex min-h-[120px] items-center gap-4 rounded-[20px] bg-[#0F3D7A] p-5 text-left text-white shadow-sm hover:bg-[#0B2F5E]">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/15"><Megaphone className="h-7 w-7" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold uppercase tracking-wider text-white/75">● {en ? "Race in progress" : "Carrera en curso"}</span>
              <span className="mt-0.5 block truncate text-xl font-bold" style={heading}>{live[0].name}</span>
              <span className="block text-sm text-white/80">{en ? "Send messages and see the teams" : "Mandar mensajes y ver los equipos"}</span>
            </span>
            <ChevronRight className="h-6 w-6 shrink-0" />
          </button>
        ) : (
          <div className="flex min-h-[120px] items-center gap-4 rounded-[20px] border border-dashed border-[#C9D3DF] bg-white p-5">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#F3F5F8] text-[#5B6474]"><Megaphone className="h-7 w-7" /></span>
            <span className="text-sm text-[#5B6474]">{en ? "No race in progress today. When one starts, it appears here." : "Hoy no hay ninguna carrera en curso. Cuando empiece una, aparecerá aquí."}</span>
          </div>
        )}
        <button type="button" onClick={onCreate} className="flex min-h-[120px] items-center gap-4 rounded-[20px] border border-[#F2C27B] bg-[#FFF7EA] p-5 text-left shadow-sm hover:bg-[#FFEFD6]">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#FFF1D6] text-[#8A4B00]"><Plus className="h-7 w-7" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-xl font-bold" style={heading}>{en ? "Create a race" : "Crear carrera"}</span>
            <span className="block text-sm text-[#5B6474]">{en ? "Name, dates and stages. You get the code and the QR for the teams." : "Nombre, fechas y etapas. Te da el código y el QR para los equipos."}</span>
          </span>
          <ChevronRight className="h-6 w-6 shrink-0 text-[#8A4B00]" />
        </button>
      </div>

      {sorted.length > 0 && (
        <section className="mt-7">
          <h2 className="mb-2.5 text-xs font-extrabold uppercase tracking-wider text-[#5B6474]">{isAdmin ? (en ? "All races" : "Todas las carreras") : (en ? "My races" : "Mis carreras")}</h2>
          <ul className="space-y-2">
            {[...live, ...rest].map((r) => {
              const st = STATUS[raceStatus(r)];
              return (
                <li key={r.id}>
                  <button type="button" onClick={() => onOpen(r.id, raceStatus(r) === "live" ? "messages" : "race")} className="flex w-full items-center gap-3 rounded-[16px] border border-[#E3E7ED] bg-white p-3.5 text-left hover:bg-[#F7F8FA]">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FFF1D6] text-[#8A4B00]"><Flag className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{r.name}</span>
                      <span className="flex flex-wrap items-center gap-x-3 text-xs text-[#5B6474]">
                        {raceDates(r, en) && <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />{raceDates(r, en)}</span>}
                        <span>{r.stages.length} {r.stages.length === 1 ? (en ? "stage" : "etapa") : (en ? "stages" : "etapas")}</span>
                        <span>{en ? "Code" : "Código"} {r.code}</span>
                      </span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${st.cls}`}>{st.dot ? "● " : ""}{en ? st.en : st.es}</span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-[#5B6474]" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

// ============================================================ Carrera y etapas
function RaceSetup({ race, en, user, isAdmin, onChange, onDeleted }) {
  const [form, setForm] = useState({ name: race.name, organizer_name: race.organizer_name || "", starts_on: race.starts_on || "", ends_on: race.ends_on || "", organizer_emails: (race.organizer_emails || []).join(", ") });
  const [tracks, setTracks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [newOrg, setNewOrg] = useState(null);
  useEffect(() => { setForm({ name: race.name, organizer_name: race.organizer_name || "", starts_on: race.starts_on || "", ends_on: race.ends_on || "", organizer_emails: (race.organizer_emails || []).join(", ") }); }, [race.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    GpxTrack.list("-created_date").then((all) => setTracks(all.filter((t) => isAdmin || t.race_id === race.id || String(t.created_by || "").toLowerCase() === String(user?.email || "").toLowerCase()))).catch(() => setTracks([]));
  }, [race.id, isAdmin, user?.email]);

  const save = async (patch, ok) => {
    setBusy(true); setMsg("");
    try { const r = await raceAdmin("update", { race_id: race.id, patch }); onChange(r.race); if (ok) setMsg(ok); }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const stageIds = race.stage_ids || race.stages.map((s) => s.id);
  const available = tracks.filter((t) => !stageIds.includes(t.id) && !t.race_id);
  const move = (i, d) => { const ids = [...stageIds]; const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; save({ stage_ids: ids }); };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <section className={card}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-lg font-bold" style={heading}>{en ? "Stages" : "Etapas"}</h2>
          <Link to={createPageUrl("UploadGpxPage")} className={btn}><Upload className="h-4 w-4" />{en ? "Upload GPX" : "Subir GPX"}</Link>
        </div>
        <p className="mb-3 text-sm text-[#5B6474]">{en ? "Each stage is a route with its POIs. Teams see published stages straight away." : "Cada etapa es una ruta con sus POIs. Los equipos ven las etapas al momento."}</p>
        {race.stages.length === 0 && <p className="rounded-xl bg-[#F3F5F8] p-4 text-center text-sm text-[#5B6474]">{en ? "Add the first stage: upload its GPX and choose it below." : "Añade la primera etapa: sube su GPX y elígela abajo."}</p>}
        <ul>
          {race.stages.map((s, i) => {
            const live = race.current_stage_id === s.id;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 border-t border-[#EEF1F5] py-3 first:border-t-0">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E3ECF8] text-base font-extrabold text-[#0F3D7A]">{s.number}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{s.name}</div>
                  <div className="text-xs text-[#5B6474]">{[s.total_distance && `${Number(s.total_distance).toFixed(1)} km`, s.total_elevation_gain && `▲ ${Math.round(s.total_elevation_gain)} m`].filter(Boolean).join(" · ")}</div>
                </div>
                {live ? <span className="rounded-full bg-[#E7F6EC] px-2.5 py-1 text-xs font-bold text-[#15803D]">● {en ? "Live" : "En curso"}</span>
                  : <button type="button" disabled={busy} onClick={() => save({ current_stage_id: s.id })} className={`${btn} h-9 text-xs`}>{en ? "Set live" : "Poner en curso"}</button>}
                <Link to={createPageUrl(`RoutePoiManagement?routeId=${s.id}`)} className={`${btn} h-9 text-xs`}><MapPin className="h-4 w-4" />POIs</Link>
                <div className="flex gap-1">
                  <button type="button" aria-label={en ? "Move up" : "Subir"} disabled={busy || i === 0} onClick={() => move(i, -1)} className={`${btn} h-9 w-9 px-0`}><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" aria-label={en ? "Move down" : "Bajar"} disabled={busy || i === race.stages.length - 1} onClick={() => move(i, 1)} className={`${btn} h-9 w-9 px-0`}><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" aria-label={en ? "Remove stage" : "Quitar etapa"} disabled={busy} onClick={() => { if (window.confirm(en ? "Remove this stage from the race? The route is kept." : "¿Quitar esta etapa de la carrera? La ruta no se borra.")) save({ stage_ids: stageIds.filter((x) => x !== s.id) }); }} className={`${btn} h-9 w-9 px-0 text-red-600`}><Trash2 className="h-4 w-4" /></button>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2 border-t border-[#EEF1F5] pt-3">
          <select id="add-stage" defaultValue="" disabled={busy || !available.length} className={`${inputCls} h-10 flex-1 text-sm`} aria-label={en ? "Route to add" : "Ruta para añadir"}
            onChange={(e) => { if (e.target.value) { save({ stage_ids: [...stageIds, e.target.value] }); e.target.value = ""; } }}>
            <option value="">{available.length ? (en ? "Add a route as a stage…" : "Añadir una ruta como etapa…") : (en ? "No routes available: upload a GPX" : "No hay rutas disponibles: sube un GPX")}</option>
            {available.map((t) => <option key={t.id} value={t.id}>{t.name}{t.total_distance ? ` · ${Number(t.total_distance).toFixed(0)} km` : ""}</option>)}
          </select>
        </div>
      </section>

      <div className="space-y-4">
        <section className={card}>
          <h2 className="mb-3 text-lg font-bold" style={heading}>{en ? "Race details" : "Datos de la carrera"}</h2>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save({ name: form.name, organizer_name: form.organizer_name, starts_on: form.starts_on || null, ends_on: form.ends_on || null, ...(isAdmin ? { organizer_emails: form.organizer_emails } : {}) }, en ? "Saved" : "Guardado"); }}>
            <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Name" : "Nombre"}<input className={`${inputCls} mt-1`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Organiser (shown to teams)" : "Organizador (lo ven los equipos)"}<input className={`${inputCls} mt-1`} value={form.organizer_name} onChange={(e) => setForm({ ...form, organizer_name: e.target.value })} /></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-semibold text-[#5B6474]">{en ? "First day" : "Primer día"}<input type="date" className={`${inputCls} mt-1`} value={form.starts_on} onChange={(e) => setForm({ ...form, starts_on: e.target.value })} /></label>
              <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Last day" : "Último día"}<input type="date" className={`${inputCls} mt-1`} value={form.ends_on} onChange={(e) => setForm({ ...form, ends_on: e.target.value })} /></label>
            </div>
            {isAdmin && <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Organiser users (emails)" : "Usuarios organizadores (emails)"}<input className={`${inputCls} mt-1`} value={form.organizer_emails} onChange={(e) => setForm({ ...form, organizer_emails: e.target.value })} placeholder="organizacion@ejemplo.es" /></label>}
            <p className="text-xs text-[#5B6474]">{en ? "Team access ends the day after the last day." : "El acceso de los equipos caduca la madrugada después del último día."}</p>
            <div className="flex items-center gap-2"><button className={btnPrimary} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{en ? "Save" : "Guardar"}</button>{msg && <span className="text-sm text-[#5B6474]">{msg}</span>}</div>
          </form>
        </section>
        {isAdmin && (
          <section className={card}>
            <h2 className="mb-1 text-base font-bold">{en ? "Organiser user" : "Usuario del organizador"}</h2>
            <p className="mb-3 text-xs text-[#5B6474]">{en ? "Email and password for the organisers. Then add the email above." : "Email y contraseña para la organización. Después añade el email arriba."}</p>
            {!newOrg ? <button type="button" className={btn} onClick={() => setNewOrg({ email: "", password: "", full_name: "" })}><UserPlus className="h-4 w-4" />{en ? "Create organiser user" : "Crear usuario organizador"}</button> : (
              <form className="space-y-2" onSubmit={async (e) => {
                e.preventDefault(); setBusy(true); setMsg("");
                try {
                  await raceAdmin("create-organizer", newOrg);
                  const emails = [...new Set([...(race.organizer_emails || []), newOrg.email.toLowerCase()])];
                  await save({ organizer_emails: emails }, en ? "Organiser created and added" : "Organizador creado y añadido");
                  setForm((f) => ({ ...f, organizer_emails: emails.join(", ") })); setNewOrg(null);
                } catch (err) { setMsg(err.message); setBusy(false); }
              }}>
                <input className={inputCls} placeholder={en ? "Name" : "Nombre"} value={newOrg.full_name} onChange={(e) => setNewOrg({ ...newOrg, full_name: e.target.value })} />
                <input className={inputCls} type="email" required placeholder="Email" value={newOrg.email} onChange={(e) => setNewOrg({ ...newOrg, email: e.target.value })} />
                <input className={inputCls} type="password" required minLength={10} placeholder={en ? "Password (10+ characters)" : "Contraseña (mín. 10 caracteres)"} value={newOrg.password} onChange={(e) => setNewOrg({ ...newOrg, password: e.target.value })} />
                <div className="flex gap-2"><button className={btnPrimary} disabled={busy}>{en ? "Create" : "Crear"}</button><button type="button" className={btn} onClick={() => setNewOrg(null)}>{en ? "Cancel" : "Cancelar"}</button></div>
              </form>
            )}
          </section>
        )}
        {isAdmin && (
          <section className={card}>
            <button type="button" className={`${btn} w-full text-red-600`} onClick={async () => {
              if (!window.confirm(en ? "Delete this race, its messages and team access? Routes are kept." : "¿Borrar esta carrera, sus mensajes y los accesos? Las rutas no se borran.")) return;
              try { await raceAdmin("delete", { race_id: race.id }); onDeleted(); } catch (e) { setMsg(e.message); }
            }}><Trash2 className="h-4 w-4" />{en ? "Delete race" : "Borrar carrera"}</button>
          </section>
        )}
      </div>
    </div>
  );
}

function CreateRace({ en, isAdmin, onClose, onCreated }) {
  const [form, setForm] = useState({ name: "", organizer_name: "", starts_on: "", ends_on: "", organizer_emails: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="fixed inset-0 z-[3000] flex items-end justify-center bg-[#111827]/40 p-3 sm:items-center" role="dialog" aria-modal="true">
      <form className="w-full max-w-md space-y-3 rounded-[22px] bg-white p-5 shadow-2xl sm:p-6" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setError("");
        try { const r = await raceAdmin("create", { race: form }); onCreated(r.race); } catch (err) { setError(err.message); setBusy(false); }
      }}>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[13px] bg-[#FFF1D6] text-[#8A4B00]"><Flag className="h-5 w-5" /></span>
          <h2 className="flex-1 text-xl font-bold" style={heading}>{en ? "New race" : "Nueva carrera"}</h2>
          <button type="button" onClick={onClose} aria-label={en ? "Close" : "Cerrar"} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[#F3F5F8]"><X className="h-5 w-5" /></button>
        </div>
        <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Name" : "Nombre"}<input required className={`${inputCls} mt-1`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Organiser (shown to teams)" : "Organizador (lo ven los equipos)"}<input className={`${inputCls} mt-1`} value={form.organizer_name} onChange={(e) => setForm({ ...form, organizer_name: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs font-semibold text-[#5B6474]">{en ? "First day" : "Primer día"}<input type="date" required className={`${inputCls} mt-1`} value={form.starts_on} onChange={(e) => setForm({ ...form, starts_on: e.target.value })} /></label>
          <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Last day" : "Último día"}<input type="date" className={`${inputCls} mt-1`} value={form.ends_on} onChange={(e) => setForm({ ...form, ends_on: e.target.value })} /></label>
        </div>
        {isAdmin && <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Organiser users (emails, optional)" : "Usuarios organizadores (emails, opcional)"}<input className={`${inputCls} mt-1`} value={form.organizer_emails} onChange={(e) => setForm({ ...form, organizer_emails: e.target.value })} /></label>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className={`${btnPrimary} h-12 w-full`} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}{en ? "Create race" : "Crear carrera"}</button>
      </form>
    </div>
  );
}

// ============================================================ Mensajes
function Messages({ race, en, onRaceChange }) {
  const [list, setList] = useState([]);
  const [audience, setAudience] = useState(0);
  const [text, setText] = useState("");
  const [kind, setKind] = useState("info");
  const [stageId, setStageId] = useState(race.current_stage_id || "");
  const [km, setKm] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState(null);
  const [editingQuick, setEditingQuick] = useState(false);
  const [quick, setQuick] = useState(race.quick_messages || []);
  useEffect(() => { setQuick(race.quick_messages || []); setStageId(race.current_stage_id || ""); }, [race.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    try { const r = await raceAdmin("messages", { race_id: race.id }); setList(r.messages); setAudience(r.audience); } catch { /* reintenta */ }
  }, [race.id]);
  useEffect(() => { refresh(); const t = setInterval(refresh, 5000); return () => clearInterval(t); }, [refresh]);

  const send = async (message) => {
    setSending(true); setNotice(null);
    try {
      const r = await raceAdmin("send", { race_id: race.id, message: { stage_id: stageId || undefined, km: km === "" ? undefined : Number(String(km).replace(",", ".")), ...message } });
      setList((prev) => [r.message, ...prev]);
      setNotice({ ok: true, text: en ? "Sent to all teams" : "Enviado a todos los equipos", id: r.message.id });
      return true;
    } catch (e) { setNotice({ ok: false, text: e.message }); return false; } finally { setSending(false); }
  };
  const retract = async (id) => {
    try { const r = await raceAdmin("retract-message", { race_id: race.id, message_id: id }); setList((prev) => prev.map((m) => (m.id === id ? r.message : m))); setNotice(null); } catch (e) { setNotice({ ok: false, text: e.message }); }
  };

  const kindButtons = (
    <div className="flex gap-1.5" role="radiogroup" aria-label={en ? "Message type" : "Tipo de mensaje"}>
      {["info", "warn", "urg"].map((k) => {
        const st = KIND_STYLE[k]; const on = kind === k; const Icon = st.Icon;
        return (
          <button key={k} type="button" role="radio" aria-checked={on} onClick={() => setKind(k)}
            className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl text-[13px] font-bold"
            style={on ? { background: st.bg, color: st.fg, border: `1.5px solid ${st.fg}` } : { background: "#fff", color: "#5B6474", border: "1px solid #E3E7ED" }}>
            <Icon className="h-4 w-4" />{en ? st.en : st.es}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[440px_1fr]">
      <div className="space-y-4">
        {/* Voz: mantener pulsado para hablar */}
        <section className={card}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-lg font-bold" style={heading}>{en ? "Voice message" : "Mensaje de voz"}</h2>
            <span className="text-xs text-[#5B6474]">{audience} {en ? "teams" : "equipos"}</span>
          </div>
          <PushToTalk en={en} disabled={sending} onRecorded={(rec) => send({ kind, audio_base64: rec.base64, audio_mime: rec.mime, audio_duration: rec.duration, transcript: rec.transcript })} />
        </section>

        {/* Mensajes rápidos: un toque y se envía */}
        <section className={card}>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-base font-bold">{en ? "Quick messages" : "Mensajes rápidos"}</h2>
            <button type="button" className="text-sm font-semibold text-[#1E5BB8]" onClick={() => setEditingQuick((v) => !v)}>{editingQuick ? (en ? "Done" : "Listo") : (en ? "Edit" : "Editar")}</button>
          </div>
          {!editingQuick ? (
            <div className="grid grid-cols-2 gap-2">
              {quick.map((q, i) => {
                const st = KIND_STYLE[q.kind] || KIND_STYLE.info;
                return (
                  <button key={i} type="button" disabled={sending} onClick={() => { if (window.confirm(`${en ? "Send" : "¿Enviar"} «${q.text}»${en ? "?" : " a todos los equipos?"}`)) send({ kind: q.kind, text: q.text }); }}
                    className="min-h-[48px] rounded-[13px] px-2 py-2 text-[13px] font-bold leading-tight disabled:opacity-60" style={{ background: st.bg, color: st.fg, border: `1px solid ${st.fg}` }}>{q.text}</button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              {quick.map((q, i) => (
                <div key={i} className="flex gap-1.5">
                  <input className={`${inputCls} h-10 flex-1 text-sm`} value={q.text} maxLength={60} onChange={(e) => setQuick(quick.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                  <select className={`${inputCls} h-10 w-28 text-sm`} value={q.kind} onChange={(e) => setQuick(quick.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))}>
                    <option value="info">Info</option><option value="warn">{en ? "Notice" : "Aviso"}</option><option value="urg">{en ? "Urgent" : "Urgente"}</option>
                  </select>
                  <button type="button" aria-label={en ? "Remove" : "Quitar"} className={`${btn} h-10 w-10 px-0`} onClick={() => setQuick(quick.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {quick.length < 12 && <button type="button" className={btn} onClick={() => setQuick([...quick, { text: "", kind: "info" }])}><Plus className="h-4 w-4" />{en ? "Add" : "Añadir"}</button>}
                <button type="button" className={btnPrimary} onClick={async () => { const r = await raceAdmin("update", { race_id: race.id, patch: { quick_messages: quick } }); onRaceChange(r.race); setQuick(r.race.quick_messages); setEditingQuick(false); }}><Check className="h-4 w-4" />{en ? "Save" : "Guardar"}</button>
              </div>
            </div>
          )}
        </section>

        {/* Texto */}
        <section className={card}>
          <h2 className="mb-3 text-lg font-bold" style={heading}>{en ? "Write a message" : "Escribir un mensaje"}</h2>
          <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await send({ kind, text })) { setText(""); setKm(""); } }}>
            <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={500} rows={3} required placeholder={en ? "E.g. Level crossing closed at km 64. Detour on the right." : "Ej.: Paso a nivel cerrado en el km 64. Desvío a la derecha."}
              className="w-full resize-none rounded-xl border border-[#E3E7ED] p-3 text-[15px] leading-snug outline-none focus:border-[#1E5BB8] focus:ring-2 focus:ring-[#1E5BB8]/20" />
            {kindButtons}
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Stage" : "Etapa"}
                <select className={`${inputCls} mt-1 h-10 text-sm`} value={stageId} onChange={(e) => setStageId(e.target.value)}>
                  <option value="">{en ? "Current stage" : "Etapa en curso"}</option>
                  {race.stages.map((s) => <option key={s.id} value={s.id}>{en ? "Stage" : "Etapa"} {s.number} · {s.name}</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-[#5B6474]">{en ? "Km (optional)" : "Km (opcional)"}
                <input inputMode="decimal" className={`${inputCls} mt-1 h-10 text-sm`} value={km} onChange={(e) => setKm(e.target.value.replace(/[^0-9.,]/g, ""))} placeholder="64" />
              </label>
            </div>
            <p className="text-xs text-[#5B6474]">{kind === "urg" ? (en ? "Urgent: rings and stays on screen until each team confirms." : "Urgente: suena y se queda en pantalla hasta que cada equipo lo confirme.") : kind === "warn" ? (en ? "Notice: rings and shows for 30 seconds." : "Aviso: suena y se muestra 30 segundos.") : (en ? "Info: shows for 30 seconds without sound." : "Info: se muestra 30 segundos sin sonido.")}</p>
            <button className={`${btnPrimary} h-12 w-full text-[15px]`} disabled={sending || !text.trim()}>{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{en ? `Send to ${audience} teams` : `Enviar a ${audience} equipos`}</button>
          </form>
        </section>
        {notice && (
          <div className={`flex items-center gap-2 rounded-xl p-3 text-sm ${notice.ok ? "bg-[#E7F6EC] text-[#15803D]" : "bg-red-50 text-red-700"}`} role="status">
            {notice.ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}<span className="flex-1">{notice.text}</span>
            {notice.ok && notice.id && <button type="button" className="inline-flex items-center gap-1 font-bold" onClick={() => retract(notice.id)}><Undo2 className="h-4 w-4" />{en ? "Undo" : "Deshacer"}</button>}
          </div>
        )}
      </div>

      <section className={`${card} min-w-0`}>
        <div className="mb-2 flex items-center gap-2">
          <h2 className="flex-1 text-lg font-bold" style={heading}>{en ? "Sent" : "Enviados"}</h2>
          <button type="button" className={`${btn} h-9`} onClick={refresh} aria-label={en ? "Refresh" : "Actualizar"}><RefreshCw className="h-4 w-4" /></button>
        </div>
        <p className="mb-2 text-xs text-[#5B6474]">{en ? "They show live on every screen. You can fix or withdraw them." : "Se ven en directo en todas las pantallas. Puedes corregirlos o retirarlos."}</p>
        {list.length === 0 && <p className="rounded-xl bg-[#F3F5F8] p-6 text-center text-sm text-[#5B6474]">{en ? "No messages yet." : "Aún no has enviado mensajes."}</p>}
        <ul>
          {list.map((m) => <SentMessage key={m.id} m={m} race={race} en={en} audience={audience} onRetract={() => retract(m.id)} onEdited={(nm) => setList((prev) => prev.map((x) => (x.id === nm.id ? nm : x)))} />)}
        </ul>
      </section>
    </div>
  );
}

function SentMessage({ m, race, en, audience, onRetract, onEdited }) {
  const st = KIND_STYLE[m.kind] || KIND_STYLE.info;
  const Icon = m.audio ? Mic : st.Icon;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(m.audio ? m.transcript : m.text);
  const stage = race.stages.find((s) => s.id === m.stage_id);
  return (
    <li className={`flex gap-3 border-t border-[#EEF1F5] py-3 first:border-t-0 ${m.retracted ? "opacity-50" : ""}`}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]" style={{ background: st.bg, color: st.fg }}><Icon className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        {m.audio && !m.retracted && <div className="mb-1"><VoicePlayer src={raceAudioUrl(race.id, m.id)} duration={m.audio.duration} color={st.fg} /></div>}
        {editing ? (
          <form className="flex gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const r = await raceAdmin("edit-message", { race_id: race.id, message_id: m.id, patch: m.audio ? { transcript: value } : { text: value } });
            onEdited(r.message); setEditing(false);
          }}>
            <input className={`${inputCls} h-10 text-sm`} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
            <button className={`${btnPrimary} h-10`}><Check className="h-4 w-4" /></button>
          </form>
        ) : (
          <p className="text-sm font-semibold leading-snug">{m.retracted ? (en ? "Withdrawn" : "Retirado") : (m.audio ? (m.transcript || (en ? "(no transcription)" : "(sin transcripción)")) : m.text)}</p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5B6474]">
          <span className="tabular-nums">{new Date(m.created_at).toLocaleTimeString(en ? "en-GB" : "es-ES", { hour: "2-digit", minute: "2-digit" })} · {timeAgo(m.created_at, en)}</span>
          {stage && <span>{en ? "Stage" : "Etapa"} {stage.number}</span>}
          {m.km != null && <span>km {m.km}</span>}
          {!m.retracted && <span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" />{m.seen_count}/{audience} {en ? "seen" : "visto"}</span>}
          {!m.retracted && m.sticky && <span className="inline-flex items-center gap-1 font-semibold" style={{ color: m.acked_count >= audience && audience ? "#15803D" : "#B42318" }}><Check className="h-3.5 w-3.5" />{m.acked_count}/{audience} {en ? "confirmed" : "confirmado"}</span>}
          {!m.retracted && (
            <span className="ml-auto flex gap-1">
              <button type="button" className="inline-flex items-center gap-1 font-semibold text-[#1E5BB8]" onClick={() => setEditing((v) => !v)}><Pencil className="h-3.5 w-3.5" />{en ? "Edit" : "Corregir"}</button>
              <button type="button" className="ml-2 inline-flex items-center gap-1 font-semibold text-red-600" onClick={() => { if (window.confirm(en ? "Withdraw this message from every screen?" : "¿Retirar este mensaje de todas las pantallas?")) onRetract(); }}><Trash2 className="h-3.5 w-3.5" />{en ? "Withdraw" : "Retirar"}</button>
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

// Botón grande: mantener pulsado para hablar, soltar para enviar.
function PushToTalk({ en, onRecorded, disabled }) {
  const [state, setState] = useState("idle"); // idle | starting | recording | sending
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const rec = useRef(null);
  const timer = useRef(null);
  const wantStop = useRef(false);
  const supported = recorderSupported();

  const begin = async (e) => {
    e.preventDefault();
    if (disabled || state !== "idle") return;
    setError(""); wantStop.current = false; setState("starting");
    try {
      rec.current = await startRecording({ lang: en ? "en-GB" : "es-ES", onLevel: setLevel });
      setState("recording"); setSecs(0);
      const t0 = Date.now();
      timer.current = setInterval(() => { const s = (Date.now() - t0) / 1000; setSecs(s); if (s >= 120) end(); }, 200);
      if (wantStop.current) end();
    } catch {
      setState("idle");
      setError(en ? "Microphone not available. Allow access to the microphone." : "No se puede usar el micrófono. Permite el acceso al micrófono.");
    }
  };
  const end = async () => {
    if (!rec.current) { wantStop.current = true; return; }
    clearInterval(timer.current);
    const r = rec.current; rec.current = null;
    setState("sending");
    const result = await r.stop();
    setLevel(0);
    if (result.duration < 0.8) { setState("idle"); setError(en ? "Too short: hold the button while you talk." : "Muy corto: mantén pulsado mientras hablas."); return; }
    await onRecorded(result);
    setState("idle");
  };
  useEffect(() => () => { clearInterval(timer.current); rec.current?.cancel(); }, []);

  if (!supported) return <p className="rounded-xl bg-[#F3F5F8] p-3 text-sm text-[#5B6474]">{en ? "This browser can't record audio. Use Safari or Chrome." : "Este navegador no puede grabar audio. Usa Safari o Chrome."}</p>;
  const recording = state === "recording";
  return (
    <div className="flex flex-col items-center gap-3 py-2">
      <button type="button" aria-label={en ? "Hold to talk" : "Mantén pulsado para hablar"} disabled={disabled || state === "sending"}
        onPointerDown={begin} onPointerUp={end} onPointerLeave={() => { if (recording || state === "starting") end(); }} onPointerCancel={end} onContextMenu={(e) => e.preventDefault()}
        className="relative flex h-32 w-32 touch-none select-none items-center justify-center rounded-full text-white transition-transform disabled:opacity-60 sm:h-36 sm:w-36"
        style={{ background: "#B42318", boxShadow: `0 0 0 ${10 + Math.round(level * 26)}px #FDECEC, 0 12px 30px rgba(180,35,24,.35)`, transform: recording ? "scale(1.05)" : "none" }}>
        {state === "sending" ? <Loader2 className="h-12 w-12 animate-spin" /> : <Mic className="h-14 w-14" />}
      </button>
      <div className="text-center">
        <div className="text-base font-extrabold" style={{ color: recording ? "#B42318" : "#111827" }}>
          {recording ? `● ${en ? "Recording" : "Grabando"} ${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")}` : state === "sending" ? (en ? "Sending…" : "Enviando…") : (en ? "Hold to talk" : "Mantén pulsado para hablar")}
        </div>
        <div className="text-xs text-[#5B6474]">{en ? "Release and it goes to every team. The type above applies." : "Suelta y se envía a todos los equipos, con el tipo elegido abajo."}</div>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

// ============================================================ Equipos y acceso
function Teams({ race, en, onChange }) {
  const [parts, setParts] = useState(null);
  const [copied, setCopied] = useState(false);
  const link = raceLink(race.code);
  const refresh = useCallback(async () => { try { setParts(await raceAdmin("participants", { race_id: race.id })); } catch { /* reintenta */ } }, [race.id]);
  useEffect(() => { refresh(); const t = setInterval(refresh, 10000); return () => clearInterval(t); }, [refresh]);

  const printQr = () => {
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>QR ${race.code}</title><style>body{font-family:Inter,system-ui,sans-serif;text-align:center;padding:40px;color:#111827}h1{margin:0 0 6px;font-size:30px}p{margin:4px 0;color:#5B6474;font-size:16px}.code{font-size:44px;font-weight:800;letter-spacing:.08em;color:#111827;margin-top:18px}svg{width:360px;height:360px;margin-top:22px}</style></head><body>
      <h1>${race.name.replace(/</g, "&lt;")}</h1><p>${en ? "Scan to follow the race in Track4Race" : "Escanea para seguir la carrera en Track4Race"}</p>${qrSvg(link)}
      <div class="code">${race.code}</div><p>${link}</p><p>${en ? "No account needed: type the code in «Race»." : "Sin cuenta: escribe el código en la pestaña «Carrera»."}</p><script>setTimeout(()=>print(),300)</script></body></html>`);
    w.document.close();
  };
  const active = (parts?.guests || []).filter((g) => !g.revoked);
  const online = active.filter((g) => g.online).length + (parts?.members || []).filter((m) => m.online).length;
  const total = active.length + (parts?.members || []).length;
  const ago = (iso) => (iso ? timeAgo(iso, en) : (en ? "not connected yet" : "sin conectar aún"));

  return (
    <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
      <section className={`${card} space-y-3`}>
        <h2 className="text-lg font-bold" style={heading}>{en ? "Team access" : "Acceso de los equipos"}</h2>
        <div className="flex justify-center"><img src={qrDataUrl(link)} alt={`QR ${race.code}`} className="h-48 w-48 rounded-2xl border border-[#E3E7ED]" /></div>
        <div className="text-center">
          <div className="text-xs text-[#5B6474]">{en ? "Race code" : "Código de la carrera"}</div>
          <div className="text-[34px] font-bold tracking-[0.08em]" style={heading}>{race.code}</div>
          <div className="break-all text-sm font-semibold text-[#1E5BB8]">{link.replace("https://", "")}</div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn} onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sin portapapeles */ } }}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? (en ? "Copied" : "Copiado") : (en ? "Copy link" : "Copiar enlace")}
          </button>
          <button type="button" className={btn} onClick={printQr}><Printer className="h-4 w-4" />{en ? "Print QR" : "QR para imprimir"}</button>
        </div>
        <button type="button" className={`${btn} w-full`} onClick={async () => {
          if (!window.confirm(en ? "Change the code? Teams already inside stay connected; the old code stops working." : "¿Cambiar el código? Los equipos que ya están dentro siguen conectados; el código antiguo deja de valer.")) return;
          const r = await raceAdmin("regenerate-code", { race_id: race.id }); onChange({ ...race, code: r.code });
        }}><RefreshCw className="h-4 w-4" />{en ? "Change code" : "Cambiar código"}</button>
        <p className="flex gap-2 rounded-xl bg-[#F3F5F8] p-3 text-xs leading-relaxed text-[#5B6474]"><Info className="mt-0.5 h-4 w-4 shrink-0" />{en ? `Access expires ${new Date(race.access_until).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.` : `El acceso caduca el ${new Date(race.access_until).toLocaleString("es-ES", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.`}</p>
      </section>

      <section className={`${card} min-w-0`}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-lg font-bold" style={heading}>{en ? "Teams" : "Equipos"}</h2>
          <span className="rounded-full bg-[#E7F6EC] px-2.5 py-1 text-xs font-bold text-[#15803D]">{online} {en ? "of" : "de"} {total} {en ? "connected" : "conectados"}</span>
          <button type="button" className={`${btn} h-9`} onClick={refresh} aria-label={en ? "Refresh" : "Actualizar"}><RefreshCw className="h-4 w-4" /></button>
        </div>
        {parts === null ? <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-[#5B6474]" /> : total === 0 ? (
          <p className="rounded-xl bg-[#F3F5F8] p-6 text-center text-sm text-[#5B6474]">{en ? "No team has entered yet. Share the code or the QR." : "Todavía no ha entrado ningún equipo. Comparte el código o el QR."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="text-left text-[11px] font-extrabold uppercase tracking-wider text-[#5B6474]"><th className="w-6 py-2" /><th className="py-2">{en ? "Team" : "Equipo"}</th><th className="py-2">{en ? "Enters with" : "Entra con"}</th><th className="py-2">{en ? "Device" : "Dispositivo"}</th><th className="py-2">{en ? "Last connection" : "Última conexión"}</th><th className="py-2" /></tr></thead>
              <tbody>
                {(parts.members || []).map((m) => (
                  <tr key={m.key} className="border-t border-[#EEF1F5]">
                    <td className="py-2.5"><span className={`block h-2.5 w-2.5 rounded-full ${m.online ? "bg-[#16A34A]" : "bg-[#C2C8D2]"}`} /></td>
                    <td className="py-2.5 font-bold">{m.email}</td>
                    <td className="py-2.5"><span className="rounded-full bg-[#E3ECF8] px-2 py-0.5 text-[11px] font-bold text-[#0F3D7A]">{en ? "Track4Race account" : "Cuenta Track4Race"}</span></td>
                    <td className="py-2.5 text-[#5B6474]">—</td>
                    <td className="py-2.5 tabular-nums text-[#5B6474]">{m.online ? (en ? "now" : "ahora") : ago(m.last_seen)}</td>
                    <td className="py-2.5 text-right"><button type="button" className="text-xs font-bold text-red-600" onClick={async () => { if (window.confirm(en ? "Remove this team from the race?" : "¿Quitar a este equipo de la carrera?")) { await raceAdmin("remove-member", { race_id: race.id, email: m.email }); refresh(); } }}>{en ? "Remove access" : "Quitar acceso"}</button></td>
                  </tr>
                ))}
                {(parts.guests || []).map((g) => (
                  <tr key={g.key} className={`border-t border-[#EEF1F5] ${g.revoked ? "opacity-45" : ""}`}>
                    <td className="py-2.5"><span className={`block h-2.5 w-2.5 rounded-full ${g.online && !g.revoked ? "bg-[#16A34A]" : "bg-[#C2C8D2]"}`} /></td>
                    <td className="py-2.5 font-bold">{g.team_name}</td>
                    <td className="py-2.5"><span className="rounded-full bg-[#F3F5F8] px-2 py-0.5 text-[11px] font-bold">{en ? "Code" : "Código"}</span></td>
                    <td className="py-2.5 text-[#5B6474]"><span className="inline-flex items-center gap-1"><Smartphone className="h-3.5 w-3.5" />{g.device || "—"}</span></td>
                    <td className="py-2.5 tabular-nums text-[#5B6474]">{g.revoked ? (en ? "access removed" : "acceso quitado") : g.online ? (en ? "now" : "ahora") : ago(g.last_seen)}</td>
                    <td className="py-2.5 text-right">{!g.revoked && <button type="button" className="text-xs font-bold text-red-600" onClick={async () => { if (window.confirm(en ? `Remove access for ${g.team_name}?` : `¿Quitar el acceso a ${g.team_name}?`)) { await raceAdmin("revoke-guest", { race_id: race.id, guest_id: g.id }); refresh(); } }}>{en ? "Remove access" : "Quitar acceso"}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 flex items-center gap-2 text-xs text-[#5B6474]"><Eye className="h-4 w-4" />{en ? "You see which teams are connected, never where their riders are." : "Ves qué equipos están conectados, nunca dónde están sus corredores."}</p>
      </section>
    </div>
  );
}
