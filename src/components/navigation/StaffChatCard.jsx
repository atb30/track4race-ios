import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, Loader2, MessageSquare, Mic, Send, WifiOff, X } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { API_BASE_URL } from "@/lib/api-base";
import { recorderSupported, startRecording } from "@/components/race/VoiceRecorder";
import { VoicePlayer } from "@/components/race/RaceMessageViews";
import DraggablePanel from "./DraggablePanel";

// Ventana flotante de un miembro del staff en la navegación: conversación con
// la dirección dentro de la carrera (texto, mensajes rápidos y voz), guardada
// en el iPad para seguir viéndola sin cobertura.

const POLL_MS = 3000;
const cacheKey = (deviceId, raceKey) => `track4race:staff-chat:${deviceId}:${raceKey || "-"}`;
const readCache = (key) => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
const writeCache = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin almacenamiento */ } };
const token = () => { try { return localStorage.getItem("mirat_access_token") || ""; } catch { return ""; } };

// Carrera de la conversación: la carrera de la ruta activa o, si no es de una
// carrera, la ruta de ese día.
export function staffRaceKey(track) {
  if (!track) return "";
  if (track.race_id) return `race:${track.race_id}`;
  return track.id ? `route:${track.id}:${new Date().toISOString().slice(0, 10)}` : "";
}

const invoke = async (data) => (await base44.functions.invoke("staffChat", data)).data;
export const fetchStaffSummary = (deviceIds) => invoke({ action: "summary", deviceIds });

// Tono corto al llegar un mensaje del staff.
export function staffTone() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.16].forEach((at) => {
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = "sine"; osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.13);
      osc.connect(gain).connect(ctx.destination); osc.start(ctx.currentTime + at); osc.stop(ctx.currentTime + at + 0.14);
    });
    setTimeout(() => ctx.close().catch(() => {}), 600);
  } catch { /* sin audio */ }
}

function useStaffConversation(deviceId, raceKey) {
  const key = cacheKey(deviceId, raceKey);
  const cached = readCache(key);
  const [messages, setMessages] = useState(cached?.messages || []);
  const [pending, setPending] = useState(cached?.pending || []); // enviados sin cobertura
  const [quick, setQuick] = useState(cached?.quick || []);
  const [member, setMember] = useState(cached?.member || null);
  const [online, setOnline] = useState(true);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const refresh = useCallback(async () => {
    try {
      // Primero lo que quedó sin enviar.
      for (const item of pendingRef.current) {
        await invoke({ action: "send", deviceId, race_key: raceKey, kind: item.kind, text: item.text });
        setPending((list) => list.filter((p) => p.localId !== item.localId));
      }
      const unread = messages.filter((m) => m.from === "staff" && !m.read_at).map((m) => m.id);
      const data = await invoke({ deviceId, race_key: raceKey, read: unread });
      setMessages(data.messages || []); setQuick(data.quick || []); setMember(data.member || null); setOnline(true);
    } catch {
      setOnline(false);
    }
  }, [deviceId, raceKey, messages]);

  useEffect(() => { writeCache(key, { messages, pending, quick, member }); }, [key, messages, pending, quick, member]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    refreshRef.current();
    const timer = window.setInterval(() => refreshRef.current(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [deviceId, raceKey]);

  const send = useCallback(async (payload) => {
    try {
      const data = await invoke({ action: "send", deviceId, race_key: raceKey, ...payload });
      setMessages((list) => [...list, data.message]); setOnline(true);
      return true;
    } catch {
      if (payload.audio_base64) return false; // la voz no se guarda para más tarde
      setPending((list) => [...list, { localId: `${Date.now()}-${Math.random()}`, kind: payload.kind, text: payload.text, created_at: new Date().toISOString() }]);
      setOnline(false);
      return true;
    }
  }, [deviceId, raceKey]);

  return { messages, pending, quick, member, online, send };
}

export function HoldToTalk({ en, onRecorded }) {
  const [state, setState] = useState("idle");
  const [secs, setSecs] = useState(0);
  const [error, setError] = useState("");
  const rec = useRef(null);
  const timer = useRef(null);
  const wantStop = useRef(false);
  const begin = async (event) => {
    event.preventDefault();
    if (state !== "idle") return;
    setError(""); wantStop.current = false; setState("starting");
    try {
      rec.current = await startRecording({ lang: en ? "en-GB" : "es-ES" });
      setState("recording"); setSecs(0);
      const t0 = Date.now();
      timer.current = setInterval(() => { const s = (Date.now() - t0) / 1000; setSecs(s); if (s >= 120) end(); }, 200);
      if (wantStop.current) end();
    } catch {
      setState("idle"); setError(en ? "Microphone not available." : "No se puede usar el micrófono.");
    }
  };
  const end = async () => {
    if (!rec.current) { wantStop.current = true; return; }
    clearInterval(timer.current);
    const r = rec.current; rec.current = null;
    setState("sending");
    const result = await r.stop();
    if (result.duration < 0.8) { setState("idle"); setError(en ? "Too short: hold while you talk." : "Muy corto: mantén pulsado mientras hablas."); return; }
    const ok = await onRecorded(result);
    if (!ok) setError(en ? "No coverage: the voice message was not sent." : "Sin cobertura: el mensaje de voz no se ha enviado.");
    setState("idle");
  };
  useEffect(() => () => { clearInterval(timer.current); rec.current?.cancel(); }, []);
  if (!recorderSupported()) return null;
  const recording = state === "recording";
  return (
    <div className="flex items-center gap-3">
      <button type="button" data-no-drag aria-label={en ? "Hold to talk" : "Mantén pulsado para hablar"} disabled={state === "sending"}
        onPointerDown={begin} onPointerUp={end} onPointerLeave={() => { if (recording || state === "starting") end(); }} onPointerCancel={end} onContextMenu={(e) => e.preventDefault()}
        className="flex h-14 w-14 shrink-0 touch-none select-none items-center justify-center rounded-full bg-[#B42318] text-white shadow-lg transition-transform"
        style={{ transform: recording ? "scale(1.08)" : "none", boxShadow: recording ? "0 0 0 8px rgba(180,35,24,.25)" : undefined }}>
        {state === "sending" ? <Loader2 className="h-6 w-6 animate-spin" /> : <Mic className="h-6 w-6" />}
      </button>
      <div className="min-w-0 text-[12px] leading-tight">
        <div className="font-bold" style={{ color: recording ? "#FCA5A5" : "#fff" }}>
          {recording ? `● ${en ? "Recording" : "Grabando"} ${Math.floor(secs)} s` : state === "sending" ? (en ? "Sending…" : "Enviando…") : (en ? "Hold to talk" : "Mantén pulsado y habla")}
        </div>
        <div className="text-slate-400">{error || (en ? "Release to send" : "Suelta para enviar")}</div>
      </div>
    </div>
  );
}

function Bubble({ message, en, deviceId }) {
  const mine = message.from === "director";
  const time = new Date(message.created_at).toLocaleTimeString(en ? "en-GB" : "es-ES", { hour: "2-digit", minute: "2-digit" });
  const audioSrc = message.audio ? `${API_BASE_URL}/api/staff-chat/audio/${message.id}?device=${encodeURIComponent(deviceId)}&access_token=${encodeURIComponent(token())}` : null;
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13px] leading-snug ${mine ? "rounded-br-md bg-[#0F3D7A] text-white" : "rounded-bl-md bg-white/10 text-white"} ${message.pendingSend ? "opacity-60" : ""}`}>
        {!mine && message.author && <div className="mb-0.5 text-[10px] font-semibold text-slate-300">{message.author}</div>}
        {audioSrc && <VoicePlayer src={audioSrc} duration={message.audio.duration} color={mine ? "#2563EB" : "#B42318"} compact />}
        {message.text && <div className={message.kind === "quick" ? "font-semibold" : ""}>{message.text}</div>}
        <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-slate-300">
          {time}
          {mine && (message.pendingSend ? <span>· {en ? "not sent" : "sin enviar"}</span>
            : message.read_at ? <CheckCheck className="h-3 w-3 text-sky-300" aria-label={en ? "Read" : "Leído"} />
            : message.delivered_at ? <CheckCheck className="h-3 w-3" aria-label={en ? "Delivered" : "Entregado"} />
            : <Check className="h-3 w-3" aria-label={en ? "Sent" : "Enviado"} />)}
        </div>
      </div>
    </div>
  );
}

export default function StaffChatCard({ member, raceKey, index = 0, onClose, language = "es" }) {
  const en = language === "en";
  const deviceId = String(member.device_imei || "").toUpperCase();
  const { messages, pending, quick, online, send } = useStaffConversation(deviceId, raceKey);
  const [composer, setComposer] = useState(false);
  const [text, setText] = useState("");
  const listRef = useRef(null);
  const all = useMemo(() => [...messages, ...pending.map((p) => ({ ...p, id: p.localId, from: "director", pendingSend: true }))], [messages, pending]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [all.length, composer]);

  const sendText = async (value, kind = "text") => {
    const body = String(value || "").trim();
    if (!body) return;
    await send({ kind, text: body });
    if (kind === "text") setText("");
  };
  const age = Number.isFinite(member.position_age_seconds) ? member.position_age_seconds : null;
  const live = age !== null && age < 30;

  return (
    <DraggablePanel
      storageKey={`track4race:staff-card:${deviceId}`}
      language={language}
      panelClassName="z-[1004]"
      defaultLayout={{ x: 12 + index * 22, y: 110 + index * 40, width: 340, scale: 1 }}
    >
      <div className="relative flex max-h-[70vh] flex-col overflow-hidden rounded-2xl bg-slate-900/95 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-md">
        <span className="absolute inset-y-0 left-0 w-1.5 bg-[#B42318]" aria-hidden="true" />
        {/* Cabecera */}
        <div className="flex items-center gap-2 pl-4 pr-1.5 pt-1.5 pb-1">
          <span className={`h-2 w-2 shrink-0 rounded-full ${live ? "bg-emerald-400" : "bg-slate-500"}`} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-tight">{member.user_name || member.device_name}</p>
            <p className="truncate text-[11px] text-slate-400">Staff{member.staff_role ? ` · ${member.staff_role}` : ""}{Number.isFinite(member.speed) ? ` · ${Math.round(member.speed)} km/h` : ""}</p>
          </div>
          {!online && <span className="flex items-center gap-1 text-[10px] text-amber-300"><WifiOff className="h-3 w-3" />{en ? "offline" : "sin cobertura"}</span>}
          <button type="button" data-no-drag onClick={onClose} aria-label={en ? "Close" : "Cerrar"} className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        {/* Histórico de la carrera */}
        <div ref={listRef} data-no-drag className="min-h-[90px] flex-1 space-y-1.5 overflow-y-auto px-3 py-2" style={{ maxHeight: composer ? 220 : 320 }}>
          {all.length === 0
            ? <p className="py-4 text-center text-[12px] text-slate-400">{en ? "No messages in this race yet." : "Aún no hay mensajes en esta carrera."}</p>
            : all.map((m) => <Bubble key={m.id} message={m} en={en} deviceId={deviceId} />)}
        </div>
        {/* Botón rojo: abre el envío de mensajes */}
        {composer ? (
          <div data-no-drag className="space-y-2 border-t border-white/10 px-3 py-2.5">
            <HoldToTalk en={en} onRecorded={(r) => send({ audio_base64: r.base64, audio_mime: r.mime, audio_duration: r.duration, text: r.transcript || "" })} />
            <div className="flex flex-wrap gap-1.5">
              {quick.map((q) => (
                <button key={q} type="button" onClick={() => sendText(q, "quick")} className="rounded-full bg-white/10 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-white/20">{q}</button>
              ))}
            </div>
            <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); sendText(text); }}>
              <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={en ? "Write a message…" : "Escribe un mensaje…"}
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
    </DraggablePanel>
  );
}
