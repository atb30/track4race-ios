import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Minus, Plus, X } from "lucide-react";
import { getStreetViewMetadata } from "@/functions/getStreetViewMetadata";
import { getGoogleMapsApiKey } from "@/functions/getGoogleMapsApiKey";

const BUTTON = "flex h-11 w-11 items-center justify-center rounded-xl border border-[#E3E7ED] bg-white text-[#0F3D7A] shadow-md active:bg-[#F3F5F8]";

/**
 * Zoom (+ / −) y muñeco de Street View del creador de rutas. A diferencia de la
 * navegación, el muñeco se puede soltar en cualquier punto del mapa, no solo
 * sobre la ruta: mientras se arrastra, el círculo se pone amarillo donde
 * Google tiene panorámica.
 */
export function PlannerViewControls({ getMap, onOpen, L }) {
  const pegmanRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const zoom = (delta) => {
    const map = getMap();
    if (map) map.easeTo({ zoom: map.getZoom() + delta, duration: 250 });
  };

  const startDrag = (event) => {
    const map = getMap();
    if (!map) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(true);

    const ghost = pegmanRef.current.cloneNode(true);
    Object.assign(ghost.style, { position: "fixed", zIndex: "10000", pointerEvents: "none", opacity: "0.9", transform: "scale(1.15)", margin: "0" });
    document.body.appendChild(ghost);

    let target = null;          // { lat, lng, state, result }
    let marker = null;
    let timer = null;
    let request = 0;
    const cache = new Map();    // resultados por celda de ~10 m

    const cellKey = (p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
    const draw = () => {
      if (!target) { marker?.remove(); marker = null; return; }
      const colors = {
        checking: ["#3b82f6", "rgba(147,197,253,.45)"],
        available: ["#facc15", "rgba(253,224,71,.45)"],
        none: ["#94a3b8", "rgba(203,213,225,.35)"],
      }[target.state];
      const el = marker?.getElement() || document.createElement("div");
      el.style.cssText = `width:26px;height:26px;border-radius:50%;border:3px solid ${colors[0]};background:${colors[1]};pointer-events:none;box-shadow:0 0 0 2px rgba(255,255,255,.7)`;
      if (!marker) marker = new maplibregl.Marker({ element: el }).setLngLat([target.lng, target.lat]).addTo(map);
      else marker.setLngLat([target.lng, target.lat]);
    };

    const check = async (point) => {
      const key = cellKey(point);
      if (cache.has(key)) return cache.get(key);
      const result = await getStreetViewMetadata({ latitude: point.lat, longitude: point.lng });
      cache.set(key, result);
      return result;
    };

    const move = (e) => {
      e.preventDefault?.();
      ghost.style.left = `${e.clientX - ghost.offsetWidth / 2}px`;
      ghost.style.top = `${e.clientY - ghost.offsetHeight * 0.9}px`;
      const rect = map.getContainer().getBoundingClientRect();
      const inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
      if (!inside) { target = null; draw(); return; }
      const ll = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
      const point = { lat: ll.lat, lng: ll.lng };
      const cached = cache.get(cellKey(point));
      target = { ...point, state: cached ? (cached.available ? "available" : "none") : "checking", result: cached };
      draw();
      if (cached) return;
      // Se pregunta a Google cuando el dedo se para un momento.
      window.clearTimeout(timer);
      const id = ++request;
      timer = window.setTimeout(async () => {
        try {
          const result = await check(point);
          if (id !== request || !target) return;
          target = { ...target, state: result?.available ? "available" : "none", result };
          draw();
        } catch { /* sin conexión: se vuelve a intentar al soltar */ }
      }, 250);
    };

    const stop = async () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.removeEventListener("pointercancel", stop);
      window.clearTimeout(timer);
      request += 1;
      ghost.remove();
      setDragging(false);
      if (!target) { draw(); return; }
      let { result } = target;
      if (!result) {
        target = { ...target, state: "checking" };
        draw();
        try { result = await check(target); } catch { result = null; }
      }
      if (result?.available) {
        onOpen({ lat: result.location?.lat ?? target.lat, lng: result.location?.lng ?? target.lng, panoId: result.panoId });
        target = null;
        draw();
      } else {
        target = { ...target, state: "none" };
        draw();
        window.setTimeout(() => { target = null; draw(); }, 800);
      }
    };

    move(event);
    document.addEventListener("pointermove", move, { passive: false });
    document.addEventListener("pointerup", stop, { once: true });
    document.addEventListener("pointercancel", stop, { once: true });
  };

  return (
    <>
      <div className="flex flex-col overflow-hidden rounded-xl border border-[#E3E7ED] bg-white shadow-md">
        <button type="button" onClick={() => zoom(1)} className="flex h-11 w-11 items-center justify-center text-[#0F3D7A] active:bg-[#F3F5F8]" aria-label={L("Acercar", "Zoom in")}><Plus className="h-5 w-5" /></button>
        <div className="h-px bg-[#E3E7ED]" />
        <button type="button" onClick={() => zoom(-1)} className="flex h-11 w-11 items-center justify-center text-[#0F3D7A] active:bg-[#F3F5F8]" aria-label={L("Alejar", "Zoom out")}><Minus className="h-5 w-5" /></button>
      </div>
      <div className={BUTTON} style={{ padding: 0 }} title={L("Arrastra el muñeco a cualquier punto del mapa para verlo en Street View", "Drag the pegman anywhere on the map to see Street View")}>
        <img
          ref={pegmanRef}
          src="/streetview-pegman.png"
          alt="Street View"
          draggable={false}
          onPointerDown={startDrag}
          className="select-none"
          style={{ width: 30, height: 38, objectFit: "contain", touchAction: "none", cursor: dragging ? "grabbing" : "grab", opacity: dragging ? 0.35 : 1 }}
        />
      </div>
    </>
  );
}

/** Ventana de Street View (la misma que en navegación): se puede mover y cerrar. */
export function StreetViewWindow({ position, onClose, L, zClass = "z-30" }) {
  const [apiKey, setApiKey] = useState(null);
  const [failed, setFailed] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    getGoogleMapsApiKey()
      .then((response) => {
        const key = response?.data?.apiKey || response?.apiKey;
        if (cancelled) return;
        if (key) setApiKey(key); else setFailed(true);
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  if (!position) return null;
  const where = position.panoId ? `pano=${encodeURIComponent(position.panoId)}` : `location=${position.lat},${position.lng}`;

  return (
    <div className={`pointer-events-none absolute inset-0 ${zClass} flex items-start justify-center px-2 pt-16 sm:pt-3`}>
      <div
        className="pointer-events-auto relative w-full max-w-4xl overflow-hidden rounded-2xl border border-[#E3E7ED] bg-white shadow-2xl"
        style={{ height: "clamp(200px, 45vh, 460px)", transform: `translate(${offset.x}px, ${offset.y}px)` }}
        onPointerDown={(event) => {
          if (event.target.closest("button, iframe")) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          dragRef.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (drag) setOffset({ x: drag.ox + event.clientX - drag.x, y: drag.oy + event.clientY - drag.y });
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        <button type="button" onClick={onClose} className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-red-500 text-white shadow-lg" aria-label={L("Cerrar Street View", "Close Street View")}>
          <X className="h-4 w-4" />
        </button>
        {apiKey ? (
          <iframe
            key={`${position.lat},${position.lng},${position.panoId || ""}`}
            title="Street View"
            src={`https://www.google.com/maps/embed/v1/streetview?key=${apiKey}&${where}&heading=0&pitch=0&fov=90`}
            width="100%"
            height="100%"
            style={{ border: 0 }}
            allowFullScreen
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-slate-500">
            {failed ? (
              <p className="text-red-500">{L("No se ha podido cargar Street View.", "Couldn't load Street View.")}</p>
            ) : (
              <>
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
                <p>{L("Cargando Street View…", "Loading Street View…")}</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
