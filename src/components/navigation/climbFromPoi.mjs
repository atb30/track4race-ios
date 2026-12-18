// Subida de un POI de montaña (premio de la montaña de 1ª, 2ª, 3ª, especial,
// puerto, alto…): el POI marca la cima y la subida empieza en el punto más
// bajo antes de ella, sin pasar por otra subida anterior.

const MOUNTAIN_NAME = /(monta[ñn]a|mountain|puerto|\bgpm\b|\bkom\b|\bqom\b|\bcima\b|\balto\b|subida|ascenso|climb|categor|\bhc\b|especial|\b[123]\s*[ªa]\b)/i;

/** ¿Es un POI de premio de montaña / puerto? Mira el nombre del tipo y del POI. */
export function isMountainPoi(poi, poiType) {
  return MOUNTAIN_NAME.test(String(poiType?.name || '')) || MOUNTAIN_NAME.test(String(poi?.name || ''));
}

const SUMMIT_WINDOW_KM = 0.3; // el POI puede no estar justo en lo más alto
const DROP_BACK_M = 25; // al volver hacia atrás, si sube más de esto hemos pasado a otra subida
const MAX_CLIMB_KM = 40;
const MIN_GAIN_M = 15;

/**
 * Tramo de la subida que acaba en el POI. `waypoints`: puntos de la ruta con
 * `distance` en km y `elevation` en m. `poiKm`: posición del POI en km.
 * Devuelve { startKm, endKm } o null si no hay una subida clara.
 */
export function climbRangeForPoi(waypoints, poiKm) {
  const pts = (waypoints || []).filter((p) => Number.isFinite(Number(p?.distance)) && Number.isFinite(Number(p?.elevation)));
  if (pts.length < 2 || !Number.isFinite(poiKm)) return null;

  // Cima: el punto más alto cerca del POI.
  let summit = -1;
  for (let i = 0; i < pts.length; i++) {
    const d = Number(pts[i].distance);
    if (Math.abs(d - poiKm) > SUMMIT_WINDOW_KM) continue;
    if (summit < 0 || Number(pts[i].elevation) > Number(pts[summit].elevation)) summit = i;
  }
  if (summit < 0) {
    // POI lejos de cualquier punto: el más cercano.
    summit = pts.reduce((best, p, i) => (Math.abs(Number(p.distance) - poiKm) < Math.abs(Number(pts[best].distance) - poiKm) ? i : best), 0);
  }

  // Hacia atrás: el punto más bajo antes de que vuelva a subir (otra subida).
  const endKm = Number(pts[summit].distance);
  let low = summit;
  for (let i = summit - 1; i >= 0; i--) {
    const e = Number(pts[i].elevation);
    if (endKm - Number(pts[i].distance) > MAX_CLIMB_KM) break;
    if (e < Number(pts[low].elevation)) low = i;
    else if (e - Number(pts[low].elevation) > DROP_BACK_M) break;
  }
  if (low === summit) return null;
  if (Number(pts[summit].elevation) - Number(pts[low].elevation) < MIN_GAIN_M) return null;
  return { startKm: Number(pts[low].distance), endKm };
}
