import React, { useEffect, useImperativeHandle, useRef, useState, forwardRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { PROTOCOL, buildLocalStyle, getStyleBundle, protocolHandler } from "@/lib/offlineTiles.mjs";
import { START_ICON, FINISH_ICON } from "@/components/navigation/VectorMapView";
import { nearestOnRoute } from "@/lib/routePlan.mjs";

// Mapa del planificador de rutas (MapLibre + OpenFreeMap Liberty, como la
// navegación). Dibuja la ruta, las anclas, las marcas de km… y convierte los
// toques y arrastres en acciones de edición:
//   - toque en el mapa                → onMapTap (Trazar: añadir punto)
//   - toque en la ruta                → onRouteTap (Remodelar: añadir ancla / elegir posición)
//   - toque en un ancla               → onAnchorTap
//   - arrastrar un ancla              → onAnchorDrag(index, lngLat)
//   - arrastrar la línea (Remodelar)  → onLineDrag(pos, lngLat)

let protocolReady = false;
function ensureProtocol() {
  if (protocolReady) return;
  maplibregl.addProtocol(PROTOCOL, protocolHandler);
  protocolReady = true;
}

const ROUTE_COLOR = "#1E5BB8";
const EMPTY = { type: "FeatureCollection", features: [] };
const lineFeature = (coords, props = {}) => ({ type: "Feature", properties: props, geometry: { type: "LineString", coordinates: coords.map((c) => [c[0], c[1]]) } });
const pointFeature = (lng, lat, props = {}) => ({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: [lng, lat] } });
const collection = (features) => ({ type: "FeatureCollection", features });

// Trozo de la traza entre dos distancias (m).
function sliceByDistance(flat, fromM, toM) {
  if (!flat?.coords?.length) return [];
  const a = Math.min(fromM, toM), b = Math.max(fromM, toM);
  const out = [];
  const at = (i, d) => {
    const d0 = flat.dist[i], d1 = flat.dist[i + 1];
    const t = d1 > d0 ? (d - d0) / (d1 - d0) : 0;
    const p = flat.coords[i], q = flat.coords[i + 1];
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  };
  for (let i = 0; i < flat.coords.length - 1; i++) {
    const d0 = flat.dist[i], d1 = flat.dist[i + 1];
    if (d1 < a || d0 > b) continue;
    if (!out.length) out.push(d0 < a ? at(i, a) : flat.coords[i]);
    out.push(d1 > b ? at(i, b) : flat.coords[i + 1]);
  }
  return out;
}

function arrowImage() {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.beginPath();
  ctx.moveTo(size * 0.3, size * 0.25);
  ctx.lineTo(size * 0.72, size * 0.5);
  ctx.lineTo(size * 0.3, size * 0.75);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

function iconMarker(url) {
  const el = document.createElement("div");
  el.innerHTML = `<img src="${url}" alt="" style="width:30px;height:30px;display:block;pointer-events:none" draggable="false"/>`;
  el.style.pointerEvents = "none";
  return el;
}

const SATELLITE_TILES = ["https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"];

const PlannerMap = forwardRef(function PlannerMap({
  plan, flat, interaction = "plot", busy = false,
  highlight = null, dim = null, draftCoords = null, traceCoords = null, hoverDistance = null,
  markers = [], showArrows = true, showKm = true, mapStyle = "streets", selectedAnchor = null, userPosition = null,
  initialView = null, fitRequest = null, onViewChange,
  onMapTap, onRouteTap, onAnchorTap, onAnchorDrag, onLineDrag, onRouteMiss,
}, ref) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const startMarkerRef = useRef(null);
  const finishMarkerRef = useRef(null);
  const userMarkerRef = useRef(null);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);
  // Últimos valores para los manejadores (que se registran una sola vez).
  const live = useRef({});
  live.current = { plan, flat, interaction, busy, onMapTap, onRouteTap, onAnchorTap, onAnchorDrag, onLineDrag, onRouteMiss, onViewChange };

  useImperativeHandle(ref, () => ({
    map: () => mapRef.current,
    flyTo: (lng, lat, zoom = 14) => mapRef.current?.flyTo({ center: [lng, lat], zoom, essential: true }),
    fitCoords: (coords, padding = 60) => {
      const map = mapRef.current;
      if (!map || !coords?.length) return;
      const bounds = coords.reduce((b, c) => b.extend([c[0], c[1]]), new maplibregl.LngLatBounds([coords[0][0], coords[0][1]], [coords[0][0], coords[0][1]]));
      map.fitBounds(bounds, { padding, maxZoom: 15, duration: 600 });
    },
    fitBbox: (south, north, west, east) => mapRef.current?.fitBounds([[west, south], [east, north]], { padding: 40, maxZoom: 16 }),
    center: () => { const c = mapRef.current?.getCenter(); return c ? { lng: c.lng, lat: c.lat } : null; },
  }), []);

  // ---- Creación del mapa -----------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    let map = null;
    let observer = null;
    (async () => {
      ensureProtocol();
      const bundle = await getStyleBundle({ preferNetwork: typeof navigator === "undefined" || navigator.onLine !== false }).catch(() => null);
      if (cancelled) return;
      if (!bundle) { setUnavailable(true); return; }
      map = new maplibregl.Map({
        container: containerRef.current,
        style: buildLocalStyle(bundle),
        center: initialView ? [initialView.lng, initialView.lat] : [-4.72, 41.65],
        zoom: initialView?.zoom ?? 10,
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        clickTolerance: 4,
      });
      map.touchZoomRotate.disableRotation();
      mapRef.current = map;
      observer = new ResizeObserver(() => map.resize());
      observer.observe(containerRef.current);

      // Créditos del mapa plegados al abrir: solo la «i».
      const collapseAttribution = () => {
        const el = containerRef.current?.querySelector(".maplibregl-ctrl-attrib");
        if (el) { el.classList.remove("maplibregl-compact-show"); el.removeAttribute("open"); }
      };
      map.once("idle", collapseAttribution);
      map.on("load", () => {
        collapseAttribution();
        if (cancelled) return;
        if (!map.hasImage("pl-arrow")) map.addImage("pl-arrow", arrowImage(), { pixelRatio: 2 });
        map.addSource("pl-sat", { type: "raster", tiles: SATELLITE_TILES, tileSize: 256, attribution: "© Google" });
        const sources = ["pl-trace", "pl-route", "pl-dim", "pl-draft", "pl-highlight", "pl-km", "pl-anchors", "pl-hover", "pl-drag", "pl-drag-point"];
        for (const id of sources) map.addSource(id, { type: "geojson", data: EMPTY });
        map.addLayer({ id: "pl-sat", type: "raster", source: "pl-sat", layout: { visibility: "none" } });
        map.addLayer({ id: "pl-trace", type: "line", source: "pl-trace", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#7C3AED", "line-width": 4, "line-opacity": 0.55, "line-dasharray": [2, 1.5] } });
        map.addLayer({ id: "pl-route-casing", type: "line", source: "pl-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 5, 16, 10] } });
        map.addLayer({ id: "pl-route", type: "line", source: "pl-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROUTE_COLOR, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 16, 6] } });
        map.addLayer({ id: "pl-dim", type: "line", source: "pl-dim", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#94A3B8", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 16, 6], "line-dasharray": [1.5, 1.5] } });
        map.addLayer({ id: "pl-draft", type: "line", source: "pl-draft", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#F59E0B", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 16, 6] } });
        map.addLayer({ id: "pl-highlight", type: "line", source: "pl-highlight", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#10B981", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 5, 16, 9], "line-opacity": 0.9 } });
        map.addLayer({ id: "pl-arrows", type: "symbol", source: "pl-route", layout: { "symbol-placement": "line", "symbol-spacing": 90, "icon-image": "pl-arrow", "icon-size": 0.8, "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-rotation-alignment": "map" } });
        map.addLayer({ id: "pl-km-dot", type: "circle", source: "pl-km", paint: { "circle-radius": 9, "circle-color": "#ffffff", "circle-stroke-color": ROUTE_COLOR, "circle-stroke-width": 2 } });
        map.addLayer({ id: "pl-km-label", type: "symbol", source: "pl-km", layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 9, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#0F3D7A" } });
        map.addLayer({ id: "pl-drag", type: "line", source: "pl-drag", paint: { "line-color": "#F59E0B", "line-width": 3, "line-dasharray": [1.5, 1] } });
        map.addLayer({ id: "pl-anchors", type: "circle", source: "pl-anchors", paint: {
          "circle-radius": ["case", ["get", "selected"], 9, 6],
          "circle-color": ["case", ["get", "selected"], "#F59E0B", "#ffffff"],
          "circle-stroke-color": ["case", ["get", "selected"], "#ffffff", ROUTE_COLOR],
          "circle-stroke-width": 3,
        } });
        map.addLayer({ id: "pl-drag-point", type: "circle", source: "pl-drag-point", paint: { "circle-radius": 10, "circle-color": "#F59E0B", "circle-opacity": 0.85, "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });
        map.addLayer({ id: "pl-hover", type: "circle", source: "pl-hover", paint: { "circle-radius": 7, "circle-color": "#EF4444", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });
        setReady(true);
      });

      map.on("moveend", () => {
        const c = map.getCenter();
        live.current.onViewChange?.({ lng: c.lng, lat: c.lat, zoom: map.getZoom() });
      });

      // ---- Toques y arrastres --------------------------------------------------
      const touchRadius = (e) => (e.originalEvent?.touches || e.originalEvent?.changedTouches ? 26 : 16);
      const hitAnchor = (point, radius) => {
        const anchors = live.current.plan?.anchors || [];
        let best = -1, bestD = radius;
        anchors.forEach((a, i) => {
          const p = map.project([a.lng, a.lat]);
          const d = Math.hypot(p.x - point.x, p.y - point.y);
          if (d <= bestD) { bestD = d; best = i; }
        });
        return best;
      };
      const hitRoute = (lngLat, point, radius) => {
        const pos = nearestOnRoute(live.current.plan || { segments: [] }, { lng: lngLat.lng, lat: lngLat.lat });
        if (!pos) return null;
        const p = map.project([pos.lng, pos.lat]);
        return Math.hypot(p.x - point.x, p.y - point.y) <= radius ? pos : null;
      };
      const editable = () => !live.current.busy && (live.current.interaction === "plot" || live.current.interaction === "reshape");

      const onDown = (e) => {
        if (e.originalEvent?.touches && e.originalEvent.touches.length > 1) { dragRef.current = null; return; }
        if (!editable()) return;
        const radius = touchRadius(e);
        const anchor = hitAnchor(e.point, radius);
        if (anchor >= 0) {
          dragRef.current = { type: "anchor", index: anchor, start: e.point, moved: false, lngLat: e.lngLat };
          e.preventDefault();
          return;
        }
        if (live.current.interaction === "reshape") {
          const pos = hitRoute(e.lngLat, e.point, radius - 6);
          if (pos) {
            dragRef.current = { type: "line", pos, start: e.point, moved: false, lngLat: e.lngLat };
            e.preventDefault();
          }
        }
      };
      const neighbours = (drag) => {
        const anchors = live.current.plan?.anchors || [];
        if (drag.type === "anchor") return [anchors[drag.index - 1], anchors[drag.index + 1]].filter(Boolean);
        return [anchors[drag.pos.seg], anchors[drag.pos.seg + 1]].filter(Boolean);
      };
      const onMove = (e) => {
        const drag = dragRef.current;
        if (!drag) return;
        if (e.originalEvent?.touches && e.originalEvent.touches.length > 1) { dragRef.current = null; clearDrag(); return; }
        drag.lngLat = e.lngLat;
        if (!drag.moved && Math.hypot(e.point.x - drag.start.x, e.point.y - drag.start.y) > 6) drag.moved = true;
        if (!drag.moved) return;
        const p = [e.lngLat.lng, e.lngLat.lat];
        map.getSource("pl-drag")?.setData(collection(neighbours(drag).map((a) => lineFeature([[a.lng, a.lat], p]))));
        map.getSource("pl-drag-point")?.setData(collection([pointFeature(p[0], p[1])]));
      };
      const clearDrag = () => {
        map.getSource("pl-drag")?.setData(EMPTY);
        map.getSource("pl-drag-point")?.setData(EMPTY);
      };
      const onUp = () => {
        const drag = dragRef.current;
        if (!drag) return;
        dragRef.current = null;
        suppressClickRef.current = true;
        window.setTimeout(() => { suppressClickRef.current = false; }, 400);
        const lngLat = { lng: drag.lngLat.lng, lat: drag.lngLat.lat };
        if (drag.type === "anchor") {
          if (drag.moved) live.current.onAnchorDrag?.(drag.index, lngLat);
          else live.current.onAnchorTap?.(drag.index);
        } else if (drag.moved) live.current.onLineDrag?.(drag.pos, lngLat);
        else live.current.onRouteTap?.(drag.pos);
        // El trazo provisional se quita cuando llega la ruta nueva.
        window.setTimeout(clearDrag, drag.moved ? 15000 : 0);
      };
      map.on("mousedown", onDown);
      map.on("touchstart", onDown);
      map.on("mousemove", onMove);
      map.on("touchmove", onMove);
      map.on("mouseup", onUp);
      map.on("touchend", onUp);
      map.on("touchcancel", () => { dragRef.current = null; clearDrag(); });

      map.on("click", (e) => {
        if (suppressClickRef.current) { suppressClickRef.current = false; return; }
        const { interaction, busy } = live.current;
        const lngLat = { lng: e.lngLat.lng, lat: e.lngLat.lat };
        const radius = 22;
        if (interaction === "pickMap") { live.current.onMapTap?.(lngLat); return; }
        if (interaction === "pickRoute") {
          const pos = hitRoute(e.lngLat, e.point, 34);
          if (pos) live.current.onRouteTap?.(pos); else live.current.onRouteMiss?.();
          return;
        }
        if (busy && interaction !== "plot") return;
        const anchor = hitAnchor(e.point, radius);
        if (anchor >= 0) { live.current.onAnchorTap?.(anchor); return; }
        if (interaction === "plot") { live.current.onMapTap?.(lngLat); return; }
        if (interaction === "reshape") {
          const pos = hitRoute(e.lngLat, e.point, radius);
          if (pos) live.current.onRouteTap?.(pos);
        }
      });
    })();
    return () => {
      cancelled = true;
      observer?.disconnect();
      startMarkerRef.current?.remove(); finishMarkerRef.current?.remove(); userMarkerRef.current?.remove();
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Datos ---------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const coords = flat?.coords || [];
    map.getSource("pl-route")?.setData(coords.length > 1 ? collection([lineFeature(coords)]) : EMPTY);
    map.getSource("pl-drag")?.setData(EMPTY);
    map.getSource("pl-drag-point")?.setData(EMPTY);
    const anchors = plan?.anchors || [];
    // Salida y meta con los iconos de la app; el resto, círculos.
    map.getSource("pl-anchors")?.setData(collection(anchors.map((a, i) => pointFeature(a.lng, a.lat, { index: i, selected: i === selectedAnchor }))
      .filter((f) => f.properties.selected || (f.properties.index !== 0 && f.properties.index !== anchors.length - 1))));
    const first = anchors[0], last = anchors[anchors.length - 1];
    if (first) {
      if (!startMarkerRef.current) startMarkerRef.current = new maplibregl.Marker({ element: iconMarker(START_ICON), anchor: "bottom" });
      startMarkerRef.current.setLngLat([first.lng, first.lat]).addTo(map);
    } else startMarkerRef.current?.remove();
    if (last && anchors.length > 1) {
      if (!finishMarkerRef.current) finishMarkerRef.current = new maplibregl.Marker({ element: iconMarker(FINISH_ICON), anchor: "bottom" });
      finishMarkerRef.current.setLngLat([last.lng, last.lat]).addTo(map);
    } else finishMarkerRef.current?.remove();
  }, [ready, plan, flat, selectedAnchor]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.getSource("pl-km")?.setData(showKm ? collection(markers.map((m) => pointFeature(m.lng, m.lat, { label: String(m.km % 1 ? m.km.toFixed(1) : m.km) }))) : EMPTY);
    map.setLayoutProperty("pl-arrows", "visibility", showArrows ? "visible" : "none");
  }, [ready, markers, showKm, showArrows]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.getSource("pl-highlight")?.setData(highlight && flat ? collection([lineFeature(sliceByDistance(flat, highlight.fromM, highlight.toM))]) : EMPTY);
    map.getSource("pl-dim")?.setData(dim && flat ? collection([lineFeature(sliceByDistance(flat, dim.fromM, dim.toM))]) : EMPTY);
    map.getSource("pl-draft")?.setData(draftCoords?.length > 1 ? collection([lineFeature(draftCoords)]) : EMPTY);
    map.getSource("pl-trace")?.setData(traceCoords?.length > 1 ? collection([lineFeature(traceCoords)]) : EMPTY);
  }, [ready, flat, highlight, dim, draftCoords, traceCoords]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let feature = null;
    if (Number.isFinite(hoverDistance) && flat?.coords?.length > 1) {
      const slice = sliceByDistance(flat, hoverDistance, hoverDistance + 0.01);
      if (slice.length) feature = pointFeature(slice[0][0], slice[0][1]);
    }
    map.getSource("pl-hover")?.setData(feature ? collection([feature]) : EMPTY);
  }, [ready, flat, hoverDistance]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.setLayoutProperty("pl-sat", "visibility", mapStyle === "satellite" ? "visible" : "none");
  }, [ready, mapStyle]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!userPosition) { userMarkerRef.current?.remove(); return; }
    if (!userMarkerRef.current) {
      const el = document.createElement("div");
      el.style.cssText = "width:18px;height:18px;border-radius:50%;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 6px rgba(37,99,235,.2);pointer-events:none";
      userMarkerRef.current = new maplibregl.Marker({ element: el });
    }
    userMarkerRef.current.setLngLat([userPosition.lng, userPosition.lat]).addTo(map);
  }, [ready, userPosition]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !fitRequest?.coords?.length) return;
    const c = fitRequest.coords;
    const bounds = c.reduce((b, p) => b.extend([p[0], p[1]]), new maplibregl.LngLatBounds([c[0][0], c[0][1]], [c[0][0], c[0][1]]));
    map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 0 });
  }, [ready, fitRequest]);

  const cursor = interaction === "plot" || interaction === "pickMap" ? "crosshair" : interaction === "pickRoute" ? "pointer" : "";
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="absolute inset-0" style={{ cursor }} />
      {unavailable && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#F3F5F8] p-6 text-center text-sm text-slate-600">
          No se pudo cargar el mapa. Comprueba la conexión.
        </div>
      )}
    </div>
  );
});

export default PlannerMap;
