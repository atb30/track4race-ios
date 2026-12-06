import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const MIN_SCALE = 0.6;
const MAX_SCALE = 1.4;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}

// Panel flotante que se puede mover con el dedo (asa de arriba) y cambiar de
// tamaño (esquina de abajo a la derecha). Doble toque en el asa: vuelve a su
// sitio y tamaño originales. La posición y el tamaño se recuerdan.
// El resto del panel deja pasar los toques al mapa.
export default function DraggablePanel({ storageKey, className = "", children, language = "es", defaultLayout = null, panelClassName = "z-[1003]" }) {
  const wrapperRef = useRef(null);
  const [layout, setLayout] = useState(() => readStored(storageKey) || defaultLayout); // { x, y, width, scale } | null
  const gestureRef = useRef(null);
  const layoutRef = useRef(layout);
  useEffect(() => { layoutRef.current = layout; }, [layout]);
  const lastTapRef = useRef(0);
  const en = language === "en";

  const save = useCallback((next) => {
    setLayout(next);
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch { /* almacenamiento no disponible */ }
  }, [storageKey]);

  const parentBox = () => {
    const parent = wrapperRef.current?.parentElement;
    return parent ? { width: parent.clientWidth, height: parent.clientHeight } : { width: window.innerWidth, height: window.innerHeight };
  };

  // Mantener el panel dentro del mapa (giro de pantalla, cambio de tamaño).
  const clampLayout = useCallback((next) => {
    if (!next) return next;
    const box = parentBox();
    const panel = wrapperRef.current;
    const visualWidth = next.width * next.scale;
    const visualHeight = (panel ? panel.offsetHeight : 120) * next.scale;
    return {
      ...next,
      x: clamp(next.x, 4 - visualWidth * 0.6, box.width - visualWidth * 0.4 - 4),
      y: clamp(next.y, 4, Math.max(4, box.height - Math.min(visualHeight, 60) - 4)),
    };
  }, []);

  useEffect(() => {
    const onResize = () => setLayout((current) => clampLayout(current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampLayout]);

  useLayoutEffect(() => {
    if (layout) setLayout((current) => clampLayout(current));
    // solo al montar: encajar lo guardado en la pantalla actual
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pasa del sitio por defecto (centrado) a coordenadas propias.
  const currentLayout = () => {
    if (layout) return layout;
    const panel = wrapperRef.current;
    const parent = panel?.parentElement;
    if (!panel || !parent) return { x: 8, y: 56, width: 360, scale: 1 };
    const panelRect = panel.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    return { x: panelRect.left - parentRect.left, y: panelRect.top - parentRect.top, width: panel.offsetWidth, scale: 1 };
  };

  const startGesture = (type) => (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (type === "move") {
      const now = Date.now();
      if (now - lastTapRef.current < 300) { lastTapRef.current = 0; save(defaultLayout); return; }
      lastTapRef.current = now;
    }
    const start = currentLayout();
    gestureRef.current = { type, startX: event.clientX, startY: event.clientY, start };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveGesture = (event) => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    event.preventDefault();
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    const { start } = gesture;
    if (gesture.type === "move") {
      setLayout(clampLayout({ ...start, x: start.x + dx, y: start.y + dy }));
    } else {
      const startVisual = start.width * start.scale;
      const scale = clamp(start.scale * (startVisual + dx) / startVisual, MIN_SCALE, MAX_SCALE);
      setLayout(clampLayout({ ...start, scale }));
    }
  };

  const endGesture = (event) => {
    if (!gestureRef.current) return;
    gestureRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    save(layoutRef.current);
  };

  const style = layout
    ? { position: "absolute", left: layout.x, top: layout.y, width: layout.width, transform: `scale(${layout.scale})`, transformOrigin: "top left" }
    : undefined;

  return (
    <div ref={wrapperRef} className={layout ? `${panelClassName} pointer-events-none` : className} style={style}>
      <div className="relative">
        {/* Asa para mover el panel */}
        <div
          role="button"
          tabIndex={0}
          aria-label={en ? "Move panel. Double tap to reset" : "Mover panel. Doble toque para recolocarlo"}
          title={en ? "Drag to move · double tap to reset" : "Arrastra para mover · doble toque para recolocar"}
          className="pointer-events-auto absolute -top-3 left-1/2 -translate-x-1/2 z-10 flex h-6 w-20 items-center justify-center rounded-full bg-slate-900/90 shadow-lg ring-1 ring-white/30"
          style={{ touchAction: "none", cursor: "grab" }}
          onPointerDown={startGesture("move")}
          onPointerMove={moveGesture}
          onPointerUp={endGesture}
          onPointerCancel={endGesture}
        >
          <span className="h-1 w-10 rounded-full bg-white/80" />
        </div>
        {children}
        {/* Esquina para cambiar el tamaño */}
        <div
          role="button"
          tabIndex={0}
          aria-label={en ? "Resize panel" : "Cambiar tamaño del panel"}
          title={en ? "Drag to resize" : "Arrastra para cambiar el tamaño"}
          className="pointer-events-auto absolute -bottom-2 -right-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900/90 shadow-lg ring-1 ring-white/30"
          style={{ touchAction: "none", cursor: "nwse-resize" }}
          onPointerDown={startGesture("resize")}
          onPointerMove={moveGesture}
          onPointerUp={endGesture}
          onPointerCancel={endGesture}
        >
          <svg viewBox="0 0 12 12" className="h-3.5 w-3.5 text-white" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M11 4L4 11M11 8L8 11" />
          </svg>
        </div>
      </div>
    </div>
  );
}
