import { useCallback, useEffect, useRef, useState } from "react";
import { raceAudioUrl, raceMark, raceState } from "@/lib/raceSession";

// Mensajes de la organización en directo (cada 4 s; cada 15 s si la pestaña
// está oculta). Devuelve la lista, el mensaje a mostrar en el aviso y las
// acciones de confirmar / cerrar.
const POLL_MS = 4000;
const HIDDEN_POLL_MS = 15000;
const FRESH_MS = 15 * 60 * 1000;   // un aviso nuevo se muestra si tiene menos de 15 min
const STICKY_MS = 3 * 3600 * 1000; // un urgente sin confirmar sigue en pantalla hasta 3 h

// ---- sonido -----------------------------------------------------------------
// iOS/Safari solo deja sonar audio después de un toque: se "desbloquea" con el
// primer toque en la pantalla.
let audioCtx = null;
let unlocked = false;
function unlockAudio() {
  if (unlocked) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) { audioCtx = audioCtx || new Ctx(); audioCtx.resume?.(); }
    const a = new Audio();
    a.muted = true;
    a.play?.().catch(() => {});
    unlocked = true;
  } catch { /* sin audio */ }
}
if (typeof window !== "undefined") {
  ["pointerdown", "touchend", "keydown"].forEach((ev) => window.addEventListener(ev, unlockAudio, { once: false, passive: true }));
}
export function playAlertTone(kind = "info") {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    const ctx = audioCtx;
    const notes = kind === "urg" ? [880, 660, 880, 660] : kind === "warn" ? [740, 988] : [988];
    notes.forEach((freq, i) => {
      const t = ctx.currentTime + i * 0.22;
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = "sine"; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t); osc.stop(t + 0.21);
    });
    navigator.vibrate?.(kind === "urg" ? [200, 100, 200] : 120);
  } catch { /* sin sonido */ }
}

export default function useRaceMessages({ raceId, enabled = true }) {
  const [messages, setMessages] = useState([]); // más nuevos primero
  const [race, setRace] = useState(null);
  const [connected, setConnected] = useState(true);
  const [denied, setDenied] = useState(false);
  const [current, setCurrent] = useState(null);
  const sinceRef = useRef(null);
  const announced = useRef(new Set());
  const dismissed = useRef(new Set());
  const playing = useRef(null);

  const merge = useCallback((incoming) => {
    if (!incoming.length) return;
    setMessages((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      for (const m of incoming) {
        if (m.retracted) map.delete(m.id);
        else map.set(m.id, { ...map.get(m.id), ...m });
      }
      return [...map.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    });
  }, []);

  useEffect(() => {
    if (!raceId || !enabled) return undefined;
    let stop = false; let timer = null;
    sinceRef.current = null;
    setDenied(false); setMessages([]);
    const tick = async () => {
      try {
        const res = await raceState(raceId, sinceRef.current);
        if (stop) return;
        setRace(res.race);
        merge(res.messages || []);
        sinceRef.current = res.server_time;
        setConnected(true);
      } catch (error) {
        // Sin acceso a esa carrera (p. ej. ruta compartida sin unirse): se deja de preguntar.
        if (error?.status === 403 || error?.status === 404) { if (!stop) setDenied(true); return; }
        if (!stop) setConnected(false);
      }
      if (!stop) timer = setTimeout(tick, document.hidden ? HIDDEN_POLL_MS : POLL_MS);
    };
    tick();
    const onVisible = () => { if (!document.hidden) { clearTimeout(timer); tick(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [raceId, enabled, merge]);

  // ¿Qué aviso se muestra? El urgente sin confirmar más reciente; si no, el
  // último mensaje sin ver (si es reciente).
  useEffect(() => {
    const now = Date.now();
    const age = (m) => now - Date.parse(m.created_at);
    const pick = messages.find((m) => m.sticky && !m.acked_by_me && !dismissed.current.has(m.id) && age(m) < STICKY_MS)
      || messages.find((m) => !m.seen_by_me && !dismissed.current.has(m.id) && age(m) < FRESH_MS);
    setCurrent((prev) => (prev?.id === pick?.id ? (pick ? { ...prev, ...pick } : null) : pick || null));
  }, [messages]);

  // Al aparecer un aviso nuevo: sonido (o el audio) y marcar visto.
  useEffect(() => {
    if (!current || announced.current.has(current.id)) return;
    announced.current.add(current.id);
    if (current.audio) {
      try {
        playing.current?.pause();
        const audio = new Audio(raceAudioUrl(raceId, current.id));
        playing.current = audio;
        if (current.kind !== "info") playAlertTone(current.kind);
        setTimeout(() => audio.play().catch(() => {}), current.kind !== "info" ? 900 : 0);
      } catch { /* sin audio */ }
    } else if (current.sound) {
      playAlertTone(current.kind);
    }
    if (!current.seen_by_me) {
      raceMark(raceId, [current.id], "seen").catch(() => {});
      setMessages((prev) => prev.map((m) => (m.id === current.id ? { ...m, seen_by_me: true } : m)));
    }
  }, [current, raceId]);

  const acknowledge = useCallback((id) => {
    dismissed.current.add(id);
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, seen_by_me: true, acked_by_me: true } : m)));
    raceMark(raceId, [id], "ack").catch(() => {});
  }, [raceId]);

  const dismiss = useCallback((id) => {
    dismissed.current.add(id);
    setMessages((prev) => [...prev]);
  }, []);

  return { messages, race, current, connected, denied, acknowledge, dismiss, audioUrl: (id) => raceAudioUrl(raceId, id) };
}
