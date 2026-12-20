import { base44 } from '@/api/base44Client';

// Ajustes de Auto-Plot por defecto: bici de carretera.
export const DEFAULT_AUTOPLOT = {
  mode: 'bike',          // bike | road | foot | straight (Auto-Plot desactivado)
  bikeType: 'road',      // road | hybrid | gravel | mtb
  avoidMainRoads: false,
  avoidUnpaved: false,
  preferOffRoad: false,
  ignoreOneways: false,  // carreras a contramano
  direct: true,          // ruta más directa: pasa justo por donde se toca
};

const STORAGE_KEY = 'track4race:planner-autoplot';

export function loadAutoPlot() {
  try { return { ...DEFAULT_AUTOPLOT, ...(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')) }; } catch { return { ...DEFAULT_AUTOPLOT }; }
}
export function saveAutoPlot(value) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* sin almacenamiento */ }
}

function plannerError(error) {
  const data = error?.data || {};
  // Valhalla 171 / «No suitable edges near location»: el punto está fuera del
  // mapa de rutas cargado en el servidor (no hay calles cerca en sus datos).
  const outside = data.error === 'no_route' && (Number(data.code) === 171 || /no suitable edges/i.test(String(data.message || '')));
  return Object.assign(new Error(data.message || error?.message || 'Error del planificador'), { code: outside ? 'outside_coverage' : data.error || (error?.status ? `http_${error.status}` : 'network') });
}

// Un punto puede llevar `heading` (sentido de la ruta existente en ese punto).
const toPoints = (points) => points.map((p) => ({ lat: p.lat, lon: p.lng ?? p.lon, ...(Number.isFinite(p.heading) ? { heading: p.heading } : {}) }));
const optionsOf = (autoPlot) => ({
  bikeType: autoPlot.bikeType, avoidMainRoads: autoPlot.avoidMainRoads, avoidUnpaved: autoPlot.avoidUnpaved,
  preferOffRoad: autoPlot.preferOffRoad, ignoreOneways: autoPlot.ignoreOneways, direct: autoPlot.direct !== false,
});

// Tramo entre puntos ({ lng, lat, heading? }) → [[lng, lat, ele], ...]
// (con `relaxed = true` si el servidor tuvo que ignorar sentidos únicos).
export async function planSegment(points, autoPlot, modeOverride = null) {
  try {
    const { data } = await base44.functions.invoke('planRoute', { points: toPoints(points), mode: modeOverride || autoPlot.mode, options: optionsOf(autoPlot) });
    const coords = data.coords;
    coords.relaxed = Boolean(data.relaxed);
    return coords;
  } catch (error) {
    throw plannerError(error);
  }
}

// Ajusta una traza ([[lng, lat, …]]) a las calles del mapa.
export async function snapCoords(coords, autoPlot) {
  try {
    const { data } = await base44.functions.invoke('snapRouteToMap', {
      points: coords.map((c) => ({ lat: c[1], lon: c[0] })),
      mode: autoPlot.mode === 'straight' ? 'bike' : autoPlot.mode,
      options: optionsOf(autoPlot),
    });
    return data.coords;
  } catch (error) {
    throw plannerError(error);
  }
}

// Buscador de lugares (OpenStreetMap Nominatim).
export async function searchPlaces(query, language = 'es') {
  const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: '6', 'accept-language': language });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
  if (!response.ok) throw new Error('No se pudo buscar');
  const results = await response.json();
  return results.map((r) => ({ name: r.display_name, lat: Number(r.lat), lng: Number(r.lon), bbox: r.boundingbox?.map(Number) }));
}
