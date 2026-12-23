import { maneuverSignage, shieldStyle } from "./roadSigns.mjs";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Navigation as NavIcon, ArrowUp, ArrowUpRight, ArrowUpLeft, CornerUpRight, CornerUpLeft, Flag, RefreshCcw } from "lucide-react";
import { initialWrongWayState, updateWrongWay } from "./wrongWay.mjs";
import { buildValhallaManeuvers, mergeUncoveredManeuvers } from './valhallaManeuvers.mjs';
import { roundaboutIconGeometry } from './roundaboutIcon.mjs';
import { compensateNavigationDistance, formatNavigationDistance, maneuverPhase, roundaboutExitFromSweep, turnAction } from './navigationInstructions.mjs';

const calculateBearing = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => deg * Math.PI / 180;
  const toDeg = (rad) => rad * 180 / Math.PI;
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const λ1 = toRad(lon1);
  const λ2 = toRad(lon2);
  const y = Math.sin(λ2 - λ1) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1);
  let brng = toDeg(Math.atan2(y, x));
  return (brng + 360) % 360;
};

const normalizeAngleDiff = (diff) => {
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return diff;
};

const distanceBetween = (lat1, lon1, lat2, lon2) => {
  const toRad = (value) => value * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const getTurnType = (angleDiff) => {
  const abs = Math.abs(angleDiff);
  const direction = angleDiff > 0 ? "right" : "left";
  if (abs < 25) return { type: "straight", direction: null, angle: abs };
  if (abs < 45) return { type: "slight", direction, angle: abs };
  if (abs < 110) return { type: "normal", direction, angle: abs };
  return { type: "sharp", direction, angle: abs };
};

const getTurnIcon = (turnType) => {
  if (turnType.type === "roundabout") return null;
  if (turnType.type === "straight") return ArrowUp;
  if (turnType.type === "slight") return turnType.direction === "right" ? ArrowUpRight : ArrowUpLeft;
  if (turnType.type === "normal") return turnType.direction === "right" ? CornerUpRight : CornerUpLeft;
  if (turnType.type === "sharp") return turnType.direction === "right" ? CornerUpRight : CornerUpLeft;
  return ArrowUp;
};

// Icono de rotonda estilo navegador: entras por abajo, el recorrido por dentro
// de la rotonda va en blanco, las salidas que dejas atrás en tono suave y tu
// salida con flecha, en su ángulo real cuando Valhalla lo da.
function RoundaboutIcon({ exit, relativeTurn = null, passedTurns = null, clockwise = false, compact = false, className = "w-12 h-12" }) {
  // En contrasentido se calcula como su reflejo y se voltea el dibujo.
  const mirror = (t) => (clockwise && Number.isFinite(t) ? -t : t);
  const { exitAngle, passedAngles } = roundaboutIconGeometry(exit, mirror(relativeTurn), Array.isArray(passedTurns) ? passedTurns.map(mirror) : null);
  const cx = 32, cy = 30, r = 12;
  const pt = (angle, radius) => [cx + radius * Math.cos(angle * Math.PI / 180), cy + radius * Math.sin(angle * Math.PI / 180)];
  const [sx, sy] = pt(90, r);
  const [ex, ey] = pt(exitAngle, r);
  const largeArc = 90 - exitAngle > 180 ? 1 : 0;
  const [tx, ty] = pt(exitAngle, r + 11);
  const [hx, hy] = pt(exitAngle, r + 17);
  const rad = exitAngle * Math.PI / 180;
  const px = -Math.sin(rad) * 6, py = Math.cos(rad) * 6;
  const stroke = compact ? 5 : 5.5;
  return (
    <div className={`relative ${className}`} aria-label={`Rotonda, ${exit}.ª salida`}>
      <svg viewBox="0 0 64 64" className="w-full h-full" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={clockwise ? { transform: 'scaleX(-1)' } : undefined}>
        <circle cx={cx} cy={cy} r={r} stroke="currentColor" strokeOpacity="0.35" strokeWidth={stroke} />
        {passedAngles.map((angle) => {
          const [x1, y1] = pt(angle, r);
          const [x2, y2] = pt(angle, r + 9);
          return <line key={angle} x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeOpacity="0.35" strokeWidth={stroke} />;
        })}
        <line x1={cx} y1="62" x2={sx} y2={sy} stroke="currentColor" strokeWidth={stroke + 0.5} />
        <path d={`M${sx} ${sy} A${r} ${r} 0 ${largeArc} 0 ${ex} ${ey}`} stroke="currentColor" strokeWidth={stroke + 0.5} />
        <line x1={ex} y1={ey} x2={tx} y2={ty} stroke="currentColor" strokeWidth={stroke + 0.5} />
        <polygon points={`${hx},${hy} ${tx + px},${ty + py} ${tx - px},${ty - py}`} fill="currentColor" />
      </svg>
    </div>
  );
}

const getTurnInstruction = (turnType, distanceMeters, language = 'es') => {
  const distText = distanceMeters < 1000 ? `${Math.round(distanceMeters)} m` : `${(distanceMeters / 1000).toFixed(1)} km`;

  if (turnType.type === "straight") {
    return language === 'en' ? (distanceMeters < 30 ? 'Continue straight' : `Continue straight for ${distText}`) : (distanceMeters < 30 ? "Continúa recto" : `Continúa recto ${distText}`);
  }

  const dirText = turnType.direction === "right" ? "derecha" : "izquierda";
  const action = turnType.type === "slight" ? "Gira ligeramente" : turnType.type === "sharp" ? "Gira bruscamente" : "Gira";

  if (distanceMeters < 30) {
    return `${action} a la ${dirText}`;
  }
  return language === 'en' ? `In ${distText}, ${action.toLowerCase()} ${turnType.direction === 'right' ? 'right' : 'left'}` : `En ${distText}, ${action.toLowerCase()} a la ${dirText}`;
};

// Giros y rotondas a partir del dibujo del GPX (sin mapa).
function buildGpxManeuvers(gpxTrack, language = 'es') {
  if (!gpxTrack?.waypoints || gpxTrack.waypoints.length < 3) return [];
  const waypoints = gpxTrack.waypoints;

  // Sample waypoints at regular intervals to reduce GPS noise
  const sampled = [];
  const SAMPLE_DIST = 50; // meters
  let lastSampleDist = -Infinity;
  for (const wp of waypoints) {
    const distM = (wp.distance || 0) * 1000;
    if (distM - lastSampleDist >= SAMPLE_DIST || sampled.length === 0) {
      sampled.push(wp);
      lastSampleDist = distM;
    }
  }
  if (sampled.length < 3) return [];

  // Calculate bearings between consecutive sampled points
  const bearings = [];
  for (let i = 0; i < sampled.length - 1; i++) {
    bearings.push(calculateBearing(sampled[i].lat, sampled[i].lng, sampled[i + 1].lat, sampled[i + 1].lng));
  }

  // Ignore GPS noise and gentle bends; announce only a meaningful change.
  const MIN_TURN = 32; // degrees
  const MIN_DIST_BETWEEN = 150; // meters
  const result = [];
  let lastManeuverDist = -Infinity;

  for (let i = 1; i < bearings.length; i++) {
    const diff = normalizeAngleDiff(bearings[i] - bearings[i - 1]);
    if (Math.abs(diff) >= MIN_TURN) {
      const wp = sampled[i];
      const distM = (wp.distance || 0) * 1000;
      if (distM - lastManeuverDist < MIN_DIST_BETWEEN) continue;

      const turnType = getTurnType(diff);
      result.push({
        lat: wp.lat,
        lng: wp.lng,
        distance: distM,
        turnType,
        instruction: getTurnInstruction(turnType, distM, language),
        bearingBefore: bearings[i - 1],
        bearingAfter: bearings[i],
      });
      lastManeuverDist = distM;
    }
  }

  // Detect compact, sustained circular curves in either direction. Recorded
  // GPX tracks can be traversed in reverse, so the sign cannot be assumed.
  // Exit number is derived from approach/departure headings.
  const fineSampled = [];
  let lastFineDistance = -Infinity;
  for (const waypoint of waypoints) {
    const distance = (waypoint.distance || 0) * 1000;
    if (distance - lastFineDistance >= 5 || fineSampled.length === 0) {
      fineSampled.push(waypoint);
      lastFineDistance = distance;
    }
  }
  const fineBearings = [];
  for (let index = 0; index < fineSampled.length - 1; index++) {
    fineBearings.push(calculateBearing(fineSampled[index].lat, fineSampled[index].lng, fineSampled[index + 1].lat, fineSampled[index + 1].lng));
  }

  const roundabouts = [];
  for (let start = 1; start < fineBearings.length - 3; start++) {
    const startDistance = (fineSampled[start]?.distance || 0) * 1000;
    let cumulativeLeft = 0;
    let cumulativeRight = 0;
    let leftSegments = 0;
    let rightSegments = 0;
    const leftIndices = [];
    const rightIndices = [];
    let firstCurveDistance = null;
    let lastCurveDistance = null;
    let end = start;
    for (let cursor = start; cursor < Math.min(fineBearings.length, start + 20); cursor++) {
      const cursorDistance = (fineSampled[cursor]?.distance || 0) * 1000;
      if (cursorDistance - startDistance > 350) break;
      const curve = normalizeAngleDiff(fineBearings[cursor] - fineBearings[cursor - 1]);
      const isCurve = Math.abs(curve) > 6;
      if (!isCurve && firstCurveDistance === null && cursorDistance - startDistance > 60) break;
      if (isCurve && lastCurveDistance !== null && cursorDistance - lastCurveDistance > 60) break;
      if (isCurve) {
        if (firstCurveDistance === null) firstCurveDistance = cursorDistance;
        lastCurveDistance = cursorDistance;
      }
      if (curve < -6) { cumulativeLeft += Math.abs(curve); leftSegments += 1; leftIndices.push(cursor); }
      else if (curve > 6) { cumulativeRight += curve; rightSegments += 1; rightIndices.push(cursor); }
      end = cursor;
    }
    const dominantCurve = Math.max(cumulativeLeft, cumulativeRight);
    const secondaryCurve = Math.min(cumulativeLeft, cumulativeRight);
    const dominantSegments = cumulativeLeft >= cumulativeRight ? leftSegments : rightSegments;
    // A roundabout must contain a sustained circular sweep. These stricter
    // thresholds prevent ordinary bends or hairpins being announced as one.
    const dominantIndices = cumulativeLeft >= cumulativeRight ? leftIndices : rightIndices;
    const arcStart = fineSampled[dominantIndices[0]];
    const arcEnd = fineSampled[dominantIndices[dominantIndices.length - 1] + 1] || fineSampled[dominantIndices[dominantIndices.length - 1]];
    const arcLength = arcStart && arcEnd ? Math.max(0, ((arcEnd.distance || 0) - (arcStart.distance || 0)) * 1000) : Infinity;
    const radius = dominantCurve > 0 ? arcLength / (dominantCurve * Math.PI / 180) : Infinity;
    // En España (circulación por la derecha) las rotondas se recorren en
    // sentido antihorario: el arco gira a la izquierda. Además el radio de
    // una rotonda urbana/interurbana es pequeño; una curva de carretera no.
    const isCounterClockwise = cumulativeLeft > cumulativeRight;
    if (dominantSegments >= 3 && dominantCurve >= 100 && dominantCurve >= secondaryCurve * 1.45 && end > start
      && isCounterClockwise && radius >= 6 && radius <= 45) {
      // The first small deflection is commonly the approach lane rather than
      // the roundabout itself. Confirm entry on the second circular segment.
      const entryIndex = dominantIndices[Math.min(1, dominantIndices.length - 1)];
      const exitIndex = dominantIndices[dominantIndices.length - 1];
      const entryDistance = (fineSampled[entryIndex]?.distance || 0) * 1000;
      const exit = roundaboutExitFromSweep(dominantCurve);
      roundabouts.push({
        lat: fineSampled[entryIndex].lat,
        lng: fineSampled[entryIndex].lng,
        distance: entryDistance,
        roundaboutEndDistance: (fineSampled[exitIndex]?.distance || 0) * 1000,
        turnType: { type: 'roundabout', direction: cumulativeLeft >= cumulativeRight ? 'left' : 'right', exit },
        bearingBefore: fineBearings[Math.max(0, entryIndex - 1)],
        bearingAfter: fineBearings[Math.min(exitIndex + 1, fineBearings.length - 1)],
      });
      start = exitIndex + 1;
    }
  }

  if (roundabouts.length) {
    const withoutInternalTurns = result.filter((maneuver) => !roundabouts.some((roundabout) =>
      maneuver.distance >= roundabout.distance - 30 && maneuver.distance <= roundabout.roundaboutEndDistance + 40
    ));
    return [...withoutInternalTurns, ...roundabouts].sort((a, b) => a.distance - b.distance);
  }

  return result;
}

export default function TurnByTurnNavigator({ gpxTrack, currentPosition: rawPosition, currentSpeed = 0, isOffTrack, remoteRoute = null, language = 'es' }) {
  // Una posición calculada sobre otra ruta (la abierta antes) no vale aquí.
  const currentPosition = rawPosition && rawPosition.trackId !== undefined && gpxTrack?.id !== undefined && rawPosition.trackId !== gpxTrack.id
    ? null
    : rawPosition;
  const [maneuverIndex, setManeuverIndex] = useState(0);
  const [navigationNow, setNavigationNow] = useState(() => Date.now());
  const closestApproachRef = useRef({ index: -1, distance: Infinity });

  useEffect(() => {
    const timer = window.setInterval(() => setNavigationNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  // Sentido contrario a la ruta: se evalúa con cada posición GPS nueva (sin
  // la extrapolación de distancia, que siempre empuja hacia delante).
  const wrongWayRef = useRef(initialWrongWayState());
  const [wrongWay, setWrongWay] = useState(false);
  useEffect(() => {
    wrongWayRef.current = initialWrongWayState();
    setWrongWay(false);
  }, [gpxTrack?.id]);
  useEffect(() => {
    if (!currentPosition || isOffTrack || !gpxTrack?.waypoints?.length) return;
    wrongWayRef.current = updateWrongWay(wrongWayRef.current, {
      distance: currentPosition.distance,
      heading: currentPosition.heading,
      speedKmh: currentSpeed,
      time: currentPosition.receivedAt || Date.now(),
    }, gpxTrack.waypoints);
    setWrongWay(wrongWayRef.current.wrong);
  }, [currentPosition, currentSpeed, isOffTrack, gpxTrack?.waypoints]);

  const livePosition = useMemo(() => {
    if (!currentPosition) return null;
    if (wrongWay) return { ...currentPosition };
    return {
      ...currentPosition,
      distance: compensateNavigationDistance(
        currentPosition.distance,
        currentSpeed,
        navigationNow - (currentPosition.receivedAt || navigationNow)
      ),
    };
  }, [currentPosition, currentSpeed, navigationNow, wrongWay]);

  const maneuvers = useMemo(() => {
    const fromGpx = buildGpxManeuvers(gpxTrack, language);
    // Con Valhalla disponible, las maniobras salen del mapa (OSM), no de la
    // forma del GPX: rotondas y salidas son fiables y no se mezclan con curvas.
    // Los tramos que Valhalla no reconoce se completan con las del GPX.
    if (remoteRoute?.trip?.legs?.length && gpxTrack?.waypoints?.length > 1) {
      const fromMap = buildValhallaManeuvers(remoteRoute, gpxTrack.waypoints);
      if (fromMap.length) {
        const totalMeters = (Number(gpxTrack.waypoints[gpxTrack.waypoints.length - 1].distance) || 0) * 1000;
        return mergeUncoveredManeuvers(fromMap, fromGpx, totalMeters);
      }
    }
    return fromGpx;
  }, [gpxTrack, remoteRoute, language]);

  useEffect(() => {
    const currentDistance = livePosition?.distance || 0;
    const foundIndex = maneuvers.findIndex((maneuver) => (Number.isFinite(maneuver.roundaboutEndDistance) ? maneuver.roundaboutEndDistance : maneuver.distance) >= currentDistance - 15);
    const initialIndex = foundIndex >= 0 ? foundIndex : maneuvers.length;
    setManeuverIndex(initialIndex);
    closestApproachRef.current = { index: initialIndex, distance: Infinity };
  }, [gpxTrack?.id, maneuvers]);

  // Si tu posición en la ruta se corrige hacia atrás (estabas colocado en la
  // pasada equivocada de una zona por la que se pasa dos veces), la siguiente
  // maniobra se vuelve a buscar desde donde estás de verdad.
  // También al incorporarte a la ruta desde otra carretera: la siguiente
  // maniobra se busca desde el punto exacto por donde entras.
  const lastTrackDistanceRef = useRef(null);
  const wasOffTrackRef = useRef(true);
  useEffect(() => { lastTrackDistanceRef.current = null; wasOffTrackRef.current = true; }, [gpxTrack?.id]);
  useEffect(() => {
    if (!currentPosition || isOffTrack) { wasOffTrackRef.current = true; return; }
    if (!maneuvers.length) return;
    const distance = Number(currentPosition.distance) || 0;
    const previous = lastTrackDistanceRef.current;
    const joining = wasOffTrackRef.current;
    wasOffTrackRef.current = false;
    lastTrackDistanceRef.current = distance;
    if (!joining && (previous === null || distance >= previous - 100)) return;
    const foundIndex = maneuvers.findIndex((maneuver) => (Number.isFinite(maneuver.roundaboutEndDistance) ? maneuver.roundaboutEndDistance : maneuver.distance) >= distance - 15);
    const index = foundIndex >= 0 ? foundIndex : maneuvers.length;
    setManeuverIndex(index);
    closestApproachRef.current = { index, distance: Infinity };
  }, [currentPosition, isOffTrack, maneuvers]);

  // Al volver al sentido correcto, recolocar la siguiente maniobra según
  // dónde estás de verdad (pudiste retroceder por delante de alguna).
  const wasWrongWayRef = useRef(false);
  useEffect(() => {
    if (wasWrongWayRef.current && !wrongWay) {
      const currentDistance = currentPosition?.distance || 0;
      const foundIndex = maneuvers.findIndex((maneuver) => (Number.isFinite(maneuver.roundaboutEndDistance) ? maneuver.roundaboutEndDistance : maneuver.distance) >= currentDistance - 15);
      const index = foundIndex >= 0 ? foundIndex : maneuvers.length;
      setManeuverIndex(index);
      closestApproachRef.current = { index, distance: Infinity };
    }
    wasWrongWayRef.current = wrongWay;
  }, [wrongWay, maneuvers, currentPosition?.distance]);

  useEffect(() => {
    if (!livePosition || !maneuvers.length) return;
    setManeuverIndex((previousIndex) => {
      let index = previousIndex;
      while (index < maneuvers.length) {
        const maneuver = maneuvers[index];
        // En una rotonda la instrucción no se da por hecha al entrar, sino al
        // salir: mientras estás dentro sigue mostrando "toma la N.ª salida".
        const isRoundabout = maneuver.turnType?.type === 'roundabout' && Number.isFinite(maneuver.roundaboutEndDistance);
        const doneDistance = isRoundabout ? maneuver.roundaboutEndDistance : maneuver.distance;
        const targetLat = isRoundabout && Number.isFinite(maneuver.exitLat) ? maneuver.exitLat : maneuver.lat;
        const targetLng = isRoundabout && Number.isFinite(maneuver.exitLng) ? maneuver.exitLng : maneuver.lng;
        const pointDistance = distanceBetween(livePosition.lat, livePosition.lng, targetLat, targetLng);
        if (closestApproachRef.current.index !== index) {
          closestApproachRef.current = { index, distance: pointDistance };
        } else {
          closestApproachRef.current.distance = Math.min(closestApproachRef.current.distance, pointDistance);
        }
        const passedByTrack = livePosition.distance > doneDistance + 6;
        const passedByPosition = closestApproachRef.current.distance <= 40
          && pointDistance >= closestApproachRef.current.distance + 15
          && livePosition.distance >= doneDistance - 70;
        const nextIsCloser = index + 1 < maneuvers.length
          && pointDistance > 60
          && distanceBetween(livePosition.lat, livePosition.lng, maneuvers[index + 1].lat, maneuvers[index + 1].lng) + 25 < pointDistance
          && livePosition.distance >= doneDistance - 30;
        if (!passedByTrack && !passedByPosition && !nextIsCloser) break;
        index += 1;
        closestApproachRef.current = { index, distance: Infinity };
      }
      return index;
    });
  }, [livePosition, maneuvers]);

  const nextManeuver = useMemo(() => {
    const maneuver = maneuvers[maneuverIndex];
    if (!maneuver) return null;
    return { ...maneuver, distanceToManeuver: Math.max(0, maneuver.distance - (livePosition?.distance || 0)) };
  }, [maneuvers, maneuverIndex, livePosition]);

  const followingManeuver = useMemo(() => {
    if (!maneuvers.length || !nextManeuver) return null;
    if (maneuverIndex >= 0 && maneuverIndex < maneuvers.length - 1) {
      const next = maneuvers[maneuverIndex + 1];
      return { ...next, distanceToManeuver: Math.max(0, next.distance - (livePosition?.distance || 0)) };
    }
    return null;
  }, [maneuvers, maneuverIndex, nextManeuver, livePosition]);

  const totalDistanceMeters = (gpxTrack?.total_distance || 0) * 1000;
  const currentDistance = livePosition?.distance || 0;
  const distanceToFinish = Math.max(0, totalDistanceMeters - currentDistance);

  // Vas en sentido contrario al de la ruta: sin instrucciones, solo el aviso.
  if (!isOffTrack && livePosition && wrongWay) {
    return (
      <div className="bg-red-600 text-white rounded-2xl shadow-2xl p-3 sm:p-4 flex items-center gap-4 border border-white/20" role="alert" aria-live="assertive">
        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white/20 flex items-center justify-center flex-shrink-0">
          <RefreshCcw className="w-8 h-8 sm:w-9 sm:h-9" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-lg sm:text-xl font-bold leading-tight">{language === 'en' ? 'You are going the wrong way on the route' : 'Vas en dirección contraria a la ruta'}</p>
          <p className="text-sm text-white/90 mt-1">{language === 'en' ? 'Turn around when it is safe. Directions will resume.' : 'Da la vuelta cuando sea seguro. Las instrucciones volverán solas.'}</p>
        </div>
      </div>
    );
  }

  if (isOffTrack || !livePosition) {
    return (
      <div className="bg-slate-800 text-white rounded-xl shadow-2xl p-3 flex items-center gap-3">
        <div className="w-10 h-10 rounded-full bg-slate-600 flex items-center justify-center flex-shrink-0">
          <NavIcon className="w-5 h-5" />
        </div>
        <div>
          <p className="font-semibold text-sm">{language === 'en' ? 'Waiting for GPS...' : 'Esperando GPS...'}</p>
          <p className="text-xs text-slate-300">
            {isOffTrack ? (language === 'en' ? 'Return to the route for navigation' : 'Vuelve a la ruta para navegación') : (language === 'en' ? 'Finding your position' : 'Buscando tu posición')}
          </p>
        </div>
      </div>
    );
  }

  // If no upcoming maneuvers (near end or route with no turns)
  if (!nextManeuver) {
    return (
      <div className="bg-green-600 text-white rounded-xl shadow-2xl p-3 flex items-center gap-3">
        <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center flex-shrink-0">
          <Flag className="w-6 h-6" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-bold text-base">{language === 'en' ? 'Continue to the finish' : 'Continúa hasta la meta'}</p>
          <p className="text-sm text-green-100">
            {distanceToFinish < 1000 ? `${Math.round(distanceToFinish)} m` : `${(distanceToFinish / 1000).toFixed(1)} km`} {language === 'en' ? 'remaining' : 'restantes'}
          </p>
        </div>
      </div>
    );
  }

  const TurnIcon = getTurnIcon(nextManeuver.turnType);
  const phase = maneuverPhase(nextManeuver.distanceToManeuver);
  const distance = formatNavigationDistance(nextManeuver.distanceToManeuver);
  const isNow = phase === 'Ahora';
  const nextGap = followingManeuver ? formatNavigationDistance(followingManeuver.distance - nextManeuver.distance) : null;
  // Cartel al estilo Google Maps: matrículas (E-5, A-4…), salida y destino o calle.
  const signage = maneuverSignage(nextManeuver);
  const title = signage.title || turnAction(nextManeuver.turnType, language);
  // «Después» solo si la siguiente maniobra viene pegada (como Google Maps).
  const showThen = followingManeuver && (followingManeuver.distance - nextManeuver.distance) <= 1000;
  const sourceLabel = nextManeuver?.source === 'valhalla'
    ? (nextManeuver?.againstTraffic ? (language === 'en' ? 'Map · against traffic' : 'Mapa · contrasentido') : (language === 'en' ? 'Map' : 'Mapa'))
    : (language === 'en' ? 'Estimated' : 'Estimado');

  return (
    <div className="flex flex-col items-start gap-0" role="status" aria-live="polite">
      <div className={`w-full rounded-[22px] shadow-xl overflow-hidden text-white ${isNow ? 'bg-[#00544D]' : 'bg-[#00665E]'}`}>
        <div className="flex items-start gap-3 px-4 pt-3 pb-2.5">
          {/* Flecha grande y distancia debajo */}
          <div className="flex flex-col items-center flex-shrink-0 min-w-[64px]">
            {nextManeuver.turnType.type === 'roundabout'
              ? <RoundaboutIcon exit={nextManeuver.turnType.exit} relativeTurn={nextManeuver.turnType.relativeTurn} passedTurns={nextManeuver.turnType.passedTurns} clockwise={nextManeuver.turnType.clockwise} className="w-16 h-16" />
              : <TurnIcon className="w-12 h-12" strokeWidth={2.75} aria-hidden="true" />}
            <div className="mt-1 flex items-baseline leading-none tabular-nums">
              {isNow
                ? <span className="text-xl font-bold">{language === 'en' ? 'Now' : 'Ahora'}</span>
                : <><span className="text-[28px] font-bold">{distance.value}</span><span className="text-base font-semibold opacity-80 ml-0.5">{distance.unit}</span></>}
            </div>
          </div>

          {/* Carteles y destino */}
          <div className="flex-1 min-w-0 pt-1">
            {(signage.exit || signage.shields.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                {signage.exit && (
                  <span className="inline-flex items-center gap-0.5 rounded-[5px] border-2 border-white px-1.5 text-lg font-bold leading-7">
                    {signage.exit}<ArrowUpRight className="w-4 h-4" strokeWidth={3} aria-hidden="true" />
                  </span>
                )}
                {signage.shields.map((ref) => {
                  const st = shieldStyle(ref);
                  return (
                    <span key={ref} className="rounded-[6px] px-2 text-lg font-bold leading-8 shadow-sm" style={{ background: st.bg, color: st.fg, boxShadow: `inset 0 0 0 2px ${st.fg === '#FFFFFF' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.6)'}` }}>
                      {ref}
                    </span>
                  );
                })}
              </div>
            )}
            {nextManeuver.turnType.type === 'roundabout' ? (
              <>
                <p className="text-sm text-white/85 leading-tight">{language === 'en' ? 'At the roundabout, take' : 'En la rotonda, toma la'}</p>
                <p className="text-[26px] sm:text-[30px] font-bold leading-tight">{language === 'en' ? `exit ${nextManeuver.turnType.exit}` : `${nextManeuver.turnType.exit}.ª salida`}</p>
                {signage.title && <p className="text-base font-semibold text-white/95 truncate">{signage.title}</p>}
              </>
            ) : (
              <>
                <p className="text-[26px] sm:text-[30px] font-bold leading-tight line-clamp-2 break-words">{title}</p>
                {signage.title && <p className="text-sm text-white/80 truncate">{turnAction(nextManeuver.turnType, language)}</p>}
              </>
            )}
          </div>
        </div>

        {/* Pie: distancia a meta y origen de la indicación */}
        <div className="px-4 py-1.5 flex items-center justify-between bg-black/20 text-xs text-white/85">
          <span className="flex items-center gap-1">
            <Flag className="w-3 h-3" />
            {language === 'en' ? 'Finish' : 'Meta'} {distanceToFinish < 1000 ? `${Math.round(distanceToFinish)} m` : `${(distanceToFinish / 1000).toFixed(1)} km`}
          </span>
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${nextManeuver?.source === 'valhalla' && !nextManeuver?.againstTraffic ? 'bg-emerald-400/25 text-emerald-50' : 'bg-amber-400/30 text-amber-50'}`}>{sourceLabel}</span>
        </div>
      </div>

      {/* «Después ↱» pegado debajo, a la izquierda */}
      {showThen && (
        <div className="-mt-3 pt-4 pb-2 px-4 rounded-b-[18px] bg-[#00544D] text-white shadow-lg flex items-center gap-2">
          <span className="text-base font-semibold">{language === 'en' ? 'Then' : 'Después'}</span>
          {(() => {
            const NextIcon = getTurnIcon(followingManeuver.turnType);
            return followingManeuver.turnType.type === 'roundabout'
              ? <RoundaboutIcon exit={followingManeuver.turnType.exit} relativeTurn={followingManeuver.turnType.relativeTurn} passedTurns={followingManeuver.turnType.passedTurns} clockwise={followingManeuver.turnType.clockwise} compact className="w-7 h-7 flex-shrink-0" />
              : <NextIcon className="w-6 h-6 flex-shrink-0" strokeWidth={2.75} />;
          })()}
          <span className="text-xs text-white/75 tabular-nums">{nextGap.value} {nextGap.unit}</span>
        </div>
      )}
    </div>
  );
}
