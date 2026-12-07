import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity, ChevronRight, Flag, Map as MapIcon, MapPin, PenLine, Route, Settings, Smartphone, Upload, UserCheck, Users,
} from "lucide-react";
import { GpxTrack, Runner, User } from "@/entities/all";
import { useAuth } from "@/lib/AuthContext";
import { useLanguage } from "@/lib/LanguageContext";
import { createPageUrl } from "@/utils";
import { raceAdmin, raceDates } from "@/lib/raceSession";
import { raceStatus } from "@/pages/RaceOrganizer";

// Panel del administrador principal: lo primero que ve al entrar.
const heading = { fontFamily: "'Space Grotesk', Inter, sans-serif" };

const SECTIONS = [
  {
    es: "En carrera", en: "Racing",
    items: [
      { page: "Navigation", icon: MapIcon, es: "Mapa y navegación", en: "Map & navigation", des: "Ruta activa, corredores, viento y lluvia", den: "Active route, riders, wind and rain", tone: "navy" },
      { page: "RaceOrganizer", icon: Flag, es: "Carreras", en: "Races", des: "Crear carreras, organizadores y mensajes", den: "Races, organisers and messages", tone: "amber" },
      { page: "CompanionTracking", icon: Activity, es: "Seguimiento", en: "Tracking", des: "Todos los corredores en directo", den: "All riders live" },
    ],
  },
  {
    es: "Rutas", en: "Routes",
    items: [
      { page: "Routes", icon: Route, es: "Biblioteca de rutas", en: "Route library", des: "Activar, compartir y borrar rutas", den: "Activate, share and delete routes" },
      { page: "UploadGpxPage", icon: Upload, es: "Subir GPX", en: "Upload GPX", des: "Añadir una ruta desde un archivo", den: "Add a route from a file" },
      { page: "RoutePlanner", icon: PenLine, es: "Crear ruta", en: "Create route", des: "Dibujar una ruta sobre el mapa", den: "Draw a route on the map" },
      { page: "Management", icon: MapPin, es: "POIs y tipos", en: "POIs & types", des: "Puntos de interés de cada ruta e iconos", den: "Points of interest and icons" },
    ],
  },
  {
    es: "Equipos y dispositivos", en: "Teams & devices",
    items: [
      { page: "RunnerManagement", icon: UserCheck, es: "Corredores y equipos", en: "Riders & teams", des: "Corredores, equipos y sensores", den: "Riders, teams and sensors" },
      { page: "RunnerManagement?tab=devices", icon: Smartphone, es: "Dispositivos GPS", en: "GPS devices", des: "Localizadores, iPhones y batería", den: "Trackers, iPhones and battery" },
      { page: "UserManagement", icon: Users, es: "Usuarios", en: "Users", des: "Permisos, accesos a rutas y equipos", den: "Permissions, route and team access" },
    ],
  },
  {
    es: "Sistema", en: "System",
    items: [
      { page: "AppSettings", icon: Settings, es: "Configuración", en: "Settings", des: "Ajustes generales de la app", den: "General app settings" },
    ],
  },
];

const TONES = {
  navy: { bg: "#0F3D7A", fg: "#FFFFFF", sub: "rgba(255,255,255,.78)", icon: "rgba(255,255,255,.16)", iconFg: "#FFFFFF" },
  amber: { bg: "#FFF7EA", fg: "#111827", sub: "#5B6474", icon: "#FFF1D6", iconFg: "#8A4B00", border: "#F2C27B" },
  plain: { bg: "#FFFFFF", fg: "#111827", sub: "#5B6474", icon: "#E3ECF8", iconFg: "#0F3D7A", border: "#E3E7ED" },
};

export default function AdminHome() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const en = language === "en";
  const [stats, setStats] = useState({});
  const [races, setRaces] = useState([]);

  useEffect(() => {
    GpxTrack.list().then((t) => setStats((s) => ({ ...s, routes: t.length, active: t.find((x) => x.is_active)?.name }))).catch(() => {});
    Runner.list().then((r) => setStats((s) => ({ ...s, runners: r.length }))).catch(() => {});
    User.list().then((u) => setStats((s) => ({ ...s, users: u.length }))).catch(() => {});
    raceAdmin("list").then((r) => setRaces(r.races || [])).catch(() => {});
  }, []);

  const live = races.filter((r) => raceStatus(r) === "live");
  const upcoming = races.filter((r) => raceStatus(r) === "upcoming");
  const first = String(user?.full_name || "").split(" ")[0];

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-8">
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold uppercase tracking-wider text-[#1E5BB8]">{en ? "Main administrator" : "Administrador principal"}</div>
          <h1 className="text-[28px] font-bold leading-tight sm:text-[32px]" style={heading}>{first ? (en ? `Hi, ${first}` : `Hola, ${first}`) : (en ? "Control panel" : "Panel de control")}</h1>
          <p className="mt-1 text-sm text-[#5B6474]">{stats.active ? `${en ? "Active route" : "Ruta activa"}: ${stats.active}` : (en ? "No active route" : "Ninguna ruta activa")}</p>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {[[en ? "Races" : "Carreras", races.length], [en ? "Routes" : "Rutas", stats.routes], [en ? "Riders" : "Corredores", stats.runners], [en ? "Users" : "Usuarios", stats.users]].map(([label, value]) => (
            <div key={label} className="min-w-[78px] rounded-2xl border border-[#E3E7ED] bg-white px-3 py-2">
              <div className="text-[11px] text-[#5B6474]">{label}</div>
              <div className="text-xl font-bold tabular-nums" style={heading}>{value ?? "–"}</div>
            </div>
          ))}
        </div>
      </div>

      {(live.length > 0 || upcoming.length > 0) && (
        <div className="mb-6 space-y-2">
          {[...live, ...upcoming].slice(0, 3).map((r) => (
            <Link key={r.id} to={`${createPageUrl("RaceOrganizer")}?race=${r.id}`} className="flex items-center gap-3 rounded-2xl border border-[#F2C27B] bg-[#FFF7EA] p-3 hover:bg-[#FFEFD6]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FFF1D6] text-[#8A4B00]"><Flag className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{r.name}</div>
                <div className="text-xs text-[#5B6474]">{[raceDates(r, en), `${r.stages.length} ${en ? "stages" : "etapas"}`, `${en ? "code" : "código"} ${r.code}`].filter(Boolean).join(" · ")}</div>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${raceStatus(r) === "live" ? "bg-[#E7F6EC] text-[#15803D]" : "bg-white text-[#0F3D7A]"}`}>{raceStatus(r) === "live" ? `● ${en ? "Live" : "En curso"}` : (en ? "Upcoming" : "Próxima")}</span>
              <ChevronRight className="h-5 w-5 text-[#8A4B00]" />
            </Link>
          ))}
        </div>
      )}

      <div className="space-y-6">
        {SECTIONS.map((section) => (
          <section key={section.es}>
            <h2 className="mb-2.5 text-xs font-extrabold uppercase tracking-wider text-[#5B6474]">{en ? section.en : section.es}</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {section.items.map((item) => {
                const tone = TONES[item.tone || "plain"];
                const Icon = item.icon;
                const [page, query] = item.page.split("?");
                return (
                  <Link key={item.page} to={`${createPageUrl(page)}${query ? `?${query}` : ""}`}
                    className="group flex min-h-[92px] items-center gap-4 rounded-[18px] p-4 shadow-sm transition-transform hover:-translate-y-0.5"
                    style={{ background: tone.bg, color: tone.fg, border: tone.border ? `1px solid ${tone.border}` : "none" }}>
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px]" style={{ background: tone.icon, color: tone.iconFg }}><Icon className="h-6 w-6" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-bold">{en ? item.en : item.es}</span>
                      <span className="mt-0.5 block text-[13px] leading-snug" style={{ color: tone.sub }}>{en ? item.den : item.des}</span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 opacity-60 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
