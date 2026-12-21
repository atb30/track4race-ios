import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { GpxTrack, Poi, PoiType, LiveLocation, Team } from "@/entities/all"; import { useAuth } from "@/lib/AuthContext";
import { base44 } from "@/api/base44Client"
import { climbRangeForPoi, isMountainPoi } from "@/components/navigation/climbFromPoi.mjs";
import { updateGroups } from "@/components/navigation/raceGroups.mjs";
import { readNavCache, writeNavCache, sameTrackVersion } from "@/lib/navCache";
import { getTraccarData } from "@/functions/getTraccarData";
import { useLiveRunners } from "@/lib/useLiveRunners";
import { getWeatherData } from "@/functions/getWeatherData";
import { getGoogleMapsApiKey } from "@/functions/getGoogleMapsApiKey";
import { getStreetViewMetadata } from "@/functions/getStreetViewMetadata";
import { MapPin, Mountain, Navigation as NavIcon, Route, ChevronDown, Maximize, Minimize, Milestone, BarChart3, Lock, Users, Settings, Compass, LocateFixed, Layers, Check, ChevronRight, Send, Plus, Minus, ArrowRight, RotateCcw, RotateCw, Wind, ArrowBigUp, X, CloudRain, Flag, LogOut, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel
} from "@/components/ui/dropdown-menu";
import { Link } from "react-router-dom";
import { createPageUrl } from "@/utils";
import MapView from "../components/navigation/MapView";
import VectorMapView from "../components/navigation/VectorMapView";
import DraggablePanel from "../components/navigation/DraggablePanel";
import RunnerFloatingCard from "../components/navigation/RunnerFloatingCard";
import { staffRaceKey, staffTone } from "../components/navigation/StaffChatCard";
import { RaceChatDrawer, fetchRaceChatSummary } from "../components/navigation/RaceChatCard";
import { computeGaps, formatGap, formatRaceTime, mergeTrail, projectTrail, recordProgress } from "../components/navigation/raceGaps.mjs";
import ElevationProfile from "../components/navigation/ElevationProfile";
import ElevationSegmentViewer from "../components/navigation/ElevationSegmentViewer";
import WeatherPanel from "../components/navigation/WeatherPanel";
import MapControlsBar from "../components/navigation/MapControlsBar";
import TurnByTurnNavigator from "../components/navigation/TurnByTurnNavigator";
import useRaceMessages from "../components/race/useRaceMessages";
import { RaceMessageBanner, RaceMessageList } from "../components/race/RaceMessageViews";
import { clearGuestSession, leaveRace, raceStage, raceState } from "@/lib/raceSession";
import { compensateNavigationDistance } from "../components/navigation/navigationInstructions.mjs";
import PoiIcon from "../components/pois/PoiIcon";
import AppLogo from "../components/common/AppLogo";
import LoadingScreen from "../components/common/LoadingScreen";
import NavigationLoadingScreen from "../components/navigation/NavigationLoadingScreen";
import ClimbExplorer from "../components/navigation/ClimbExplorer";
import QuickPoiDialog from "../components/navigation/QuickPoiDialog";
import { requestReliableInstructions } from "../lib/navigationEngine";
import { downloadRoutePack, getRoutePackStatus, requestPersistentStorage } from "../lib/offlineTiles.mjs";
import { useLanguage } from "../lib/LanguageContext";
import OrientationWarning from "../components/common/OrientationWarning";
import AdminMenu from "../components/common/AdminMenu";
import LogoutButton from "../components/common/LogoutButton";

async function withNavigationTimeout(request) {
  let timer;
  try {
    return await Promise.race([request, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Navigation request timed out')), 20000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Helper functions for geolocation calculations - Moved outside the component to ensure stability and avoid re-creation
const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371e3; // metres
  const φ1 = lat1 * Math.PI/180;
  const φ2 = lat2 * Math.PI/180;
  const Δφ = (lat2-lat1) * Math.PI/180;
  const Δλ = (lon2-lon1) * Math.PI/180;

  const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ/2) * Math.sin(Δλ/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

  return R * c; // in metres
};
// Mismo cálculo con el nombre que usan el foco del trazado y Street View (antes no existía y fallaba).
const calculateDistanceMeters = calculateDistance;

// NEW: Helper function to calculate bearing between two points
const calculateBearing = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => deg * Math.PI / 180;
  const toDeg = (rad) => rad * 180 / Math.PI;

  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2); // Fix: this should be lat2, not lon2
  const λ1 = toRad(lon1);
  const λ2 = toRad(lon2);

  const y = Math.sin(λ2 - λ1) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) -
            Math.sin(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1);
  let brng = toDeg(Math.atan2(y, x));
  brng = (brng + 360) % 360; // Normalize to 0-360
  return brng;
};

const normalizeHeadingDifference = (first, second) => {
  let difference = Number(first) - Number(second);
  while (difference > 180) difference -= 360;
  while (difference < -180) difference += 360;
  return difference;
};


// ENHANCED: Improved track position detection for routes with loops/overlaps
const findSmartPositionOnTrack = (gpsLat, gpsLng, waypoints, heading, speed, previousTrackPositions = []) => {
  if (!waypoints || waypoints.length < 2) return null;

  // First, get all potential matches (points within reasonable distance)
  const potentialMatches = [];
  const MAX_REASONABLE_DISTANCE = 200; // meters

  for (let i = 0; i < waypoints.length - 1; i++) {
    const p1 = waypoints[i];
    const p2 = waypoints[i + 1];

    // Project the user's point onto the line segment
    const p1LatRad = p1.lat * Math.PI / 180;
    const p1LngRad = p1.lng * Math.PI / 180;
    const p2LatRad = p2.lat * Math.PI / 180;
    const p2LngRad = p2.lng * Math.PI / 180;
    const gpsLatRad = gpsLat * Math.PI / 180;
    const gpsLngRad = gpsLng * Math.PI / 180;

    const dx = p2LngRad - p1LngRad;
    const dy = p2LatRad - p1LatRad;
    
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) continue;

    const t = ((gpsLngRad - p1LngRad) * dx + (gpsLatRad - p1LatRad) * dy) / lenSq;
    const clampedT = Math.max(0, Math.min(1, t));

    const segmentClosestLatRad = p1LatRad + clampedT * dy;
    const segmentClosestLngRad = p1LngRad + clampedT * dx;
    
    const segmentClosestLat = segmentClosestLatRad * 180 / Math.PI;
    const segmentClosestLng = segmentClosestLngRad * 180 / Math.PI;
    
    const dist = calculateDistance(gpsLat, gpsLng, segmentClosestLat, segmentClosestLng);

    // Only consider reasonable matches
    if (dist <= MAX_REASONABLE_DISTANCE) {
      const interpolatedDistanceKm = p1.distance + (p2.distance - p1.distance) * clampedT;
      const interpolatedElevation = p1.elevation + (p2.elevation - p1.elevation) * clampedT;

      // Calculate the bearing of this route segment
      const routeBearing = calculateBearing(p1.lat, p1.lng, p2.lat, p2.lng);

      potentialMatches.push({
        lat: segmentClosestLat,
        lng: segmentClosestLng,
        elevation: interpolatedElevation,
        distance: interpolatedDistanceKm * 1000, // in meters
        distanceFromTrack: dist,
        routeBearing: routeBearing,
        segmentIndex: i,
        t: clampedT
      });
    }
  }

  if (potentialMatches.length === 0) return null;

  // If only one match, return it
  if (potentialMatches.length === 1) {
    return potentialMatches[0];
  }

  // Rutas que pasan dos veces por la misma zona (ida y vuelta, bucles): la
  // misma calle aparece varias veces en el GPX. Sin historial, o para
  // comprobar que el historial no nos ha dejado en la pasada equivocada, se
  // elige entre los puntos igual de cercanos el que va en tu sentido de marcha
  // y, si empatan, el que va antes en la ruta.
  const moving = Number.isFinite(heading) && heading !== null && (Number(speed) || 0) >= 4;
  const headingOff = (match) => (moving ? Math.abs(normalizeHeadingDifference(heading, match.routeBearing)) : 0);
  const nearest = potentialMatches.reduce((best, match) => (match.distanceFromTrack < best.distanceFromTrack ? match : best));
  const blindBest = () => {
    const close = potentialMatches.filter((match) => match.distanceFromTrack <= nearest.distanceFromTrack + 15);
    const aligned = close.filter((match) => headingOff(match) <= 75);
    return (aligned.length ? aligned : close).slice().sort((a, b) => a.distance - b.distance)[0];
  };
  // Marca la elección como dudosa si hay otra pasada claramente mejor: mucho
  // más cerca de tu GPS, o en tu sentido de marcha cuando la elegida va al revés.
  const withCheck = (selected) => {
    const alternative = blindBest();
    const suspicious = Boolean(alternative && selected && Math.abs(alternative.distance - selected.distance) > 150
      && (selected.distanceFromTrack > alternative.distanceFromTrack + 25
        || (moving && headingOff(selected) > 110 && headingOff(alternative) <= 60)));
    return suspicious ? { ...selected, suspicious: true, alternative } : selected;
  };

  if (previousTrackPositions.length === 0) return blindBest();

  // ENHANCED SMART SELECTION FOR LOOPS
  // console.log(`🔄 MULTIPLE OPTIONS: Found ${potentialMatches.length} potential positions`);
  
  // Strategy 1: Use previous position history for logical progression
  if (previousTrackPositions.length > 0) {
    const lastPosition = previousTrackPositions[previousTrackPositions.length - 1];
    const lastDistanceMeters = lastPosition.distance;
    
    // console.log(`   📍 Last known position: Km ${(lastDistanceMeters/1000).toFixed(2)}`);
    
    // ENHANCED: More conservative progression limits for loop detection
    const timeElapsed = Date.now() - lastPosition.timestamp; // milliseconds
    const maxSpeedKmh = Math.max(speed || 0, 50); // Assume max 50 km/h if no speed
    const maxPossibleDistance = (maxSpeedKmh / 3.6) * (timeElapsed / 1000); // meters
    
    // Very conservative limits - prioritize continuity
    const CONSERVATIVE_BACKWARD_METERS = -50; // Allow only 50m backward (GPS noise)
    const CONSERVATIVE_FORWARD_METERS = Math.min(maxPossibleDistance + 100, 1000); // Max 1km forward jump
    
    // console.log(`   🎯 Allowed progression: ${CONSERVATIVE_BACKWARD_METERS}m to ${CONSERVATIVE_FORWARD_METERS.toFixed(0)}m`);
    
    // Filter to only logically valid progressions
    const validProgressionCandidates = potentialMatches.filter(match => {
      const progressMeters = match.distance - lastDistanceMeters;
      const isValidProgress = progressMeters >= CONSERVATIVE_BACKWARD_METERS && progressMeters <= CONSERVATIVE_FORWARD_METERS;
      
      // console.log(`   📊 Km ${(match.distance/1000).toFixed(2)}: progress ${progressMeters.toFixed(0)}m - ${isValidProgress ? 'VALID' : 'INVALID'}`);
      
      return isValidProgress;
    });
    
    if (validProgressionCandidates.length > 0) {
      const expectedProgress = Math.max(0, (Number(speed) || 0) / 3.6 * (timeElapsed / 1000));
      // Prefer the segment that is genuinely closest to the GPS fix. Continuity
      // and heading are tie-breakers, not the primary criterion; otherwise a
      // nearby parallel/curved segment can keep navigation pinned behind us.
      validProgressionCandidates.sort((a, b) => {
        const progressA = a.distance - lastDistanceMeters;
        const progressB = b.distance - lastDistanceMeters;
        const headingPenaltyA = Number.isFinite(heading) ? Math.abs(normalizeHeadingDifference(heading, a.routeBearing)) * 0.12 : 0;
        const headingPenaltyB = Number.isFinite(heading) ? Math.abs(normalizeHeadingDifference(heading, b.routeBearing)) * 0.12 : 0;
        const scoreA = a.distanceFromTrack * 3 + Math.abs(progressA - expectedProgress) * 0.12 + headingPenaltyA + (progressA < -8 ? 35 : 0);
        const scoreB = b.distanceFromTrack * 3 + Math.abs(progressB - expectedProgress) * 0.12 + headingPenaltyB + (progressB < -8 ? 35 : 0);
        return scoreA - scoreB;
      });
      
      const selected = validProgressionCandidates[0];
      // const progressMeters = selected.distance - lastDistanceMeters;
      // console.log(`   ✅ SELECTED: Km ${(selected.distance/1000).toFixed(2)} (progress: ${progressMeters.toFixed(0)}m, logical progression)`);
      
      return withCheck(selected);
    } else {
      // console.log(`   ⚠️  No valid progression candidates - likely at a loop junction`);
    }
  }
  
  // Strategy 2: If no valid progression or no history, use advanced heuristics
  // console.log(`   🧭 Using advanced heuristics for loop detection`);
  
  // Group candidates by their approximate position on route
  const grouped = {};
  potentialMatches.forEach(match => {
    const kmGroup = Math.floor(match.distance / 100) * 100; // Group by 100m segments
    if (!grouped[kmGroup]) grouped[kmGroup] = [];
    grouped[kmGroup].push(match);
  });
  
  // If we have previous positions, favor the group closest to logical progression
  if (previousTrackPositions.length > 0) {
    const lastDistance = previousTrackPositions[previousTrackPositions.length - 1].distance;
    
    let bestGroup = null;
    let bestGroupScore = Infinity;
    
    Object.keys(grouped).forEach(kmGroup => {
      const avgDistance = grouped[kmGroup].reduce((sum, m) => sum + m.distance, 0) / grouped[kmGroup].length;
      const progressionScore = Math.abs(avgDistance - lastDistance - 200); // Expect ~200m progress
      
      if (progressionScore < bestGroupScore) {
        bestGroupScore = progressionScore;
        bestGroup = kmGroup;
      }
    });
    
    if (bestGroup && grouped[bestGroup].length > 0) {
      const candidates = grouped[bestGroup];
      candidates.sort((a, b) => a.distanceFromTrack - b.distanceFromTrack);
      
      const selected = candidates[0];
      // console.log(`   🎯 ADVANCED SELECTION: Km ${(selected.distance/1000).toFixed(2)} (grouped heuristic)`);
      
      return withCheck(selected);
    }
  }

  // Strategy 3 (Final Fallback): Closest distance but prefer forward movement
  potentialMatches.sort((a, b) => {
    // Primary: distance from GPS position
    const distDiff = a.distanceFromTrack - b.distanceFromTrack;
    if (Math.abs(distDiff) > 5) {
      return distDiff;
    }
    
    // Secondary: if distances are similar, prefer earlier position on route (less likely to be a wrong loop)
    if (previousTrackPositions.length > 0) {
      const lastDistance = previousTrackPositions[previousTrackPositions.length - 1].distance;
      const progressA = a.distance - lastDistance;
      const progressB = b.distance - lastDistance;
      
      // Prefer forward progress
      if (progressA >= 0 && progressB < 0) return -1;
      if (progressA < 0 && progressB >= 0) return 1;
      
      return Math.abs(progressA) - Math.abs(progressB);
    }
    
    return a.distance - b.distance;
  });
  
  const fallbackSelected = potentialMatches[0];
  // console.log(`   🔄 FALLBACK SELECTED: Km ${(fallbackSelected.distance/1000).toFixed(2)} (closest with forward bias)`);
  
  return withCheck(fallbackSelected);
};

// NEW: Helper function to get lat/lng for a given distance on the track
const getCoordsAtDistance = (trackWaypoints, targetDistanceKm) => {
  if (!trackWaypoints || trackWaypoints.length < 2) return null;

  // Find the segment that contains the targetDistance
  for (let i = 0; i < trackWaypoints.length - 1; i++) {
    const p1 = trackWaypoints[i];
    const p2 = trackWaypoints[i + 1];

    // Ensure targetDistance is within the segment's bounds, considering potential floating point inaccuracies
    const minSegmentDist = Math.min(p1.distance, p2.distance);
    const maxSegmentDist = Math.max(p1.distance, p2.distance);

    if (targetDistanceKm >= minSegmentDist && targetDistanceKm <= maxSegmentDist) {
      // Interpolate latitude, longitude, and elevation
      const segmentDistance = p2.distance - p1.distance;
      const t = segmentDistance === 0 ? 0 : (targetDistanceKm - p1.distance) / segmentDistance;

      const lat = p1.lat + (p2.lat - p1.lat) * t;
      const lng = p1.lng + (p2.lng - p1.lng) * t;
      const elevation = p1.elevation + (p2.elevation - p1.elevation) * t;

      return { lat, lng, elevation, distance: targetDistanceKm };
    }
  }

  // If targetDistance is beyond the end of the track, return the last point
  const lastPoint = trackWaypoints[trackWaypoints.length - 1];
  if (targetDistanceKm > lastPoint.distance) {
    return { lat: lastPoint.lat, lng: lastPoint.lng, elevation: lastPoint.elevation, distance: lastPoint.distance };
  }
  // If targetDistance is before the start of the track, return the first point
  const firstPoint = trackWaypoints[0]; // FIX: Define firstPoint here
  if (targetDistanceKm < firstPoint.distance) {
    return { lat: firstPoint.lat, lng: firstPoint.lng, elevation: firstPoint.elevation, distance: firstPoint.distance };
  }

  return null; // Should not happen if logic is correct for well-formed tracks
};

// Divide un tramo del GPX en segmentos de tamaño fijo. La altitud de cada
// extremo se INTERPOLA, así no se pierden segmentos cuando el GPX tiene pocos
// puntos (antes, un segmento con menos de 2 puntos desaparecía y el perfil
// salía incompleto o con "No hay datos suficientes").
const getElevationGradeColor = (grade) => {
  if (grade >= 8) return '#dc2626';
  if (grade >= 5) return '#f59e0b';
  if (grade >= 3) return '#eab308';
  if (grade >= 1) return '#84cc16';
  if (grade > -1 && grade < 1) return '#10b981';
  if (grade >= -3) return '#60a5fa';
  if (grade >= -5) return '#3b82f6';
  return '#2563eb';
};
const buildGradeSegments = (trackWaypoints, startMeters, endMeters, segmentSize) => {
  const segments = [];
  if (!trackWaypoints || trackWaypoints.length < 2 || endMeters <= startMeters) return segments;
  const numSegments = Math.ceil((endMeters - startMeters) / segmentSize);
  for (let i = 0; i < numSegments; i++) {
    const segmentStartMeters = startMeters + i * segmentSize;
    const segmentEndMeters = Math.min(segmentStartMeters + segmentSize, endMeters);
    if (segmentEndMeters - segmentStartMeters < 1) continue;
    const startPoint = getCoordsAtDistance(trackWaypoints, segmentStartMeters / 1000);
    const endPoint = getCoordsAtDistance(trackWaypoints, segmentEndMeters / 1000);
    const startElevation = Number(startPoint?.elevation);
    const endElevation = Number(endPoint?.elevation);
    if (!Number.isFinite(startElevation) || !Number.isFinite(endElevation)) continue;
    const elevationChange = endElevation - startElevation;
    const segmentDistance = segmentEndMeters - segmentStartMeters;
    const averageGrade = (elevationChange / segmentDistance) * 100;
    segments.push({
      startKm: segmentStartMeters / 1000,
      endKm: segmentEndMeters / 1000,
      startElevation,
      endElevation,
      elevationGain: elevationChange,
      distance: segmentDistance,
      grade: averageGrade,
      color: getElevationGradeColor(averageGrade),
      segmentNumber: i + 1,
    });
  }
  return segments;
};

const ELEVATION_VIEW_LABELS = { '500m': '500 m', '1km': '1 km', '2km': '2 km', '5km': '5 km', '10km': '10 km', '25km': '25 km', '50km': '50 km' };


// Constants moved outside component - Reduced cache duration for POIs
const STATIC_DATA_CACHE_DURATION = 5 * 60 * 1000; // Reducido de 1 hora a 5 minutos para POIs
const DYNAMIC_DATA_CACHE_DURATION = 5 * 60 * 1000; // 5 minutes for dynamic data (LiveLocation, Runners)
const TEAMS_REFRESH_INTERVAL = 60000; // equipos (para el filtro por acceso); los corredores van en vivo por SSE
const LOCATION_UPDATE_INTERVAL = 30000; // 30 seconds for location updates (reduced frequency)
const CACHE_KEY_STATIC = 'mirat_static_cache';
const CACHE_KEY_DYNAMIC = 'mirat_dynamic_cache';
const OFF_TRACK_THRESHOLD = 500; // 500 metros
// NEW: Constant for minimum weather fetch interval
const MIN_WEATHER_FETCH_INTERVAL = 10 * 60 * 1000; // Open-Meteo: consulta moderada cada 10 minutos
const LIVE_LOCATION_TIMEOUT = 8000; // REDUCED: 8 second timeout
const LIVE_LOCATION_MAX_FAILURES = 3; // NEW: Max consecutive failures before circuit breaker
// NEW: Master switch to disable LiveLocation
const LIVE_LOCATION_ENABLED = false; // Master switch to disable LiveLocation

const formatDistanceToPoiData = (distanceKm) => {
  // distanceKm debe ser siempre positivo para POIs que están adelante
  const absDistanceKm = Math.abs(distanceKm);

  if (absDistanceKm < 0.05) { // Menos de 50 metros
    return { value: 'Aquí', unit: '' };
  }

  if (absDistanceKm < 1) {
    const distanceM = Math.round(absDistanceKm * 1000);
    return {
      value: `${distanceM}`,
      unit: `m`,
      prefix: 'en ',
      suffix: ''
    };
  } else {
    const distanceKmFormatted = absDistanceKm.toFixed(1);
    return {
      value: `${distanceKmFormatted}`,
      unit: `${distanceKmFormatted.includes('.') ? '' : ''}km`, // Don't add km if already in value
      prefix: 'en ',
      suffix: ''
    };
  }
};

function NavigationPages({ items, renderItem }) {
  // La web muestra todos los elementos próximos; el orden ya viene dado por
  // la distancia al usuario, por lo que no necesitamos paginación ni flechas.
  return <>{items.map((item, index) => <React.Fragment key={item.id || index}>{renderItem(item)}</React.Fragment>)}</>;
}

// Cabecera de grupo en «Corredores en ruta», encima de la primera de cada grupo:
// «Cabeza · 3» o «Grupo 2 · 5 · +0:45 del anterior · +1:20 de cabeza».
function RaceGroupHeader({ info, groups, language }) {
  if (!info?.first || !info.group) return null;
  const en = language === 'en';
  const group = groups?.find((g) => g.number === info.group);
  if (!group) return null;
  const n = group.ids.length;
  const head = group.number === 1;
  const approx = group.estimated ? '≈' : '';
  return (
    <div className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tabular-nums ${head ? 'bg-[#FDECEA] text-[#B42318]' : 'bg-[#EEF3FA] text-[#0F3D7A]'}`}>
      <span className="uppercase tracking-wide">{head ? (en ? 'Leading group' : 'Cabeza') : `${en ? 'Group' : 'Grupo'} ${group.number}`}</span>
      <span className="rounded-full bg-white/80 px-1.5 text-[10px]">{n} {n === 1 ? (en ? 'rider' : 'corredora') : (en ? 'riders' : 'corredoras')}</span>
      {!head && group.toPrevMs != null && <span>· {approx}{formatGap(group.toPrevMs)} {en ? 'to group ahead' : 'del grupo anterior'}</span>}
      {!head && group.number > 2 && group.toHeadMs != null && <span className="opacity-75">· {approx}{formatGap(group.toHeadMs)} {en ? 'to leaders' : 'de cabeza'}</span>}
    </div>
  );
}

// Línea de tiempos de una corredora en «Corredores en ruta»: la cabeza de
// carrera con su tiempo en movimiento (va contando mientras rueda) y las demás
// con lo que llevan de la cabeza, de la primera de su equipo y de la anterior.
function RaceGapLine({ gap, moving, computedAt, teamName, language }) {
  const en = language === 'en';
  const [, tick] = useState(0);
  const counting = Boolean(gap?.teamLeader && gap.movingMs != null && moving);
  useEffect(() => {
    if (!counting) return undefined;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [counting]);
  if (!gap) return null;
  const fmt = (g) => `${g.estimated ? '≈' : ''}${formatGap(g.ms)}`;
  const movingNow = gap.movingMs != null ? gap.movingMs + (counting ? Math.max(0, Date.now() - computedAt) : 0) : null;
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-[18px] text-[11px] tabular-nums">
      {gap.head && (
        <span className="rounded bg-[#B42318] px-1.5 text-[10px] font-bold uppercase tracking-wide text-white">{en ? 'Race leader' : 'Cabeza'}</span>
      )}
      {gap.teamLeader && movingNow != null && (
        <span className="rounded bg-[#0F3D7A] px-1.5 font-bold text-white" title={en ? 'Moving time (stops not counted)' : 'Tiempo en movimiento (sin paradas)'}>
          {formatRaceTime(movingNow)}
        </span>
      )}
      {gap.teamLeader && movingNow != null && <span className="text-[#5B6474]">{en ? 'moving' : 'en movimiento'}</span>}
      {gap.toHead && <span className="font-bold text-[#B42318]">{fmt(gap.toHead)} {en ? 'to leader' : 'de cabeza'}</span>}
      {gap.toTeam && <span className="font-semibold text-[#0F3D7A]">· {fmt(gap.toTeam)} {en ? `to 1st of ${teamName || 'team'}` : `de la 1ª de ${teamName || 'su equipo'}`}</span>}
      {gap.toPrev && <span className="text-[#5B6474]">· {fmt(gap.toPrev)} {en ? 'to the one ahead' : 'de la anterior'}</span>}
    </div>
  );
}

export default function Navigation() {
  // Sin selección de texto en toda la pantalla de navegación (ver index.css).
  useEffect(() => {
    document.documentElement.classList.add('t4r-no-select');
    const noMenu = (event) => {
      const t = event.target;
      if (t?.closest?.('input, textarea, [contenteditable="true"]')) return;
      event.preventDefault();
    };
    document.addEventListener('contextmenu', noMenu);
    return () => {
      document.documentElement.classList.remove('t4r-no-select');
      document.removeEventListener('contextmenu', noMenu);
    };
  }, []);
  // Keep the shell synced with the real visible viewport (including iPad
  // rotation and Safari/Capacitor safe-area changes).
  useEffect(() => {
    const updateViewport = () => {
      const viewport = window.visualViewport;
      const height = viewport?.height || window.innerHeight;
      const width = viewport?.width || window.innerWidth;
      const root = document.documentElement;
      const scale = Math.min(1, Math.max(0.78, Math.min(width / 1000, height / 900)));
      root.style.setProperty('--app-vh', `${height}px`);
      root.style.setProperty('--app-vw', `${width}px`);
      root.style.setProperty('--app-density', String(window.devicePixelRatio || 1));
      root.style.setProperty('--app-scale', String(scale));
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('scroll', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('scroll', updateViewport);
    };
  }, []);
  const [checkingRoutes, setCheckingRoutes] = useState(true);
  const [routeLoadError, setRouteLoadError] = useState(null);
  const [visibleTrackId, setVisibleTrackId] = useState(null);
  const [mapLoadTimedOut, setMapLoadTimedOut] = useState(false);
  const [activeTrack, setActiveTrack] = useState(null);
  const activeTrackRef = useRef(null);
  activeTrackRef.current = activeTrack;
  const [currentPosition, setCurrentPosition] = useState(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [pois, setPois] = useState([]);
  const [poiTypes, setPoiTypes] = useState([]);
  const [quickPoiOpen, setQuickPoiOpen] = useState(false);
  const [quickPoiSnapshotKm, setQuickPoiSnapshotKm] = useState(0);
  const [quickPoiSaving, setQuickPoiSaving] = useState(false);
  const [quickPoiError, setQuickPoiError] = useState('');
  const [nearbyPois, setNearbyPois] = useState([]);
  const { user, checkUserAuth } = useAuth();
  const { t, language, needsChoice, setLanguage } = useLanguage();
  // Modo carrera: equipo que entró solo con el código (sin cuenta).
  const isRaceGuest = user?.role === 'race_guest';
  const guestRaceId = isRaceGuest ? user?.race?.id : null;
  const [raceStages, setRaceStages] = useState([]);
  const [guestStageId, setGuestStageId] = useState(() => {
    try { return guestRaceId ? localStorage.getItem(`track4race:race-stage:${guestRaceId}`) : null; } catch { return null; }
  });
  const checkUserAuthRef = useRef(checkUserAuth); checkUserAuthRef.current = checkUserAuth;
  const languageRef = useRef(language); languageRef.current = language;
  const [raceMessagesCollapsed, setRaceMessagesCollapsed] = useState(() => { try { return localStorage.getItem('track4race:race-messages-collapsed') === '1'; } catch { return false; } });
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Barra de capas de arriba: oculta, se abre con la pestaña «Menú».
  const [controlsOpen, setControlsOpen] = useState(false);
  const [gpsError, setGpsError] = useState(null);
  const [isOffTrack, setIsOffTrack] = useState(false); // Nuevo estado
  const [showKmMarkers, setShowKmMarkers] = useState(true);
  const [showPois, setShowPois] = useState(true);
  const [showElevationProfile, setShowElevationProfile] = useState(true);
  const [showRunners, setShowRunners] = useState(true);
  const [showRouteArrows, setShowRouteArrows] = useState(false); // New state for route arrows
  const [showTurnByTurn, setShowTurnByTurn] = useState(false); // Turn-by-turn navigation mode
  const [valhallaStatus, setValhallaStatus] = useState('idle');
  const [valhallaRoute, setValhallaRoute] = useState(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [currentSpeed, setCurrentSpeed] = useState(0);
  const [previousPositions, setPreviousPositions] = useState([]);
  const [positionUpdateCount, setPositionUpdateCount] = useState(0);
  
  // MODIFIED: Renamed state for clarity
  const [showWindArrowsOnMap, setShowWindArrowsOnMap] = useState(false);
  const [showRainRadar, setShowRainRadar] = useState(false); // NEW: State for rain radar
  const [windData, setWindData] = useState(null);
  const [rainForecast, setRainForecast] = useState(null);
  const [isFetchingWeather, setIsFetchingWeather] = useState(false); // MERGED
  const [weatherError, setWeatherError] = useState(null); // MERGED
  // windUpdateInterval ref is no longer directly used for scheduling, but lastWindFetchTime is used for throttling.
  // const windUpdateInterval = useRef(null);

  const [runners, setRunners] = useState([]);
  const [runnersOnTrack, setRunnersOnTrack] = useState([]); // New state for runners with track data
  const [teams, setTeams] = useState([]);
  const [lastLocationUpdate, setLastLocationUpdate] = useState(null);
  const [mapOrientation, setMapOrientation] = useState('north-up'); // 'north-up', 'heading-up', 'manual'
  const [followMode, setFollowMode] = useState(false); // CHANGED: Start with follow mode disabled
  // Si el usuario mueve o amplía el mapa mientras le sigue, se deja de seguir
  // para que pueda mirar; tras unos segundos sin tocarlo vuelve a seguirle.
  const FOLLOW_RESUME_MS = 10000;
  const followResumeTimerRef = useRef(null);
  const resumeFollowAfterRef = useRef(false);
  const cancelFollowResume = useCallback(() => {
    if (followResumeTimerRef.current) window.clearTimeout(followResumeTimerRef.current);
    followResumeTimerRef.current = null;
  }, []);
  const enableFollowMode = useCallback(() => {
    cancelFollowResume();
    resumeFollowAfterRef.current = false;
    setFollowMode(true);
  }, [cancelFollowResume]);
  useEffect(() => () => cancelFollowResume(), [cancelFollowResume]);
  const followModeRef = useRef(false);
  useEffect(() => { followModeRef.current = followMode; }, [followMode]);
  const resumeRunnerIdRef = useRef(null);
  const [trackedRunnerId, setTrackedRunnerId] = useState(null);
  const trackedRunnerIdRef = useRef(null);
  useEffect(() => { trackedRunnerIdRef.current = trackedRunnerId; }, [trackedRunnerId]);
  // 'vector' = mapa de calles vectorial (OpenFreeMap Liberty) que gira con el rumbo
  // dejando los textos horizontales. Se recuerda entre sesiones.
  const [mapType, setMapTypeState] = useState(() => {
    try { return localStorage.getItem('track4race:map-type') || 'vector'; } catch { return 'vector'; }
  }); // 'google', 'satellite', 'hybrid', 'terrain', 'street', 'vector'
  // Vista 2D / 3D del mapa de calles (se recuerda).
  const [mapViewMode, setMapViewMode] = useState(() => {
    try { return localStorage.getItem('track4race:map-view') === '3d' ? '3d' : '2d'; } catch { return '2d'; }
  });
  const toggleMapViewMode = useCallback(() => {
    setMapViewMode((mode) => {
      const next = mode === '3d' ? '2d' : '3d';
      try { localStorage.setItem('track4race:map-view', next); } catch { /* sin almacenamiento */ }
      return next;
    });
  }, []);
  const setMapType = useCallback((value) => {
    setMapTypeState(value);
    try { localStorage.setItem('track4race:map-type', value); } catch { /* almacenamiento no disponible */ }
  }, []);
  const [mapInstance, setMapInstance] = useState(null); // New state for map instance
  const [manualRotation, setManualRotation] = useState(0); // New state for manual rotation angle
  const [isNetworkOnline, setIsNetworkOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  const announcedPoiIds = useRef(new Set());
  const trackedRunner = runnersOnTrack.find((runner) => runner.id === trackedRunnerId) || null;
  const mapPosition = trackedRunner ? { lat: trackedRunner.latitude, lng: trackedRunner.longitude } : currentPosition;

  useEffect(() => {
    const online = () => setIsNetworkOnline(true); const offline = () => setIsNetworkOnline(false);
    window.addEventListener('online', online); window.addEventListener('offline', offline);
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offline); };
  }, []);

  useEffect(() => {
    // Audible warning for the next POIs. Browsers/iOS only allow audio after
    // the user has interacted with the app, so failures are intentionally ignored.
    const next = nearbyPois.find((poi) => Number(poi.remainingDistanceKm) >= 0 && Number(poi.remainingDistanceKm) <= 3);
    if (!next || announcedPoiIds.current.has(next.id)) return;
    announcedPoiIds.current.add(next.id);
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      const context = new AudioContextClass(); const oscillator = context.createOscillator(); const gain = context.createGain();
      oscillator.frequency.value = 880; gain.gain.value = 0.06; oscillator.connect(gain); gain.connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + 0.18);
    } catch { /* audio is optional */ }
  }, [nearbyPois]);

  // Mapa sin cobertura: al abrir un track se descarga y se guarda en el móvil
  // el mapa de toda su zona (recorrido + varios km alrededor). Se reanuda solo
  // al recuperar la conexión si quedó a medias.
  const [offlineMapStatus, setOfflineMapStatus] = useState({ state: 'idle', done: 0, total: 0 });
  // Fichas flotantes de corredores abiertas sobre el mapa (ids).
  const [openRunnerCards, setOpenRunnerCards] = useState([]);
  const openRunnerCard = useCallback((id) => setOpenRunnerCards((ids) => (ids.includes(id) ? ids : [...ids, id])), []);
  const closeRunnerCard = useCallback((id) => setOpenRunnerCards((ids) => ids.filter((x) => x !== id)), []);
  // Ventanas de mensajes con el staff abiertas (ids) y resumen de sus conversaciones.
  // Chat de carrera: una sola conversación por track con todo el staff.
  const [raceChatOpen, setRaceChatOpen] = useState(false);
  const [raceChatSummary, setRaceChatSummary] = useState({ unread: 0, last: null });
  // Reparto del alto del panel lateral entre corredores y POIs (0,15–0,85).
  const [listsSplit, setListsSplit] = useState(() => {
    try { const v = Number(localStorage.getItem('track4race:lists-split')); return v >= 0.15 && v <= 0.85 ? v : 0.5; } catch { return 0.5; }
  });
  // Corredores en ruta plegable: en carreras sin seguimiento deja todo el
  // alto para los POIs. Se recuerda en el dispositivo.
  const [runnersCollapsed, setRunnersCollapsed] = useState(() => {
    try { return localStorage.getItem('track4race:runners-collapsed') === '1'; } catch { return false; }
  });
  const toggleRunnersCollapsed = () => setRunnersCollapsed((value) => {
    try { localStorage.setItem('track4race:runners-collapsed', value ? '0' : '1'); } catch { /* sin almacenamiento */ }
    return !value;
  });
  // Apartado de staff plegable (se recuerda en el dispositivo).
  const [staffCollapsed, setStaffCollapsed] = useState(() => {
    try { return localStorage.getItem('track4race:staff-collapsed') === '1'; } catch { return false; }
  });
  const toggleStaffCollapsed = () => setStaffCollapsed((value) => {
    try { localStorage.setItem('track4race:staff-collapsed', value ? '0' : '1'); } catch { /* sin almacenamiento */ }
    return !value;
  });
  const [poisCollapsed, setPoisCollapsed] = useState(() => {
    try { return localStorage.getItem('track4race:pois-collapsed') === '1'; } catch { return false; }
  });
  const togglePoisCollapsed = () => setPoisCollapsed((value) => {
    try { localStorage.setItem('track4race:pois-collapsed', value ? '0' : '1'); } catch { /* sin almacenamiento */ }
    return !value;
  });
  const listsRef = useRef(null);
  const splitDragRef = useRef(null);
  const lastSplitTapRef = useRef(0);
  const saveListsSplit = (value) => { setListsSplit(value); try { localStorage.setItem('track4race:lists-split', String(value)); } catch { /* sin almacenamiento */ } };
  const onSplitPointerDown = (event) => {
    event.preventDefault();
    const now = Date.now();
    if (now - lastSplitTapRef.current < 300) { lastSplitTapRef.current = 0; saveListsSplit(0.5); return; }
    lastSplitTapRef.current = now;
    splitDragRef.current = { startY: event.clientY, start: listsSplit, height: listsRef.current?.clientHeight || 1 };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onSplitPointerMove = (event) => {
    const drag = splitDragRef.current;
    if (!drag) return;
    setListsSplit(Math.min(0.85, Math.max(0.15, drag.start + (event.clientY - drag.startY) / drag.height)));
  };
  const onSplitPointerUp = (event) => {
    if (!splitDragRef.current) return;
    splitDragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setListsSplit((value) => { try { localStorage.setItem('track4race:lists-split', String(value)); } catch { /* sin almacenamiento */ } return value; });
  };
  useEffect(() => {
    if (!activeTrack?.id || !activeTrack?.waypoints?.length) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    // La versión de la ruta forma parte de la clave: si se edita en el
    // planificador, se descarga la zona nueva (las teselas ya guardadas se reutilizan).
    const packId = activeTrack.updated_date ? `${activeTrack.id}@${activeTrack.updated_date}` : activeTrack.id;
    (async () => {
      const previous = await getRoutePackStatus(packId).catch(() => null);
      if (cancelled) return;
      if (previous?.complete) { setOfflineMapStatus({ state: 'ready', done: previous.total, total: previous.total }); return; }
      if (!isNetworkOnline) { setOfflineMapStatus({ state: previous ? 'partial' : 'missing', done: 0, total: previous?.total || 0 }); return; }
      requestPersistentStorage();
      setOfflineMapStatus({ state: 'downloading', done: 0, total: 0 });
      try {
        const result = await downloadRoutePack(packId, activeTrack.waypoints, {
          signal: controller.signal,
          onProgress: ({ done, total }) => { if (!cancelled) setOfflineMapStatus({ state: 'downloading', done, total }); },
        });
        if (!cancelled) setOfflineMapStatus({ state: result.complete ? 'ready' : 'partial', done: result.total - result.failed, total: result.total });
      } catch {
        if (!cancelled) setOfflineMapStatus({ state: 'partial', done: 0, total: 0 });
      }
    })();
    return () => { cancelled = true; controller.abort(); };
  }, [activeTrack?.id, activeTrack?.updated_date, activeTrack?.waypoints, isNetworkOnline]);

  // Prepara las instrucciones al cargar el track y las deja disponibles sin cobertura.
  useEffect(() => {
    if (!activeTrack?.id || !activeTrack?.waypoints?.length) return;
    // v6: salidas legales contadas en el sentido del GPX, rotonda activa hasta salir. Las rutas
    // guardadas caducan a los 7 días para recoger mejoras del mapa y del servidor.
    // Incluye la versión de la ruta: una ruta editada pide instrucciones nuevas.
    const cacheKey = `mirat_valhalla_v6_${activeTrack.id}${activeTrack.updated_date ? `@${activeTrack.updated_date}` : ''}`;
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        // Sin conexión se usan siempre, aunque tengan más de 7 días.
        const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (parsed?.route && (offlineNow || Date.now() - (parsed.savedAt || 0) < 7 * 24 * 3600 * 1000)) {
          setValhallaRoute(parsed.route); setValhallaStatus('cached'); return;
        }
      } catch { /* caché dañada: se vuelve a pedir */ }
      localStorage.removeItem(cacheKey);
    }
    let cancelled = false;
    setValhallaStatus('loading');
    requestReliableInstructions(activeTrack.waypoints, 'auto').then((result) => {
      if (cancelled) return;
      if (!result.fallback) {
        localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), route: result }));
        setValhallaRoute(result);
        setValhallaStatus('ready');
      } else setValhallaStatus('fallback');
    });
    return () => { cancelled = true; };
  }, [activeTrack?.id, activeTrack?.waypoints]);

  // NEW: Track position history for smart detection
  const [trackPositionHistory, setTrackPositionHistory] = useState([]); const previousPositionsRef = useRef([]); const trackPositionHistoryRef = useRef([]); const suspiciousFixesRef = useRef(0); const positionTrackIdRef = useRef(undefined); const lastGpsTimeRef = useRef(Date.now());

  // NEW: Mobile orientation states
  const [showOrientationWarning, setShowOrientationWarning] = useState(false);
  const [orientationWarningDismissed, setOrientationWarningDismissed] = useState(false);

  // NEW: State for Street View position
  const [streetViewPosition, setStreetViewPosition] = useState(null);
  const [streetViewOffset, setStreetViewOffset] = useState({ x: 0, y: 0 });
  const streetViewDragRef = useRef(null);
  const [googleApiKey, setGoogleApiKey] = useState(null);

  // NEW: Pegman drag state and refs
  const [isPegmanDragging, setIsPegmanDragging] = useState(false);
  const [dragTargetPosition, setDragTargetPosition] = useState(null); // NEW: Position for the target focus
  const pegmanRef = useRef(null);
  const dragOffset = useRef({ x: 0, y: 0 });
  const dragClone = useRef(null); // NEW: Reference for the draggable clone
  const streetViewTargetRef = useRef(null);
  const streetViewCheckTimerRef = useRef(null);
  const streetViewRequestRef = useRef(0);

  // NEW: Wake Lock state and ref
  const [wakeLockEnabled, setWakeLockEnabled] = useState(false);
  const wakeLockRef = useRef(null);

  // NEW: State for elevation segment view
  const [elevationSegmentView, setElevationSegmentView] = useState('full'); // 'full', '500m', '1km', '2km', '5km', '10km', '25km', '50km'
  
  // NEW: State for selection mode in elevation profile
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedSegmentRange, setSelectedSegmentRange] = useState(null); // { startKm, endKm }

  // Add refs for cleanup and caching
  const locationUpdateAbortController = useRef(null);
  const liveLocationIdCache = useRef(null); // NEW: Cache the LiveLocation record ID
  const liveLocationFailureCount = useRef(0); // NEW: Track consecutive failures
  const liveLocationCircuitBreakerOpen = useRef(false); // NEW: Circuit breaker

  // Separate caches for static and dynamic data
  const staticCache = useRef({
    data: null,
    timestamp: 0,
    loaded: false
  });
  
  const dynamicCache = useRef({
    data: null,
    timestamp: 0,
    loaded: false
  });

  // NEW: Refs for weather throttling (merged wind and rain)
  const lastWeatherFetchTime = useRef(0);

  // Helper function to identify abort errors
  const isAbortError = useCallback((error) => {
    return error && (
      error.name === 'AbortError' ||
      error.code === 'ABORT_ERR' ||
      (typeof error.message === 'string' && error.message.toLowerCase().includes('abort')) ||
      (typeof error.message === 'string' && error.message.toLowerCase().includes('cancel')) ||
      (typeof error.toString === 'function' && error.toString().toLowerCase().includes('abort'))
    );
  }, []);

  // Function to invalidate static cache (useful when POIs might have changed)
  const invalidateStaticCache = useCallback(() => {
    localStorage.removeItem(CACHE_KEY_STATIC);
    staticCache.current = {
      data: null,
      timestamp: 0,
      loaded: false
    };
    console.log("Static cache invalidated - will reload fresh data");
  }, []);

  // Function to load static cached data from localStorage
  const loadStaticCachedData = useCallback(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY_STATIC);
      if (cached) {
        const parsedCache = JSON.parse(cached);
        
        if (parsedCache.data && parsedCache.timestamp) {
          // Check if cache is still valid (now only 5 minutes for POIs)
          const now = Date.now();
          if ((now - parsedCache.timestamp) < STATIC_DATA_CACHE_DURATION) {
            console.log("Loading static cached data from localStorage");
            staticCache.current = parsedCache;
            
            const cachedData = parsedCache.data;
            setActiveTrack(cachedData.activeTrack || null);
            setPois(cachedData.pois || []);
            setPoiTypes(cachedData.poiTypes || []);
            setTeams(cachedData.teams || []);
            return true;
          } else {
            console.log("Static cache expired, will load fresh data");
            invalidateStaticCache();
          }
        }
      }
    } catch (error) {
      console.warn("Error loading static cached data:", error);
    }
    return false;
  }, [invalidateStaticCache]);

  // Function to save static data to localStorage
  const saveStaticCachedData = useCallback((data) => {
    try {
      const cacheData = {
        data,
        timestamp: Date.now(),
        loaded: true
      };
      localStorage.setItem(CACHE_KEY_STATIC, JSON.stringify(cacheData));
      staticCache.current = cacheData;
      // console.log("Static data cached for 5 minutes");
    } catch (error) {
      console.warn("Error saving static data to localStorage:", error);
    }
  }, []);

  // Function to load dynamic cached data
  const loadDynamicCachedData = useCallback(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY_DYNAMIC);
      if (cached) {
        const parsedCache = JSON.parse(cached);
        
        if (parsedCache.data && parsedCache.timestamp) {
          const now = Date.now();
          if ((now - parsedCache.timestamp) < DYNAMIC_DATA_CACHE_DURATION) {
            console.log("Loading dynamic cached data from localStorage");
            dynamicCache.current = parsedCache;
            // setRunners(parsedCache.data.runners || []); // This line is commented out as runners are now fetched live from Traccar
            return true;
          }
        }
      }
    } catch (error) {
      console.warn("Error loading dynamic cached data:", error);
    }
    return false;
  }, []);

  // Function to save dynamic data
  const saveDynamicCachedData = useCallback((data) => {
    try {
      const cacheData = {
        data,
        timestamp: Date.now(),
        loaded: true
      };
      localStorage.setItem(CACHE_KEY_DYNAMIC, JSON.stringify(cacheData));
      dynamicCache.current = cacheData;
      // console.log("Dynamic data cached for 5 minutes");
    } catch (error) {
      console.warn("Error saving dynamic data to localStorage:", error);
    }
  }, []);
  
  const loadStaticData = useCallback(async ({ force = false, background = false } = {}) => {
    const now = Date.now();
    
    // Check if static cached data is still valid (now only 5 minutes)
    if (!force && staticCache.current.loaded && 
        (now - staticCache.current.timestamp) < STATIC_DATA_CACHE_DURATION && 
        staticCache.current.data) {
      
      console.log("Using static cached data (valid for 5 minutes)");
      const cached = staticCache.current.data;
      setActiveTrack(cached.activeTrack);
      setPois(cached.pois || []);
      setPoiTypes(cached.poiTypes || []);
      setTeams(cached.teams || []);
      return;
    }

    if (user?.role === 'race_guest') {
      // Equipo con código: la etapa elegida de su carrera, con sus POIs.
      try {
        const { race } = await withNavigationTimeout(raceState(user.race.id));
        setRaceStages(race.stages || []);
        const stageIds = (race.stages || []).map((st) => st.id);
        const stageId = stageIds.includes(guestStageId) ? guestStageId : (race.current_stage_id || stageIds[0] || null);
        if (!stageId) { setActiveTrack(null); setPois([]); setPoiTypes([]); setTeams([]); return; }
        const stage = await withNavigationTimeout(raceStage(user.race.id, stageId));
        setActiveTrack(stage.track); setPois(stage.pois || []); setPoiTypes(stage.poiTypes || []); setTeams([]);
      } catch (error) {
        if (error?.status === 401 || error?.status === 403 || error?.status === 410) { clearGuestSession(); await checkUserAuthRef.current?.(); return; }
        setRouteLoadError(languageRef.current === 'en' ? 'Could not load the race. Check your connection and try again.' : 'No hemos podido cargar la carrera. Revisa tu conexión y vuelve a intentarlo.');
      }
      return;
    }
    try {
      console.log("Loading fresh static data from API");
      const [allTracks, poisData, poiTypesData, teamsData] = await withNavigationTimeout(Promise.all([
        GpxTrack.list(),
        Poi.list().catch(err => {
          console.warn("Error loading POIs:", err.message);
          return [];
        }),
        PoiType.list().catch(err => {
          console.warn("Error loading POI types:", err.message);
          return [];
        }),
        Team.list().catch(err => {
          console.warn("Error loading teams:", err.message);
          return [];
        })
      ]));

      const activeTracks = allTracks.filter(t => t.is_active === true || t.is_active === 'true');
      const activeTrackSummary = activeTracks.find(t => user?.role === 'admin' || !t.allowed_user_emails?.length || t.allowed_user_emails.includes(user?.email)) || activeTracks[0] || null;
      // Si la ruta activa es la misma versión que ya tenemos, no se vuelve a
      // descargar con todos sus puntos ni se redibuja el mapa.
      const cachedTrack = activeTrackRef.current;
      const activeTrackData = !activeTrackSummary
        ? null
        : sameTrackVersion(cachedTrack, activeTrackSummary)
          ? cachedTrack
          : await withNavigationTimeout(GpxTrack.get(activeTrackSummary.id));
      
      console.log("Loaded tracks:", allTracks.length, "Active tracks:", activeTracks.length);
      
      if (activeTrackData !== cachedTrack) setActiveTrack(activeTrackData);
      setPois(poisData);
      setPoiTypes(poiTypesData);
      setTeams(teamsData);

      const freshData = { activeTrack: activeTrackData, pois: poisData, poiTypes: poiTypesData, teams: teamsData };
      
      saveStaticCachedData(freshData);
      writeNavCache(user?.email, freshData);
      
    } catch (error) {
      console.error("Error loading static data:", error);
      // En segundo plano (ya se ve la ruta guardada) un fallo de red no tapa el mapa.
      if (background) return;
      setRouteLoadError('No hemos podido comprobar las rutas. Revisa tu conexión y vuelve a intentarlo.');
      
      // Enhanced rate limit handling for static data
      if (error.response?.status === 429 || error.message?.includes('429')) {
        console.warn("Rate limit exceeded for static data. Using any available cached data.");
        
        // Use cached data even if it's older than normal cache duration
        if (staticCache.current.loaded && staticCache.current.data) {
          console.log("Using stale static cached data due to rate limit");
          const cached = staticCache.current.data;
          setActiveTrack(cached.activeTrack);
          setPois(cached.pois || []);
          setPoiTypes(cached.poiTypes || []);
          setTeams(cached.teams || []);
        } else if (loadStaticCachedData()) {
          console.log("Loaded fallback static data from localStorage due to rate limit");
        } else {
          console.warn("No static cached data available and rate limit exceeded");
          setActiveTrack(null);
          setPois([]);
          setPoiTypes([]);
          setTeams([]);
        }
        return;
      }
    }
  }, [loadStaticCachedData, saveStaticCachedData, user, guestStageId]);

  const checkAuthAndLoadData = useCallback(async () => {
    if (!user) return;
    setRouteLoadError(null);
    // Lo último que se vio se pinta al instante (memoria o disco) y la
    // comprobación con el servidor sigue en segundo plano.
    if (user.role !== 'race_guest') {
      const cached = await readNavCache(user.email);
      if (cached?.activeTrack) {
        activeTrackRef.current = cached.activeTrack;
        setActiveTrack(cached.activeTrack);
        setPois(cached.pois || []);
        setPoiTypes(cached.poiTypes || []);
        setTeams(cached.teams || []);
        setCheckingRoutes(false);
        loadStaticData({ force: true, background: true }).catch(() => {});
        return;
      }
    }
    setCheckingRoutes(true);
    try {
      // Load static cached data first to show something immediately
      if (!staticCache.current.loaded && user.role !== 'race_guest') {
        loadStaticCachedData();
      }
      
      // Then try to load fresh static data
      await loadStaticData({ force: true });
    } catch (error) {
      console.error("Data load error:", error);
      setRouteLoadError('No hemos podido comprobar las rutas. Vuelve a intentarlo.');
    } finally {
      setCheckingRoutes(false);
    }
  }, [loadStaticData, loadStaticCachedData, user]);

  // MODIFIED: Disabled LiveLocation - now just a no-op
  const updateLiveLocation = useCallback(async (position, distanceOnRoute, speed) => {
    // LiveLocation is disabled to prevent database timeouts
    if (!LIVE_LOCATION_ENABLED) {
      return;
    }

    if (!user || !activeTrack) return;

    // Circuit breaker: if we've had too many failures, stop trying for a while
    if (liveLocationCircuitBreakerOpen.current) {
      // Reset circuit breaker after 5 minutes of being open, or if lastLocationUpdate is very old/null
      const now = Date.now();
      if (!lastLocationUpdate || (now - lastLocationUpdate) > 5 * 60 * 1000) { // Using 5 min as a reset period
        console.log('🔄 LiveLocation circuit breaker reset, will retry');
        liveLocationCircuitBreakerOpen.current = false;
        liveLocationFailureCount.current = 0;
      } else {
        return; // Skip silently if circuit breaker is open and hasn't timed out yet
      }
    }

    const now = Date.now();
    
    // Throttle location updates to once every 30 seconds
    if (lastLocationUpdate && (now - lastLocationUpdate) < LOCATION_UPDATE_INTERVAL) {
      return;
    }

    try {
      // Cancel any pending location update
      if (locationUpdateAbortController.current) {
        try {
          locationUpdateAbortController.current.abort();
        } catch (e) {
          // Ignore errors if controller is already aborted or invalid
          console.warn("Error aborting previous LiveLocation request:", e);
        }
      }

      // Create new abort controller for this request
      locationUpdateAbortController.current = new AbortController();
      const { signal } = locationUpdateAbortController.current;

      const timeoutId = setTimeout(() => {
        try {
          locationUpdateAbortController.current?.abort();
        } catch (e) {
          // Ignore errors if already aborted or invalid
        }
      }, LIVE_LOCATION_TIMEOUT); // Use the new, shorter timeout

      const locationData = {
        user_name: user.full_name || user.email,
        latitude: position.lat,
        longitude: position.lng,
        elevation: position.elevation || 0,
        speed: speed || 0,
        distance_on_route: distanceOnRoute,
        gpx_track_id: activeTrack.id,
        last_update: new Date().toISOString()
      };

      try {
        // If we have a cached ID, try to update directly (fastest path)
        if (liveLocationIdCache.current) {
          try {
            await LiveLocation.update(liveLocationIdCache.current, locationData, { signal });
            clearTimeout(timeoutId);
            setLastLocationUpdate(now);
            liveLocationFailureCount.current = 0; // Reset failure count on SUCCESS
            return; // Exit early if successful
          } catch (updateError) {
            if (isAbortError(updateError)) {
              // This was a timeout/abort, not a hard failure. Adjust count.
              liveLocationFailureCount.current = Math.max(0, liveLocationFailureCount.current - 0.5);
              clearTimeout(timeoutId);
              return;
            }
            // If update fails (e.g., 404, server error), the record might have been deleted, clear cache and try filter
            console.warn('Cached LiveLocation ID invalid or update failed, will search for record:', updateError.message);
            liveLocationIdCache.current = null;
          }
        }

        // If no cached ID or previous update failed, search for existing record or create new
        const existingLocations = await LiveLocation.filter(
          { created_by: { eq: user.email } },
          { signal }
        );

        if (existingLocations && existingLocations.length > 0) {
          liveLocationIdCache.current = existingLocations[0].id;
          await LiveLocation.update(existingLocations[0].id, locationData, { signal });
        } else {
          const newRecord = await LiveLocation.create(locationData, { signal });
          liveLocationIdCache.current = newRecord?.id;
        }

        clearTimeout(timeoutId);
        setLastLocationUpdate(now);
        liveLocationFailureCount.current = 0;

      } catch (entityError) {
        clearTimeout(timeoutId);

        liveLocationFailureCount.current++;
        
        if (isAbortError(entityError)) {
          liveLocationFailureCount.current = Math.max(0, liveLocationFailureCount.current - 0.5);
          return;
        }
        
        if (liveLocationFailureCount.current >= LIVE_LOCATION_MAX_FAILURES) {
          console.warn(`⚡ LiveLocation circuit breaker opened after ${LIVE_LOCATION_MAX_FAILURES} failures. Disabling updates temporarily.`);
          liveLocationCircuitBreakerOpen.current = true;
        } else {
          const errorType = entityError.message?.includes('Network') ? 'Network' :
                           entityError.message?.includes('timeout') ? 'Timeout' :
                           entityError.response?.status === 429 ? 'RateLimit' : 'Unknown';
          console.warn(`LiveLocation ${errorType} error (failure ${liveLocationFailureCount.current}/${LIVE_LOCATION_MAX_FAILURES}). Message: ${entityError.message}`);
        }
      }
    } catch (error) {
      if (!isAbortError(error)) {
        liveLocationFailureCount.current++;
        if (liveLocationFailureCount.current >= LIVE_LOCATION_MAX_FAILURES) {
          console.warn(`⚡ LiveLocation circuit breaker opened (outer catch) after ${LIVE_LOCATION_MAX_FAILURES} failures. Disabling updates temporarily.`);
          liveLocationCircuitBreakerOpen.current = true;
        }
        console.warn('Error in updateLiveLocation (outer catch):', error.message);
      }
    }
  }, [user, activeTrack, lastLocationUpdate, isAbortError]);

  // Corredores casi en tiempo real: SSE (/api/live/runners) con respaldo de
  // getTraccarData cada 3 s si el SSE cae. Un error nunca vacía la lista.
  const pollRunners = useCallback(async () => {
    const response = await getTraccarData({ route_id: activeTrack?.id });
    if (response?.error || response?.data?.error) throw new Error(response.error || response.data.error);
    return response?.data?.data || [];
  }, [activeTrack?.id]);
  const { runners: liveRunners } = useLiveRunners({ enabled: Boolean(user) && !isRaceGuest, routeId: activeTrack?.id || null, poll: pollRunners });

  // Equipos: para filtrar por acceso (el servidor ya filtra; esto es una segunda barrera).
  const loadTeams = useCallback(async () => {
    try { setTeams(await Team.list()); } catch (error) { console.warn('Error loading teams:', error.message); }
  }, []);
  useEffect(() => {
    if (!user || user.role === 'race_guest') return undefined;
    loadTeams();
    const interval = setInterval(loadTeams, TEAMS_REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, [user, loadTeams]);

  useEffect(() => {
    if (!user) return;
    if (user.role === 'race_guest') { setRunners([]); return; }
    if (user.role === 'admin') { setRunners(liveRunners); return; }
    const accessibleTeamIds = new Set(teams.filter((team) => team.allowed_user_emails && team.allowed_user_emails.includes(user.email)).map((team) => team.id));
    setRunners(liveRunners.filter((runner) => accessibleTeamIds.has(runner.team_id)));
  }, [liveRunners, teams, user]);

  // MODIFIED: Weather data (Wind & Rain) is now fetched together
  const fetchWeatherData = useCallback(async () => {
    const now = Date.now();
    // Throttle requests: only one request every MIN_WEATHER_FETCH_INTERVAL
    if (now - lastWeatherFetchTime.current < MIN_WEATHER_FETCH_INTERVAL) {
      return;
    }

    // El tiempo se calcula SIEMPRE sobre el GPX cargado, nunca donde está el
    // dispositivo: en ruta, el punto del GPX a ~30 min por delante; fuera de
    // ruta o sin GPS, la salida del GPX.
    if (!activeTrack?.waypoints?.length) {
      return;
    }

    setIsFetchingWeather(true);
    setWeatherError(null);
    lastWeatherFetchTime.current = now;

    try {
      // 1. Predict future position (30 minutes ahead)
      // currentPosition.distance is in METERS
      // currentSpeed is in KM/H
      const onRoute = Boolean(currentPosition) && !isOffTrack && Number.isFinite(Number(currentPosition.distance));
      const speedKmh = onRoute ? (currentSpeed || 0) : 0;
      
      // Distance to travel in the next 30 minutes (0.5 hours), in METERS
      const distanceToTravelMeters = (speedKmh * 1000) * 0.5;
      const predictedDistanceOnRoute = (onRoute ? Number(currentPosition.distance) : 0) + distanceToTravelMeters; // in METERS

      // 2. Find coordinates for that future position
      const waypoints = activeTrack.waypoints;
      let predictedLat = waypoints[0].lat; // Por defecto, la salida del GPX (nunca el dispositivo)
      let predictedLng = waypoints[0].lng;

      // Find the waypoint segment where the predicted distance falls
      let targetWaypoint = waypoints.find(wp => wp.distance * 1000 >= predictedDistanceOnRoute);
      
      if (targetWaypoint) {
        predictedLat = targetWaypoint.lat;
        predictedLng = targetWaypoint.lng;
      } else {
        // If prediction is beyond the end of the route, use the last waypoint
        const lastWp = waypoints[waypoints.length - 1];
        if (lastWp) {
          predictedLat = lastWp.lat;
          predictedLng = lastWp.lng;
        }
      }

      // 3. Call the backend function with predicted coordinates
      const response = await getWeatherData({
        latitude: predictedLat,
        longitude: predictedLng,
      });

      if (response.data?.success && response.data?.data) {
        const { wind, rain } = response.data.data;
        if (wind && typeof wind.speedKmh === 'number' && typeof wind.direction === 'number') {
          setWindData(wind);
        } else {
          setWindData(null);
        }
        if (rain && typeof rain.probability === 'number' && typeof rain.intensity === 'string') {
          setRainForecast(rain);
        } else {
          setRainForecast(null);
        }
        setWeatherError(null);
      } else {
        const errorMsg = response.data?.error || "No disponible.";
        setWeatherError(errorMsg);
        setWindData(null);
        setRainForecast(null);
      }
    } catch (error) {
      if (error.response?.status === 429) {
        setWeatherError("Límite alcanzado");
        lastWeatherFetchTime.current = now; // Reset to allow retry after interval
      } else {
        setWeatherError("Error de conexión");
      }
      setWindData(null);
      setRainForecast(null);
    } finally {
      setIsFetchingWeather(false);
    }
  }, [currentPosition, activeTrack, currentSpeed, isOffTrack]);

  // Inicializar geolocalización
  const initializeGeolocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsError("Geolocalización no disponible en este dispositivo");
      return;
    }

    // Mejorado: Calcular velocidad promediando múltiples muestras para suavizar
    const calculateSmoothSpeed = (newPosition, prevPositions) => {
      if (prevPositions.length < 3) return 0;
      
      // Usar las últimas 5 posiciones para calcular velocidad promedio
      const recentPositions = prevPositions.slice(-5);
      const speeds = [];
      
      for (let i = 1; i < recentPositions.length; i++) {
        const current = recentPositions[i];
        const previous = recentPositions[i - 1];
        const timeDiff = (current.timestamp - previous.timestamp) / 1000;
        
        if (timeDiff > 0 && timeDiff < 10) { // Evitar cálculos con tiempos muy largos o muy cortos
          const distance = calculateDistance(
            previous.lat, previous.lng,
            current.lat, current.lng
          );
          const speedMs = distance / timeDiff;
          const speedKmh = speedMs * 3.6;
          
          // Solo incluir velocidades realistas (< 80 km/h para ciclismo)
          if (speedKmh >= 0 && speedKmh <= 80) {
            speeds.push(speedKmh);
          }
        }
      }
      
      // Calcular velocidad con la nueva posición y la última de las previas
      const lastRelevantPos = recentPositions[recentPositions.length - 1]; // Last of the 5
      const timeDiffFromLastRelevant = (newPosition.timestamp - lastRelevantPos.timestamp) / 1000;
      
      if (timeDiffFromLastRelevant > 0 && timeDiffFromLastRelevant < 10) {
        const distance = calculateDistance(
          lastRelevantPos.lat, lastRelevantPos.lng,
          newPosition.lat, newPosition.lng
        );
        const speedMs = distance / timeDiffFromLastRelevant;
        const speedKmh = speedMs * 3.6;
        
        if (speedKmh >= 0 && speedKmh <= 80) {
          speeds.push(speedKmh);
        }
      }
      
      if (speeds.length === 0) return 0;
      
      // Promedio ponderado dando más peso a las velocidades más recientes
      let weightedSum = 0;
      let totalWeight = 0;
      
      speeds.forEach((speed, index) => {
        const weight = index + 1; // Las más recientes tienen más peso
        weightedSum += speed * weight;
        totalWeight += weight;
      });
      
      const averageSpeed = weightedSum / totalWeight;
      return averageSpeed < 1 ? 0 : averageSpeed; // Redondear a 0 si es muy lento
    };

    // Al abrir otra ruta (o la misma de nuevo) se olvida dónde estabas: el
    // historial de la ruta anterior colocaba la primera posición en un punto
    // equivocado del trazado.
    if (positionTrackIdRef.current !== (activeTrack?.id ?? null)) {
      positionTrackIdRef.current = activeTrack?.id ?? null;
      trackPositionHistoryRef.current = []; setTrackPositionHistory([]);
      suspiciousFixesRef.current = 0;
    }

    // iPad/iPhone pueden tardar varios segundos en obtener el primer fix,
    // especialmente al iniciar en interior. Evitamos reinicios prematuros.
    const options = { enableHighAccuracy: true, timeout: 30000, maximumAge: 5000 };

    const handleSuccess = (position) => {
      const { latitude, longitude, altitude, speed, heading } = position.coords;
      const timestamp = position.timestamp;
      
      const newPosition = {
        lat: latitude,
        lng: longitude,
        elevation: altitude || 0, // Initial elevation from GPS
        timestamp: timestamp,
        heading: heading,
      };
      
      let calculatedSpeed = 0;
      if (speed !== null && speed >= 0 && speed <= 22) { 
        calculatedSpeed = speed * 3.6; // Convert m/s to km/h
      } else {
        calculatedSpeed = calculateSmoothSpeed(newPosition, previousPositionsRef.current);
      }
      setCurrentSpeed(Math.max(0, calculatedSpeed));
      const updatedPrevPositions = [...previousPositionsRef.current, newPosition].slice(-8);
      previousPositionsRef.current = updatedPrevPositions;
      setPreviousPositions(updatedPrevPositions);
      
      let finalPosition = null;
      let distanceForLiveUpdate = 0; // Distance to send to LiveLocation
      let offTrackStatus = true; // Default to off-track

      if (activeTrack?.waypoints) {
        // Use the smart position detection
        let smartPosition = findSmartPositionOnTrack(
          latitude, 
          longitude, 
          activeTrack.waypoints, 
          heading, 
          calculatedSpeed,
          trackPositionHistoryRef.current
        );
        
        // Si durante 3 posiciones seguidas hay otra pasada de la ruta claramente
        // mejor que la que dice el historial, el historial nos tenía en el sitio
        // equivocado: se recoloca ahí aunque suponga volver hacia atrás.
        let reacquired = false;
        if (smartPosition?.suspicious) {
          suspiciousFixesRef.current += 1;
          if (suspiciousFixesRef.current >= 3 && smartPosition.alternative) {
            smartPosition = smartPosition.alternative;
            trackPositionHistoryRef.current = [];
            suspiciousFixesRef.current = 0;
            reacquired = true;
          }
        } else {
          suspiciousFixesRef.current = 0;
        }

        if (smartPosition && smartPosition.distanceFromTrack < OFF_TRACK_THRESHOLD) {
          // USER IS ON TRACK
          offTrackStatus = false;
          let deviceElevation = altitude !== null && altitude !== undefined ? altitude : smartPosition.elevation;
          
          const previousTrackDistance = trackPositionHistoryRef.current[trackPositionHistoryRef.current.length - 1]?.distance;
          const stableTrackDistance = Number.isFinite(previousTrackDistance) && !reacquired
            ? Math.max(smartPosition.distance, previousTrackDistance - 3)
            : smartPosition.distance;
          const navigationDistance = compensateNavigationDistance(
            stableTrackDistance,
            calculatedSpeed,
            Math.max(0, Date.now() - timestamp)
          );

          finalPosition = {
            lat: latitude,
            lng: longitude,
            elevation: deviceElevation,
            distance: navigationDistance, // Current distance with bounded GPS-latency compensation
            distanceFromTrack: smartPosition.distanceFromTrack,
            heading: heading,
            receivedAt: Date.now(),
            trackId: activeTrack.id,
          };
          distanceForLiveUpdate = smartPosition.distance;

          // Update position history for future smart detection
          const newTrackHistory = [...trackPositionHistoryRef.current, {
            distance: smartPosition.distance,
            timestamp: timestamp,
            lat: latitude,
            lng: longitude
          }].slice(-5);
          trackPositionHistoryRef.current = newTrackHistory;
          setTrackPositionHistory(newTrackHistory);

        } else {
          // USER IS OFF TRACK (but active track exists)
          offTrackStatus = true;
          finalPosition = {
            lat: latitude,
            lng: longitude,
            elevation: altitude || 0, // Use GPS altitude, track elevation not relevant
            distance: 0, // Reset distance to 0 when off-track
            distanceFromTrack: smartPosition ? smartPosition.distanceFromTrack : null, // Use null instead of Infinity
            heading: heading,
          };
          distanceForLiveUpdate = 0; // Send 0 distance when off-track
          
          // Clear history when off track
          trackPositionHistoryRef.current = []; setTrackPositionHistory([]);
        }
      } else {
        // NO ACTIVE TRACK - User is effectively off-track
        offTrackStatus = true;
        finalPosition = {
          lat: latitude,
          lng: longitude,
          elevation: altitude || 0,
          distance: 0, // Always 0 if no active track
          distanceFromTrack: null, // Use null instead of Infinity
          heading: heading,
        };
        distanceForLiveUpdate = 0; // Send 0 distance
        trackPositionHistoryRef.current = []; setTrackPositionHistory([]);
      }

      setCurrentPosition(finalPosition);
      setIsOffTrack(offTrackStatus);
      setPositionUpdateCount(prev => prev + 1); lastGpsTimeRef.current = Date.now();
      setGpsError(null);

      // MODIFIED: Only call updateLiveLocation if enabled (it won't do anything anyway)
      if (LIVE_LOCATION_ENABLED) {
        updateLiveLocation(finalPosition, distanceForLiveUpdate, calculatedSpeed).catch(err => {
          console.warn('LiveLocation update failed silently:', err.message);
        });
      }
    };

    const handleError = (error) => {
      if (error.code === error.TIMEOUT) {
        setGpsError('Buscando señal GPS…');
        return; // Keep the last position while the native location service retries
      }
      let msg = error.code === error.PERMISSION_DENIED ? "Permiso de geolocalización denegado"
        : error.code === error.POSITION_UNAVAILABLE ? "Posición GPS no disponible"
        : `Error desconocido (${error.code})`;
      setGpsError(msg);
      setCurrentSpeed(0); setIsOffTrack(true); setCurrentPosition(null);
      trackPositionHistoryRef.current = []; setTrackPositionHistory([]);
    };

    let watchId = navigator.geolocation.watchPosition(handleSuccess, handleError, options);
    const watchdog = setInterval(() => {
      if (Date.now() - lastGpsTimeRef.current > 45000) {
        navigator.geolocation.clearWatch(watchId);
        watchId = navigator.geolocation.watchPosition(handleSuccess, handleError, options);
        lastGpsTimeRef.current = Date.now();
      }
    }, 20000);
    return () => { navigator.geolocation.clearWatch(watchId); clearInterval(watchdog); };
  }, [activeTrack, updateLiveLocation]);

  // NEW: Function to calculate elevation segments based on selected distance
  const calculateElevationSegments = useCallback(() => {
    // This function now only handles predefined views (500m, 1km, etc.)
    // and the 'full' view. 'selection' view is handled by calculateSelectedRangeSegments.
    if (!activeTrack?.waypoints || elevationSegmentView === 'full' || elevationSegmentView === 'selection') {
      return null;
    }

    // Define segment sizes based on total view distance
    const viewConfig = {
      '500m': { totalDistance: 500, segmentSize: 50 },
      '1km': { totalDistance: 1000, segmentSize: 100 },
      '2km': { totalDistance: 2000, segmentSize: 200 },
      '5km': { totalDistance: 5000, segmentSize: 500 },
      '10km': { totalDistance: 10000, segmentSize: 1000 },
      '25km': { totalDistance: 25000, segmentSize: 2500 },
      '50km': { totalDistance: 50000, segmentSize: 5000 }
    };

    const config = viewConfig[elevationSegmentView];
    if (!config) {
      return null;
    }

    // Vista "Próximos X km": el tramo que el corredor tiene POR DELANTE.
    // Referencia: posición actual sobre la ruta; si está fuera de ruta o sin
    // GPS, la última posición conocida en ruta; si no hay ninguna, la salida.
    const totalRouteDistanceMeters = (Number(activeTrack.total_distance) || 0) * 1000;
    let currentDistanceMeters = 0;
    if (!isOffTrack && currentPosition && currentPosition.distance > 0) {
      currentDistanceMeters = currentPosition.distance;
    } else if (trackPositionHistory.length > 0) {
      currentDistanceMeters = trackPositionHistory[trackPositionHistory.length - 1].distance || 0;
    }

    const startTrackDistanceMeters = Math.min(Math.max(0, currentDistanceMeters), totalRouteDistanceMeters);
    const endTrackDistanceMeters = Math.min(totalRouteDistanceMeters, startTrackDistanceMeters + config.totalDistance);
    return buildGradeSegments(activeTrack.waypoints, startTrackDistanceMeters, endTrackDistanceMeters, config.segmentSize);

  }, [activeTrack, currentPosition, isOffTrack, elevationSegmentView, trackPositionHistory]);

  const elevationSegments = useMemo(() => calculateElevationSegments(), [calculateElevationSegments]);

  // NEW: Calculate segments for selected range
  const calculateSelectedRangeSegments = useCallback(() => {
    if (!selectedSegmentRange || !activeTrack?.waypoints) {
      return null;
    }

    const { startKm, endKm } = selectedSegmentRange;
    const startMeters = startKm * 1000;
    const endMeters = endKm * 1000;
    const totalRangeMeters = endMeters - startMeters;

    // Determine segment size based on range
    let segmentSize = 100;
    if (totalRangeMeters > 10000) segmentSize = 1000;
    else if (totalRangeMeters > 5000) segmentSize = 500;
    else if (totalRangeMeters > 2000) segmentSize = 200;
    else if (totalRangeMeters > 1000) segmentSize = 100;
    else if (totalRangeMeters > 500) segmentSize = 50;
    else segmentSize = 25;

    return buildGradeSegments(activeTrack.waypoints, startMeters, endMeters, segmentSize);
  }, [selectedSegmentRange, activeTrack]);

  const selectedRangeSegments = useMemo(() => calculateSelectedRangeSegments(), [calculateSelectedRangeSegments]);

  // Handler for segment selection from elevation profile
  // Tramo marcado en el perfil (mantener pulsado y arrastrar). null = quitarlo.
  // Puerto (premio de la montaña…) tocado en la lista de POIs: se marca su subida
  // en el perfil y en el mapa y se muestra su información bajo el perfil.
  const [climbInfoRequest, setClimbInfoRequest] = useState(null);
  const handlePoiListClick = useCallback((poi, poiType) => {
    if (!isMountainPoi(poi, poiType) || !activeTrack?.waypoints?.length) return;
    const range = climbRangeForPoi(activeTrack.waypoints, Number(poi.distance_from_start) / 1000);
    if (!range) return;
    setSelectedSegmentRange(range);
    setElevationSegmentView('selection');
    setClimbInfoRequest({ a: range.startKm, b: range.endKm, name: poi.name || poiType?.name || '', nonce: Date.now() });
  }, [activeTrack]);

  const handleSegmentSelection = useCallback((startKm, endKm) => {
    if (startKm === null || endKm === null) {
      setSelectedSegmentRange(null);
      setElevationSegmentView((view) => (view === 'selection' ? 'full' : view));
      return;
    }
    setSelectedSegmentRange({ startKm, endKm });
    setElevationSegmentView('selection'); // Special view for selection
  }, []);

  // Función para entrar en pantalla completa nativa con compatibilidad Safari
  const enterNativeFullscreen = async () => {
    try {
      const elem = document.documentElement;
      
      if (elem.requestFullscreen) {
        await elem.requestFullscreen();
      } else if (elem.webkitRequestFullscreen) {
        // Safari
        await elem.webkitRequestFullscreen();
      } else if (elem.mozRequestFullScreen) {
        // Firefox
        await elem.mozRequestFullScreen();
      } else if (elem.msRequestFullscreen) {
        // IE/Edge
        await elem.msRequestFullscreen();
      }
      setIsNativeFullscreen(true);
    } catch (error) {
      console.log("Error al entrar en pantalla completa:", error);
    }
  };

  // Función para salir de pantalla completa nativa con compatibilidad Safari
  const exitNativeFullscreen = async () => {
    try {
      if (document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        // Safari
        await document.webkitExitFullscreen();
      } else if (document.mozCancelFullScreen) {
        // Firefox
        await document.mozCancelFullScreen();
      } else if (document.msExitFullscreen) {
        // IE/Edge
        await document.msRequestFullscreen(); // Fixed: Changed 'elem' to 'document'
      }
      setIsNativeFullscreen(false);
    } catch (error) {
      console.log("Error al salir de pantalla completa:", error);
    }
  };

  // Detectar cambios en el estado de pantalla completa con compatibilidad Safari
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isCurrentlyFullscreen = 
        document.fullscreenElement || 
        document.webkitFullscreenElement || 
        document.mozFullScreenElement || 
        document.msFullscreenElement;
      
      setIsNativeFullscreen(!!isCurrentlyFullscreen);
      if (!isCurrentlyFullscreen && isFullscreen) {
        setIsFullscreen(false);
      }
    };

    // Agregar listeners para todos los navegadores
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);
    
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
    };
  }, [isFullscreen]);

  // Función para detectar si el dispositivo soporta pantalla completa
  const supportsFullscreen = () => {
    const elem = document.documentElement;
    return !!(
      elem.requestFullscreen ||
      elem.webkitRequestFullscreen ||
      elem.mozRequestFullScreen ||
      elem.msRequestFullscreen
    );
  };

  // Función para manejar el toggle de pantalla completa
  const handleFullscreenToggle = async () => {
    // Detectar si estamos en móvil/tablet y en orientación horizontal
    const isMobile = window.innerWidth <= 1024; // Common breakpoint for tablets, adjust as needed
    const isLandscape = window.innerWidth > window.innerHeight;
    
    if (!isFullscreen) {
      setIsFullscreen(true);
      // Solo usar pantalla completa nativa si el navegador la soporta y estamos en horizontal
      if (isMobile && isLandscape && supportsFullscreen()) {
        await enterNativeFullscreen();
      }
    } else {
      setIsFullscreen(false);
      // Si estamos en pantalla completa nativa, salir
      if (isNativeFullscreen && supportsFullscreen()) {
        await exitNativeFullscreen();
      }
    }
  };

  // Toggle map orientation function
  const toggleMapOrientation = useCallback(() => {
    setMapOrientation(prev => prev === 'north-up' ? 'heading-up' : 'north-up');
    setManualRotation(0); // Reset manual rotation when changing orientation mode
  }, []);

  // Manual rotation functions
  const rotateMapLeft = useCallback(() => {
    setManualRotation(prev => prev - 15); // Rotate 15 degrees counter-clockwise
    setMapOrientation('manual'); // Switch to manual mode
  }, []);

  const rotateMapRight = useCallback(() => {
    setManualRotation(prev => prev + 15); // Rotate 15 degrees clockwise  
    setMapOrientation('manual'); // Switch to manual mode
  }, []);

  const resetMapRotation = useCallback(() => {
    setManualRotation(0);
    setMapOrientation('north-up');
  }, []);

  // Calculate final rotation angle
  const getFinalRotation = useCallback(() => {
    if (mapOrientation === 'manual') {
      return manualRotation;
    } else if (mapOrientation === 'heading-up' && currentPosition?.heading !== null && currentPosition?.heading !== undefined) {
      return -currentPosition.heading; // Negative because we want heading to point up
    }
    return 0; // north-up
  }, [mapOrientation, manualRotation, currentPosition?.heading]);

  // Remove the getScaleFactor function as it's no longer needed

  // Map zoom functions
  const handleZoomIn = () => {
    if (mapInstance) {
      mapInstance.zoomIn();
    } else {
      // console.log("Map instance not available for zoom in");
    }
  };

  const handleZoomOut = () => {
    if (mapInstance) {
      mapInstance.zoomOut();
    } else {
      // console.log("Map instance not available for zoom out");
    }
  };

  const handleUserMapInteraction = useCallback(() => {
    const wasFollowing = followModeRef.current || Boolean(trackedRunnerIdRef.current);
    if (wasFollowing) {
      resumeFollowAfterRef.current = true;
      resumeRunnerIdRef.current = trackedRunnerIdRef.current || null;
    }
    setFollowMode(false);
    setTrackedRunnerId(null);
    if (!resumeFollowAfterRef.current) return;
    // Cada gesto reinicia la cuenta: vuelve a seguir tras 10 s sin tocar el mapa.
    cancelFollowResume();
    followResumeTimerRef.current = window.setTimeout(() => {
      followResumeTimerRef.current = null;
      resumeFollowAfterRef.current = false;
      // Vuelve a seguir a quien se seguía: un corredor concreto o tu posición.
      if (resumeRunnerIdRef.current) setTrackedRunnerId(resumeRunnerIdRef.current);
      else setFollowMode(true);
      resumeRunnerIdRef.current = null;
    }, FOLLOW_RESUME_MS);
  }, [cancelFollowResume]);

  const handleMapReady = (map) => {
    // console.log("Map ready callback received");
    setMapInstance(map);
  };

  // El foco siempre se ajusta a un punto real del trazado, nunca a una posición libre del mapa.
  const getClosestTrackPoint = (latlng) => {
    const waypoints = activeTrack?.waypoints || [];
    if (!waypoints.length) return null;

    let closest = null;
    let minDistance = Infinity;
    for (const waypoint of waypoints) {
      const distance = calculateDistanceMeters(latlng.lat, latlng.lng, waypoint.lat, waypoint.lng);
      if (distance < minDistance) {
        minDistance = distance;
        closest = waypoint;
      }
    }
    // Evita que el muñeco se adhiera al trazado desde una zona lejana.
    return minDistance <= 300 ? { ...closest, distance: minDistance } : null;
  };

  const clearStreetViewTarget = () => {
    window.clearTimeout(streetViewCheckTimerRef.current);
    streetViewRequestRef.current += 1;
    streetViewTargetRef.current = null;
    setDragTargetPosition(null);
  };

  const checkStreetViewAtTrackPoint = (point, screenPosition) => {
    window.clearTimeout(streetViewCheckTimerRef.current);
    const requestId = ++streetViewRequestRef.current;
    const target = { ...screenPosition, lat: point.lat, lng: point.lng, coverage: 'checking' };
    streetViewTargetRef.current = target;
    setDragTargetPosition(target);

    // Al mover el ratón se reciben muchos eventos: esperamos un instante antes de consultar Google.
    streetViewCheckTimerRef.current = window.setTimeout(async () => {
      try {
        const result = await getStreetViewMetadata({ latitude: point.lat, longitude: point.lng });
        if (requestId !== streetViewRequestRef.current) return;
        const next = {
          ...target,
          coverage: result.available ? 'available' : 'unavailable',
          panoId: result.panoId,
          panoramaLocation: result.location,
          status: result.status,
        };
        streetViewTargetRef.current = next;
        setDragTargetPosition(next);
      } catch (error) {
        if (requestId !== streetViewRequestRef.current) return;
        const next = { ...target, coverage: 'unavailable', status: 'ERROR' };
        streetViewTargetRef.current = next;
        setDragTargetPosition(next);
      }
    }, 250);
  };

  const handlePegmanDrop = async () => {
    let target = streetViewTargetRef.current;
    if (!target) return;

    // El usuario puede soltar el muñeco antes de que termine la comprobación visual.
    // En ese caso resolvemos la misma comprobación al soltar, en vez de ignorar el gesto.
    if (target.coverage === 'checking') {
      try {
        const result = await getStreetViewMetadata({ latitude: target.lat, longitude: target.lng });
        target = {
          ...target,
          coverage: result.available ? 'available' : 'unavailable',
          panoId: result.panoId,
          panoramaLocation: result.location,
          status: result.status,
        };
      } catch {
        return;
      }
    }

    if (target.coverage !== 'available') return;
    const location = target.panoramaLocation || { lat: target.lat, lng: target.lng };
    setStreetViewPosition({ lat: location.lat, lng: location.lng, panoId: target.panoId });
  };

  const handleDragMove = (e) => {
    e.preventDefault();
    const clientX = e.clientX;
    const clientY = e.clientY;
    
    // Move the dragged clone (muñeco)
    if (dragClone.current) {
      dragClone.current.style.left = `${clientX - dragOffset.current.x}px`;
      dragClone.current.style.top = `${clientY - dragOffset.current.y}px`;
    }
    
    // El foco se fija sobre el punto más próximo del trazado y se valida contra Google.
    const mapContainer = document.querySelector('.leaflet-container, .t4r-vector-map');
    if (mapContainer && mapInstance) {
      const mapRect = mapContainer.getBoundingClientRect();
      
      // El punto de destino es exactamente el que queda bajo el cursor o el dedo.
      // Antes se desplazaba hacia arriba y, a este zoom, dejaba de coincidir con la ruta.
      const offsetY = 0;
      const focusClientX = clientX;
      const focusClientY = clientY + offsetY;
      
      const mapX = focusClientX - mapRect.left;
      const mapY = focusClientY - mapRect.top;
      
      // Show target if the focus point is within map bounds
      if (mapX >= 0 && mapX <= mapRect.width && mapY >= 0 && mapY <= mapRect.height) {
        const closestPoint = getClosestTrackPoint(mapInstance.containerPointToLatLng([mapX, mapY]));
        if (!closestPoint) {
          clearStreetViewTarget();
          return;
        }
        const pointOnMap = mapInstance.latLngToContainerPoint([closestPoint.lat, closestPoint.lng]);
        const screenPosition = {
          x: mapRect.left + pointOnMap.x,
          y: mapRect.top + pointOnMap.y,
          pointerY: clientY,
        };
        const current = streetViewTargetRef.current;
        if (!current || calculateDistanceMeters(current.lat, current.lng, closestPoint.lat, closestPoint.lng) > 8) {
          checkStreetViewAtTrackPoint(closestPoint, screenPosition);
        } else {
          const movedTarget = { ...current, ...screenPosition };
          streetViewTargetRef.current = movedTarget;
          setDragTargetPosition(movedTarget);
        }
      } else {
        clearStreetViewTarget();
      }
    }
  };

  const handleDragEnd = (e) => {
    const clientX = e.clientX;
    const clientY = e.clientY;
    
    void handlePegmanDrop();
    
    // Clean up
    setIsPegmanDragging(false);
    clearStreetViewTarget();
    
    if (dragClone.current) {
      document.body.removeChild(dragClone.current);
      dragClone.current = null;
    }
    
    // Restore original pegman
    if (pegmanRef.current) {
      pegmanRef.current.style.opacity = '0.9';
      pegmanRef.current.style.transform = 'scale(1)';
      pegmanRef.current.style.visibility = 'visible';
    }

    window.removeEventListener('pointermove', handleDragMove);
    window.removeEventListener('pointerup', handleDragEnd);
    window.removeEventListener('pointercancel', handleDragEnd);
  };

  const handleDragStart = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.button !== undefined && e.button !== 0) return;
    setIsPegmanDragging(true);

    const clientX = e.clientX;
    const clientY = e.clientY;
    const rect = pegmanRef.current.getBoundingClientRect();
    e.currentTarget?.setPointerCapture?.(e.pointerId);
    
    dragOffset.current = {
      x: clientX - rect.left - rect.width / 2, // Offset from center
      y: clientY - rect.top - rect.height / 2, // Offset from center
    };

    // Hide original pegman
    if (pegmanRef.current) {
      pegmanRef.current.style.visibility = 'hidden';
    }
    
    // Create draggable clone
    dragClone.current = pegmanRef.current.cloneNode(true);
    dragClone.current.style.position = 'fixed';
    dragClone.current.style.zIndex = '9999';
    dragClone.current.style.pointerEvents = 'none'; // So it doesn't interfere with map events
    dragClone.current.style.transform = 'scale(1.1)';
    dragClone.current.style.opacity = '0.8';
    dragClone.current.style.left = `${clientX - dragOffset.current.x}px`;
    dragClone.current.style.top = `${clientY - dragOffset.current.y}px`;
    document.body.appendChild(dragClone.current);
    
    window.addEventListener('pointermove', handleDragMove, { passive: false });
    window.addEventListener('pointerup', handleDragEnd);
    window.addEventListener('pointercancel', handleDragEnd);
  };

  // NEW: Wake Lock functions
  const enableWakeLock = useCallback(async () => {
    if ('wakeLock' in navigator) {
      try {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
        setWakeLockEnabled(true);
        console.log('✅ Wake Lock activado - pantalla permanecerá encendida');
        
        wakeLockRef.current.addEventListener('release', () => {
          console.log('⚠️ Wake Lock liberado');
          setWakeLockEnabled(false);
        });
        
      } catch (err) {
        console.warn('❌ Error activando Wake Lock:', err);
        setWakeLockEnabled(false);
      }
    } else {
      console.warn('⚠️ Wake Lock API no disponible en este navegador');
    }
  }, []);

  const disableWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
        setWakeLockEnabled(false);
        console.log('✅ Wake Lock desactivado');
      } catch (err) {
        console.warn('❌ Error desactivando Wake Lock:', err);
      }
    }
  }, []);

  // Load cached data immediately on component mount
  useEffect(() => {
    // Load cached data immediately before any API calls
    loadStaticCachedData();
    loadDynamicCachedData();
  }, [loadStaticCachedData, loadDynamicCachedData]);

  useEffect(() => {
    checkAuthAndLoadData();
  }, [checkAuthAndLoadData]);

  // Fetch Google Maps API Key
  useEffect(() => {
    const fetchKey = async () => {
      try {
        const response = await getGoogleMapsApiKey();
        if (response.data?.success !== false && response.data?.apiKey) {
          setGoogleApiKey(response.data.apiKey);
        } else if (response.apiKey) {
          setGoogleApiKey(response.apiKey); // Direct access if nested differently
        } else {
          console.warn("No API key found in response:", response);
        }
      } catch (error) {
        console.error("Error fetching Google Maps API key:", error);
      }
    };
    fetchKey();
  }, []);

  // Inicializar geolocalización cuando se carga el track activo
  useEffect(() => {
    if (activeTrack) {
      const cleanup = initializeGeolocation();
      return cleanup;
    }
  }, [activeTrack, initializeGeolocation]);

  useEffect(() => {
    if (activeTrack && currentPosition && typeof currentPosition.distance === 'number') {
      const currentDistanceMeters = currentPosition.distance;
      
      const upcomingPois = pois
        .filter((poi) => 
          poi.gpx_track_id === activeTrack.id || 
          !poi.gpx_track_id
        )
        .map((poi) => {
          // poi.distance_from_start is in METERS
          const remainingDistanceMeters = poi.distance_from_start - currentDistanceMeters;
          
          return {
            ...poi,
            remainingDistanceKm: remainingDistanceMeters / 1000,
            remainingDistanceMeters: remainingDistanceMeters
          };
        })
        .filter((poi) => poi.remainingDistanceMeters > -50) // Show POIs that are just behind or ahead
        .sort((a, b) => a.remainingDistanceMeters - b.remainingDistanceMeters)
        .slice(0, 10);

      setNearbyPois(upcomingPois);
    } else {
      setNearbyPois([]);
    }
  }, [activeTrack, currentPosition, pois, positionUpdateCount]);

  // New useEffect to calculate runner positions on the track
  useEffect(() => {
    if (activeTrack?.waypoints && runners.length > 0 && activeTrack.total_distance) {
      // console.log("Calculating runner positions on track...");
      
      const runnersWithTrackData = runners
        .map(runner => {
          if (runner.latitude && runner.longitude) {
            // For runners, we assume no complex loops issue, so a simple closest point is fine
            // We use findSmartPositionOnTrack for consistency, passing empty history for no complex logic
            const closestPoint = findSmartPositionOnTrack(runner.latitude, runner.longitude, activeTrack.waypoints, runner.course, runner.speed, []);
            if (closestPoint && closestPoint.distanceFromTrack < OFF_TRACK_THRESHOLD) { // Consider on track if within 500m
              // Elevation from runner's GPS is preferred if available, otherwise use interpolated track elevation
              const elevationOnTrack = runner.altitude !== null && runner.altitude !== undefined ? runner.altitude : closestPoint.elevation;
              const totalDistanceMeters = activeTrack.total_distance * 1000; // Convert total distance from KM to meters
              const distanceToFinish = totalDistanceMeters - closestPoint.distance;
              
              // console.log(`Runner ${runner.device_name}:`, {
              //   distanceKm: (closestPoint.distance / 1000).toFixed(2),
              //   distanceFromTrack: closestPoint.distanceFromTrack.toFixed(1)
              // });
              
              return {
                ...runner,
                distanceOnTrack: closestPoint.distance, // distance in meters from start of track
                elevationOnTrack: elevationOnTrack,
                distanceToFinish: distanceToFinish, // distance in meters to finish
              };
            }
          }
          return null;
        })
        .filter(Boolean) // Remove runners that couldn't be placed on the track
        .sort((a,b) => a.distanceToFinish - b.distanceToFinish); // Sort by closest to finish

      const uniqueRunners = Array.from(new Map(runnersWithTrackData.map(item => [item.id, item])).values());
      // console.log(`Found ${uniqueRunners.length} runners on track`);
      setRunnersOnTrack(uniqueRunners);
    } else {
      setRunnersOnTrack([]);
    }
  }, [runners, activeTrack]);

  // Staff (auxiliares, mecánicos, coches): aparte de las corredoras y aunque no
  // vayan por el recorrido.
  const ridersOnTrack = useMemo(() => runnersOnTrack.filter((r) => r.member_type !== 'staff'), [runnersOnTrack]);
  const staffMembers = useMemo(() => {
    const onTrack = new Map(runnersOnTrack.map((r) => [r.id, r]));
    return runners.filter((r) => r.member_type === 'staff').map((r) => onTrack.get(r.id) || r)
      .sort((a, b) => String(a.user_name || a.device_name).localeCompare(String(b.user_name || b.device_name)));
  }, [runners, runnersOnTrack]);
  const staffRaceKeyValue = staffRaceKey(activeTrack);
  // Tiempos: la primera de cada equipo con su tiempo de carrera y las demás con
  // lo que llevan respecto a ella. El paso por cada punto se guarda en el
  // dispositivo para no perderlo al recargar.
  const progressKey = activeTrack?.id ? `track4race:progress:${activeTrack.id}` : null;
  const progressRef = useRef({ key: null, data: {}, savedAt: 0 });
  const [trailVersion, setTrailVersion] = useState(0);
  const groupStateRef = useRef({ key: null, state: {} });
  const riderGaps = useMemo(() => {
    const store = progressRef.current;
    if (!progressKey) return Object.assign(new Map(), { computedAt: Date.now() });
    if (store.key !== progressKey) {
      let data = {};
      try { data = JSON.parse(localStorage.getItem(progressKey) || '{}') || {}; } catch { data = {}; }
      Object.assign(store, { key: progressKey, data, savedAt: 0 });
    }
    store.data = recordProgress(store.data, ridersOnTrack);
    if (Date.now() - store.savedAt > 15000) {
      store.savedAt = Date.now();
      try { localStorage.setItem(progressKey, JSON.stringify(store.data)); } catch { /* sin espacio */ }
    }
    const gaps = computeGaps(ridersOnTrack, store.data);
    gaps.computedAt = Date.now();
    // Grupos: con las diferencias entre las que tienen señal (las que llevan más
    // de 30 s sin posición no cuentan), y con memoria para que no parpadeen.
    const fresh = ridersOnTrack.filter((r) => r.position_age_seconds != null && Number(r.position_age_seconds) <= 30);
    const result = updateGroups(fresh, computeGaps(fresh, store.data), groupStateRef.current.key === progressKey ? groupStateRef.current.state : {});
    groupStateRef.current = { key: progressKey, state: result.state };
    ridersOnTrack.forEach((r) => { if (!result.byId.has(r.id)) result.byId.set(r.id, { group: null, first: false, stale: true }); });
    gaps.groups = result.groups;
    gaps.groupOf = result.byId;
    return gaps;
  }, [ridersOnTrack, progressKey, trailVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Como en la tele: al abrir la pantalla se pide una vez al servidor el rastro
  // reciente de cada corredora (dónde estuvo cada 15 s) y se sitúa sobre la
  // ruta. Así la diferencia es «lo que hace que la primera pasó por aquí»
  // aunque se abra con la carrera empezada. Después sigue con las posiciones en vivo.
  // Etiqueta de cada grupo en el mapa, sobre su primera corredora (solo si hay más de un grupo o de una corredora).
  const groupMapLabels = useMemo(() => {
    const groups = riderGaps.groups || [];
    if (groups.length < 2 && !(groups[0]?.ids.length > 1)) return [];
    const byId = new Map(ridersOnTrack.map((r) => [r.id, r]));
    return groups.map((g) => {
      const first = byId.get(g.ids[0]);
      const n = g.ids.length;
      return first ? { id: g.ids[0], lat: Number(first.latitude), lng: Number(first.longitude), head: g.number === 1,
        text: `${g.number === 1 ? (language === 'en' ? 'Lead' : 'Cabeza') : `G${g.number}`} · ${n}${g.number > 1 && g.toPrevMs != null ? ` · +${formatGap(g.toPrevMs).replace(/^\+/, '')}` : ''}` } : null;
    }).filter(Boolean);
  }, [riderGaps, ridersOnTrack, language]);

  const trailsAskedRef = useRef(new Set());
  const riderIdsKey = ridersOnTrack.map((r) => r.id).sort().join(',');
  useEffect(() => {
    if (!progressKey || !riderIdsKey || !isNetworkOnline || !activeTrack?.waypoints?.length) return;
    const ids = riderIdsKey.split(',').filter((id) => !trailsAskedRef.current.has(`${progressKey}:${id}`));
    if (!ids.length) return;
    ids.forEach((id) => trailsAskedRef.current.add(`${progressKey}:${id}`));
    let cancelled = false;
    base44.functions.invoke('liveTrail', { ids })
      .then((response) => {
        const trails = response?.data?.trails || {};
        const store = progressRef.current;
        if (cancelled || store.key !== progressKey) return;
        let data = store.data;
        for (const [id, trail] of Object.entries(trails)) {
          const points = projectTrail(trail, activeTrack.waypoints);
          if (points.length) data = mergeTrail(data, id, points);
        }
        store.data = data;
        setTrailVersion((v) => v + 1);
      })
      .catch(() => { ids.forEach((id) => trailsAskedRef.current.delete(`${progressKey}:${id}`)); });
    return () => { cancelled = true; };
  }, [progressKey, riderIdsKey, isNetworkOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  // POIs al momento: si otro miembro añade o cambia un POI del track, aparece
  // aquí en unos segundos sin recargar (se pregunta al servidor cada 8 s).
  const poiSignature = (list) => (list || []).map((p) => `${p.id}:${p.updated_date || ''}:${p.distance_from_start || 0}:${p.name || ''}:${p.poi_type_id || ''}`).sort().join('|');
  const poisRef = useRef(pois);
  poisRef.current = pois;
  useEffect(() => {
    if (!activeTrack?.id || !user || user.role === 'race_guest' || !isNetworkOnline) return undefined;
    let cancelled = false;
    const refreshPois = async () => {
      if (document.hidden) return;
      try {
        const fresh = await Poi.list();
        if (cancelled || !Array.isArray(fresh)) return;
        if (poiSignature(fresh) !== poiSignature(poisRef.current)) {
          setPois(fresh);
          invalidateStaticCache();
        }
      } catch { /* sin cobertura: se queda lo que hay */ }
    };
    const timer = window.setInterval(refreshPois, 8000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [activeTrack?.id, user, isNetworkOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  // Equipos del staff que se ve (para la sala del chat de carrera).
  const staffTeamKey = [...new Set(staffMembers.map((m) => m.team_id).filter((id) => id && id !== 'unassigned'))].sort().join(',');
  const staffTeamIds = useMemo(() => (staffTeamKey ? staffTeamKey.split(',') : []), [staffTeamKey]);
  const staffUnreadRef = useRef(0);
  useEffect(() => {
    if (!staffRaceKeyValue) { setRaceChatSummary({ unread: 0, last: null }); return undefined; }
    let cancelled = false;
    const load = async () => {
      try {
        const data = await fetchRaceChatSummary(staffRaceKeyValue, staffTeamIds);
        if (cancelled) return;
        const summary = data.summary || { unread: 0, last: null };
        if (summary.unread > staffUnreadRef.current) staffTone();
        staffUnreadRef.current = summary.unread || 0;
        setRaceChatSummary(summary);
      } catch { /* sin cobertura: se queda lo último */ }
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [staffRaceKeyValue, staffTeamIds]);



  // Al cambiar de ruta, pedir el tiempo de la nueva zona sin esperar.
  useEffect(() => { lastWeatherFetchTime.current = 0; }, [activeTrack?.id]);

  // MODIFIED: Weather data (Wind & Rain) is now fetched together
  useEffect(() => {
    fetchWeatherData();
    
    // Periodic fetch to ensure data is fresh even if user is stopped
    const interval = setInterval(fetchWeatherData, MIN_WEATHER_FETCH_INTERVAL);

    return () => clearInterval(interval);
  }, [fetchWeatherData, currentPosition, activeTrack, currentSpeed]);


  // MODIFIED: Remove LiveLocation cleanup since it's disabled
  useEffect(() => {
    // No 'beforeunload' listener for LiveLocation cleanup if it's disabled.
    // The previous code block handling 'beforeunload' is removed as per instructions.

    // This part always runs to clean up any potential pending fetch requests initiated by updateLiveLocation,
    // even if LiveLocation itself is disabled (as the function might still be called, but return early).
    const locationController = locationUpdateAbortController.current;
    return () => {
      if (locationController) { // Use the captured controller
        try {
          locationController.abort();
        } catch (e) {
          // Ignore errors if already aborted or invalid
          console.warn("Error aborting LiveLocation request during unmount:", e);
        }
      }
    };
  }, []);

  // Add a manual refresh mechanism - check if we're coming back from management pages
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // When the page becomes visible again, check if we should refresh data
        console.log("Page became visible - checking if data refresh is needed");
        
        // Force reload of fresh data when returning to navigation
        staticCache.current = {
          data: null,
          timestamp: 0,
          loaded: false
        };
        loadStaticData();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadStaticData]);

  // NEW: Check for mobile orientation on mount and orientation change
  useEffect(() => {
    const checkOrientation = () => {
      const isMobile = window.innerWidth <= 768; // Mobile breakpoint
      const isPortrait = window.innerHeight > window.innerWidth;
      
      if (isMobile && isPortrait && !orientationWarningDismissed) {
        setShowOrientationWarning(true);
      } else {
        setShowOrientationWarning(false);
      }
    };

    // Check on mount
    checkOrientation();
    
    // Check on orientation change
    window.addEventListener('orientationchange', () => {
      // Delay to let the orientation change complete
      setTimeout(checkOrientation, 100);
    });
    
    // Also check on resize (for when users rotate without orientation event)
    window.addEventListener('resize', checkOrientation);
    
    return () => {
      window.removeEventListener('orientationchange', checkOrientation);
      window.removeEventListener('resize', checkOrientation);
    };
  }, [orientationWarningDismissed]);

  // NEW: Auto-enable wake lock when GPS is active and disable when not
  useEffect(() => {
    if (currentPosition && activeTrack) {
      // GPS is active and we have a track - enable wake lock
      if (!wakeLockEnabled) {
        enableWakeLock();
      }
    } else {
      // No GPS or no track - disable wake lock to save battery
      if (wakeLockEnabled) {
        disableWakeLock();
      }
    }
  }, [currentPosition, activeTrack, wakeLockEnabled, enableWakeLock, disableWakeLock]);

  // NEW: Re-enable wake lock when page becomes visible (handles cases where it might be released)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && currentPosition && activeTrack && !wakeLockEnabled) {
        // Page became visible and we should have wake lock active
        setTimeout(() => {
          enableWakeLock();
        }, 1000); // Small delay to ensure page is fully loaded
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentPosition, activeTrack, wakeLockEnabled, enableWakeLock]);

  // NEW: Cleanup wake lock on component unmount
  useEffect(() => {
    return () => {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(console.warn);
      }
    };
  }, []);

  const handleElevationPointClick = (point) => {
    setSelectedPoint(point);
  };

  const getPoiType = useCallback((poiTypeId) => {
    return poiTypes.find((t) => t.id === poiTypeId);
  }, [poiTypes]);

  // NEW: Function to handle POI click from elevation profile
  const handlePoiClickFromProfile = useCallback((poi) => {
    if (poi && poi.latitude && poi.longitude) {
      // Center map on POI location
      if (mapInstance) {
        // Retain current zoom if greater than 16, otherwise set to 16 for better detail
        mapInstance.setView([poi.latitude, poi.longitude], Math.max(mapInstance.getZoom(), 16));
        
        // Temporarily disable follow mode to allow focusing on POI
        setFollowMode(false);
        
        // Optional: highlight the POI for a moment (we can add this later if needed)
        console.log(`Navegando a POI: ${poi.name} en Km ${(poi.distance_from_start / 1000).toFixed(1)}`);
      }
    }
  }, [mapInstance]);

  // Mensajes de la organización: equipos con código y equipos con cuenta cuya
  // ruta activa es una etapa de una carrera.
  const raceIdForMessages = isRaceGuest ? guestRaceId : (activeTrack?.race_id || null);
  const raceMessages = useRaceMessages({ raceId: raceIdForMessages, enabled: Boolean(raceIdForMessages) });
  const chooseGuestStage = useCallback((stageId) => {
    try { localStorage.setItem(`track4race:race-stage:${guestRaceId}`, stageId); } catch { /* nada */ }
    setGuestStageId(stageId);
  }, [guestRaceId]);
  const exitRace = useCallback(async () => {
    const msg = languageRef.current === 'en' ? 'Leave the race? You will need the code to come back.' : '¿Salir de la carrera? Para volver necesitarás el código.';
    if (!window.confirm(msg)) return;
    try { await leaveRace(guestRaceId); } catch { /* sin conexión: se sale igualmente */ }
    clearGuestSession();
    window.location.assign('/login');
  }, [guestRaceId]);
  const toggleRaceMessages = useCallback(() => setRaceMessagesCollapsed((v) => {
    try { localStorage.setItem('track4race:race-messages-collapsed', v ? '0' : '1'); } catch { /* nada */ }
    return !v;
  }), []);

  useEffect(() => {
    if (checkingRoutes || !activeTrack || visibleTrackId === activeTrack.id) return;
    setMapLoadTimedOut(false);
    const timer = setTimeout(() => setMapLoadTimedOut(true), 25000);
    return () => clearTimeout(timer);
  }, [checkingRoutes, activeTrack?.id, visibleTrackId]);

  if (!user || checkingRoutes) return <NavigationLoadingScreen />;
  if (routeLoadError) return <NavigationLoadingScreen error={routeLoadError} onRetry={checkAuthAndLoadData} />;

  // Verificar si el user tiene acceso a la ruta activa (si existe)
  const hasActiveRouteAccess = activeTrack && (
    user.role === 'admin' || user.role === 'race_guest' || activeTrack.created_by_id === user.id ||
    !activeTrack.allowed_user_emails?.length ||
    activeTrack.allowed_user_emails.includes(user.email)
  );

  // Si hay ruta activa pero el user no tiene acceso
  if (activeTrack && user.role !== 'admin' && user.role !== 'race_guest' && !hasActiveRouteAccess) {
    return (
      <div className="h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center max-w-md mx-auto px-6">
          <div className="mb-8">
            <AppLogo className="w-20 h-20" showText={false} />
            <h2 className="text-xl font-semibold text-slate-800 mt-4 mb-2">Track4Race</h2>
          </div>
          <Lock className="w-16 h-16 mx-auto mb-6 text-slate-400" />
          <h3 className="text-xl font-semibold text-slate-800 mb-3">
            Sin acceso a la ruta activa
          </h3>
          <p className="text-slate-500 mb-6 text-sm">
            No tienes acceso a la ruta que está actualmente activa. Contacta con el administrador para obtener permisos.
          </p>
          <div className="flex gap-3 justify-center">
            <Link to={createPageUrl("Routes")}>
              <Button variant="outline" className="border-slate-300 hover:bg-slate-100 text-slate-700">
                <Route className="w-4 h-4 mr-2" />
                Ver Biblioteca
              </Button>
            </Link>
            <LogoutButton showLabel className="h-10" />
          </div>
        </div>
      </div>
    );
  }

  if (!activeTrack) return <NavigationLoadingScreen stage="empty" />;
  if (!activeTrack.waypoints?.length) return <NavigationLoadingScreen error="La ruta activa no contiene un trazado válido. Selecciona otra ruta en la biblioteca." onRetry={checkAuthAndLoadData} />;

  // Calculate distances for display
  const currentKm = isOffTrack ? 0 : (currentPosition?.distance || 0) / 1000; // currentPosition.distance is in METERS
  const totalDistanceKm = activeTrack?.total_distance || 0; // Ensure this is not null for remainingKm calculation
  const remainingKm = isOffTrack ? totalDistanceKm : Math.max(0, (totalDistanceKm - currentKm)); // activeTrack.total_distance is in KM
  
  const startPoint = activeTrack?.waypoints?.[0];
  const endPoint = activeTrack?.waypoints?.[activeTrack.waypoints.length - 1];

  const startNavUrl = startPoint ? `https://www.google.com/maps/dir/?api=1&destination=${startPoint.lat},${startPoint.lng}` : '#';
  const endNavUrl = endPoint ? `https://www.google.com/maps/dir/?api=1&destination=${endPoint.lat},${endPoint.lng}` : '#';

  const captureQuickPoi = () => {
    if (!currentPosition || isOffTrack) return;
    setQuickPoiSnapshotKm(Math.min(totalDistanceKm, Math.max(0, currentPosition.distance / 1000)));
    setQuickPoiError('');
    setQuickPoiOpen(true);
  };

  const saveQuickPoi = async ({ name, poiTypeId, distanceKm }) => {
    setQuickPoiSaving(true);
    setQuickPoiError('');
    try {
      const coordinates = getCoordsAtDistance(activeTrack.waypoints, distanceKm);
      if (!coordinates) throw new Error('No se pudo situar el PK sobre el trazado.');
      const createdPoi = await Poi.create({
        name,
        description: '',
        gpx_track_id: activeTrack.id,
        poi_type_id: poiTypeId,
        distance_from_start: distanceKm * 1000,
        latitude: coordinates.lat,
        longitude: coordinates.lng,
        elevation: coordinates.elevation || 0,
      });
      setPois((existing) => [...existing.filter((poi) => poi.id !== createdPoi.id), createdPoi]
        .sort((first, second) => (first.distance_from_start || 0) - (second.distance_from_start || 0)));
      invalidateStaticCache();
      setQuickPoiOpen(false);
    } catch (error) {
      setQuickPoiError(error.message || 'No se pudo guardar el POI.');
    } finally {
      setQuickPoiSaving(false);
    }
  };

  return (
    <div className="navigation-viewport bg-white flex flex-col" data-fullscreen={isFullscreen ? "true" : "false"}>
      {visibleTrackId !== activeTrack.id && <NavigationLoadingScreen stage="map" overlay error={mapLoadTimedOut ? 'El mapa está tardando más de lo esperado. Comprueba tu conexión o vuelve a intentarlo.' : null} onRetry={() => window.location.reload()} />}
      {/* Orientation Warning Modal */}
      {showOrientationWarning && (
        <OrientationWarning 
          onDismiss={() => {
            setShowOrientationWarning(false);
            setOrientationWarningDismissed(true);
          }}
        />
      )}

      {/* Top Control Bar - IMPROVED MOBILE */}
      {!isFullscreen && (
        <div className="ocean-chrome border-b px-2 sm:px-4 py-2 sm:py-3 relative z-[2000]">
          <div className="flex items-center justify-between gap-2">
            {/* Track Info - RESPONSIVE */}
            <div className="flex items-center gap-2 sm:gap-6 min-w-0 flex-1">
              {isRaceGuest ? (
                <div className="flex min-w-0 items-center gap-2">
                  <img src="/track4race.png" alt="Track4Race" className="hidden h-8 w-auto shrink-0 sm:block" />
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FFF1D6] px-2 py-1 text-[11px] font-bold text-[#8A4B00]"><Flag className="h-3 w-3" />{language === 'en' ? 'Race mode' : 'Modo carrera'}</span>
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-sm font-bold text-slate-800">{user.race?.name}</div>
                    <div className="truncate text-[11px] text-slate-500">{user.team_name}</div>
                  </div>
                  {raceStages.length > 1 && (
                    <div className="ml-1 flex shrink-0 gap-0.5 rounded-xl bg-[#E9ECF1] p-[3px]" role="tablist" aria-label={language === 'en' ? 'Stages' : 'Etapas'}>
                      {raceStages.map((st) => (
                        <button key={st.id} type="button" role="tab" aria-selected={activeTrack?.id === st.id} onClick={() => chooseGuestStage(st.id)} title={st.name}
                          className={`h-7 rounded-[9px] px-2 text-[11px] font-bold sm:px-2.5 sm:text-xs ${activeTrack?.id === st.id ? 'bg-[#0F3D7A] text-white' : 'text-[#5B6474] hover:text-[#111827]'}`}>
                          <span className="hidden sm:inline">{language === 'en' ? 'Stage' : 'Etapa'} </span>{st.number}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
              <div className="flex items-center gap-1 sm:gap-2 min-w-0">
                <NavIcon className="w-4 h-4 sm:w-5 sm:h-5 text-green-500 flex-shrink-0" />
                <span className="font-medium truncate text-sm sm:text-base text-slate-700">
                  {activeTrack?.name || t.noRoute}
                </span>
                {/* La etiqueta de la carrera cede antes que el nombre de la ruta y nunca se monta sobre la distancia. */}
                {activeTrack?.race_id && <span className="hidden min-w-0 max-w-[14rem] items-center gap-1 rounded-full bg-[#FFF1D6] px-2 py-0.5 text-[11px] font-bold text-[#8A4B00] xl:inline-flex" title={activeTrack.race_name || ''}><Flag className="h-3 w-3 shrink-0" /><span className="truncate">{activeTrack.race_name || (language === 'en' ? 'Race' : 'Carrera')}</span></span>}
              </div>
              )}

              {activeTrack && (
                <div className="hidden shrink-0 sm:flex items-center gap-4 text-sm text-slate-500">
                  <div className="flex items-center gap-1">
                    <MapPin className="w-4 h-4" />
                    <span>{(activeTrack.total_distance)?.toFixed(1)}km</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Mountain className="w-4 h-4" />
                    <span>{activeTrack.total_elevation_gain?.toFixed(0)}m</span>
                  </div>
                </div>
              )}

              {/* GPS Status - COMPACT */}
              {gpsError && (
                <div className="text-red-500 text-xs sm:text-sm truncate">
                  GPS: {gpsError}
                </div>
              )}
              {currentPosition && currentPosition.distanceFromTrack !== null && currentPosition.distanceFromTrack !== undefined && (
                <div className="text-slate-500 text-xs sm:text-sm">
                  {isOffTrack ? (
                    <span className="text-yellow-600 font-semibold">{t.offRoute}</span>
                  ) : (
                    (() => {
                      const distance = currentPosition.distanceFromTrack;
                      if (distance < 50) return t.onRoute;
                      if (distance < 1000) return `${distance.toFixed(0)}m`;
                      return `${(distance / 1000).toFixed(1)}km`;
                    })()
                  )}
                </div>
              )}
            </div>

            {/* Navigation Controls - RESPONSIVE */}
            <div className="flex items-center gap-1 sm:gap-2">
              <select aria-label={t.language} value={language || 'es'} onChange={(event) => setLanguage(event.target.value)} className="h-9 rounded-md border border-blue-300 bg-blue-700 px-2 text-xs font-semibold text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-white/70">
                <option value="es">{t.spanish}</option><option value="en">{t.english}</option>
              </select>
              {/* START/FINISH BUTTONS - RESPONSIVE */}
              {/* "+ POI" va ahora en la barra de capas, junto a Navegación (modo navegación). */}
              {startPoint && (
                <a href={startNavUrl} target="_blank" rel="noopener noreferrer">
                  <Button variant="outline" size="sm" className="flex items-center gap-1 sm:gap-2 border-blue-200 bg-blue-50/50 hover:bg-blue-100 text-blue-700 hover:text-blue-800 px-2 sm:px-3">
                    <Send className="w-3 h-3 sm:w-4 sm:h-4" />
                    <span className="hidden sm:inline">{language === 'en' ? 'Go to Start' : 'Ir a Salida'}</span>
                    <span className="sm:hidden text-xs">{language === 'en' ? 'Start' : 'Salida'}</span>
                  </Button>
                </a>
              )}
              {endPoint && (
                <a href={endNavUrl} target="_blank" rel="noopener noreferrer">
                  <Button variant="outline" size="sm" className="flex items-center gap-1 sm:gap-2 border-green-200 bg-green-50/50 hover:bg-green-100 text-green-700 hover:text-green-800 px-2 sm:px-3">
                    <Send className="w-3 h-3 sm:w-4 sm:h-4" />
                    <span className="hidden sm:inline">{language === 'en' ? 'Go to Finish' : 'Ir a Meta'}</span>
                    <span className="sm:hidden text-xs">{language === 'en' ? 'Finish' : 'Meta'}</span>
                  </Button>
                </a>
              )}

              {/* Admin Menu - RESPONSIVE */}
              {user && user.role === 'admin' && (
                <AdminMenu />
              )}

              {isRaceGuest && (
                <Button variant="outline" size="sm" onClick={exitRace} className="flex items-center gap-1 sm:gap-2 border-slate-300 px-2 text-slate-700 hover:bg-slate-100 sm:px-3">
                  <LogOut className="w-3 h-3 sm:w-4 sm:h-4" />
                  <span className="hidden sm:inline">{language === 'en' ? 'Leave race' : 'Salir de la carrera'}</span>
                </Button>
              )}

              {/* Tracks Button - FOR NON-ADMIN */}
              {user && user.role !== 'admin' && !isRaceGuest && (
                <Link to={createPageUrl("Routes")}>
                  <Button 
                    variant="outline" 
                    size="sm" 
                    className="flex items-center gap-1 sm:gap-2 border-slate-300 hover:bg-slate-100 text-slate-700 hover:text-slate-800 px-2 sm:px-3"
                  >
                    <Route className="w-3 h-3 sm:w-4 sm:h-4" />
                    <span className="hidden sm:inline">Tracks</span>
                  </Button>
                </Link>
              )}

              {/* Mi equipo: usuarios (no admin) con algún equipo asociado gestionan sus corredores */}
              {user && user.role !== 'admin' && !isRaceGuest && teams.some((team) => Array.isArray(team.allowed_user_emails) && team.allowed_user_emails.some((email) => String(email).toLowerCase() === String(user.email || '').toLowerCase())) && (
                <Link to={createPageUrl("MyTeam")}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex items-center gap-1 sm:gap-2 border-[#0F3D7A]/30 bg-[#E3ECF8] hover:bg-[#d4e2f5] text-[#0F3D7A] px-2 sm:px-3"
                  >
                    <Users className="w-3 h-3 sm:w-4 sm:h-4" />
                    <span className="hidden sm:inline">{language === 'en' ? 'My team' : 'Mi equipo'}</span>
                  </Button>
                </Link>
              )}

              {/* Cerrar sesión (para volver a entrar con otro usuario o liberar el usuario) */}
              {user && !isRaceGuest && <LogoutButton showLabel className="h-8 sm:h-9" />}

              {/* Fullscreen Button - RESPONSIVE */}
              <Button
                variant="ghost"
                size="sm"
                onClick={handleFullscreenToggle}
                className="flex items-center gap-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100/90 px-2 sm:px-3"
              >
                <Maximize className="w-3 h-3 sm:w-4 sm:h-4" />
                <span className="hidden sm:inline">{language === 'en' ? 'Full Screen' : 'Pantalla Completa'}</span>
              </Button>

              {/* NEW: Wake Lock Status Indicator (only show if not supported or there's an issue) */}
              {currentPosition && activeTrack && !wakeLockEnabled && 'wakeLock' in navigator && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={enableWakeLock}
                  className="flex items-center gap-1 text-yellow-600 hover:text-yellow-700 hover:bg-yellow-50 px-2 sm:px-3"
                  title="Mantener pantalla encendida"
                >
                  <div className="w-3 h-3 sm:w-4 sm:h-4 rounded-full bg-yellow-500 animate-pulse" />
                  <span className="hidden sm:inline text-xs">{language === 'en' ? 'Enable Screen' : 'Activar Pantalla'}</span>
                </Button>
              )}
            </div>
          </div>

          {needsChoice && (
            <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-900/45 p-4">
              <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
                <h2 className="text-lg font-semibold text-slate-800">{t.language}</h2>
                <p className="mt-2 text-sm text-slate-500">Elige tu idioma / Choose your language</p>
                <div className="mt-5 grid grid-cols-2 gap-3">
                  <Button type="button" onClick={() => setLanguage('es')}>Español</Button>
                  <Button type="button" onClick={() => setLanguage('en')} variant="outline">English</Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <QuickPoiDialog
        open={quickPoiOpen}
        onOpenChange={setQuickPoiOpen}
        snapshotKm={quickPoiSnapshotKm}
        maximumKm={totalDistanceKm}
        poiTypes={poiTypes}
        saving={quickPoiSaving}
        error={quickPoiError}
        onSave={saveQuickPoi}
      />

      {/* Main Layout */}
      <div className="flex-1 min-h-0 min-w-0 overflow-hidden flex relative">
        {/* Map Container - RESPONSIVE CONTROLS */}
        <div 
          className="flex-1 min-w-0 min-h-0 relative overflow-hidden"
          onDragOver={(e) => {
            e.preventDefault();
          }}
        >
          
          {/* Street View Pegman */}
          {false && <div
            ref={pegmanRef}
            onPointerDown={handleDragStart}
            className="navigation-pegman absolute right-4 z-[1006] cursor-grab active:cursor-grabbing transition-all select-none"
            style={{
              width: '44px',
              height: '58px',
              opacity: 0.9,
              filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.3))',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              touchAction: 'none',
            }}
            title="Arrastra el muñeco para ver Street View"
          >
            <img src="/streetview-pegman.png" alt="Street View" draggable="false" className="w-full h-full object-contain pointer-events-none" />
          </div>}

          {/* Solo se ilumina en amarillo cuando Google confirma que hay una panorámica. */}
          {isPegmanDragging && dragTargetPosition && (
            <div
              className="fixed pointer-events-none z-[1001]"
              style={{
                left: dragTargetPosition.x,
                top: dragTargetPosition.y,
                transform: 'translate(-50%, -50%)',
              }}
            >
              <div className="relative w-12 h-12 flex items-center justify-center">
                {dragTargetPosition.coverage === 'available' ? (
                  <>
                    <div className="absolute w-10 h-10 border-2 border-yellow-400/50 rounded-full animate-ping"></div>
                    <div className="absolute w-8 h-8 border-2 border-yellow-400 rounded-full bg-yellow-300/25"></div>
                    <div className="absolute w-2.5 h-2.5 bg-yellow-400 rounded-full shadow-md"></div>
                  </>
                ) : dragTargetPosition.coverage === 'checking' ? (
                  <div className="w-7 h-7 rounded-full border-2 border-slate-400 border-t-transparent animate-spin"></div>
                ) : (
                  <div className="w-7 h-7 rounded-full border-2 border-slate-400/70 bg-white/80 flex items-center justify-center text-slate-500 text-sm">×</div>
                )}
                
                {/* Connection line to pegman (finger/mouse position) */}
                {dragTargetPosition.pointerY && (
                  <div 
                    className="absolute w-0.5 bg-yellow-500 opacity-60"
                    style={{
                      height: `${Math.max(0, dragTargetPosition.pointerY - (dragTargetPosition.y + 24))}px`, // 24 is half of new container height (48px)
                      top: '24px', // Starts from the bottom of the target container
                      left: '50%',
                      transform: 'translateX(-50%)'
                    }}
                  />
                )}
              </div>
            </div>
          )}

          {/* Street View Overlay */}
          {streetViewPosition && (
            <div className="navigation-streetview-overlay absolute inset-0 z-[1004] flex items-start justify-center pointer-events-none">
              <div
                className="navigation-streetview-window w-full max-w-4xl bg-white rounded-lg shadow-2xl border relative mx-4 pointer-events-auto"
                style={{ transform: `translate(${streetViewOffset.x}px, ${streetViewOffset.y}px)` }}
                onPointerDown={(event) => {
                  if (event.target.closest('button, iframe')) return;
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  streetViewDragRef.current = { x: event.clientX, y: event.clientY, ox: streetViewOffset.x, oy: streetViewOffset.y };
                }}
                onPointerMove={(event) => {
                  const drag = streetViewDragRef.current;
                  if (!drag) return;
                  setStreetViewOffset({ x: drag.ox + event.clientX - drag.x, y: drag.oy + event.clientY - drag.y });
                }}
                onPointerUp={() => { streetViewDragRef.current = null; }}
                onPointerCancel={() => { streetViewDragRef.current = null; }}
              >
                {/* Close button */}
                <button
                  onClick={() => setStreetViewPosition(null)}
                  className="absolute top-2 right-2 z-10 w-8 h-8 bg-red-500 hover:bg-red-600 text-white rounded-full flex items-center justify-center shadow-lg transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
                
                {/* Street View iframe */}
                {googleApiKey ? (
                  <iframe
                    key={`streetview-${streetViewPosition.lat}-${streetViewPosition.lng}`}
                    src={`https://www.google.com/maps/embed/v1/streetview?key=${googleApiKey}&${streetViewPosition.panoId ? `pano=${encodeURIComponent(streetViewPosition.panoId)}` : `location=${streetViewPosition.lat},${streetViewPosition.lng}`}&heading=0&pitch=0&fov=90`}
                    width="100%"
                    height="100%"
                    style={{ border: 0, borderRadius: '8px' }}
                    allowFullScreen=""
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    onError={(e) => {
                      console.error("Street View iframe error:", e);
                      // Fallback: open in new window if iframe fails
                      window.open(`https://www.google.com/maps/@${streetViewPosition.lat},${streetViewPosition.lng},18z/data=!3m1!1e3`, '_blank');
                      setStreetViewPosition(null);
                    }}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center h-full text-slate-500">
                    <div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full mb-2"></div>
                    <p>{language === 'en' ? 'Loading Street View...' : 'Cargando Street View...'}</p>
                    {!googleApiKey && (
                      <p className="text-xs text-red-500 mt-2">{language === 'en' ? 'Error: API key unavailable' : 'Error: Clave API no disponible'}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Top Map Controls Bar - MOBILE FIRST APPROACH */}
          <MapControlsBar
            showPois={showPois}
            setShowPois={setShowPois}
            showRainRadar={showRainRadar}
            setShowRainRadar={setShowRainRadar}
            mapType={mapType}
            setMapType={setMapType}
            showKmMarkers={showKmMarkers}
            setShowKmMarkers={setShowKmMarkers}
            showElevationProfile={showElevationProfile}
            setShowElevationProfile={setShowElevationProfile}
            showRunners={showRunners}
            setShowRunners={setShowRunners}
            showWindArrowsOnMap={showWindArrowsOnMap}
            setShowWindArrowsOnMap={setShowWindArrowsOnMap}
            showRouteArrows={showRouteArrows}
            setShowRouteArrows={setShowRouteArrows}
            showTurnByTurn={showTurnByTurn}
            setShowTurnByTurn={setShowTurnByTurn}
            onAddPoi={isRaceGuest ? undefined : captureQuickPoi}
            addPoiDisabled={!currentPosition || isOffTrack || poiTypes.length === 0}
            addPoiTitle={!currentPosition ? (language === 'en' ? 'Waiting for a GPS position' : 'Esperando una posición GPS') : isOffTrack ? (language === 'en' ? 'You must be on the route to add the POI' : 'Debes estar sobre la ruta para añadir el POI') : (language === 'en' ? 'Save this km point and add a POI' : 'Memorizar este PK y añadir un POI')}
            addPoiLabel={t.addPoi}
            open={controlsOpen}
            onToggle={() => setControlsOpen((v) => !v)}
            endAction={isFullscreen ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleFullscreenToggle}
                className="h-9 shrink-0 px-3 rounded-xl bg-white/90 text-slate-700 hover:text-slate-900 hover:bg-white flex items-center gap-1.5 text-xs font-semibold border border-[#E3E7ED]"
              >
                <Minimize className="w-3.5 h-3.5" />
                <span>{language === 'en' ? 'Exit' : 'Salir'}</span>
              </Button>
            ) : null}
          />
          
          {/* Left Controls - RESPONSIVE */}
          <div className="navigation-map-left-controls absolute top-20 sm:top-24 left-2 sm:left-4 z-[1002] flex flex-col gap-1 sm:gap-2">
            <ClimbExplorer key={activeTrack.id} track={activeTrack} googleApiKey={googleApiKey} />
            <Button
              variant="ghost"
              size="icon"
              onClick={enableFollowMode}
              className={`h-7 w-7 sm:h-10 sm:w-10 rounded-[14px] shadow-md border ${followMode ? 'bg-[#0F3D7A] text-white border-[#0F3D7A] hover:bg-[#0B2F5E] hover:text-white' : 'bg-white/95 text-[#0F3D7A] border-[#E3E7ED] hover:bg-white'}`}
              title={language === 'en' ? 'Center on my location' : 'Centrar en mi ubicación'}
            >
              <LocateFixed className="w-3 h-3 sm:w-5 sm:h-5" />
            </Button>
            
            {/* Zoom + / − en una sola pieza */}
            <div className="flex flex-col overflow-hidden rounded-[14px] bg-white/95 backdrop-blur-sm shadow-md border border-[#E3E7ED]">
              <Button
                variant="ghost"
                size="icon"
                onClick={handleZoomIn}
                className="h-7 w-7 sm:h-10 sm:w-10 rounded-none text-slate-700 hover:text-slate-900 hover:bg-slate-50"
                title="Acercar zoom"
                disabled={!mapInstance}
              >
                <Plus className="w-3 h-3 sm:w-5 sm:h-5" />
              </Button>
              <span className="h-px bg-[#EEF1F5]" aria-hidden="true" />
              <Button
                variant="ghost"
                size="icon"
                onClick={handleZoomOut}
                className="h-7 w-7 sm:h-10 sm:w-10 rounded-none text-slate-700 hover:text-slate-900 hover:bg-slate-50"
                title="Alejar zoom"
                disabled={!mapInstance}
              >
                <Minus className="w-3 h-3 sm:w-5 sm:h-5" />
              </Button>
            </div>

            {/* 2D / 3D (solo en el mapa de calles) */}
            {(mapType === 'vector' || !isNetworkOnline) && (
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleMapViewMode}
                className={`h-7 w-7 sm:h-10 sm:w-10 rounded-[14px] backdrop-blur-sm shadow-md border text-[10px] sm:text-xs font-bold ${mapViewMode === '3d' ? 'bg-[#0F3D7A] text-white border-[#0F3D7A] hover:bg-[#0B2F5E] hover:text-white' : 'bg-white/95 text-slate-800 border-[#E3E7ED] hover:bg-white'}`}
                title={mapViewMode === '3d' ? (language === 'en' ? 'Switch to 2D' : 'Cambiar a 2D') : (language === 'en' ? 'Switch to 3D' : 'Cambiar a 3D')}
              >
                {mapViewMode === '3d' ? '2D' : '3D'}
              </Button>
            )}

            {/* Manual Rotation Controls - SMALLER */}
            <div className="flex flex-col gap-0.5 bg-white/95 backdrop-blur-sm rounded-[14px] p-0.5 shadow-md border border-[#E3E7ED]">
              <Button
                variant="ghost"
                size="icon"
                onClick={rotateMapLeft}
                className="h-5 w-5 sm:h-8 sm:w-8 rounded-[10px] text-slate-700 hover:text-slate-900 hover:bg-slate-50"
                title="Rotar mapa izquierda"
              >
                <RotateCcw className="w-2.5 h-2.5 sm:w-4 sm:h-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={rotateMapRight}
                className="h-5 w-5 sm:h-8 sm:w-8 rounded-[10px] text-slate-700 hover:text-slate-900 hover:bg-slate-50"
                title="Rotar mapa derecha"
              >
                <RotateCw className="w-2.5 h-2.5 sm:w-4 sm:h-4" />
              </Button>
            </div>

            {/* Brújula única: si el mapa está girado a mano, lo pone recto (norte
                arriba); si no, cambia entre norte arriba y sentido de marcha. */}
            <Button
              variant="ghost"
              size="icon"
              onClick={(manualRotation !== 0 || mapOrientation === 'manual') ? resetMapRotation : toggleMapOrientation}
              className={`h-7 w-7 sm:h-10 sm:w-10 rounded-[14px] backdrop-blur-sm shadow-md border ${mapOrientation === 'heading-up' ? 'bg-[#E3ECF8] text-[#0F3D7A] border-[#C9D8EF]' : 'bg-white/95 text-slate-700 border-[#E3E7ED] hover:bg-white'}`}
              title={(manualRotation !== 0 || mapOrientation === 'manual') ? "Quitar giro (Norte arriba)" : mapOrientation === 'heading-up' ? "Cambiar a Norte Arriba" : "Cambiar a Sentido de Marcha"}
            >
              <Compass className="w-3 h-3 sm:w-5 sm:h-5" />
            </Button>
          </div>
          
          {(mapType === 'vector' || !isNetworkOnline) ? (
            // Sin conexión siempre el mapa de calles: es el único que se guarda en el móvil.
            // Mapa vectorial: gira él mismo (sin rotar el contenedor), así los
            // textos se mantienen horizontales y tu posición va en el centro.
            <div className="absolute inset-0">
              <VectorMapView
                key={`vector-${activeTrack.id}`}
                gpxTrack={activeTrack}
                selectionRange={selectedSegmentRange}
                currentPosition={mapPosition}
                speedKmh={currentSpeed}
                pois={showPois ? pois.filter((p) => !p.gpx_track_id || p.gpx_track_id === activeTrack?.id) : []}
                poiTypes={poiTypes}
                selectedPoint={selectedPoint}
                showKmMarkers={showKmMarkers}
                showRouteArrows={showRouteArrows}
                windData={windData}
                showWindArrows={showWindArrowsOnMap}
                showRainRadar={showRainRadar}
                runners={showRunners ? runners : []}
                groupLabels={showRunners ? groupMapLabels : []}
                mapOrientation={mapOrientation}
                manualRotation={manualRotation}
                onManualRotate={(deg) => { setManualRotation(deg); setMapOrientation('manual'); }}
                followUser={followMode || Boolean(trackedRunner)}
                onMapInteraction={handleUserMapInteraction}
                onMapReady={handleMapReady}
                onMapVisible={() => setVisibleTrackId(activeTrack.id)}
                onStreetViewOpen={setStreetViewPosition}
                profileVisible={showElevationProfile}
                viewMode={mapViewMode}
              />
            </div>
          ) : (
          <>
          {/* This is a wrapper that will be rotated. It's oversized to prevent white corners. */}
          <div 
            className="absolute"
            style={{ 
              width: '200%', 
              height: '200%',
              top: '-50%', 
              left: '-50%', 
            }}
          >
            <MapView
              gpxTrack={activeTrack}
              selectionRange={selectedSegmentRange}
              currentPosition={mapPosition}
              pois={showPois ? pois.filter((p) => !p.gpx_track_id || p.gpx_track_id === activeTrack?.id) : []}
              poiTypes={poiTypes}
              selectedPoint={selectedPoint}
              showKmMarkers={showKmMarkers}
              showRouteArrows={showRouteArrows}
              runners={showRunners ? runners : []}
              mapOrientation={mapOrientation}
              followUser={followMode || Boolean(trackedRunner)}
              onMapInteraction={handleUserMapInteraction}
              mapType={mapType}
              onMapReady={handleMapReady}
              key={activeTrack.id}
              onMapVisible={() => setVisibleTrackId(activeTrack.id)}
              rotation={getFinalRotation()}
              windData={windData}
              showWindArrows={showWindArrowsOnMap}
              showRainRadar={showRainRadar} // NEW PROP
              onStreetViewOpen={setStreetViewPosition}
              onMapViewChange={() => {}}
            />
          </div>
          </>
          )}

          {/* Aviso de la organización (modo carrera) */}
          {raceMessages.current && (
            <div className="pointer-events-none absolute left-2 right-2 top-14 z-[1004] mx-auto max-w-2xl sm:top-16">
              <RaceMessageBanner message={raceMessages.current} en={language === 'en'} audioUrl={raceMessages.audioUrl} currentKm={currentKm}
                onAck={raceMessages.acknowledge} onDismiss={raceMessages.dismiss} />
            </div>
          )}

          {/* Turn-by-turn Navigation Banner */}
          {showTurnByTurn && (
            // Se puede mover con el asa y cambiar de tamaño con la esquina para no tapar el mapa.
            <DraggablePanel
              storageKey="track4race:nav-panel-layout"
              language={language}
              className="absolute top-14 sm:top-16 left-1/2 transform -translate-x-1/2 z-[1003] w-[calc(100%_-_16px)] sm:w-[90vw] max-w-lg pointer-events-none"
            >
              <TurnByTurnNavigator gpxTrack={activeTrack} currentPosition={currentPosition} currentSpeed={currentSpeed} isOffTrack={isOffTrack} remoteRoute={valhallaRoute} language={language} />
            </DraggablePanel>
          )}

          {/* Fichas flotantes de corredores (se cierran con la X y vuelven a la lista). */}
          {openRunnerCards.map((id, index) => {
            const runner = runnersOnTrack.find((r) => r.id === id) || runners.find((r) => r.id === id);
            if (runner?.member_type === 'staff') return null;
            return runner ? <RunnerFloatingCard key={`card-${id}`} runner={runner} index={index} language={language} onClose={() => closeRunnerCard(id)} /> : null;
          })}
          {/* Ventanas de mensajes con el staff */}
          {/* Chat de carrera: pestaña pegada a la barra derecha que se desliza */}
          {staffRaceKeyValue && (staffMembers.length > 0 || raceChatSummary.last) && (
            <RaceChatDrawer
              open={raceChatOpen}
              onToggle={() => setRaceChatOpen((open) => !open)}
              unread={raceChatSummary.unread || 0}
              raceKey={staffRaceKeyValue}
              teamIds={staffTeamIds}
              staffCount={staffMembers.length}
              title={activeTrack?.name}
              language={language}
            />
          )}

          {/* Elevation Profile - RESPONSIVE HEIGHT */}
          {showElevationProfile && (
            <div className="navigation-elevation-profile absolute left-0 w-full h-28 sm:h-40 pointer-events-none z-[1001]">
              <div className="h-full w-full pointer-events-auto">
                <ElevationProfile gpxTrack={activeTrack} currentPosition={currentPosition}
                  pois={showPois ? pois.filter(p => !p.gpx_track_id || p.gpx_track_id === activeTrack?.id) : []}
                  poiTypes={poiTypes} runners={showRunners ? runnersOnTrack : []}
                  onPoiClick={handlePoiClickFromProfile}
                  elevationSegments={elevationSegmentView === 'full' ? null : elevationSegments}
                  selectedRange={selectedSegmentRange} onSegmentSelect={handleSegmentSelection}
                  infoRequest={climbInfoRequest} />
              </div>
            </div>
          )}
        </div>

        {/* Sidebar - RESPONSIVE SIZING */}
        <div className="navigation-sidebar ocean-panel w-[25%] min-w-[180px] sm:w-[22%] sm:min-w-[200px] md:w-[28%] md:min-w-[280px] lg:w-[25%] lg:min-w-[250px] border-l flex flex-col min-h-0 overflow-hidden z-[2000]">
          
          {/* Off-track Warning Banner */}
          {isOffTrack && currentPosition && currentPosition.distanceFromTrack !== null && (
            <div className="bg-yellow-100 text-yellow-800 p-2 border-b border-yellow-200">
              <p className="font-bold text-xs">¡Fuera de Ruta!</p>
              <p className="text-xs">
                Distancia: {currentPosition.distanceFromTrack > 1000 
                  ? `${(currentPosition.distanceFromTrack / 1000).toFixed(1)} km` 
                  : `${currentPosition.distanceFromTrack.toFixed(0)} m`}
            </p>
            </div>
          )}

          {/* Datos: recorridos, faltan, viento y lluvia en un solo bloque */}
          <WeatherPanel
            currentKm={currentKm}
            remainingKm={remainingKm}
            totalKm={totalDistanceKm}
            isFetchingWeather={isFetchingWeather}
            windData={windData}
            weatherError={weatherError}
            rainForecast={rainForecast}
          />
          {raceIdForMessages && !raceMessages.denied && (
            <RaceMessageList messages={raceMessages.messages} en={language === 'en'} audioUrl={raceMessages.audioUrl}
              collapsed={raceMessagesCollapsed} onToggle={toggleRaceMessages} connected={raceMessages.connected} />
          )}
          {/* NEW: Elevation Segment Viewer - VISUAL PROFILE */}
          {(elevationSegmentView !== 'full' || selectedSegmentRange) && (
            <ElevationSegmentViewer
              elevationSegmentView={elevationSegmentView}
              selectedSegmentRange={selectedSegmentRange}
              selectedRangeSegments={selectedRangeSegments}
              elevationSegments={elevationSegments}
              activeTrack={activeTrack}
              onSegmentClick={(pos) => { setStreetViewPosition(pos); setFollowMode(false); }}
            />
          )}

          {/* Combined Scrollable Area - RESPONSIVE */}
          <div ref={listsRef} className="navigation-lists flex-1 min-h-0 overflow-hidden flex flex-col">

            {/* Runners on Track Section - RESPONSIVE TEXT */}
            {/* Corredores: alto ajustable con la barra divisoria y scroll propio. */}
            {/* Staff: apartado propio, encima de los corredores. Al tocar a alguien se abre su ventana de mensajes. */}
            {staffMembers.length > 0 && (
              <div className="flex flex-none flex-col min-h-0 border-b border-slate-300" style={{ maxHeight: staffCollapsed ? undefined : '35%' }}>
                <div className="flex items-center gap-1.5 bg-[#FFF1F0] p-1 sm:p-2">
                  <button
                    type="button"
                    onClick={toggleStaffCollapsed}
                    aria-expanded={!staffCollapsed}
                    className="flex min-h-[32px] min-w-0 flex-1 items-center gap-2 text-left text-xs font-semibold uppercase tracking-wider text-[#B42318]"
                  >
                    <ChevronRight className={`w-3 h-3 sm:w-4 sm:h-4 shrink-0 transition-transform ${staffCollapsed ? '' : 'rotate-90'}`}/>
                    Staff
                    <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-[#B42318]">{staffMembers.length}</span>
                  </button>
                </div>
                {!staffCollapsed && (
                  <div className="divide-y divide-slate-200 min-h-0 overflow-y-auto overscroll-contain bg-[#FFF8F7]" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}>
                    {staffMembers.map((member) => {
                        const age = member.position_age_seconds;
                        const onRoute = Number.isFinite(member.distanceOnTrack);
                        const located = Number.isFinite(Number(member.latitude)) && Number.isFinite(Number(member.longitude));
                        return (
                          <div
                            key={`staff-${member.id}`}
                            onClick={() => { if (located) setSelectedPoint({ lat: Number(member.latitude), lng: Number(member.longitude), runner: member }); }}
                            title={language === 'en' ? 'Tap to see where they are' : 'Toca para ver dónde está'}
                            className={`t4r-runner-row px-2.5 py-1.5 ${located ? 'cursor-pointer hover:bg-[#FDECEC]' : ''}`}
                          >
                            {/* Nombre · km de la ruta · km a meta */}
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#B42318]" />
                              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#111827]">{member.user_name || member.device_name}</span>
                              {onRoute ? (
                                <span className="shrink-0 whitespace-nowrap text-[12px] font-bold tabular-nums text-[#111827]">
                                  km {(member.distanceOnTrack / 1000).toFixed(1)}
                                  <span className="ml-1 text-[11px] font-normal text-[#5B6474]">· {(member.distanceToFinish / 1000).toFixed(1)} {language === 'en' ? 'km to go' : 'km a meta'}</span>
                                </span>
                              ) : (
                                <span className="shrink-0 text-[11px] text-[#5B6474]">{located ? (language === 'en' ? 'Off route' : 'Fuera de ruta') : (language === 'en' ? 'No position' : 'Sin posición')}</span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 pl-[18px] min-w-0 text-[11px] text-[#5B6474]">
                              <span className="min-w-0 flex-1 truncate">{member.staff_role || 'Staff'}</span>
                              <span className={`shrink-0 text-[10px] font-semibold ${age == null ? 'text-slate-400' : age < 30 ? 'text-green-600' : 'text-slate-500'}`}>
                                {age == null ? (language === 'en' ? 'No signal' : 'Sin señal') : age < 30 ? (language === 'en' ? 'Live' : 'En directo') : age < 3600 ? `${Math.round(age / 60)} min` : `${Math.round(age / 3600)} h`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            )}

            <div className={`flex flex-col min-h-0 ${!runnersCollapsed && poisCollapsed ? 'flex-1' : 'flex-none'}`} style={runnersCollapsed || poisCollapsed ? undefined : { height: `${listsSplit * 100}%` }}>
              <div className={`bg-slate-100 p-1 sm:p-2 ${runnersCollapsed ? '' : 'border-b border-slate-800'}`}>
                 <h3 className="text-xs text-slate-500 uppercase font-semibold tracking-wider flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={toggleRunnersCollapsed}
                    aria-expanded={!runnersCollapsed}
                    title={runnersCollapsed ? (language === 'en' ? 'Show runners' : 'Mostrar corredores') : (language === 'en' ? 'Hide runners' : 'Ocultar corredores')}
                    className="flex min-h-[32px] flex-1 items-center gap-2 text-left uppercase tracking-wider"
                  >
                  <ChevronRight className={`w-3 h-3 sm:w-4 sm:h-4 transition-transform ${runnersCollapsed ? '' : 'rotate-90'}`}/>
                  {language === 'en' ? 'Runners on Route' : 'Corredores en Ruta'}
                  {runnersCollapsed && ridersOnTrack.length > 0 && <span className="rounded-full bg-[#E3ECF8] px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-[#0F3D7A]">{ridersOnTrack.length}</span>}
                  </button>
                  <span className="flex flex-col items-end leading-tight">
                    <span className={isNetworkOnline ? 'text-green-600 text-[10px]' : 'text-red-600 text-[10px]'}>{isNetworkOnline ? '● online' : '● offline'}</span>
                    {/* Estado del mapa guardado para usar sin cobertura */}
                    <span className={`text-[9px] normal-case tracking-normal ${offlineMapStatus.state === 'ready' ? 'text-green-700' : offlineMapStatus.state === 'downloading' ? 'text-blue-600' : 'text-amber-600'}`}>
                      {offlineMapStatus.state === 'ready' && (language === 'en' ? 'Offline map ✓' : 'Mapa offline ✓')}
                      {offlineMapStatus.state === 'downloading' && `${language === 'en' ? 'Offline map' : 'Mapa offline'} ${offlineMapStatus.total ? Math.floor((offlineMapStatus.done / offlineMapStatus.total) * 100) : 0}%`}
                      {offlineMapStatus.state === 'partial' && (language === 'en' ? 'Offline map incomplete' : 'Mapa offline incompleto')}
                      {offlineMapStatus.state === 'missing' && (language === 'en' ? 'No offline map' : 'Sin mapa offline')}
                    </span>
                  </span>
                </h3>
              </div>
              {runnersCollapsed ? null : ridersOnTrack.length === 0 ? (
                <div className="text-center text-slate-500 py-2 sm:py-4 text-xs">
                  {language === 'en' ? 'Waiting for runners...' : 'Esperando corredores...'}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 flex-1 min-h-0 overflow-y-auto overscroll-contain" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}>
                  <NavigationPages items={ridersOnTrack} renderItem={(runner) => (
                    <React.Fragment key={`runner-${runner.id}`}>
                    <RaceGroupHeader info={riderGaps.groupOf?.get(runner.id)} groups={riderGaps.groups} language={language} />
                    <div title={language === 'en' ? 'Tap to show details on the map' : 'Toca para ver su ficha sobre el mapa'} onClick={() => { setSelectedPoint({ lat: runner.latitude, lng: runner.longitude, runner }); openRunnerCard(runner.id); }} className={`t4r-runner-row cursor-pointer px-2.5 py-1.5 hover:bg-slate-50 ${trackedRunnerId === runner.id ? 'bg-[#E3ECF8]' : ''}`}>
                      {/* Línea 1: corredor · estado · km a meta */}
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: runner.color || '#3b82f6' }} title={runner.team_name} />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#111827]" title={runner.device_name}>{runner.device_name}</span>
                        <span className={`shrink-0 text-[10px] font-semibold ${runner.position_age_seconds == null ? 'text-slate-400' : runner.position_age_seconds < 20 ? 'text-green-600' : runner.position_age_seconds < 60 ? 'text-amber-600' : 'text-slate-500'}`}>
                          {runner.position_age_seconds == null ? (language === 'en' ? 'No signal' : 'Sin señal')
                            : runner.position_age_seconds < 20 ? (language === 'en' ? 'Live' : 'En directo')
                            : runner.position_age_seconds < 3600 ? `${Math.round(runner.position_age_seconds / 60)} min`
                            : runner.position_age_seconds < 172800 ? `${Math.round(runner.position_age_seconds / 3600)} h`
                            : `${Math.round(runner.position_age_seconds / 86400)} d`}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-[13px] font-bold tabular-nums text-[#111827]">{(runner.distanceToFinish / 1000).toFixed(1)}<span className="ml-0.5 text-[11px] font-normal text-[#5B6474]">km</span></span>
                      </div>
                      {/* Tiempos: cabeza de carrera, primera del equipo y anterior */}
                      <RaceGapLine gap={riderGaps.get(runner.id)} moving={Number(runner.speed) >= 3} computedAt={riderGaps.computedAt} teamName={runner.team_name} language={language} />
                      {/* Línea 2: potencia · pulso · cadencia · seguir */}
                      <div className="mt-0.5 flex items-center gap-2 pl-[18px] min-w-0">
                        <span className="min-w-0 flex-1 truncate text-[11px] tabular-nums text-[#5B6474]">
                          {runner.power_watts != null || runner.heart_rate_bpm != null || runner.cadence_rpm != null ? (
                            [runner.power_watts != null && `${Math.round(runner.power_watts)} W`, runner.heart_rate_bpm != null && `${Math.round(runner.heart_rate_bpm)} ppm`, runner.cadence_rpm != null && `${Math.round(runner.cadence_rpm)} rpm`].filter(Boolean).join(' · ')
                          ) : (language === 'en' ? 'No sensor data' : 'Sin datos de sensores')}
                        </span>
                        <button type="button" className={`t4r-follow shrink-0 rounded-full px-2.5 text-[11px] font-semibold ${trackedRunnerId === runner.id ? 'bg-[#0F3D7A] text-white' : 'border border-[#E3E7ED] bg-white text-[#0F3D7A]'}`} style={{ height: 22, lineHeight: '20px' }} onClick={(event) => { event.stopPropagation(); setTrackedRunnerId(trackedRunnerId === runner.id ? null : runner.id); }}>
                          {trackedRunnerId === runner.id ? (language === 'en' ? 'Stop' : 'Parar') : (language === 'en' ? 'Follow' : 'Seguir')}
                        </button>
                      </div>
                      <span className="sr-only">{language === 'en' ? 'Last position' : 'Última posición'} {runner.last_update ? new Date(runner.last_update).toLocaleTimeString(language === 'en' ? 'en-GB' : 'es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : (language === 'en' ? 'Unknown' : 'Desconocida')}</span>
                    </div>
                    </React.Fragment>
                  )} />
                </div>
              )}
            </div>

            {/* Barra divisoria: arrastra para repartir el alto; doble toque, mitad y mitad. */}
            {!runnersCollapsed && !poisCollapsed && <div
              role="separator"
              aria-orientation="horizontal"
              aria-label={language === 'en' ? 'Drag to resize lists' : 'Arrastra para cambiar el tamaño de las listas'}
              className="flex-none h-4 flex items-center justify-center bg-slate-200 border-y border-slate-800 cursor-row-resize select-none"
              style={{ touchAction: 'none' }}
              onPointerDown={onSplitPointerDown}
              onPointerMove={onSplitPointerMove}
              onPointerUp={onSplitPointerUp}
              onPointerCancel={onSplitPointerUp}
            >
              <span className="h-1 w-10 rounded-full bg-slate-500" />
            </div>}

            {/* POIs Section - RESPONSIVE */}
            <div className={`flex flex-col min-h-0 ${poisCollapsed ? 'flex-none' : 'flex-1'}`}>
              <div className={`bg-slate-100 p-1 sm:p-2 ${poisCollapsed ? '' : 'border-b border-slate-800'}`}>
                 <h3 className="text-xs text-slate-500 uppercase font-semibold tracking-wider flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePoisCollapsed}
                    aria-expanded={!poisCollapsed}
                    title={poisCollapsed ? (language === 'en' ? 'Show POIs' : 'Mostrar POIs') : (language === 'en' ? 'Hide POIs' : 'Ocultar POIs')}
                    className="flex min-h-[32px] flex-1 items-center gap-2 text-left uppercase tracking-wider"
                  >
                    <ChevronRight className={`w-3 h-3 sm:w-4 sm:h-4 transition-transform ${poisCollapsed ? '' : 'rotate-90'}`}/>
                    {language === 'en' ? 'Upcoming POIs' : 'Próximos POIs'}
                    {poisCollapsed && nearbyPois.length > 0 && <span className="rounded-full bg-[#E3ECF8] px-1.5 py-0.5 text-[10px] normal-case tracking-normal text-[#0F3D7A]">{nearbyPois.length}</span>}
                  </button>
                </h3>
              </div>
              {poisCollapsed ? null : nearbyPois.length === 0 ? (
                <div className="text-center text-slate-500 py-2 sm:py-4 text-xs">
                  {currentPosition ? (language === 'en' ? 'No more POIs ahead.' : 'No hay más POIs adelante.') : (language === 'en' ? 'Waiting for GPS...' : 'Esperando GPS...')}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 flex-1 min-h-0 overflow-y-auto overscroll-contain" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}>
                  <NavigationPages items={nearbyPois} renderItem={(poi) => {
                    const poiType = getPoiType(poi.poi_type_id);
                    const distanceData = formatDistanceToPoiData(poi.remainingDistanceKm);
                    const poiDistance = Number(poi.remainingDistanceKm);
                    const poiStatusClass = poiDistance < 0 ? 'bg-slate-200 text-slate-500' : poiDistance < 2 ? 'bg-red-100 text-red-700' : poiDistance <= 5 ? 'bg-orange-100 text-orange-700' : 'bg-white text-slate-700';
                    
                    return (
                      <div key={`poi-${poi.id}-${positionUpdateCount}`}
                        onClick={isMountainPoi(poi, poiType) ? () => handlePoiListClick(poi, poiType) : undefined}
                        role={isMountainPoi(poi, poiType) ? 'button' : undefined}
                        className={`${isMountainPoi(poi, poiType) ? 'cursor-pointer active:brightness-95 ' : ''}flex items-center justify-between py-1 sm:py-2 px-1 sm:px-2 md:p-3 lg:p-3 gap-1 sm:gap-4 lg:gap-4 ${poiStatusClass}`}>
                        <div className="flex items-center gap-1 sm:gap-3 lg:gap-3 flex-shrink-0">
                          <div className="w-6 h-6 sm:w-8 sm:h-8 md:w-12 md:h-12 lg:w-10 lg:h-10 flex-shrink-0">
                            <PoiIcon type={poiType} className="w-full h-full" />
                          </div>
                          <div className="text-xs sm:text-sm md:text-lg lg:text-base text-slate-500 font-medium">
                            Km {(poi.distance_from_start / 1000).toFixed(1)}
                          </div>
                        </div>
                        <div className="text-right flex-1 min-w-0">
                          {poi.remainingDistanceMeters < 20 && !isOffTrack ? (
                            <div className="text-sm sm:text-xl md:text-4xl lg:text-4xl font-bold text-green-600 leading-none">
                              Aquí
                            </div>
                          ) : (
                            <div className="flex items-baseline justify-end gap-0 sm:gap-1 lg:gap-1">
                              {distanceData.prefix && (
                                <span className="text-xs sm:text-sm md:text-xl lg:text-base text-green-600 font-medium hidden sm:inline">
                                  {distanceData.prefix}
                                </span>
                              )}
                              <span className="sm:text-xl md:text-4xl lg:text-4xl text-base font-bold text-slate-800 leading-none">
                                {distanceData.value}
                              </span>
                              <span className="text-xs sm:text-base md:text-xl lg:text-base text-green-600 font-medium">
                                {distanceData.unit}
                              </span>
                            </div>
                          )}
                          {/* POI Name */}
                          <div className="text-xs text-slate-400 mt-1 truncate">
                            {poi.name || poiType?.name || 'Punto de Interés'}
                          </div>
                        </div>
                      </div>
                    );
                  }} />
                </div>
              )}
            </div>
          </div>

          {/* NEW: Elevation Segment View Selector at the bottom */}
          <div className="navigation-elevation-selector shrink-0 border-t border-slate-800 bg-white p-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="navigation-elevation-trigger w-full flex items-center justify-between text-xs"
                >
                  <span className="flex items-center gap-2">
                    <BarChart3 className="w-3 h-3" />
                    Vista: {elevationSegmentView === 'full' ? 'Completa' : 
                            (elevationSegmentView === 'selection' && selectedSegmentRange ? `Selección (${selectedSegmentRange.startKm.toFixed(1)} - ${selectedSegmentRange.endKm.toFixed(1)}km)` : 
                            `Próximos ${ELEVATION_VIEW_LABELS[elevationSegmentView] || elevationSegmentView}`)
                            }
                  </span>
                  <ChevronDown className="w-3 h-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="navigation-elevation-menu bg-white border-slate-200 text-slate-800 z-[10001]" side="top" align="start" sideOffset={4} collisionPadding={8}>
                <DropdownMenuLabel>{language === 'en' ? 'Elevation Profile' : 'Perfil de Elevación'}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('full')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === 'full' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== 'full' ? 'ml-5' : ''}>{language === 'en' ? 'Full' : 'Completo'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('selection')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                  disabled={!selectedSegmentRange} // Disable if no segment selected
                >
                  {elevationSegmentView === 'selection' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== 'selection' ? 'ml-5' : ''}>
                    Selección
                    {selectedSegmentRange && ` (${selectedSegmentRange.startKm.toFixed(1)} - ${selectedSegmentRange.endKm.toFixed(1)}km)`}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('500m')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === '500m' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== '500m' ? 'ml-5' : ''}>{language === 'en' ? 'Next 500 m' : 'Próximos 500 m'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('1km')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === '1km' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== '1km' ? 'ml-5' : ''}>{language === 'en' ? 'Next 1 km' : 'Próximo 1 km'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('2km')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === '2km' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== '2km' ? 'ml-5' : ''}>{language === 'en' ? 'Next 2 km' : 'Próximos 2 km'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('5km')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === '5km' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== '5km' ? 'ml-5' : ''}>{language === 'en' ? 'Next 5 km' : 'Próximos 5 km'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('10km')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === '10km' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== '10km' ? 'ml-5' : ''}>{language === 'en' ? 'Next 10 km' : 'Próximos 10 km'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('25km')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === '25km' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== '25km' ? 'ml-5' : ''}>{language === 'en' ? 'Next 25 km' : 'Próximos 25 km'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setElevationSegmentView('50km')}
                  className="cursor-pointer focus:bg-slate-100 text-xs"
                >
                  {elevationSegmentView === '50km' && <Check className="w-3 h-3 mr-2" />}
                  <span className={elevationSegmentView !== '50km' ? 'ml-5' : ''}>{language === 'en' ? 'Next 50 km' : 'Próximos 50 km'}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </div>
  );
}
