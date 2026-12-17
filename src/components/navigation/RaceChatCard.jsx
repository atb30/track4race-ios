import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, MessageSquare, Send, WifiOff, X } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { API_BASE_URL } from "@/lib/api-base";
import { VoicePlayer } from "@/components/race/RaceMessageViews";
import DraggablePanel from "./DraggablePanel";
import { HoldToTalk } from "./StaffChatCard";

// Chat de carrera: una sola conversación por track con la dirección y todo el
// staff del equipo (texto, mensajes rápidos y voz). Se guarda en el iPad para
// seguir viéndola sin cobertura.

const POLL_MS = 3000;
const cacheKey = (raceKey) => `track4race:race-chat:${raceKey || "-"}`;
const readCache = (key) => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
const writeCache = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin almacenamiento */ } };
const token = () => { try { return localStorage.getItem("mirat_access_token") || ""; } catch { return ""; } };

const invoke = async (data) => (await base44.functions.invoke("raceChat", data)).data;
export const fetchRaceChatSummary = (raceKey, teamIds) => invoke({ action: "summary", race_key: raceKey, team_ids: teamIds });

function useRaceChat(raceKey, teamIds, active = true) {
  const key = cacheKey(raceKey);
  const cached = readCache(key);
  const [messages, setMessages] = useState(cached?.messages || []);
  const [pending, setPending] = useState(cached?.pending || []); // enviados sin cobertura
  const [quick, setQuick] = useState(cached?.quick || []);
  const [online, setOnline] = useState(true);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const teamKey = (teamIds || []).join(",");

  const refresh = useCallback(async () => {
    try {
      for (const item of pendingRef.current) {
        await invoke({ action: "send", race_key: raceKey, team_ids: teamIds, kind: item.kind, text: item.text });
        setPending((list) => list.filter((p) => p.localId !== item.localId));
      }
      const unread = messages.filter((m) => m.from === "staff" && !m.read_at).map((m) => m.id);
      const data = await invoke({ race_key: raceKey, team_ids: teamIds, read: unread });
      setMessages(data.messages || []); setQuick(data.quick || []); setOnline(true);
    } catch {
      setOnline(false);
    }
  }, [raceKey, teamKey, messages]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { writeCache(key, { messages, pending, quick }); }, [key, messages, pending, quick]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!active) return undefined;
    refreshRef.current();
    const timer = window.setInterval(() => refreshRef.current(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [raceKey, teamKey, active]);

  const send = useCallback(async (payload) => {
    try {
      const data = await invoke({ action: "send", race_key: raceKey, team_ids: teamIds, ...payload });
      setMessages((list) => [...list, ...(data.messages || [data.message])]); setOnline(true);
      return true;
    } catch {
      if (payload.audio_base64) return false; // la voz no se guarda para más tarde
      setPending((list) => [...list, { localId: `${Date.now()}-${Math.random()}`, kind: payload.kind, text: payload.text, created_at: new Date().toISOString() }]);
      setOnline(false);
      return true;
    }
  }, [raceKey, teamKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return { messages, pending, quick, online, send };
}

function Bubble({ message, en }) {
  const mine = message.from === "director";
  const time = new Date(message.created_at).toLocaleTimeString(en ? "en-GB" : "es-ES", { hour: "2-digit", minute: "2-digit" });
  const audioSrc = message.audio ? `${API_BASE_URL}/api/race-chat/audio/${message.id}?access_token=${encodeURIComponent(token())}` : null;
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13px] leading-snug ${mine ? "rounded-br-md bg-[#0F3D7A]/90 text-white" : "rounded-bl-md bg-black/55 text-white"} ${message.pendingSend ? "opacity-60" : ""}`}>
        {message.author && (
          <div className={`mb-0.5 text-[10px] font-semibold ${mine ? "text-sky-200" : "text-rose-200"}`}>
            {message.author}{!mine && message.role ? ` · ${message.role}` : ""}
          </div>
        )}
        {audioSrc && <VoicePlayer src={audioSrc} duration={message.audio.duration} color={mine ? "#2563EB" : "#B42318"} compact />}
        {message.text && <div className={message.kind === "quick" ? "font-semibold" : ""}>{message.text}</div>}
        <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-slate-300">
          {time}
          {mine && (message.pendingSend ? <span>· {en ? "not sent" : "sin enviar"}</span>
            : message.read_at ? <span className="flex items-center gap-0.5 text-sky-300"><CheckCheck className="h-3 w-3" />{message.read_count > 1 ? message.read_count : ""}</span>
            : message.delivered_at ? <CheckCheck className="h-3 w-3" aria-label={en ? "Delivered" : "Entregado"} />
            : <Check className="h-3 w-3" aria-label={en ? "Sent" : "Enviado"} />)}
        </div>
      </div>
    </div>
  );
}

// Contenido del chat de carrera (cabecera, mensajes y envío).
function RaceChatBody({ raceKey, teamIds, staffCount = 0, title, onClose, language = "es", active = true, fill = false }) {
  const en = language === "en";
  const { messages, pending, quick, online, send } = useRaceChat(raceKey, teamIds, active);
  const [composer, setComposer] = useState(false);
  const [text, setText] = useState("");
  const listRef = useRef(null);
  const all = useMemo(() => [...messages, ...pending.map((p) => ({ ...p, id: p.localId, from: "director", pendingSend: true }))], [messages, pending]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [all.length, composer, active]);

  const sendText = async (value, kind = "text") => {
    const body = String(value || "").trim();
    if (!body) return;
    await send({ kind, text: body });
    if (kind === "text") setText("");
  };

  return (
      <div className={`relative flex ${fill ? "h-full bg-slate-900/50 backdrop-blur-[3px]" : "max-h-[70vh] bg-slate-900/95 backdrop-blur-md"} flex-col overflow-hidden rounded-2xl text-white shadow-2xl ring-1 ring-white/10`}>
        <span className="absolute inset-y-0 left-0 w-1.5 bg-[#B42318]" aria-hidden="true" />
        <div className="flex items-center gap-2 pl-4 pr-1.5 pt-1.5 pb-1">
          <MessageSquare className="h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-tight">{en ? "Race chat" : "Chat de carrera"}</p>
            <p className="truncate text-[11px] text-slate-400">{title ? `${title} · ` : ""}{en ? `Staff: ${staffCount}` : `Staff: ${staffCount}`}</p>
          </div>
          {!online && <span className="flex items-center gap-1 text-[10px] text-amber-300"><WifiOff className="h-3 w-3" />{en ? "offline" : "sin cobertura"}</span>}
          <button type="button" data-no-drag onClick={onClose} aria-label={en ? "Close" : "Cerrar"} className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div ref={listRef} data-no-drag className="min-h-[90px] flex-1 space-y-1.5 overflow-y-auto px-3 py-2" style={fill ? undefined : { maxHeight: composer ? 240 : 360 }}>
          {all.length === 0
            ? <p className="py-4 text-center text-[12px] text-slate-400">{en ? "No messages in this race yet." : "Aún no hay mensajes en esta carrera."}</p>
            : all.map((m) => <Bubble key={m.id} message={m} en={en} />)}
        </div>
        {composer ? (
          <div data-no-drag className="space-y-2 border-t border-white/10 px-3 py-2.5">
            <HoldToTalk en={en} onRecorded={(r) => send({ audio_base64: r.base64, audio_mime: r.mime, audio_duration: r.duration, text: r.transcript || "" })} />
            <div className="flex flex-wrap gap-1.5">
              {quick.map((q) => (
                <button key={q} type="button" onClick={() => sendText(q, "quick")} className="rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-white/20">{q}</button>
              ))}
            </div>
            <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); sendText(text); }}>
              <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={en ? "Write to all the staff…" : "Escribe a todo el staff…"}
                className="min-w-0 flex-1 rounded-full bg-white px-3 py-2 text-[13px] text-slate-900 outline-none" />
              <button type="submit" disabled={!text.trim()} aria-label={en ? "Send" : "Enviar"} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F3D7A] text-white disabled:opacity-40"><Send className="h-4 w-4" /></button>
            </form>
            <button type="button" onClick={() => setComposer(false)} className="w-full text-center text-[11px] text-slate-400">{en ? "Hide" : "Ocultar"}</button>
          </div>
        ) : (
          <div className="flex justify-end px-3 pb-3 pt-1">
            <button type="button" data-no-drag onClick={() => setComposer(true)}
              className="flex items-center gap-2 rounded-full bg-[#B42318] px-4 py-2.5 text-[13px] font-bold text-white shadow-lg hover:bg-[#9B1C12]">
              <MessageSquare className="h-4 w-4" />{en ? "Message" : "Mensaje"}
            </button>
          </div>
        )}
      </div>
  );
}

export default function RaceChatCard(props) {
  return (
    <DraggablePanel
      storageKey="track4race:race-chat-card"
      language={props.language}
      panelClassName="z-[1004]"
      defaultLayout={{ x: 12, y: 110, width: 360, scale: 1 }}
    >
      <RaceChatBody {...props} />
    </DraggablePanel>
  );
}

/**
 * Pestaña fina pegada a la barra lateral derecha: al tocarla, el chat de
 * carrera se desliza desde la derecha. Con mensajes sin leer parpadea en rojo
 * hasta que se abre; al plegarlo vuelve a su color.
 */
export function RaceChatDrawer({ open, onToggle, unread = 0, ...props }) {
  const en = props.language === "en";
  const alert = unread > 0 && !open;
  // Deslizar: hacia la izquierda abre, hacia la derecha cierra (en la pestaña o
  // en el chat). Un toque en la pestaña abre o cierra.
  const swipe = useRef(null);
  const onDown = (event) => {
    if (event.target.closest("input, textarea, [data-no-swipe]")) return;
    swipe.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const onMove = (event) => {
    const s = swipe.current;
    if (s && Math.abs(event.clientX - s.x) > 12) s.moved = true;
  };
  const onUp = (event, fromTab) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s) return;
    const dx = event.clientX - s.x, dy = event.clientY - s.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0 && !open) onToggle();
      if (dx > 0 && open) onToggle();
      return;
    }
    if (fromTab && !s.moved) onToggle();
  };
  return (
    <div
      className="pointer-events-none absolute right-0 z-[1005] flex items-stretch transition-transform duration-300 ease-out"
      style={{ top: 64, bottom: "calc(var(--t4r-profile-h, 0px) + 8px)", width: "min(380px, calc(100% - 40px))", transform: open ? "translateX(0)" : "translateX(calc(100% - 26px))" }}
    >
      <button
        type="button"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(event) => onUp(event, true)}
        onPointerCancel={() => { swipe.current = null; }}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onToggle(); } }}
        style={{ touchAction: "none" }}
        aria-expanded={open}
        aria-label={open ? (en ? "Hide race chat" : "Ocultar chat de carrera") : (en ? "Open race chat" : "Abrir chat de carrera")}
        className={`pointer-events-auto my-auto flex h-36 w-[26px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-l-lg border border-r-0 shadow-lg ${alert ? "t4r-chat-tab-alert border-[#B42318] text-white" : open ? "border-slate-700 bg-slate-900 text-white" : "border-[#D7DCE3] bg-white text-[#B42318]"}`}
      >
        <MessageSquare className="h-3.5 w-3.5" />
        <span className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}>{en ? "Chat" : "Chat"}</span>
        {unread > 0 && <span className="rounded-full bg-white px-1 text-[10px] font-bold leading-4 text-[#B42318]">{unread}</span>}
      </button>
      <div
        className="pointer-events-auto min-w-0 flex-1"
        aria-hidden={!open}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(event) => onUp(event, false)}
        onPointerCancel={() => { swipe.current = null; }}
        style={{ touchAction: "pan-y" }}
      >
        <RaceChatBody {...props} onClose={onToggle} active={open} fill />
      </div>
    </div>
  );
}
