import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronRight, Info, Megaphone, Mic, Pause, Play } from "lucide-react";

export const KIND_STYLE = {
  urg: { bg: "#FDECEC", fg: "#B42318", es: "Urgente", en: "Urgent", Icon: AlertTriangle },
  warn: { bg: "#FFF4E5", fg: "#92400E", es: "Aviso", en: "Notice", Icon: AlertTriangle },
  info: { bg: "#E3ECF8", fg: "#0F3D7A", es: "Info", en: "Info", Icon: Info },
};

export function timeAgo(iso, en) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 45) return en ? "just now" : "ahora";
  const m = Math.round(s / 60);
  if (m < 60) return en ? `${m} min ago` : `hace ${m} min`;
  return new Date(iso).toLocaleTimeString(en ? "en-GB" : "es-ES", { hour: "2-digit", minute: "2-digit" });
}
const clock = (iso, en) => new Date(iso).toLocaleTimeString(en ? "en-GB" : "es-ES", { hour: "2-digit", minute: "2-digit" });
const fmtSecs = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Reproductor de un mensaje de voz.
export function VoicePlayer({ src, duration, color = "#0F3D7A", compact = false }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const total = duration || 0;
  useEffect(() => () => ref.current?.pause(), []);
  const toggle = () => {
    if (!ref.current) {
      ref.current = new Audio(src);
      ref.current.addEventListener("timeupdate", () => setPos(ref.current.currentTime));
      ref.current.addEventListener("ended", () => { setPlaying(false); setPos(0); });
      ref.current.addEventListener("pause", () => setPlaying(false));
      ref.current.addEventListener("play", () => setPlaying(true));
    }
    if (ref.current.paused) ref.current.play().catch(() => {}); else ref.current.pause();
  };
  const bars = [6, 10, 16, 12, 20, 14, 8, 18, 22, 12, 9, 16, 20, 11, 7, 14, 18, 10, 6, 12];
  const progress = total ? pos / total : 0;
  return (
    <div className="flex items-center gap-2.5">
      <button type="button" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-label={playing ? "Pausa" : "Escuchar"}
        className={`flex shrink-0 items-center justify-center rounded-full text-white ${compact ? "h-7 w-7" : "h-9 w-9"}`} style={{ background: color }}>
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-[1px]" />}
      </button>
      {!compact && (
        <div className="flex h-6 items-center gap-[2px]" aria-hidden="true">
          {bars.map((h, i) => <span key={i} className="w-[3px] rounded-sm" style={{ height: h, background: i / bars.length < progress ? color : "#D9DEE6" }} />)}
        </div>
      )}
      <span className="text-xs tabular-nums text-[#5B6474]">{playing || pos ? `${fmtSecs(pos)} / ` : ""}{total ? fmtSecs(total) : ""}</span>
    </div>
  );
}

// Aviso grande arriba del mapa.
export function RaceMessageBanner({ message, en, audioUrl, currentKm, onAck, onDismiss }) {
  const style = KIND_STYLE[message.kind] || KIND_STYLE.info;
  const Icon = message.audio ? Mic : style.Icon;
  // Los que no son fijos se cierran solos a los 30 s.
  useEffect(() => {
    if (message.sticky) return undefined;
    const t = setTimeout(() => onDismiss(message.id), 30000);
    return () => clearTimeout(t);
  }, [message.id, message.sticky, onDismiss]);
  const ahead = message.km != null && Number.isFinite(currentKm) ? message.km - currentKm : null;
  return (
    <div role="alert" className="pointer-events-auto flex items-start gap-3 rounded-2xl border-[1.5px] bg-white p-3 shadow-[0_12px_30px_rgba(17,24,39,.2)] sm:p-3.5" style={{ borderColor: style.fg }}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: style.bg, color: style.fg }}><Icon className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-extrabold uppercase tracking-wide" style={{ color: style.fg }}>
          {en ? style.en : style.es} · {message.audio ? (en ? "Voice · " : "Voz · ") : ""}{en ? "Organisers" : "Organización"}
          <span className="font-medium normal-case tracking-normal text-[#5B6474]">
            {timeAgo(message.created_at, en)}{message.km != null ? ` · km ${message.km}` : ""}{ahead != null && ahead > 0.05 ? ` · ${en ? "in" : "a"} ${ahead.toFixed(1)} km` : ""}
          </span>
        </div>
        {message.audio ? (
          <div className="mt-1.5 space-y-1.5">
            <VoicePlayer src={audioUrl(message.id)} duration={message.audio.duration} color={style.fg} />
            {(message.transcript || message.text) && <p className="text-[13.5px] leading-snug text-[#111827]">{message.transcript || message.text}</p>}
          </div>
        ) : (
          <p className="mt-0.5 text-[15px] font-semibold leading-snug text-[#111827]">{message.text}</p>
        )}
      </div>
      <button type="button" onClick={() => (message.sticky ? onAck(message.id) : onDismiss(message.id))}
        className="h-10 shrink-0 rounded-xl px-3.5 text-sm font-bold text-white" style={{ background: style.fg }}>
        {en ? "Got it" : "Entendido"}
      </button>
    </div>
  );
}

// Historial en la barra lateral (plegable).
export function RaceMessageList({ messages, en, audioUrl, collapsed, onToggle, connected = true }) {
  return (
    <div className="border-b border-slate-200">
      <div className="bg-slate-100 p-1 sm:p-2">
        <h3 className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
          <button type="button" onClick={onToggle} aria-expanded={!collapsed} className="flex min-h-[32px] flex-1 items-center gap-2 text-left uppercase tracking-wider">
            <ChevronRight className={`h-3 w-3 transition-transform sm:h-4 sm:w-4 ${collapsed ? "" : "rotate-90"}`} />
            <Megaphone className="h-3.5 w-3.5" />{en ? "Race messages" : "Mensajes de carrera"}
            {messages.length > 0 && <span className="rounded-full bg-[#E3ECF8] px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-[#0F3D7A]">{messages.length}</span>}
          </button>
          {!connected && <span className="text-[10px] normal-case tracking-normal text-amber-600">{en ? "reconnecting…" : "reconectando…"}</span>}
        </h3>
      </div>
      {!collapsed && (
        <div className="max-h-[38vh] overflow-y-auto overscroll-contain bg-white px-2 sm:px-3">
          {messages.length === 0 && <p className="py-3 text-center text-xs text-[#5B6474]">{en ? "No messages from the organisers yet." : "Aún no hay mensajes de la organización."}</p>}
          {messages.map((m) => {
            const style = KIND_STYLE[m.kind] || KIND_STYLE.info;
            const Icon = m.audio ? Mic : style.Icon;
            return (
              <div key={m.id} className="flex gap-2.5 border-t border-[#EEF1F5] py-2 first:border-t-0">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px]" style={{ background: style.bg, color: style.fg }}><Icon className="h-[15px] w-[15px]" /></span>
                <div className="min-w-0 flex-1">
                  {m.audio && <VoicePlayer src={audioUrl(m.id)} duration={m.audio.duration} color={style.fg} compact />}
                  {(m.text || m.transcript) && <p className="text-[13px] font-semibold leading-snug text-[#111827]">{m.audio ? (m.transcript || m.text) : m.text}</p>}
                  <p className="mt-0.5 text-[11px] tabular-nums text-[#5B6474]">{clock(m.created_at, en)}{m.km != null ? ` · km ${m.km}` : ""}{m.acked_by_me ? ` · ${en ? "confirmed" : "confirmado"}` : ""}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
