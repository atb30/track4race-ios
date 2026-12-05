// Convierte la respuesta de Valhalla (/trace_route) en maniobras para el
// navegador paso a paso. Usa el tipo numérico oficial de cada maniobra en
// lugar de adivinar a partir del texto o de la geometría del GPX.
//
// Tipos de maniobra de Valhalla (valhalla/proto/directions.proto):
//  0 None, 1 Start, 2 StartRight, 3 StartLeft, 4 Destination, 5 DestinationRight,
//  6 DestinationLeft, 7 Becomes, 8 Continue, 9 SlightRight, 10 Right,
//  11 SharpRight, 12 UturnRight, 13 UturnLeft, 14 SharpLeft, 15 Left,
//  16 SlightLeft, 17 RampStraight, 18 RampRight, 19 RampLeft, 20 ExitRight,
//  21 ExitLeft, 22 StayStraight, 23 StayRight, 24 StayLeft, 25 Merge,
//  26 RoundaboutEnter, 27 RoundaboutExit, 28 FerryEnter, 29 FerryExit, ...
//  37 MergeRight, 38 MergeLeft

const TURN_BY_TYPE = {
  9: { type: 'slight', direction: 'right' },
  10: { type: 'normal', direction: 'right' },
  11: { type: 'sharp', direction: 'right' },
  12: { type: 'sharp', direction: 'right' }, // cambio de sentido
  13: { type: 'sharp', direction: 'left' },
  14: { type: 'sharp', direction: 'left' },
  15: { type: 'normal', direction: 'left' },
  16: { type: 'slight', direction: 'left' },
  18: { type: 'slight', direction: 'right' },
  19: { type: 'slight', direction: 'left' },
  20: { type: 'slight', direction: 'right' },
  21: { type: 'slight', direction: 'left' },
  23: { type: 'slight', direction: 'right' },
  24: { type: 'slight', direction: 'left' },
};

import { relativeTurnFromBearings } from './roundaboutIcon.mjs';

export const ROUNDABOUT_ENTER = 26;

export function decodePolyline6(encoded) {
  const points = [];
  if (typeof encoded !== 'string') return points;
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0, shift = 0, byte;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && index < encoded.length);
      const delta = (result & 1) ? ~(result >> 1) : (result >> 1);
      if (axis === 0) lat += delta; else lng += delta;
    }
    points.push({ lat: lat / 1e6, lng: lng / 1e6 });
  }
  return points;
}

function legShape(leg) {
  if (Array.isArray(leg?.shape?.coordinates)) return leg.shape.coordinates.map(([lng, lat]) => ({ lat, lng }));
  return decodePolyline6(leg?.shape);
}

export function valhallaTurnType(maneuver) {
  const type = Number(maneuver?.type);
  if (type === ROUNDABOUT_ENTER) {
    const exit = Math.max(1, Number(maneuver.roundabout_exit_count) || 1);
    return { type: 'roundabout', direction: null, exit };
  }
  return TURN_BY_TYPE[type] || null; // salida, llegada, "continúa", salida de rotonda… no se anuncian
}

const toRad = (value) => value * Math.PI / 180;

// Proyección local equirectangular: suficiente para distancias de pocos metros.
function projectOnSegment(point, a, b) {
  const kx = 111320 * Math.cos(toRad(point.lat)), ky = 110540;
  const ax = (a.lng - point.lng) * kx, ay = (a.lat - point.lat) * ky;
  const bx = (b.lng - point.lng) * kx, by = (b.lat - point.lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq)) : 0;
  const px = ax + t * dx, py = ay + t * dy;
  return { t, offset: Math.hypot(px, py) };
}

// Busca el punto del GPX más cercano a la maniobra, pero solo cerca de donde
// se espera que esté, para no confundir pasos repetidos (ida y vuelta, bucles).
export function locateOnTrack(point, waypoints, expectedMeters, windowMeters = 400) {
  let best = null;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i], b = waypoints[i + 1];
    const aDist = (Number(a.distance) || 0) * 1000, bDist = (Number(b.distance) || 0) * 1000;
    if (bDist < expectedMeters - windowMeters) continue;
    if (aDist > expectedMeters + windowMeters) break;
    const { t, offset } = projectOnSegment(point, a, b);
    if (!best || offset < best.offset) best = { offset, distance: aDist + t * (bDist - aDist) };
  }
  return best;
}

export function buildValhallaManeuvers(response, waypoints) {
  const legs = response?.trip?.legs || [];
  if (!legs.length || !Array.isArray(waypoints) || waypoints.length < 2) return [];
  const gpxTotal = (Number(waypoints[waypoints.length - 1].distance) || 0) * 1000;
  const routeTotal = legs.reduce((sum, leg) => sum + (leg.maneuvers || []).reduce((s, m) => s + (Number(m.length) || 0) * 1000, 0), 0);
  const scale = routeTotal > 0 && gpxTotal > 0 ? gpxTotal / routeTotal : 1;

  const result = [];
  let routeDistance = 0;
  let lastDistance = 0;
  for (const leg of legs) {
    const shape = legShape(leg);
    const legManeuvers = leg.maneuvers || [];
    let roundaboutExitPoint = null;
    for (const [index, maneuver] of legManeuvers.entries()) {
      let turnType = valhallaTurnType(maneuver);
      if (turnType?.type === 'roundabout') {
        // Ángulo real de la salida: rumbo al entrar frente al rumbo al salir.
        const exitManeuver = legManeuvers.slice(index + 1).find((m) => Number(m.type) === 27);
        const relativeTurn = relativeTurnFromBearings(maneuver.bearing_before, exitManeuver?.bearing_after);
        if (relativeTurn !== null) turnType = { ...turnType, relativeTurn };
        roundaboutExitPoint = exitManeuver ? shape[Number(exitManeuver.begin_shape_index) || 0] || null : null;
      } else {
        roundaboutExitPoint = null;
      }
      const point = shape[Number(maneuver.begin_shape_index) || 0];
      if (turnType && point) {
        const expected = routeDistance * scale;
        const window = Math.max(400, expected * 0.05);
        const located = locateOnTrack(point, waypoints, expected, window);
        const distance = Math.max(lastDistance, located && located.offset < 60 ? located.distance : expected);
        // Rotonda: la instrucción sigue activa hasta que sales de ella.
        let roundaboutEnd = null;
        if (turnType.type === 'roundabout' && roundaboutExitPoint) {
          const located = locateOnTrack(roundaboutExitPoint, waypoints, distance + 60, 250);
          if (located && located.offset < 60 && located.distance > distance) {
            roundaboutEnd = { roundaboutEndDistance: located.distance, exitLat: roundaboutExitPoint.lat, exitLng: roundaboutExitPoint.lng };
          }
        }
        result.push({
          ...(roundaboutEnd || {}),
          lat: point.lat,
          lng: point.lng,
          distance,
          turnType,
          instruction: maneuver.verbal_pre_transition_instruction || maneuver.instruction || '',
          streetNames: maneuver.street_names || [],
          source: 'valhalla',
          // Tramo ajustado ignorando sentidos únicos (carrera en contrasentido):
          // el número de salida de las rotondas puede no ser exacto.
          againstTraffic: Number(maneuver.type) === ROUNDABOUT_ENTER && typeof maneuver.roundabout_against_traffic === 'boolean'
            ? maneuver.roundabout_against_traffic
            : Boolean(leg.relaxed),
        });
        lastDistance = distance;
      }
      routeDistance += (Number(maneuver.length) || 0) * 1000;
    }
  }
  return result;
}
