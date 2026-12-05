import React, { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { normalizeBearing, pointAtDistance, smoothHeading, targetHeading } from "./mapHeading.mjs";

// Mapa vectorial (MapLibre + estilo OpenFreeMap Liberty, gratuito y sin clave).
// A diferencia de las teselas de imagen, al girar el mapa los nombres de
// pueblos y puntos se quedan horizontales y los de las calles siguen la vía.
export const VECTOR_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

const START_ICON = "https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/547c0e081_salida.png";
const FINISH_ICON = "https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/606446fa4_llegada.png";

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
  if (poiType?.icon_url) return imageMarker(poiType.icon_url, 30);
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
  runners = [],
  mapOrientation = "north-up",
  manualRotation = 0,
  followUser = false,
  onMapInteraction,
  onMapReady,
  onMapVisible,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [ready, setReady] = useState(false);
  const markersRef = useRef({ static: [], pois: [], runners: [], position: null, selected: null });
  const headingRef = useRef(null);
  const programmaticMoveRef = useRef(false);
  const callbacksRef = useRef({ onMapInteraction, onMapReady, onMapVisible });
  useEffect(() => { callbacksRef.current = { onMapInteraction, onMapReady, onMapVisible }; }, [onMapInteraction, onMapReady, onMapVisible]);

  const waypoints = gpxTrack?.waypoints || [];

  // --- Crear el mapa --------------------------------------------------------
  useEffect(() => {
    if (!containerRef.current) return undefined;
    const first = waypoints[0];
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: VECTOR_STYLE_URL,
      center: first ? [first.lng, first.lat] : [-3.7, 40.4],
      zoom: 11,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
    });
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;

    const userMoved = (event) => {
      // Solo los gestos del usuario traen originalEvent; los movimientos del seguimiento no.
      if (event.originalEvent) callbacksRef.current.onMapInteraction?.();
    };
    map.on("dragstart", userMoved);
    map.on("zoomstart", userMoved);
    // Al terminar cada gesto se reinicia la cuenta para volver a seguirte.
    map.on("moveend", userMoved);

    map.on("load", () => {
      if (!map.hasImage("t4r-arrow")) map.addImage("t4r-arrow", arrowImage(), { pixelRatio: 2 });
      setReady(true);
      callbacksRef.current.onMapReady?.(leafletLikeAdapter(map));
      map.once("idle", () => callbacksRef.current.onMapVisible?.());
    });
    // Si el estilo tarda o falla, no dejar la pantalla de carga colgada.
    const visibleFallback = window.setTimeout(() => callbacksRef.current.onMapVisible?.(), 8000);

    const resize = new ResizeObserver(() => map.resize());
    resize.observe(containerRef.current);
    return () => {
      window.clearTimeout(visibleFallback);
      resize.disconnect();
      map.remove();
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
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    markersRef.current.runners.forEach((m) => m.remove());
    markersRef.current.runners = runners
      .filter((r) => Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)))
      .map((r) => new maplibregl.Marker({ element: runnerMarker(r) }).setLngLat([Number(r.longitude), Number(r.latitude)]).addTo(map));
  }, [ready, runners]);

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
    const orientationChanged = lastOrientationRef.current.mode !== mapOrientation
      || (mapOrientation === "manual" && lastOrientationRef.current.manual !== manualRotation);
    lastOrientationRef.current = { mode: mapOrientation, manual: manualRotation };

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
    const options = { bearing, duration: 600, easing: (t) => t };
    if (following) options.center = [Number(currentPosition.lng), Number(currentPosition.lat)];
    programmaticMoveRef.current = true;
    map.once("moveend", () => { programmaticMoveRef.current = false; });
    map.easeTo(options);
  }, [ready, followUser, mapOrientation, manualRotation, currentPosition, speedKmh, waypoints]);

  return (
    <div className="t4r-vector-map relative w-full h-full" style={{ borderRadius: 12, overflow: "hidden" }}>
      <div ref={containerRef} className="absolute inset-0" />
      <style>{`.t4r-vector-marker{cursor:pointer;line-height:0}.t4r-vector-map .maplibregl-ctrl-attrib{font-size:10px}`}</style>
    </div>
  );
}
