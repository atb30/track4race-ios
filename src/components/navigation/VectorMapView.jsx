import React, { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { getStreetViewMetadata } from "@/functions/getStreetViewMetadata";
import { normalizeBearing, pointAtDistance, smoothHeading, targetHeading } from "./mapHeading.mjs";
import { createRunnerMotion } from "./runnerMotion.mjs";
import { PROTOCOL, buildLocalStyle, getStyleBundle, protocolHandler } from "@/lib/offlineTiles.mjs";
import { useRainForecast } from "@/lib/useRainForecast";
import { useWindAlongRoute } from "@/lib/useWindAlongRoute";
import { WIND_KIND_COLORS, cardinal, relativeWind, routeBearingAt } from "@/lib/windAlongRoute.mjs";
import WindSummary from "./WindSummary";
import DraggablePanel from "./DraggablePanel";
import RainTimeline from "./RainTimeline";

let offlineProtocolReady = false;
function ensureOfflineProtocol() {
  if (offlineProtocolReady) return;
  maplibregl.addProtocol(PROTOCOL, protocolHandler);
  offlineProtocolReady = true;
}

// Mapa vectorial (MapLibre + estilo OpenFreeMap Liberty, gratuito y sin clave).
// A diferencia de las teselas de imagen, al girar el mapa los nombres de
// pueblos y puntos se quedan horizontales y los de las calles siguen la vía.
export const VECTOR_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

export const START_ICON = "https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/547c0e081_salida.png";
export const FINISH_ICON = "https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/606446fa4_llegada.png";

const escapeHtml = (value) => String(value ?? "").replace(/[<>&"']/g, "");

function markerElement(html, className = "") {
  const el = document.createElement("div");
  el.className = `t4r-vector-marker ${className}`;
  el.innerHTML = html;
  return el;
}

function imageMarker(url, size = 32) {
  return markerElement(`<img src="${url}" alt="" style="width:${size}px;height:${size}px;display:block" draggable="false"/>`);
}

function poiMarker(poiType) {
  // Iconos de POI redondos: se recortan en círculo (sin las esquinas del cuadrado).
  if (poiType?.icon_url) return markerElement(`<img src="${poiType.icon_url}" alt="" style="width:30px;height:30px;display:block;border-radius:50%;object-fit:cover;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35)" draggable="false"/>`);
  const color = poiType?.color || "#3b82f6";
  return markerElement(`<div style="width:16px;height:16px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.35)"></div>`);
}

function runnerMarker(runner) {
  const color = runner.color || "#3b82f6";
  const name = escapeHtml(runner.user_name || runner.device_name || "");
  return markerElement(`
    <div style="position:relative;width:24px;height:24px">
      <div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:14px;height:14px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 5px rgba(0,0,0,.5)"></div>
      ${name ? `<span style="position:absolute;left:50%;top:26px;transform:translateX(-50%);white-space:nowrap;background:rgba(255,255,255,.92);color:#0f172a;border:1px solid ${color};border-radius:4px;padding:1px 4px;font:600 11px system-ui">${name}</span>` : ""}
    </div>`);
}

function positionMarker() {
  return markerElement(`<div style="width:22px;height:22px;border-radius:50%;background:#1e293b;border:3px solid #fff;box-shadow:0 0 8px rgba(0,0,0,.6)"></div>`);
}

function arrowImage() {
  const size = 48;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.1);
  ctx.lineTo(size * 0.85, size * 0.85);
  ctx.lineTo(size * 0.5, size * 0.65);
  ctx.lineTo(size * 0.15, size * 0.85);
  ctx.closePath();
  ctx.fillStyle = "#1d4ed8";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}



// Etiqueta de viento: flecha (hacia dónde sopla) + km/h. El marcador va
// alineado con la pantalla para que el texto se lea siempre recto; la flecha
// interior se gira con la dirección del viento menos el giro del mapa.
function windMarker(speedKmh, kind) {
  const color = WIND_KIND_COLORS[kind] || WIND_KIND_COLORS.calm;
  return markerElement(`
    <div style="display:flex;align-items:center;gap:3px;padding:2px 7px 2px 2px;border-radius:999px;background:rgba(15,23,42,.82);color:#fff;box-shadow:0 2px 6px rgba(0,0,0,.35);font:600 11px/1 system-ui,-apple-system,sans-serif;white-space:nowrap">
      <span style="width:22px;height:22px;border-radius:50%;background:${color};display:flex;align-items:center;justify-content:center">
        <svg class="t4r-wind-arrow" width="16" height="16" viewBox="0 0 24 24" style="transition:transform .3s"><path d="M12 2 L19 20 L12 15.5 L5 20 Z" fill="#fff"/></svg>
      </span>
      <span>${Math.round(speedKmh)}<span style="font-weight:500;opacity:.75"> km/h</span></span>
    </div>`, "t4r-wind-marker");
}

// Desplaza un punto `meters` metros en la dirección `bearing`.
function offsetPoint(lat, lng, bearing, meters) {
  const R = 6371000, d = meters / R, b = bearing * Math.PI / 180;
  const φ1 = lat * Math.PI / 180, λ1 = lng * Math.PI / 180;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(d) + Math.cos(φ1) * Math.sin(d) * Math.cos(b));
  const λ2 = λ1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(φ1), Math.cos(d) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: φ2 * 180 / Math.PI, lng: λ2 * 180 / Math.PI };
}

function circleFeature(lat, lng, radiusKm) {
  const coords = [];
  for (let i = 0; i <= 64; i++) {
    const p = offsetPoint(lat, lng, (i / 64) * 360, radiusKm * 1000);
    coords.push([p.lng, p.lat]);
  }
  return { type: "Feature", properties: { km: radiusKm }, geometry: { type: "LineString", coordinates: coords } };
}

const EMPTY_FC = { type: "FeatureCollection", features: [] };

// Edificios en 3D (solo se ven con el mapa inclinado). Si el estilo ya trae
// una capa de extrusión, se usa esa; si no, se crea con la capa "building" de
// OpenMapTiles (altura render_height).
const BUILDINGS_3D = "t4r-buildings-3d";
function addBuildings3d(map) {
  const style = map.getStyle();
  const existing = (style.layers || []).find((layer) => layer.type === "fill-extrusion");
  if (existing) { map.__t4rBuildingLayer = existing.id; return; }
  const sourceId = Object.keys(style.sources || {}).find((id) => style.sources[id].type === "vector");
  if (!sourceId) return;
  try {
    map.addLayer({
      id: BUILDINGS_3D, type: "fill-extrusion", source: sourceId, "source-layer": "building", minzoom: 14,
      layout: { visibility: "none" },
      paint: {
        "fill-extrusion-color": "#e0dbd2",
        "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.85,
      },
    }, map.getLayer("t4r-route-casing") ? "t4r-route-casing" : undefined);
    map.__t4rBuildingLayer = BUILDINGS_3D;
  } catch { /* el estilo no tiene capa de edificios */ }
}

// Adaptador con los métodos de Leaflet que usa la página (zoom, centrar,
// conversión de coordenadas para el muñeco de Street View).
function leafletLikeAdapter(map) {
  return {
    isVector: true,
    raw: map,
    zoomIn: () => map.zoomIn(),
    zoomOut: () => map.zoomOut(),
    getZoom: () => map.getZoom() + 1,
    setView: ([lat, lng], zoom) => map.easeTo({ center: [lng, lat], zoom: Number.isFinite(zoom) ? zoom - 1 : map.getZoom() }),
    panTo: ([lat, lng]) => map.easeTo({ center: [lng, lat] }),
    containerPointToLatLng: ([x, y]) => { const p = map.unproject([x, y]); return { lat: p.lat, lng: p.lng }; },
    latLngToContainerPoint: ([lat, lng]) => map.project([lng, lat]),
  };
}

export default function VectorMapView({
  gpxTrack,
  currentPosition,
  speedKmh = null,
  pois = [],
  poiTypes = [],
  selectedPoint,
  showKmMarkers = true,
  showRouteArrows = false,
  windData = null,
  showWindArrows = false,
  showRainRadar = false,
  showDistanceCircles = true,
  runners = [],
  groupLabels = [], // [{ id, lat, lng, text, head }] etiqueta de cada grupo de corredoras
  mapOrientation = "north-up",
  manualRotation = 0,
  followUser = false,
  onMapInteraction,
  onManualRotate,
  onMapReady,
  onMapVisible,
  onStreetViewOpen,
  onRunnerClick,
  selectionRange = null,
  profileVisible = true,
  viewMode = "2d",
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [ready, setReady] = useState(false);
  const markersRef = useRef({ static: [], pois: [], runners: [], wind: [], groups: [], position: null, selected: null });
  const headingRef = useRef(null);
  const programmaticMoveRef = useRef(false);
  const userRotatingRef = useRef(false);
  const callbacksRef = useRef({ onMapInteraction, onMapReady, onMapVisible, onManualRotate });
  useEffect(() => { callbacksRef.current = { onMapInteraction, onMapReady, onMapVisible, onManualRotate }; }, [onMapInteraction, onMapReady, onMapVisible, onManualRotate]);
  // Tocar el punto de un corredor (solo donde se pide, p. ej. «Mi equipo»).
  const onRunnerClickRef = useRef(onRunnerClick);
  useEffect(() => { onRunnerClickRef.current = onRunnerClick; }, [onRunnerClick]);

  const waypoints = gpxTrack?.waypoints || [];

  // --- Crear el mapa --------------------------------------------------------
  // El estilo y las teselas pasan por el protocolo t4r:// (offlineTiles.mjs):
  // primero lo guardado en el móvil y, si falta y hay conexión, internet. Así
  // el mapa funciona sin cobertura en la zona del track descargada.
  const [mapUnavailable, setMapUnavailable] = useState(false);
  useEffect(() => {
    if (!containerRef.current) return undefined;
    let map = null;
    let cancelled = false;
    let resize = null;
    // Si el estilo tarda o falla, no dejar la pantalla de carga colgada.
    const visibleFallback = window.setTimeout(() => callbacksRef.current.onMapVisible?.(), 8000);

    (async () => {
      ensureOfflineProtocol();
      const bundle = await getStyleBundle({ preferNetwork: typeof navigator === "undefined" || navigator.onLine !== false }).catch(() => null);
      if (cancelled) return;
      if (!bundle) {
        setMapUnavailable(true);
        callbacksRef.current.onMapVisible?.();
        return;
      }
      const first = waypoints[0];
      map = new maplibregl.Map({
        container: containerRef.current,
        style: buildLocalStyle(bundle),
        center: first ? [first.lng, first.lat] : [-3.7, 40.4],
        zoom: 11,
        attributionControl: { compact: true },
        dragRotate: false,
        pitchWithRotate: false,
        // 3D: inclinación con el botón 2D/3D o con dos dedos.
        touchPitch: true,
        maxPitch: 70,
      });
      // Giro con dos dedos (maplibre solo empieza a girar pasado un umbral, así
      // un roce al hacer zoom no gira). El ángulo que deje el usuario pasa a ser
      // el giro manual, como con las flechas; la brújula vuelve al norte/rumbo.
      mapRef.current = map;
      map.on("rotatestart", (event) => {
        if (event.originalEvent) userRotatingRef.current = true;
      });
      map.on("rotateend", (event) => {
        if (!userRotatingRef.current) return;
        userRotatingRef.current = false;
        callbacksRef.current.onManualRotate?.(Math.round(-map.getBearing()));
      });

      const userMoved = (event) => {
        // Solo los gestos del usuario traen originalEvent; los movimientos del seguimiento no.
        if (event.originalEvent) callbacksRef.current.onMapInteraction?.();
      };
      map.on("dragstart", userMoved);
      map.on("zoomstart", userMoved);
      map.on("pitchstart", userMoved);
      map.on("rotatestart", userMoved);
      // Al terminar cada gesto se reinicia la cuenta para volver a seguirte.
      map.on("moveend", userMoved);

      // Créditos del mapa plegados al abrir: solo la «i»; al tocarla se despliegan.
      const collapseAttribution = () => {
        const el = containerRef.current?.querySelector(".maplibregl-ctrl-attrib");
        if (!el) return;
        el.classList.remove("maplibregl-compact-show");
        el.removeAttribute("open");
      };
      map.once("idle", collapseAttribution);
      map.once("resize", () => window.setTimeout(collapseAttribution, 0));

      map.on("load", () => {
        if (!map.hasImage("t4r-arrow")) map.addImage("t4r-arrow", arrowImage(), { pixelRatio: 2 });
        collapseAttribution();
        addBuildings3d(map);
        setReady(true);
        callbacksRef.current.onMapReady?.(leafletLikeAdapter(map));
        map.once("idle", () => callbacksRef.current.onMapVisible?.());
      });

      resize = new ResizeObserver(() => map.resize());
      resize.observe(containerRef.current);
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(visibleFallback);
      resize?.disconnect();
      map?.remove();
      mapRef.current = null;
    };
    // El mapa se crea una vez por ruta (la página usa key={activeTrack.id}).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Ruta, salida, meta y encuadre inicial ---------------------------------
  const routeGeoJson = useMemo(() => ({
    type: "Feature",
    properties: {},
    geometry: { type: "LineString", coordinates: waypoints.map((p) => [p.lng, p.lat]) },
  }), [waypoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || waypoints.length < 2) return;
    if (map.getSource("t4r-route")) {
      map.getSource("t4r-route").setData(routeGeoJson);
    } else {
      map.addSource("t4r-route", { type: "geojson", data: routeGeoJson });
      map.addLayer({ id: "t4r-route-casing", type: "line", source: "t4r-route", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#3b82f6", "line-width": 8, "line-opacity": 0.85 } });
      map.addLayer({ id: "t4r-route-line", type: "line", source: "t4r-route", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 3.5, "line-opacity": 0.95 } });
      map.addLayer({
        id: "t4r-route-arrows", type: "symbol", source: "t4r-route",
        layout: { "symbol-placement": "line", "symbol-spacing": 140, "icon-image": "t4r-arrow", "icon-size": 0.9, "icon-rotate": 90, "icon-rotation-alignment": "map", "icon-allow-overlap": true, "visibility": "none" },
      });
      const bounds = waypoints.reduce((b, p) => b.extend([p.lng, p.lat]), new maplibregl.LngLatBounds([waypoints[0].lng, waypoints[0].lat], [waypoints[0].lng, waypoints[0].lat]));
      programmaticMoveRef.current = true;
      map.fitBounds(bounds, { padding: 50, duration: 0 });
      programmaticMoveRef.current = false;
    }
    markersRef.current.static.forEach((m) => m.remove());
    const start = waypoints[0], end = waypoints[waypoints.length - 1];
    markersRef.current.static = [
      new maplibregl.Marker({ element: imageMarker(START_ICON) }).setLngLat([start.lng, start.lat]).addTo(map),
      new maplibregl.Marker({ element: imageMarker(FINISH_ICON) }).setLngLat([end.lng, end.lat]).addTo(map),
    ];
  }, [ready, routeGeoJson, waypoints]);

  // Tramo seleccionado en el perfil: en naranja encima del track, con un punto
  // en cada extremo.
  const selStart = selectionRange ? Number(selectionRange.startKm) : null;
  const selEnd = selectionRange ? Number(selectionRange.endKm) : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const coords = selStart === null ? [] : waypoints
      .filter((p) => Number(p.distance) >= selStart && Number(p.distance) <= selEnd)
      .map((p) => [p.lng, p.lat]);
    const line = { type: "FeatureCollection", features: coords.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] : [] };
    const ends = { type: "FeatureCollection", features: coords.length > 1 ? [coords[0], coords[coords.length - 1]].map((c) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: c } })) : [] };
    if (map.getSource("t4r-selection")) {
      map.getSource("t4r-selection").setData(line);
      map.getSource("t4r-selection-ends").setData(ends);
      return;
    }
    if (!coords.length) return;
    const before = map.getLayer("t4r-route-arrows") ? "t4r-route-arrows" : undefined;
    map.addSource("t4r-selection", { type: "geojson", data: line });
    map.addSource("t4r-selection-ends", { type: "geojson", data: ends });
    map.addLayer({ id: "t4r-selection-casing", type: "line", source: "t4r-selection", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 12, "line-opacity": 0.9 } }, before);
    map.addLayer({ id: "t4r-selection-line", type: "line", source: "t4r-selection", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#F2A03D", "line-width": 7 } }, before);
    map.addLayer({ id: "t4r-selection-ends", type: "circle", source: "t4r-selection-ends", paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": "#F2A03D", "circle-stroke-width": 3 } });
  }, [ready, selStart, selEnd, waypoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map?.getLayer("t4r-route-arrows")) return;
    map.setLayoutProperty("t4r-route-arrows", "visibility", showRouteArrows ? "visible" : "none");
  }, [ready, showRouteArrows]);

  // --- Puntos kilométricos (texto siempre horizontal) -------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const totalKm = Number(gpxTrack?.total_distance) || (waypoints[waypoints.length - 1]?.distance ?? 0);
    const features = [];
    for (let km = 1; km < totalKm; km += 1) {
      const p = pointAtDistance(waypoints, km * 1000);
      if (p) features.push({ type: "Feature", properties: { km: String(km) }, geometry: { type: "Point", coordinates: [p.lng, p.lat] } });
    }
    const data = { type: "FeatureCollection", features };
    if (map.getSource("t4r-km")) {
      map.getSource("t4r-km").setData(data);
    } else {
      map.addSource("t4r-km", { type: "geojson", data });
      map.addLayer({ id: "t4r-km-circle", type: "circle", source: "t4r-km", paint: { "circle-radius": 12, "circle-color": "#ffffff", "circle-stroke-color": "#3b82f6", "circle-stroke-width": 2 } });
      map.addLayer({
        id: "t4r-km-label", type: "symbol", source: "t4r-km",
        layout: { "text-field": ["get", "km"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-allow-overlap": true, "text-rotation-alignment": "viewport" },
        paint: { "text-color": "#2563eb" },
      });
    }
    ["t4r-km-circle", "t4r-km-label"].forEach((id) => map.setLayoutProperty(id, "visibility", showKmMarkers ? "visible" : "none"));
  }, [ready, waypoints, gpxTrack?.total_distance, showKmMarkers]);

  // --- POIs ------------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    markersRef.current.pois.forEach((m) => m.remove());
    markersRef.current.pois = pois
      .filter((poi) => Number.isFinite(Number(poi.latitude)) && Number.isFinite(Number(poi.longitude)))
      .map((poi) => {
        const type = poiTypes.find((t) => t.id === poi.poi_type_id);
        const popup = new maplibregl.Popup({ offset: 16, closeButton: false }).setHTML(
          `<div style="text-align:center"><strong>${escapeHtml(poi.name || type?.name || "Punto de interés")}</strong><br/><span style="color:#64748b">Km ${(Number(poi.distance_from_start || 0) / 1000).toFixed(1)}</span></div>`
        );
        return new maplibregl.Marker({ element: poiMarker(type) }).setLngLat([Number(poi.longitude), Number(poi.latitude)]).setPopup(popup).addTo(map);
      });
  }, [ready, pois, poiTypes]);

  // --- Corredores ------------------------------------------------------------
  // Un marcador por corredor que se crea una vez y se mueve suavemente: se
  // interpola entre posiciones y, si faltan datos, avanza sobre el GPX con su
  // última velocidad unos segundos (ver runnerMotion.mjs).
  const motionRef = useRef(null);
  if (!motionRef.current) motionRef.current = createRunnerMotion();
  useEffect(() => { motionRef.current.setTrack(waypoints); }, [waypoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const markers = markersRef.current.runnerMarkers || (markersRef.current.runnerMarkers = new Map());
    const valid = runners.filter((r) => Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)));
    motionRef.current.update(valid);
    const seen = new Set();
    for (const runner of valid) {
      seen.add(runner.id);
      const look = `${runner.color}|${runner.user_name || runner.device_name || ''}`;
      const existing = markers.get(runner.id);
      if (existing) {
        if (existing.look !== look) {
          existing.marker.getElement().innerHTML = runnerMarker(runner).innerHTML;
          existing.look = look;
        }
        continue;
      }
      const start = motionRef.current.position(runner.id) || { lat: Number(runner.latitude), lng: Number(runner.longitude) };
      const element = runnerMarker(runner);
      const runnerId = runner.id;
      element.addEventListener("click", (event) => {
        if (!onRunnerClickRef.current) return;
        event.stopPropagation();
        onRunnerClickRef.current(runnerId);
      });
      const marker = new maplibregl.Marker({ element }).setLngLat([start.lng, start.lat]).addTo(map);
      markers.set(runner.id, { marker, look });
    }
    for (const [id, entry] of markers) {
      if (!seen.has(id)) { entry.marker.remove(); markers.delete(id); }
    }
  }, [ready, runners]);

  useEffect(() => {
    if (!ready) return undefined;
    let frame = 0;
    const tick = () => {
      const markers = markersRef.current.runnerMarkers;
      if (markers?.size) {
        const now = performance.now();
        for (const [id, entry] of markers) {
          const p = motionRef.current.position(id, now);
          if (p) entry.marker.setLngLat([p.lng, p.lat]);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    markersRef.current.selected?.remove();
    markersRef.current.selected = null;
    if (selectedPoint && Number.isFinite(Number(selectedPoint.lat)) && Number.isFinite(Number(selectedPoint.lng))) {
      markersRef.current.selected = new maplibregl.Marker({ element: markerElement('<div style="width:16px;height:16px;border-radius:50%;background:#f59e0b;border:2px solid #fff"></div>') })
        .setLngLat([Number(selectedPoint.lng), Number(selectedPoint.lat)]).addTo(map);
    }
  }, [ready, selectedPoint]);


  // --- Círculos de distancia alrededor de tu posición (2, 5, 10 y 25 km) ------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const lat = Number(currentPosition?.lat), lng = Number(currentPosition?.lng);
    const data = showDistanceCircles && Number.isFinite(lat) && Number.isFinite(lng)
      ? { type: "FeatureCollection", features: [2, 5, 10, 25].map((km) => circleFeature(lat, lng, km)) }
      : EMPTY_FC;
    if (map.getSource("t4r-circles")) {
      map.getSource("t4r-circles").setData(data);
    } else {
      map.addSource("t4r-circles", { type: "geojson", data });
      map.addLayer({ id: "t4r-circles", type: "line", source: "t4r-circles", paint: { "line-color": "#2563eb", "line-width": 1, "line-opacity": 0.3 } }, map.getLayer("t4r-route-casing") ? "t4r-route-casing" : undefined);
    }
  }, [ready, showDistanceCircles, currentPosition?.lat, currentPosition?.lng]);

  // --- Viento a lo largo de la ruta -----------------------------------------
  // Previsión en varios puntos del GPX a la hora a la que vas a pasar. La ruta
  // se colorea según cómo te da el viento en el sentido de la marcha (rojo en
  // contra, ámbar lateral, verde a favor) y las etiquetas dan la velocidad.
  // El aviso se puede cerrar y quedan solo las flechas y la ruta coloreada.
  // Al volver a activar "Viento" el aviso vuelve a salir.
  const [windPanelClosed, setWindPanelClosed] = useState(false);
  useEffect(() => { if (!showWindArrows) setWindPanelClosed(false); }, [showWindArrows]);
  const wind = useWindAlongRoute(waypoints, showWindArrows, { position: currentPosition, speedKmh, fallbackWind: windData });
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const visible = showWindArrows && wind.pieces.length > 0;
    const data = {
      type: "FeatureCollection",
      features: visible ? wind.pieces.filter((p) => p.coords.length > 1).map((p) => ({
        type: "Feature", properties: { kind: p.kind }, geometry: { type: "LineString", coordinates: p.coords },
      })) : [],
    };
    if (!map.getSource("t4r-wind")) {
      map.addSource("t4r-wind", { type: "geojson", data });
      map.addLayer({
        id: "t4r-wind", type: "line", source: "t4r-wind",
        layout: { "line-join": "round", "line-cap": "butt" },
        paint: {
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 7, 14, 13],
          "line-opacity": 0.75,
          "line-color": ["match", ["get", "kind"], "head", WIND_KIND_COLORS.head, "tail", WIND_KIND_COLORS.tail, "cross", WIND_KIND_COLORS.cross, WIND_KIND_COLORS.calm],
        },
      }, map.getLayer("t4r-route-casing") ? "t4r-route-casing" : undefined);
    } else {
      map.getSource("t4r-wind").setData(data);
    }
    if (map.getLayer("t4r-wind")) map.setLayoutProperty("t4r-wind", "visibility", visible ? "visible" : "none");
  }, [ready, showWindArrows, wind.pieces]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return undefined;
    markersRef.current.wind.forEach((m) => m.remove());
    markersRef.current.wind = [];
    if (!showWindArrows || !wind.samples.length) return undefined;
    const step = Math.max(1, Math.ceil(wind.samples.length / 12));
    const arrows = [];
    let side = 1;
    wind.samples.forEach((sample, index) => {
      if (index % step !== 0) return;
      const travel = routeBearingAt(waypoints, sample.km);
      if (travel == null) return;
      const rel = relativeWind(sample.dir, travel, sample.speed);
      const pos = offsetPoint(sample.lat, sample.lng, travel + 90 * side, 90);
      side *= -1;
      const flow = normalizeBearing(sample.dir + 180); // hacia dónde sopla
      const element = windMarker(sample.speed, rel.kind);
      const arrow = element.querySelector(".t4r-wind-arrow");
      arrows.push({ arrow, flow });
      const time = sample.time ? new Date(sample.time).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }) : "";
      const popup = new maplibregl.Popup({ offset: 16, closeButton: false }).setHTML(
        `<div style="font:12px/1.35 system-ui,sans-serif;min-width:150px"><strong>Km ${sample.km.toFixed(1)}</strong>${time ? ` · ${time}` : ""}<br/>`
        + `<span style="color:${WIND_KIND_COLORS[rel.kind]};font-weight:700">Te da ${rel.labelEs}</span><br/>`
        + `${Math.round(sample.speed)} km/h${sample.gust ? ` · rachas ${Math.round(sample.gust)} km/h` : ""}<br/>`
        + `<span style="color:#64748b">Viene del ${cardinal(sample.dir)} (${Math.round(sample.dir)}°)</span></div>`
      );
      markersRef.current.wind.push(
        new maplibregl.Marker({ element, rotationAlignment: "viewport" }).setLngLat([pos.lng, pos.lat]).setPopup(popup).addTo(map)
      );
    });
    const orient = () => {
      const bearing = map.getBearing();
      for (const { arrow, flow } of arrows) if (arrow) arrow.style.transform = `rotate(${flow - bearing}deg)`;
    };
    orient();
    map.on("rotate", orient);
    return () => map.off("rotate", orient);
  }, [ready, showWindArrows, wind.samples, waypoints]);

  // --- Etiquetas de los grupos de corredoras ----------------------------------
  // Una pastilla encima de la primera de cada grupo: «Cabeza · 3», «G2 · 5».
  const groupLabelsKey = (groupLabels || []).map((g) => `${g.id}:${g.text}:${g.lat}:${g.lng}`).join("|");
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    markersRef.current.groups.forEach((m) => m.remove());
    markersRef.current.groups = (groupLabels || []).filter((g) => Number.isFinite(Number(g.lat)) && Number.isFinite(Number(g.lng))).map((g) => {
      const el = markerElement(
        `<div style="transform:translateY(-22px);white-space:nowrap;border-radius:999px;padding:1px 7px;font:700 11px/16px system-ui,sans-serif;color:#fff;background:${g.head ? "#B42318" : "#0F3D7A"};box-shadow:0 1px 3px rgba(0,0,0,.35);border:1.5px solid #fff">${String(g.text).replace(/[<>&]/g, "")}</div>`,
        "t4r-group-label"
      );
      el.style.pointerEvents = "none";
      return new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([Number(g.lng), Number(g.lat)]).addTo(map);
    });
  }, [ready, groupLabelsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- Previsión de lluvia animada (Open-Meteo) -------------------------------
  // Con "Lluvia" activado se pinta en azul, según la intensidad, la lluvia
  // prevista alrededor de la ruta para ahora y las próximas 2 horas en franjas
  // de 30 minutos, en bucle. Los tramos de la ruta que se mojan en cada franja
  // se marcan con un halo azul oscuro.
  const rain = useRainForecast(waypoints, showRainRadar);
  const [rainStep, setRainStep] = useState(0);
  const [rainPlaying, setRainPlaying] = useState(true);
  const frameCount = rain.frames.length;
  useEffect(() => { if (showRainRadar) { setRainStep(0); setRainPlaying(true); } }, [showRainRadar]);
  useEffect(() => {
    if (!showRainRadar || !rainPlaying || frameCount < 2) return undefined;
    // Un poco más de pausa en la última franja antes de volver a empezar.
    const delay = rainStep === frameCount - 1 ? 2200 : 1100;
    const timer = window.setTimeout(() => setRainStep((s) => (s + 1) % frameCount), delay);
    return () => window.clearTimeout(timer);
  }, [showRainRadar, rainPlaying, rainStep, frameCount]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const visible = showRainRadar && frameCount > 0;
    const grid = rain.forecast?.grid;
    const step = Math.min(rainStep, Math.max(0, frameCount - 1));
    if (visible && grid) {
      const coordinates = [[grid.west, grid.north], [grid.east, grid.north], [grid.east, grid.south], [grid.west, grid.south]];
      const url = rain.frames[step];
      const source = map.getSource("t4r-rainfc");
      if (!source) {
        map.addSource("t4r-rainfc", { type: "image", url, coordinates });
        map.addLayer({
          id: "t4r-rainfc", type: "raster", source: "t4r-rainfc",
          paint: { "raster-opacity": 0.82, "raster-fade-duration": 0, "raster-resampling": "linear" },
        }, map.getLayer("t4r-circles") ? "t4r-circles" : (map.getLayer("t4r-route-casing") ? "t4r-route-casing" : undefined));
      } else {
        source.updateImage({ url, coordinates });
      }
      const features = rain.wet.filter((w) => w.step === step && w.points.length > 1).map((w) => ({
        type: "Feature", properties: { mmh: w.maxMmh }, geometry: { type: "LineString", coordinates: w.points },
      }));
      const data = { type: "FeatureCollection", features };
      if (!map.getSource("t4r-rainwet")) {
        map.addSource("t4r-rainwet", { type: "geojson", data });
        map.addLayer({
          id: "t4r-rainwet", type: "line", source: "t4r-rainwet",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-width": 15, "line-opacity": 0.85,
            "line-color": ["step", ["get", "mmh"], "#38bdf8", 1, "#2563eb", 5, "#1e3a8a", 10, "#4c1d95"],
          },
        }, map.getLayer("t4r-route-casing") ? "t4r-route-casing" : undefined);
      } else {
        map.getSource("t4r-rainwet").setData(data);
      }
    }
    for (const id of ["t4r-rainfc", "t4r-rainwet"]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    }
  }, [ready, showRainRadar, rain.frames, rain.wet, rain.forecast, rainStep, frameCount]);

  // --- Tu posición -----------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!currentPosition || !Number.isFinite(Number(currentPosition.lat)) || !Number.isFinite(Number(currentPosition.lng))) {
      markersRef.current.position?.remove();
      markersRef.current.position = null;
      return;
    }
    const lngLat = [Number(currentPosition.lng), Number(currentPosition.lat)];
    if (!markersRef.current.position) {
      markersRef.current.position = new maplibregl.Marker({ element: positionMarker() }).setLngLat(lngLat).addTo(map);
    } else {
      markersRef.current.position.setLngLat(lngLat);
    }
  }, [ready, currentPosition?.lat, currentPosition?.lng]);

  // --- Seguimiento y orientación ----------------------------------------------
  // Norte arriba: bearing 0. Rumbo arriba: la dirección de la ruta (o del GPS
  // fuera de ella) apunta hacia arriba. Manual: el giro de los botones.
  // Tu posición va siempre en el centro del mapa.
  const lastOrientationRef = useRef({ mode: null, manual: null });
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    // Mientras giras con los dedos el mapa no se recoloca solo.
    if (userRotatingRef.current) return;
    const orientationChanged = lastOrientationRef.current.mode !== mapOrientation
      || (mapOrientation === "manual" && lastOrientationRef.current.manual !== manualRotation)
      || lastOrientationRef.current.view !== viewMode;
    lastOrientationRef.current = { mode: mapOrientation, manual: manualRotation, view: viewMode };
    // 3D: mapa inclinado y tu posición en la parte de abajo para ver más
    // carretera por delante. 2D: vista desde arriba con tu posición en el centro.
    const is3d = viewMode === "3d";
    const height = map.getContainer().clientHeight || 600;
    const pitch = is3d ? 55 : 0;
    const padding = is3d ? { top: Math.round(height * 0.38), bottom: 0, left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 };
    const buildingLayer = map.__t4rBuildingLayer;
    if (buildingLayer === BUILDINGS_3D && map.getLayer(BUILDINGS_3D)) map.setLayoutProperty(BUILDINGS_3D, "visibility", is3d ? "visible" : "none");

    let bearing = 0;
    if (mapOrientation === "heading-up") {
      const target = targetHeading({ waypoints, position: currentPosition, speedKmh });
      headingRef.current = smoothHeading(headingRef.current, target);
      bearing = headingRef.current ?? map.getBearing();
    } else if (mapOrientation === "manual") {
      bearing = normalizeBearing(-manualRotation);
      headingRef.current = null;
    } else {
      headingRef.current = null;
    }

    const following = followUser && currentPosition && Number.isFinite(Number(currentPosition.lat));
    // Sin seguimiento no se mueve el mapa con cada GPS: así no interrumpe al
    // usuario mientras lo arrastra o amplía. Solo se aplica el cambio de modo.
    if (!following && !orientationChanged) return;
    if (!following && map.isMoving()) return;
    const options = { bearing, pitch, padding, duration: orientationChanged ? 900 : 600, easing: (t) => t };
    if (following) options.center = [Number(currentPosition.lng), Number(currentPosition.lat)];
    programmaticMoveRef.current = true;
    map.once("moveend", () => { programmaticMoveRef.current = false; });
    map.easeTo(options);
  }, [ready, followUser, mapOrientation, manualRotation, currentPosition, speedKmh, waypoints, viewMode]);

  // --- Muñequito de Street View ---------------------------------------------
  // Mismo sistema que en el mapa de Google: se arrastra, se marca el punto del
  // GPX más cercano (hasta 300 m), y al soltar se busca una panorámica de
  // Street View en ese punto y se abre la ventana.
  const pegmanRef = useRef(null);
  const svTargetRef = useRef(null);
  const [svDragging, setSvDragging] = useState(false);
  const onStreetViewOpenRef = useRef(onStreetViewOpen);
  useEffect(() => { onStreetViewOpenRef.current = onStreetViewOpen; }, [onStreetViewOpen]);

  const startPegmanDrag = (event) => {
    const map = mapRef.current;
    if (!map || !onStreetViewOpenRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    setSvDragging(true);
    const ghost = pegmanRef.current.cloneNode(true);
    Object.assign(ghost.style, { position: "fixed", zIndex: "10000", pointerEvents: "none", opacity: "0.85", transform: "scale(1.1)", margin: "0", right: "auto", bottom: "auto" });
    document.body.appendChild(ghost);
    let candidate = null;
    let removeTimer = null;
    const removeTarget = () => { window.clearTimeout(removeTimer); svTargetRef.current?.remove(); svTargetRef.current = null; };
    const targetElement = (state) => {
      const colors = { search: ["#facc15", "rgba(253,224,71,.32)"], check: ["#3b82f6", "rgba(147,197,253,.5)"], none: ["#94a3b8", "rgba(203,213,225,.3)"] }[state];
      const el = document.createElement("div");
      el.style.cssText = `width:22px;height:22px;border-radius:50%;border:3px solid ${colors[0]};background:${colors[1]};pointer-events:none`;
      return el;
    };
    const setTarget = (point, state = "search") => {
      if (!point) { removeTarget(); return; }
      svTargetRef.current?.remove();
      svTargetRef.current = new maplibregl.Marker({ element: targetElement(state) }).setLngLat([point.lng, point.lat]).addTo(map);
    };
    const nearestTrackPoint = (lat, lng) => {
      let best = null, bestDistance = Infinity;
      const kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
      for (const p of waypoints) {
        const d = Math.hypot((p.lng - lng) * kx, (p.lat - lat) * ky);
        if (d < bestDistance) { best = p; bestDistance = d; }
      }
      return best && bestDistance <= 300 ? best : null;
    };
    const move = (e) => {
      e.preventDefault?.();
      ghost.style.left = `${e.clientX - ghost.offsetWidth / 2}px`;
      ghost.style.top = `${e.clientY - ghost.offsetHeight * 0.35}px`;
      const rect = map.getContainer().getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) { candidate = null; removeTarget(); return; }
      const ll = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
      candidate = nearestTrackPoint(ll.lat, ll.lng);
      setTarget(candidate);
    };
    const stop = async () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.removeEventListener("pointercancel", stop);
      ghost.remove();
      setSvDragging(false);
      if (!candidate) { removeTarget(); return; }
      setTarget(candidate, "check");
      try {
        const metadata = await getStreetViewMetadata({ latitude: candidate.lat, longitude: candidate.lng });
        if (metadata?.available) {
          onStreetViewOpenRef.current?.({ lat: metadata.location?.lat ?? candidate.lat, lng: metadata.location?.lng ?? candidate.lng, panoId: metadata.panoId });
          removeTarget();
        } else {
          setTarget(candidate, "none");
          removeTimer = window.setTimeout(removeTarget, 700);
        }
      } catch {
        removeTarget();
      }
    };
    move(event);
    document.addEventListener("pointermove", move, { passive: false });
    document.addEventListener("pointerup", stop, { once: true });
    document.addEventListener("pointercancel", stop, { once: true });
  };

  return (
    <div className="t4r-vector-map relative w-full h-full" style={{ borderRadius: 12, overflow: "hidden" }}>
      <div ref={containerRef} className="absolute inset-0" />
      {mapUnavailable && (
        <div className="absolute inset-0 z-[5] flex items-center justify-center bg-slate-100 p-6 text-center text-sm text-slate-600">
          No hay mapa guardado en este dispositivo y no hay conexión. Abre la ruta una vez con cobertura para descargarla.
        </div>
      )}
      {showWindArrows && !windPanelClosed && (
        <DraggablePanel
          storageKey="track4race:wind-summary-layout"
          panelClassName="z-[1002]"
          className={`absolute left-2 z-[1002] ${profileVisible ? "t4r-rain-over-profile" : "bottom-8"} ${showRainRadar ? "t4r-wind-above-rain" : ""}`}
        >
          <div style={{ width: "min(290px, calc(100vw - 140px))" }}>
            <WindSummary wind={wind} onClose={() => setWindPanelClosed(true)} />
          </div>
        </DraggablePanel>
      )}
      {showRainRadar && (
        <div
          className={`absolute left-1/2 z-[1001] flex -translate-x-1/2 flex-col gap-1.5 ${profileVisible ? "t4r-rain-over-profile" : "bottom-8"}`}
          style={{ width: "min(380px, calc(100% - 120px))", minWidth: 250 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {showRainRadar && (
            <RainTimeline
              rain={rain}
              step={Math.min(rainStep, Math.max(0, frameCount - 1))}
              playing={rainPlaying}
              onStep={(i) => { setRainPlaying(false); setRainStep(i); }}
              onTogglePlay={() => setRainPlaying((p) => !p)}
            />
          )}
        </div>
      )}
      {onStreetViewOpen && (
        <img
          ref={pegmanRef}
          src="/streetview-pegman.png"
          alt="Street View"
          title="Arrastra sobre la ruta para ver en Street View"
          draggable={false}
          onPointerDown={startPegmanDrag}
          className={`t4r-pegman absolute right-2 z-[1002] select-none ${profileVisible ? "t4r-pegman-over-profile" : "bottom-8"}`}
          style={{ width: 40, height: 50, objectFit: "contain", touchAction: "none", cursor: svDragging ? "grabbing" : "grab", opacity: svDragging ? 1 : 0.75 }}
        />
      )}
      <style>{`.t4r-vector-marker{cursor:pointer;line-height:0}.t4r-vector-map .maplibregl-ctrl-attrib{font-size:10px}
        .t4r-pegman-over-profile,.t4r-rain-over-profile{bottom:calc(var(--t4r-profile-h) + 8px)}
        @media (max-height:500px) and (orientation:landscape){.t4r-pegman-over-profile,.t4r-rain-over-profile{bottom:calc(var(--t4r-profile-h) + 6px)}}
        .t4r-wind-above-rain{margin-bottom:112px}`}</style>
    </div>
  );
}
