
import React, { useState, useRef, useEffect, useCallback } from "react";
import { computeProfileSegments, segmentAt, BANDS } from "./profileSegments.mjs";
import { AreaChart, Area, XAxis, YAxis, ResponsiveContainer, ReferenceLine, Tooltip as RechartsTooltip, ReferenceDot, ReferenceArea } from "recharts";
import { X, Plus, Minus, ChevronsLeft, ChevronsRight, Expand } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useLanguage } from "@/lib/LanguageContext";


// NEW: Popup for clicked points on the chart
const ChartClickPopup = ({ pointInfo, totalDistance, onClose }) => {
  const { language } = useLanguage();
  const en = language === 'en';
  if (!pointInfo) return null;

  const remainingDistance = totalDistance - pointInfo.distance;

  return (
    <div
      className="absolute bg-white/90 backdrop-blur-sm border border-slate-300 p-3 rounded-lg shadow-xl z-20 text-sm pointer-events-auto"
      style={{
        left: pointInfo.x,
        bottom: pointInfo.y,
        transform: 'translateX(-50%)',
        minWidth: '180px'
      }}
    >
      <button onClick={onClose} className="absolute top-1 right-1 text-slate-400 hover:text-slate-700">
        <X className="w-4 h-4" />
      </button>
      <h4 className="font-bold text-slate-800 mb-2 text-base">
        {pointInfo.runnerName || `Km ${pointInfo.distance.toFixed(1)}`}
      </h4>
      <div className="space-y-1 text-slate-600">
        <p><strong>{en ? 'Altitude:' : 'Altitud:'}</strong> {pointInfo.elevation.toFixed(0)} m</p>
        <p><strong>{en ? 'Distance to finish:' : 'Distancia a meta:'}</strong> {remainingDistance.toFixed(1)} km</p>
        {pointInfo.grade && <p><strong>{en ? 'Gradient:' : 'Pendiente:'}</strong> {pointInfo.grade.toFixed(1)} %</p>}
      </div>
    </div>
  );
};


// Tooltip/Popup que aparece al hacer clic en un POI
const PoiPopup = ({ poi, poiType, onClose }) => {
  const { language } = useLanguage();
  const en = language === 'en';
  if (!poi) return null;

  return (
    <div
      className="absolute bg-white/90 backdrop-blur-sm border border-slate-300 p-3 rounded-lg shadow-xl z-20 text-sm"
      style={{
        left: poi.x,
        top: poi.y,
        transform: 'translate(-50%, -110%)', // Posiciona el popup encima y centrado del cursor
        minWidth: '180px'
      }}>

      <button onClick={onClose} className="absolute top-1 right-1 text-slate-400 hover:text-slate-700">
        <X className="w-4 h-4" />
      </button>
      <h4 className="font-bold text-slate-800 mb-2 text-base">{poi.name || poiType?.name || 'POI'}</h4>
      <div className="space-y-1 text-slate-600">
        <p><strong>Km:</strong> {poi.distance.toFixed(1)}</p>
        <p><strong>{en ? 'Elevation:' : 'Elevación:'}</strong> {poi.elevation.toFixed(0)} m</p>
        <p><strong>{en ? 'Gradient:' : 'Pendiente:'}</strong> {poi.grade.toFixed(1)} %</p>
      </div>
    </div>);

};


// Componente para renderizar la etiqueta del icono sobre la ReferenceLine
// RESTAURADO al estilo original, sin recuadro.
const PoiReferenceLabel = ({ viewBox, poi, poiType, onMarkerClick, yDomainMin, yDomainMax, chartHeight }) => {
  const { x } = viewBox;
  const iconSize = 24;
  const markerOffset = iconSize / 2;

  // Calculate the profile line's Y position within the chart's plotting area
  const elevationRange = yDomainMax - yDomainMin;
  const elevationRatio = (poi.elevation - yDomainMin) / elevationRange;
  const profileY = chartHeight - (elevationRatio * chartHeight);

  // Position the marker's top edge just above the profile line
  let markerY = profileY - iconSize;

  // Adjust if marker goes above the chart boundary
  if (markerY < 0) {
      markerY = 0;
  }

  const poiDistanceKm = poi.distance;

  const handleClick = () => {
    if (onMarkerClick) {
      // Pass the full poi object to the external handler
      onMarkerClick(poi);
    }
  };

  return (
    <g onClick={handleClick} style={{ cursor: 'pointer' }} className="group">
      <g transform={`translate(${x - markerOffset}, ${markerY})`}>
        {/* Restaurado: El icono directamente, sin recuadro */}
        {poiType?.icon_url ? (
          <g style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.3))' }}>
            {/* Recorte redondo: sin las esquinas del cuadrado de la imagen */}
            <clipPath id={`poi-round-${poi.id}`}>
              <circle cx={iconSize / 2} cy={iconSize / 2} r={iconSize / 2} />
            </clipPath>
            <circle cx={iconSize / 2} cy={iconSize / 2} r={iconSize / 2} fill="#fff" />
            <image
              href={poiType.icon_url}
              x="0"
              y="0"
              width={iconSize}
              height={iconSize}
              preserveAspectRatio="xMidYMid slice"
              clipPath={`url(#poi-round-${poi.id})`}
            />
          </g>
        ) : (
          <circle
            cx={iconSize / 2}
            cy={iconSize / 2}
            r={iconSize / 2 - 2}
            fill={poiType?.color || '#3b82f6'}
            stroke="white"
            strokeWidth={2}
            style={{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,0.3))' }}
          />
        )}
        
        {/* Tooltip on hover - hidden by default, shown on parent hover */}
        <g className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none">
          <rect
            x={iconSize / 2 - 60}
            y={-50}
            width="120"
            height="35"
            fill="rgba(0,0,0,0.8)"
            rx="4"
          />
          <text
            x={iconSize / 2}
            y={-37}
            textAnchor="middle"
            fill="white"
            fontSize="11"
            fontWeight="bold"
          >
            {poi.name || poiType?.name || 'POI'}
          </text>
          <text
            x={iconSize / 2}
            y={-23}
            textAnchor="middle"
            fill="#94a3b8"
            fontSize="9"
          >
            Km {poiDistanceKm.toFixed(1)} • Click para ir
          </text>
        </g>
      </g>
    </g>
  );
};


// Componente personalizado para las etiquetas del eje X (kilómetros)
// Inicio del área del perfil (ancho del eje de altitudes, sin margen izquierdo).
const PLOT_LEFT = 40;

const CustomXAxisTick = ({ x, y, payload, index, width }) => {
  if (payload.value === undefined) return null;
  // Formatear con un decimal si no es un número entero
  const formattedValue = Number.isInteger(payload.value)
    ? `${payload.value}km`
    : `${payload.value.toFixed(1)}km`;

  return (
    <g transform={`translate(${x},${y})`}>
      {/* Una sola franja blanca translúcida a lo largo de todo el eje (se dibuja
          con la primera etiqueta, para quedar debajo de todos los textos). */}
      {index === 0 && width > 0 && (
        <rect x={PLOT_LEFT - x} y={-9} width={width} height={16} fill="rgba(255, 255, 255, 0.6)" />
      )}
      {/* Texto de la etiqueta */}
      <text x={0} y={2} textAnchor="middle" fill="#1e293b" fontSize={11} fontWeight="bold">
        {formattedValue}
      </text>
    </g>);

};



// Tramos por rampas (colores v2), guardados por ruta y nivel de detalle.
const segmentCache = new WeakMap();
function cachedSegments(waypoints, visibleKm) {
  const bucket = visibleKm < 6 ? 4 : visibleKm < 15 ? 10 : visibleKm < 40 ? 25 : visibleKm < 90 ? 60 : 150;
  let byBucket = segmentCache.get(waypoints);
  if (!byBucket) { byBucket = new Map(); segmentCache.set(waypoints, byBucket); }
  if (!byBucket.has(bucket)) byBucket.set(bucket, computeProfileSegments(waypoints, { visibleKm: bucket }));
  return byBucket.get(bucket);
}

export default function ElevationProfile({
  gpxTrack,
  currentPosition,
  pois = [],
  poiTypes = [],
  runners = [],
  onPoiClick,
  elevationSegments = null,
  selectionMode: _legacySelectionMode = false, // ya no se usa: se selecciona manteniendo pulsado
  selectedRange = null, // tramo seleccionado { startKm, endKm }
  onSegmentSelect,
  infoRequest = null, // { a, b, name, nonce }: mostrar la info de un tramo (p. ej. un puerto tocado en la lista)
  colorMode = 'v2'
}) {
  const selectionMode = false;
  const { language } = useLanguage(); const en = language === 'en';
  const [clickedPoi, setClickedPoi] = useState(null);
  const [clickedPoiType, setClickedPoiType] = useState(null);
  const [clickedPointInfo, setClickedPointInfo] = useState(null);
  const [viewDomain, setViewDomain] = useState(null); // [minKm, maxKm]
  const [isMobile, setIsMobile] = useState(false);

  const chartRef = useRef(null); // This will be the main container div
  // Alto real del gráfico (cambia según pantalla: iPhone, iPad, ordenador).
  const [boxHeight, setBoxHeight] = useState(192);
  useEffect(() => {
    const el = chartRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const h = Math.round(entry.contentRect.height);
      if (h > 60) setBoxHeight(h);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const pinchStartDistance = useRef(null);
  const panStart = useRef(null);

  // Información del punto tocado o del tramo (franja de debajo) y gestos.
  const [info, setInfo] = useState(null);
  const infoTimer = useRef(null);
  const gesture = useRef(null);
  const lastTouchAt = useRef(0);
  useEffect(() => () => window.clearTimeout(infoTimer.current), []);

  // State for selection mode
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectionStart, setSelectionStart] = useState(null); // in km
  const [selectionEnd, setSelectionEnd] = useState(null);     // in km

  useEffect(() => {
    const checkIsMobile = () => /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    setIsMobile(checkIsMobile());
  }, []);

  // Handle POI marker click (for external navigation/action)
  const handlePoiMarkerClick = useCallback((poi) => {
    // Close internal chart popups if user is likely navigating away
    setClickedPoi(null); // Close the POI specific popup
    setClickedPointInfo(null); // Close the general chart click popup

    if (onPoiClick && typeof onPoiClick === 'function') {
      onPoiClick(poi); // Call the external handler with the full POI object
    }
  }, [onPoiClick]);

  const infoRequestHandler = useRef(null);
  useEffect(() => {
    if (infoRequest) infoRequestHandler.current?.(infoRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [infoRequest?.nonce]);

  if (!gpxTrack?.waypoints?.length) {
    return null;
  }
  
  const totalDistance = gpxTrack.total_distance;
  const domain = viewDomain || [0, totalDistance];
  const [minDomain, maxDomain] = domain;

  const data = gpxTrack.waypoints.map((point, index) => {
    let grade = 0;
    if (index > 0 && index < gpxTrack.waypoints.length - 1) {
      const current = point;
      const previous = gpxTrack.waypoints[index - 1];
      const elevationDiff = current.elevation - previous.elevation;
      const distanceDiff = (current.distance - previous.distance) * 1000;
      grade = distanceDiff > 0 ? elevationDiff / distanceDiff * 100 : 0;
    }

    return {
      distance: point.distance,
      elevation: point.elevation,
      grade: grade,
      index,
      ...point
    };
  });

  const interpolateValue = (distanceKm, waypoints, key) => {
    if (!waypoints || waypoints.length === 0) return 0;
    if (distanceKm <= waypoints[0].distance) return waypoints[0][key];
    if (distanceKm >= waypoints[waypoints.length - 1].distance) return waypoints[waypoints.length - 1][key];

    for (let i = 0; i < waypoints.length - 1; i++) {
      const p1 = waypoints[i];
      const p2 = waypoints[i + 1];
      if (distanceKm >= p1.distance && distanceKm <= p2.distance) {
        const ratio = (distanceKm - p1.distance) / (p2.distance - p1.distance);
        return p1[key] + (p2[key] - p1[key]) * ratio;
      }
    }
    return waypoints[0][key];
  };

  // Parte ya recorrida: una segunda área, igual que el perfil, que solo llega
  // hasta tu posición y lo oscurece. Así se oscurece solo el dibujo del perfil
  // (no el cielo de encima). Se añade un punto interpolado exacto en tu posición.
  const progressKm = currentPosition?.distance != null
    ? Math.min(totalDistance, Math.max(0, currentPosition.distance / 1000))
    : null;
  const chartData = (() => {
    if (progressKm === null || progressKm <= 0) return data;
    const withDone = data.map((point) => ({ ...point, elevationDone: point.distance <= progressKm ? point.elevation : null }));
    if (!data.some((point) => point.distance === progressKm)) {
      const insertAt = withDone.findIndex((point) => point.distance > progressKm);
      if (insertAt > 0) {
        const elevation = interpolateValue(progressKm, data, 'elevation');
        const neighbour = withDone[insertAt - 1];
        withDone.splice(insertAt, 0, { ...neighbour, distance: progressKm, elevation, elevationDone: elevation, index: neighbour.index });
      }
    }
    return withDone;
  })();

  const poisWithData = pois.
  filter((poi) => {
    const poiType = poiTypes.find((pt) => pt.id === poi.poi_type_id);
    // Solo mostrar POIs cuyos tipos están marcados para mostrar en perfil
    return poiType && poiType.show_in_profile === true;
  }).
  map((poi) => {
    const distanceKm = poi.distance_from_start / 1000;
    return {
      ...poi,
      distance: distanceKm,
      elevation: interpolateValue(distanceKm, data, 'elevation'),
      grade: interpolateValue(distanceKm, data, 'grade')
    };
  });

  // Altitudes reales del trazado (las guardadas en la ruta pueden no coincidir).
  let minEle = Infinity, maxEle = -Infinity;
  for (const p of data) { const e = Number(p.elevation); if (Number.isFinite(e)) { if (e < minEle) minEle = e; if (e > maxEle) maxEle = e; } }
  const maxElevation = Number.isFinite(maxEle) ? maxEle : Number(gpxTrack.max_elevation) || 0;
  const minElevation = Number.isFinite(minEle) ? minEle : Number(gpxTrack.min_elevation) || 0;
  const elevationRange = maxElevation - minElevation;

  // SISTEMA ADAPTATIVO DE PADDING SEGÚN EL DESNIVEL
  const calculateAdaptivePadding = (desnivel) => {
    if (desnivel < 50) {
      // Rutas muy planas (< 50m): Mucho padding para suavizar pequeñas ondulaciones
      return Math.max(100, desnivel * 2.5);
    } else if (desnivel < 200) {
      // Rutas onduladas (50-200m): Padding moderado-alto
      return Math.max(80, desnivel * 1.2);
    } else if (desnivel < 500) {
      // Rutas con colinas (200-500m): Padding moderado
      return Math.max(50, desnivel * 0.6);
    } else if (desnivel < 1000) {
      // Rutas montañosas (500-1000m): Padding bajo para mostrar las subidas
      return Math.max(30, desnivel * 0.3);
    } else {
      // Rutas de alta montaña (> 1000m): Padding mínimo para mostrar dramatismo
      return Math.max(20, desnivel * 0.15);
    }
  };

  // Escala ajustada al desnivel real: el relieve ocupa todo el alto del
  // gráfico y las subidas se notan también en rutas poco montañosas. Solo un
  // margen pequeño (mínimo 8 m) para que la línea no toque el borde.
  // (calculateAdaptivePadding se mantiene por si se quiere volver al perfil plano.)
  const verticalPadding = Math.max(8, elevationRange * 0.12);
  const iconMargin = 30; // Espacio extra para los iconos de POIs

  // El perfil se apoya abajo: nada de franja vacía ni cotas por debajo del
  // punto más bajo (y nunca negativas). El margen adaptativo se pasa arriba,
  // así la escala vertical (lo "aplanado" del perfil) no cambia.
  const bottomPad = Math.min(verticalPadding, Math.max(2, elevationRange * 0.04));
  const yDomainMin = Math.max(0, minElevation - bottomPad);
  // Escala vertical como en los libros de ruta: proporcional a la distancia que
  // se ve. Una etapa llana se ve llana (unos metros de desnivel no llenan el
  // gráfico) y un puerto sigue viéndose como puerto.
  const visibleKmForScale = Math.max(0.5, (domain?.[1] ?? totalDistance) - (domain?.[0] ?? 0));
  const minVisibleRange = 50 + visibleKmForScale * 6;
  const yDomainMax = yDomainMin + Math.max(elevationRange + verticalPadding, minVisibleRange) + iconMargin * Math.max(0.3, Math.min(1, elevationRange / 300));

  // Altura del área de dibujo: alto real del gráfico menos los márgenes del
  // AreaChart { top: 35, bottom: 20 }.
  // Alto útil (la misma cuenta de antes, con el eje de km más pegado al relieve).
  const chartHeight = boxHeight - 28 - 4;

  // Handlers for zoom and pan (existing)
  const handleZoom = (factor, center) => {
    if (selectionMode) return; // Disable zoom/pan in selection mode

    const currentCenter = center ?? (minDomain + maxDomain) / 2;
    const currentWidth = maxDomain - minDomain;
    const newWidth = Math.max(0.5, Math.min(currentWidth * factor, totalDistance));

    const ratio = (currentCenter - minDomain) / currentWidth;
    let newMin = currentCenter - newWidth * ratio;
    let newMax = newMin + newWidth;

    if (newMin < 0) {
      newMin = 0;
      newMax = newWidth;
    }
    if (newMax > totalDistance) {
      newMax = totalDistance;
      newMin = totalDistance - newWidth;
    }
    setViewDomain([newMin, newMax]);
  };

  const handlePan = (percentage) => {
    if (selectionMode) return; // Disable zoom/pan in selection mode

    const width = maxDomain - minDomain;
    const shift = width * percentage;
    
    let newMin = minDomain + shift;
    let newMax = maxDomain + shift;

    if (newMin < 0) {
      newMin = 0;
      newMax = width;
    } else if (newMax > totalDistance) { // Use else if to avoid conflicting conditions
      newMax = totalDistance;
      newMin = totalDistance - width;
    }
    setViewDomain([newMin, newMax]);
  };

  const handleReset = () => {
    if (selectionMode) return; // Disable reset in selection mode
    setViewDomain(null);
  };
  
  // Existing wheel handler (for zoom/pan)
  const handleWheel = (e) => {
    if (selectionMode) return; // Disable wheel zoom in selection mode
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 0.85 : 1.15; // Zoom in/out
    handleZoom(zoomFactor);
  };

  // Existing touch handlers (for zoom/pan)
  const handleTouchStartPanZoom = (e) => {
    if (selectionMode) return; // Disable touch gestures in selection mode

    if (e.touches.length === 2) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      pinchStartDistance.current = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
    } else if (e.touches.length === 1) {
      panStart.current = { x: e.touches[0].clientX, domain: viewDomain || [0, totalDistance] };
    }
  };

  const handleTouchMovePanZoom = (e) => {
    if (selectionMode) return; // Disable touch gestures in selection mode
    e.preventDefault();
    if (!chartRef.current) return; // Ensure chartRef is available

    if (e.touches.length === 2 && pinchStartDistance.current !== null) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDistance = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const zoomFactor = pinchStartDistance.current / currentDistance; // Invert factor for intuitive pinch-zoom
      
      const chartBounds = chartRef.current.getBoundingClientRect();
      const touchCenterPx = (t1.clientX + t2.clientX) / 2 - chartBounds.left;
      const centerRatio = touchCenterPx / chartBounds.width;
      const domainWidth = maxDomain - minDomain;
      const zoomCenterKm = minDomain + domainWidth * centerRatio;
      
      handleZoom(zoomFactor, zoomCenterKm);
      pinchStartDistance.current = currentDistance; // Update for next move event
    } else if (e.touches.length === 1 && panStart.current) {
      const chartWidth = chartRef.current.offsetWidth;
      const deltaX = e.touches[0].clientX - panStart.current.x;
      const domainWidth = panStart.current.domain[1] - panStart.current.domain[0];
      
      // Calculate panKm as a proportion of the visible domain
      const panKm = (deltaX / chartWidth) * domainWidth;

      let newMin = panStart.current.domain[0] - panKm;
      let newMax = panStart.current.domain[1] - panKm;

      if (newMin < 0) {
        newMin = 0;
        newMax = domainWidth;
      }
      if (newMax > totalDistance) {
        newMax = totalDistance;
        newMin = totalDistance - domainWidth;
      }
      setViewDomain([newMin, newMax]);
      panStart.current.x = e.touches[0].clientX; // Update starting position for continuous pan
      panStart.current.domain = [newMin, newMax]; // Update domain for continuous pan
    }
  };

  const handleTouchEndPanZoom = () => {
    if (selectionMode) return; // Disable touch gestures in selection mode
    pinchStartDistance.current = null;
    panStart.current = null;
  };

  const getTicks = () => {
      const [start, end] = domain;
      const range = end - start;
      const ticks = [];
      let interval;

      if (range <= 1) interval = 0.2;       // 200m
      else if (range <= 2.5) interval = 0.5;  // 500m
      else if (range <= 5) interval = 1;   // 1km
      else if (range <= 10) interval = 2;   // 2km
      else if (range <= 25) interval = 5;   // 5km
      else if (range <= 50) interval = 10;   // 10km
      else interval = Math.floor(range / 5);

      let currentTick = Math.ceil(start / interval) * interval;
      while (currentTick <= end) {
          ticks.push(parseFloat(currentTick.toFixed(2))); // Use toFixed to prevent float issues
          currentTick += interval;
      }
      return ticks.filter(tick => tick >= start && tick <= end);
  };


  const handleChartClick = (chartData) => {
    if (selectionMode) { // If in selection mode, disable regular chart point clicks
      setClickedPoi(null);
      setClickedPointInfo(null);
      return;
    }

    // If a popup is open, the first click should close it.
    if (clickedPoi || clickedPointInfo) {
      setClickedPoi(null);
      setClickedPointInfo(null);
      return;
    }

    if (chartData && chartData.activePayload && chartData.activePayload[0]) {
      const point = chartData.activePayload[0].payload;
      
      // chartData.chartX and chartData.chartY are coordinates relative to the SVG container.
      // The total height of the ResponsiveContainer is 192px (from h-48).
      // We want to pass the 'bottom' position for the popup.
      const popupX = chartData.chartX;
      const popupYFromBottom = boxHeight - chartData.chartY;

      setClickedPointInfo({
        ...point,
        x: popupX,
        y: popupYFromBottom,
      });
    }
  };

  const CustomTooltip = ({ active, payload, label }) => {
    if (selectionMode) return null; // Hide tooltip in selection mode
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      const grade = data.grade;
      const climbSegment = gpxTrack.climb_segments?.find((s) => label >= s.start_km && label <= s.end_km);
      return (
        <div className="bg-white/80 backdrop-blur-sm border border-slate-200 p-3 rounded-lg shadow-xl">
          <p className="font-semibold text-slate-800">Km {label?.toFixed(1)}</p>
          <p className="text-green-600">Elevación: {payload[0].value?.toFixed(0)}m</p>
          {v2Segments ? (() => { const seg = segmentAt(v2Segments, label); return seg ? (
            <p className="font-medium" style={{ color: seg.band <= 1 ? '#475569' : seg.color }}>
              {en ? BANDS[seg.band].en : BANDS[seg.band].es}: {(seg.toKm - seg.fromKm).toFixed(1)} km {en ? 'at' : 'al'} {seg.grade.toFixed(1)} %{Math.abs(seg.maxGrade - seg.grade) >= 1 ? ` · máx. ${seg.maxGrade.toFixed(0)} %` : ''}
              <span className="block text-xs text-slate-500">km {seg.fromKm.toFixed(1)}–{seg.toKm.toFixed(1)}</span>
            </p>) : null; })() : grade ? <p className="text-orange-600">{en ? 'Gradient' : 'Pendiente'}: {grade.toFixed(1)}%</p> : null}
          {climbSegment && <p className="text-red-600 font-medium">Subida: {climbSegment.grade_percent?.toFixed(1)}% ({climbSegment.elevation_gain?.toFixed(0)}m)</p>}
        </div>);

    }
    return null;
  };

  const getGradeColor = (grade) => {
    if (grade <= -12) return "#1e40af";
    if (grade <= -8) return "#1d4ed8";
    if (grade <= -5) return "#2563eb";
    if (grade <= -3) return "#3b82f6";
    if (grade < 0) return "#60a5fa";
    if (grade >= 12) return "#dc2626";
    if (grade >= 8) return "#ea580c";
    if (grade >= 5) return "#f59e0b";
    if (grade >= 3) return "#eab308";
    if (grade >= 1) return "#84cc16";
    return "#10b981";
  };

  const isV2 = colorMode === 'v2';
  const v2Segments = isV2 ? cachedSegments(gpxTrack.waypoints, Math.max(0.5, maxDomain - minDomain)) : null;
  const createDynamicGradient = () => {
    if (v2Segments && v2Segments.length) {
      // Bordes nítidos: dos paradas del mismo color en cada tramo.
      const startKm = data[0]?.distance || 0;
      const span = Math.max(0.001, (data[data.length - 1]?.distance || totalDistance) - startKm);
      return v2Segments.flatMap((seg, i) => [
        <stop key={`v2a-${i}`} offset={`${((seg.fromKm - startKm) / span) * 100}%`} stopColor={seg.color} stopOpacity={seg.band <= 1 ? 0.35 : 0.7} />,
        <stop key={`v2b-${i}`} offset={`${((seg.toKm - startKm) / span) * 100}%`} stopColor={seg.color} stopOpacity={seg.band <= 1 ? 0.35 : 0.7} />,
      ]);
    }
    return data.map((point, index) =>
    <stop key={`stop-${index}`} offset={`${point.distance / totalDistance * 100}%`} stopColor={getGradeColor(point.grade)} stopOpacity={0.8} />
    );
  };

  // Función para interpolar la elevación en la posición actual
  const getCurrentPositionElevation = () => {
    if (!currentPosition || !data || data.length === 0) return null;
    
    const currentDistanceKm = currentPosition.distance / 1000;
    return interpolateValue(currentDistanceKm, data, 'elevation');
  };

  // Componente para renderizar el indicador de posición actual (círculo negro prominente)
  const CurrentPositionIndicator = ({ cx, cy }) => {
    // No renderizar si las coordenadas no son válidas
    if (isNaN(cx) || isNaN(cy)) {
        return null;
    }
    return (
      <g>
        {/* Círculo exterior (sombra) */}
        <circle
          cx={cx}
          cy={cy}
          r={12}
          fill="rgba(0, 0, 0, 0.2)"
          style={{ filter: 'blur(2px)' }}
        />
        {/* Círculo principal negro */}
        <circle
          cx={cx}
          cy={cy}
          r={8}
          fill="#1e293b"
          stroke="#ffffff"
          strokeWidth={3}
          style={{ filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))' }}
        />
        {/* Punto central para mayor visibilidad */}
        <circle
          cx={cx}
          cy={cy}
          r={3}
          fill="#ffffff"
        />
      </g>
    );
  };
  
  // Custom dot for runners
  const RunnerDot = (props) => {
    const { cx, cy, payload, runner } = props;
    if (isNaN(cx) || isNaN(cy)) {
      return null;
    }

    const handleRunnerClick = (e) => {
      e.stopPropagation();
      setClickedPoi(null); // Close POI popup if open
      
      // cx, cy are relative to the plotting area of the chart.
      // The AreaChart has a top margin of 35px.
      // The ResponsiveContainer has a total height of 192px.
      // So the actual y position from the top of the SVG is cy + 35.
      // The popup needs 'bottom' position relative to the chartRef div.
      const popupX = cx;
      const popupYFromBottom = boxHeight - (cy + 35);

      setClickedPointInfo({
        distance: runner.distanceOnTrack / 1000,
        elevation: runner.elevationOnTrack,
        runnerName: runner.device_name || runner.user_name,
        x: popupX,
        y: popupYFromBottom,
      });
    };
  
    return (
      <TooltipProvider delayDuration={100}>
        <Tooltip>
          <TooltipTrigger asChild>
            <g onClick={handleRunnerClick} style={{ cursor: 'pointer' }}>
              <circle cx={cx} cy={cy} r={6} fill={runner.color} stroke="white" strokeWidth={2} style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))' }} />
            </g>
          </TooltipTrigger>
          <TooltipContent className="bg-slate-800 text-white border-slate-700">
            <p className="font-bold" style={{ color: runner.color }}>{runner.device_name}</p>
            <p className="text-xs">{runner.user_name}</p>
            <p className="text-xs">{en ? 'Click for more info' : 'Clic para más info'}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  };

  // Pre-calcular el punto de la posición actual para el gráfico
  const currentPositionDataPoint =
    currentPosition && currentPosition.distance !== undefined && currentPosition.distance > 0
      ? {
          distance: currentPosition.distance / 1000,
          elevation: getCurrentPositionElevation(),
        }
      : null;

  // Selection mode handlers (Mouse)
  const handleMouseDownSelection = (e) => {
    if (!selectionMode || !gpxTrack?.waypoints || !chartRef.current) return;
    
    const chartRect = chartRef.current.getBoundingClientRect();
    if (e.clientX < chartRect.left || e.clientX > chartRect.right ||
        e.clientY < chartRect.top || e.clientY > chartRect.bottom) {
      return;
    }

    const xInChart = e.clientX - chartRect.left;
    const chartWidth = chartRect.width;

    if (chartWidth === 0) return;

    const clickPercent = xInChart / chartWidth;
    
    const currentDomainWidth = maxDomain - minDomain;
    const clickKm = minDomain + (clickPercent * currentDomainWidth);
    
    setIsSelecting(true);
    setSelectionStart(clickKm);
    setSelectionEnd(clickKm);
  };

  const handleMouseMoveSelection = (e) => {
    if (!selectionMode || !isSelecting || !gpxTrack?.waypoints || !chartRef.current) return;
    
    const chartRect = chartRef.current.getBoundingClientRect();
    const xInChart = e.clientX - chartRect.left;
    const chartWidth = chartRect.width;

    if (chartWidth === 0) return;

    const clampedXInChart = Math.max(0, Math.min(xInChart, chartWidth));
    const movePercent = clampedXInChart / chartWidth;
    
    const currentDomainWidth = maxDomain - minDomain;
    const moveKm = minDomain + (movePercent * currentDomainWidth);
    
    setSelectionEnd(moveKm);
  };

  const handleMouseUpSelection = () => {
    if (!selectionMode || !isSelecting) return;
    
    setIsSelecting(false);
    
    if (selectionStart !== null && selectionEnd !== null) {
      const startKm = Math.min(selectionStart, selectionEnd);
      const endKm = Math.max(selectionStart, selectionEnd);
      
      if ((endKm - startKm) > 0.1) { // 0.1 km = 100m
        onSegmentSelect?.(startKm, endKm);
      }
    }
    
    setSelectionStart(null);
    setSelectionEnd(null);
  };

  // Selection mode handlers (Touch)
  const handleTouchStartSelection = (e) => {
    if (!selectionMode || !gpxTrack?.waypoints || !chartRef.current) return;
    
    e.preventDefault(); // Prevent default browser actions
    
    const chartRect = chartRef.current.getBoundingClientRect();
    const touch = e.touches[0];
    if (!touch || touch.clientX < chartRect.left || touch.clientX > chartRect.right ||
        touch.clientY < chartRect.top || touch.clientY > chartRect.bottom) {
      return;
    }

    const xInChart = touch.clientX - chartRect.left;
    const chartWidth = chartRect.width;

    if (chartWidth === 0) return;

    const clickPercent = xInChart / chartWidth;
    
    const currentDomainWidth = maxDomain - minDomain;
    const clickKm = minDomain + (clickPercent * currentDomainWidth);
    
    setIsSelecting(true);
    setSelectionStart(clickKm);
    setSelectionEnd(clickKm);
  };

  const handleTouchMoveSelection = (e) => {
    if (!selectionMode || !isSelecting || !gpxTrack?.waypoints || !chartRef.current) return;
    
    e.preventDefault(); // Prevent scrolling during selection
    
    const chartRect = chartRef.current.getBoundingClientRect();
    const touch = e.touches[0];
    if (!touch) return;

    const xInChart = touch.clientX - chartRect.left;
    const chartWidth = chartRect.width;

    if (chartWidth === 0) return;

    const clampedXInChart = Math.max(0, Math.min(xInChart, chartWidth));
    const movePercent = clampedXInChart / chartWidth;
    
    const currentDomainWidth = maxDomain - minDomain;
    const moveKm = minDomain + (movePercent * currentDomainWidth);
    
    setSelectionEnd(moveKm);
  };

  const handleTouchEndSelection = () => {
    if (!selectionMode || !isSelecting) return;
    
    setIsSelecting(false);
    
    if (selectionStart !== null && selectionEnd !== null) {
      const startKm = Math.min(selectionStart, selectionEnd);
      const endKm = Math.max(selectionStart, selectionEnd);
      
      if ((endKm - startKm) > 0.1) {
        onSegmentSelect?.(startKm, endKm);
      }
    }
    
    setSelectionStart(null);
    setSelectionEnd(null);
  };

  // Shared leave handler for selection (mouse and touch cancel)
  const handleLeaveSelection = () => {
    if (selectionMode && isSelecting) {
      setIsSelecting(false);
      setSelectionStart(null);
      setSelectionEnd(null);
    }
  };


  // ---- Gestos e información (sin ventanas: una franja debajo del perfil) ----
  const LONG_PRESS_MS = 450;
  const kmAtClientX = (clientX) => {
    const rect = chartRef.current?.getBoundingClientRect();
    if (!rect) return minDomain;
    const plotLeft = rect.left + 40, plotWidth = Math.max(1, rect.width - 40 - 20);
    const ratio = Math.min(1, Math.max(0, (clientX - plotLeft) / plotWidth));
    return minDomain + ratio * (maxDomain - minDomain);
  };
  const pointAtKm = (km) => {
    let lo = 0, hi = data.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (data[mid].distance < km) lo = mid; else hi = mid; }
    return Math.abs(data[lo].distance - km) <= Math.abs(data[hi].distance - km) ? data[lo] : data[hi];
  };
  const pointInfo = (km) => {
    const p = pointAtKm(km);
    const seg = v2Segments ? segmentAt(v2Segments, km) : null;
    return { kind: 'point', km, elevation: p.elevation, grade: seg ? seg.grade : (p.grade || 0), toGo: Math.max(0, totalDistance - km), seg };
  };
  const rangeInfo = (a, b) => {
    const inside = data.filter((p) => p.distance >= a && p.distance <= b);
    let gain = 0;
    for (let i = 1; i < inside.length; i++) gain += Math.max(0, inside[i].elevation - inside[i - 1].elevation);
    const first = pointAtKm(a), last = pointAtKm(b);
    const len = Math.max(0.001, b - a);
    const avg = ((last.elevation - first.elevation) / (len * 1000)) * 100;
    const max = (v2Segments || []).filter((sg) => sg.toKm > a && sg.fromKm < b).reduce((m, sg) => Math.max(m, sg.maxGrade ?? sg.grade), avg);
    return { kind: 'range', a, b, len, gain, avg, max };
  };
  const showInfo = (value, ms = 4000) => {
    setInfo(value);
    window.clearTimeout(infoTimer.current);
    if (value) infoTimer.current = window.setTimeout(() => setInfo(null), ms);
  };
  // Puerto tocado en la lista de POIs: su información en la franja, un poco más de tiempo.
  infoRequestHandler.current = (r) => {
    if (data?.length) showInfo({ ...rangeInfo(r.a, r.b), name: r.name }, 7000);
  };
  const beginGesture = (clientX, clientY) => {
    window.clearTimeout(gesture.current?.timer);
    const g = { x: clientX, y: clientY, mode: 'pending', timer: null };
    g.timer = window.setTimeout(() => {
      if (gesture.current !== g || g.mode !== 'pending') return;
      g.mode = 'select';
      const km = kmAtClientX(g.x);
      setIsSelecting(true); setSelectionStart(km); setSelectionEnd(km);
      try { navigator.vibrate?.(15); } catch { /* sin vibración */ }
      try { window.getSelection()?.removeAllRanges(); } catch { /* nada seleccionado */ }
    }, LONG_PRESS_MS);
    gesture.current = g;
    panStart.current = { x: clientX, domain: viewDomain || [0, totalDistance] };
  };
  const moveGesture = (clientX, clientY, event) => {
    const g = gesture.current;
    if (!g) return;
    if (g.mode === 'select') {
      event?.preventDefault?.();
      const km = kmAtClientX(clientX);
      setSelectionEnd(km);
      showInfo(rangeInfo(Math.min(selectionStart ?? km, km), Math.max(selectionStart ?? km, km)));
      return;
    }
    if (g.mode === 'pending' && Math.hypot(clientX - g.x, clientY - g.y) > 8) {
      window.clearTimeout(g.timer);
      g.mode = 'pan';
    }
    if (g.mode === 'pan' && panStart.current && chartRef.current) {
      event?.preventDefault?.();
      const chartWidth = chartRef.current.offsetWidth;
      const domainWidth = panStart.current.domain[1] - panStart.current.domain[0];
      const panKm = ((clientX - panStart.current.x) / chartWidth) * domainWidth;
      let newMin = panStart.current.domain[0] - panKm, newMax = panStart.current.domain[1] - panKm;
      if (newMin < 0) { newMin = 0; newMax = domainWidth; }
      if (newMax > totalDistance) { newMax = totalDistance; newMin = totalDistance - domainWidth; }
      if (domainWidth < totalDistance) setViewDomain([newMin, newMax]);
      panStart.current = { x: clientX, domain: [newMin, newMax] };
    }
  };
  function gestureEnd() {
    const g = gesture.current;
    gesture.current = null;
    pinchStartDistance.current = null;
    panStart.current = null;
    if (!g) return;
    window.clearTimeout(g.timer);
    if (g.mode === 'select') {
      const a = Math.min(selectionStart ?? 0, selectionEnd ?? 0), b = Math.max(selectionStart ?? 0, selectionEnd ?? 0);
      setIsSelecting(false); setSelectionStart(null); setSelectionEnd(null);
      if (b - a > 0.1) { onSegmentSelect?.(a, b); showInfo(rangeInfo(a, b)); }
      return;
    }
    if (g.mode === 'pending') {
      // Toque: información del punto; fuera del tramo seleccionado, lo quita.
      const km = kmAtClientX(g.x);
      if (selectedRange && (km < selectedRange.startKm || km > selectedRange.endKm)) onSegmentSelect?.(null, null);
      showInfo(pointInfo(km));
    }
  }
  function gestureCancel() {
    const g = gesture.current;
    if (g?.mode === 'select') { gestureEnd(); return; }
    if (g) window.clearTimeout(g.timer);
    gesture.current = null;
    pinchStartDistance.current = null;
    panStart.current = null;
  }
  const gestureTouchStart = (e) => {
    lastTouchAt.current = Date.now();
    if (e.touches.length === 2) {
      window.clearTimeout(gesture.current?.timer);
      gesture.current = { mode: 'pinch' };
      const [t1, t2] = [e.touches[0], e.touches[1]];
      pinchStartDistance.current = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      return;
    }
    if (e.touches.length === 1) beginGesture(e.touches[0].clientX, e.touches[0].clientY);
  };
  const gestureTouchMove = (e) => {
    lastTouchAt.current = Date.now();
    if (e.touches.length === 2 && pinchStartDistance.current !== null && chartRef.current) {
      e.preventDefault();
      const [t1, t2] = [e.touches[0], e.touches[1]];
      const current = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const bounds = chartRef.current.getBoundingClientRect();
      const ratio = ((t1.clientX + t2.clientX) / 2 - bounds.left) / bounds.width;
      handleZoom(pinchStartDistance.current / current, minDomain + (maxDomain - minDomain) * ratio);
      pinchStartDistance.current = current;
      return;
    }
    if (e.touches.length === 1) moveGesture(e.touches[0].clientX, e.touches[0].clientY, e);
  };
  const gestureMouseDown = (e) => {
    if (e.button !== 0 || Date.now() - lastTouchAt.current < 800) return;
    beginGesture(e.clientX, e.clientY);
  };
  const gestureMouseMove = (e) => {
    if (Date.now() - lastTouchAt.current < 800) return;
    if (gesture.current) { moveGesture(e.clientX, e.clientY, e); return; }
    // Con ratón, al pasar por encima ya se ve la información.
    if (!isMobile) showInfo(pointInfo(kmAtClientX(e.clientX)));
  };

  return (
    <div 
      ref={chartRef}
      className="mt-3 relative w-full h-full touch-none" 
      // Wheel event for zoom/pan (desktop only)
      onWheel={!isMobile ? handleWheel : undefined}

      // Tocar: información del punto. Mantener pulsado y arrastrar: seleccionar
      // un tramo. Arrastrar: desplazar. Pellizcar: acercar o alejar.
      onTouchStart={gestureTouchStart}
      onTouchMove={gestureTouchMove}
      onTouchEnd={gestureEnd}
      onTouchCancel={gestureCancel}
      onMouseDown={gestureMouseDown}
      onMouseMove={gestureMouseMove}
      onMouseUp={(e) => { if (Date.now() - lastTouchAt.current > 800) gestureEnd(e); }}
      onMouseLeave={gestureCancel}

      // Sin selección de texto ni menú «Copiar / Traducir» al mantener pulsado.
      style={{ cursor: isSelecting ? 'col-resize' : 'default', WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 28, right: 20, left: 0, bottom: 4 }}>
          <defs><linearGradient id="gradeGradient" x1="0" y1="0" x2="1" y2="0">{createDynamicGradient()}</linearGradient></defs>
          <XAxis
            dataKey="distance"
            type="number"
            scale="linear"
            domain={domain}
            ticks={getTicks()}
            tick={<CustomXAxisTick />}
            tickLine={false}
            axisLine={false}
            allowDataOverflow={true}
            height={22}
          />

          <YAxis domain={[yDomainMin, yDomainMax]} tickFormatter={(v) => `${v.toFixed(0)}m`} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} width={40} />
          
          <Area 
            type="monotone" 
            dataKey="elevation" 
            stroke="#334155"
            strokeWidth={1.5}
            strokeOpacity={0.8} 
            fill="url(#gradeGradient)" 
            fillOpacity={1.0} 
            dot={false}
          />
          {progressKm !== null && progressKm > 0 && (
            <Area
              type="monotone"
              dataKey="elevationDone"
              stroke="none"
              fill="#0f172a"
              fillOpacity={0.55}
              dot={false}
              activeDot={false}
              connectNulls={false}
              isAnimationActive={false}
              baseValue={yDomainMin}
            />
          )}
          
          {/* Tramo seleccionado (y el que se está marcando), en naranja */}
          {(() => {
            const range = isSelecting && selectionStart !== null && selectionEnd !== null
              ? [Math.min(selectionStart, selectionEnd), Math.max(selectionStart, selectionEnd)]
              : selectedRange ? [selectedRange.startKm, selectedRange.endKm] : null;
            return range ? (
              <ReferenceArea x1={range[0]} x2={range[1]} y1={yDomainMin} y2={yDomainMax}
                stroke="#F2A03D" strokeWidth={1.5} fill="rgba(242,160,61,0.28)" ifOverflow="hidden" />
            ) : null;
          })()}
          {/* Punto tocado */}
          {info?.kind === 'point' && info.km >= minDomain && info.km <= maxDomain && (
            <ReferenceLine x={info.km} stroke="#0F172A" strokeWidth={1.2} strokeDasharray="3 3" />
          )}

          {/* Render POIs, Runners, Current Position only when NOT in selection mode */}
          {!selectionMode && (
            <>
              {/* POIs Reference Lines */}
              {poisWithData.filter(p => p.distance >= minDomain && p.distance <= maxDomain).map((poi) => {
                const poiType = poiTypes.find((t) => t.id === poi.poi_type_id);
                if (!poiType || !poiType.show_in_profile) return null;

                return (
                  <ReferenceLine
                    key={`poi-line-${poi.id}`}
                    x={poi.distance}
                    stroke="transparent"
                    label={
                      <PoiReferenceLabel 
                        poi={poi} 
                        poiType={poiType} 
                        onMarkerClick={handlePoiMarkerClick}
                        yDomainMin={yDomainMin}
                        yDomainMax={yDomainMax}
                        chartHeight={chartHeight}
                      />
                    } />
                );
              })}
              
              {/* Runners Dots */}
              {runners.filter(r => (r.distanceOnTrack / 1000) >= minDomain && (r.distanceOnTrack / 1000) <= maxDomain).map(runner => (
                <ReferenceDot
                  key={`runner-dot-${runner.id}`}
                  x={runner.distanceOnTrack / 1000}
                  y={runner.elevationOnTrack}
                  ifOverflow="discard"
                  shape={<RunnerDot runner={runner} />}
                />
              ))}

              {/* Current Position Dot - Rendered on a separate Area */}
              {currentPositionDataPoint && 
              currentPositionDataPoint.distance >= minDomain &&
              currentPositionDataPoint.distance <= maxDomain && (
                <Area
                    type="monotone"
                    dataKey="elevation"
                    data={[currentPositionDataPoint]}
                    fill="transparent"
                    stroke="transparent"
                    dot={<CurrentPositionIndicator />}
                    isAnimationActive={false}
                />
              )}
            </>
          )}

        </AreaChart>
      </ResponsiveContainer>
      
      {/* Popups should also be conditional to selectionMode */}
      {!selectionMode && <PoiPopup poi={clickedPoi} poiType={clickedPoiType} onClose={() => setClickedPoi(null)} />}
      {/* Franja de información: debajo del perfil, en la fila de los km. Se va sola a los 4 s. */}
      {info && (
        <div className="pointer-events-none absolute z-30 flex h-[22px] items-center justify-center" style={{ left: 40, right: 12, bottom: 24 }}>
          <div className="flex max-w-full items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] tabular-nums text-white shadow"
            style={{ background: 'rgba(15,23,42,0.68)' }}>
            {info.kind === 'point' ? (
              <>
                <b className="font-semibold">Km {info.km.toFixed(1)}</b>
                <span className="opacity-50">·</span>{Math.round(info.elevation)} m
                <span className="opacity-50">·</span>{info.grade.toFixed(1)} %
                <span className="opacity-50">·</span>{en ? 'to finish' : 'a meta'} {info.toGo.toFixed(1)} km
                {info.seg && info.seg.band > 1 && (
                  <span className="rounded-full px-1.5 font-semibold" style={{ background: info.seg.color, color: info.seg.band >= 5 ? '#fff' : '#3B1D00' }}>
                    {en ? BANDS[info.seg.band].en : BANDS[info.seg.band].es}
                  </span>
                )}
              </>
            ) : (
              <>
                {info.name && <><b className="font-semibold truncate max-w-[9rem]">{info.name}</b><span className="opacity-50">·</span></>}
                <b className="font-semibold">km {info.a.toFixed(1)}–{info.b.toFixed(1)}</b>
                <span className="opacity-50">·</span>{info.len.toFixed(1)} km
                <span className="opacity-50">·</span>+{Math.round(info.gain)} m
                <span className="opacity-50">·</span>{info.avg.toFixed(1)} % {en ? 'avg' : 'media'}
                {info.max > info.avg + 0.5 && <><span className="opacity-50">·</span>{en ? 'max' : 'máx.'} {info.max.toFixed(0)} %</>}
              </>
            )}
          </div>
        </div>
      )}

      {/* Selection mode indicator */}
      {selectionMode && (
        <div className="absolute top-2 right-2 bg-blue-600 text-white px-3 py-1 rounded-full text-xs font-medium shadow-lg z-20">
          Modo Selección Activo - {isSelecting ? 'Arrastrando...' : 'Toca y arrastra'}
        </div>
      )}
    </div>
  );
}
