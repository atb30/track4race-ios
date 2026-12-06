import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const MIN_SCALE = 0.6;
const MAX_SCALE = 1.4;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}

// Panel flotante que se mueve arrastrando cualquier parte (menos la X y otros
// botones) y cambia de tamaño con la esquina de abajo a la derecha. Doble
// toque: vuelve a su sitio y tamaño originales. Se recuerda la posición.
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

  const NO_DRAG = '[data-no-drag], button, a, input, select, textarea';
  const startGesture = (type) => (event) => {
    if (type === "move" && event.target.closest?.(NO_DRAG)) return; // la X y otros botones funcionan normal
    if (event.button !== undefined && event.button !== 0) return;
    event.stopPropagation();
    if (type === "resize") event.preventDefault();
    const start = currentLayout();
    gestureRef.current = { type, startX: event.clientX, startY: event.clientY, start, pointerId: event.pointerId, target: event.currentTarget, active: type === "resize" };
    if (type === "resize") event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const moveGesture = (event) => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    // Se empieza a mover tras unos píxeles: así un toque normal sigue siendo un toque.
    if (!gesture.active) {
      if (Math.hypot(dx, dy) < 6) return;
      gesture.active = true;
      gesture.target.setPointerCapture?.(gesture.pointerId);
    }
    event.preventDefault();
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
    const gesture = gestureRef.current;
    if (!gesture) return;
    gestureRef.current = null;
    if (!gesture.active) {
      // Toque sin arrastrar: doble toque en cualquier parte vuelve a su sitio.
      if (gesture.type === "move") {
        const now = Date.now();
        if (now - lastTapRef.current < 300) { lastTapRef.current = 0; save(defaultLayout); }
        else lastTapRef.current = now;
      }
      return;
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    save(layoutRef.current);
  };

  const style = layout
    ? { position: "absolute", left: layout.x, top: layout.y, width: layout.width, transform: `scale(${layout.scale})`, transformOrigin: "top left" }
    : undefined;

  return (
    <div ref={wrapperRef} className={layout ? `${panelClassName} pointer-events-none` : className} style={style}>
      <div className="relative">
        {/* Toda la ventana se arrastra para moverla (menos botones como la X). */}
        <div
          className="pointer-events-auto"
          style={{ touchAction: "none", cursor: "grab" }}
          title={en ? "Drag to move · double tap to reset" : "Arrastra para mover · doble toque para recolocar"}
          onPointerDown={startGesture("move")}
          onPointerMove={moveGesture}
          onPointerUp={endGesture}
          onPointerCancel={endGesture}
        >
          {children}
        </div>
        {/* Esquina para cambiar el tamaño */}
        <div
          role="button"
          tabIndex={0}
          data-no-drag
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
