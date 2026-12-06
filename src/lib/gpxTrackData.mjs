// Datos de una ruta a partir de sus puntos (distancia, desnivel, subidas).
// Compartido por "Subir ruta GPX" y "Crear / editar ruta" para que una ruta
// creada en la app quede guardada exactamente igual que una subida.

export const calculateDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371; // km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const calculateClimbSegments = (waypoints) => {
  const segments = [];
  let climbStart = null;
  let belowGradeStart = null;
  const MIN_GRADE = 2.5; // Mantiene subidas largas aunque el GPX tenga tramos cortos más llanos.
  const MAX_FLAT_GAP_KM = 0.35;

  for (let i = 1; i < waypoints.length; i++) {
    const current = waypoints[i];
    const previous = waypoints[i - 1];
    const elevationDiff = current.elevation - previous.elevation;
    const distanceDiff = (current.distance - previous.distance) * 1000; // m
    const grade = distanceDiff > 0 ? (elevationDiff / distanceDiff) * 100 : 0;

    if (grade >= MIN_GRADE && !climbStart) {
      climbStart = previous;
      belowGradeStart = null;
    } else if (grade >= MIN_GRADE && climbStart) {
      belowGradeStart = null;
    } else if (grade < MIN_GRADE && climbStart) {
      if (belowGradeStart === null) belowGradeStart = previous.distance;
      if ((current.distance - belowGradeStart) <= MAX_FLAT_GAP_KM) continue;
      const end = current.distance;
      if ((end - climbStart.distance) > 0.1 || (end - climbStart.distance) > 0.02 && (current.elevation - climbStart.elevation) > 10) {
        segments.push({
          start_km: climbStart.distance,
          end_km: end,
          grade_percent: ((current.elevation - climbStart.elevation) / ((end - climbStart.distance) * 1000)) * 100,
          elevation_gain: current.elevation - climbStart.elevation,
        });
      }
      climbStart = null;
      belowGradeStart = null;
    }
  }

  const last = waypoints[waypoints.length - 1];
  if (climbStart && last && (last.distance - climbStart.distance) > 0.1) {
    segments.push({
      start_km: climbStart.distance,
      end_km: last.distance,
      grade_percent: ((last.elevation - climbStart.elevation) / ((last.distance - climbStart.distance) * 1000)) * 100,
      elevation_gain: last.elevation - climbStart.elevation,
    });
  }
  return segments;
};

// points: [{ lat, lng, elevation }]
export function trackDataFromPoints(points) {
  const waypointsWithDistance = [];
  let totalDistance = 0;
  let totalElevationGain = 0;
  let maxElevation = -Infinity;
  let minElevation = Infinity;

  points.forEach((point, index) => {
    const ele = Number(point.elevation) || 0;
    if (index > 0) {
      const prevPoint = waypointsWithDistance[index - 1];
      totalDistance += calculateDistance(prevPoint.lat, prevPoint.lng, point.lat, point.lng);
      if (ele > prevPoint.elevation) totalElevationGain += Math.max(0, ele - prevPoint.elevation);
    }
    maxElevation = Math.max(maxElevation, ele);
    minElevation = Math.min(minElevation, ele);
    waypointsWithDistance.push({ lat: point.lat, lng: point.lng, elevation: ele, distance: totalDistance });
  });

  return {
    waypoints: waypointsWithDistance,
    total_distance: totalDistance,
    total_elevation_gain: totalElevationGain,
    max_elevation: maxElevation,
    min_elevation: minElevation,
    climb_segments: calculateClimbSegments(waypointsWithDistance),
  };
}

// Analiza el texto de un GPX (solo en el navegador: usa DOMParser).
export function parseGpx(gpxContent) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(gpxContent, 'application/xml');
  const parseError = xmlDoc.getElementsByTagName('parsererror');
  if (parseError.length) {
    const errorText = parseError[0]?.textContent || 'Unknown parsing error';
    throw new Error(`Error al analizar el archivo GPX: ${errorText}. Asegúrate de que el formato es correcto.`);
  }
  let trackpoints = xmlDoc.getElementsByTagName('trkpt');
  // GPX de tipo ruta (<rtept>) como los que exportan algunos planificadores.
  if (trackpoints.length === 0) trackpoints = xmlDoc.getElementsByTagName('rtept');
  if (trackpoints.length === 0) throw new Error('No se encontraron puntos de track (trkpt) en el archivo GPX.');
  const points = Array.from(trackpoints).map((point) => ({
    lat: parseFloat(point.getAttribute('lat')),
    lng: parseFloat(point.getAttribute('lon')),
    elevation: point.getElementsByTagName('ele')[0] ? parseFloat(point.getElementsByTagName('ele')[0].textContent) || 0 : 0,
  }));
  return trackDataFromPoints(points);
}

const escapeXml = (value) => String(value ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

// coords: [[lng, lat, ele|null], ...]
export function buildGpx(name, coords, { description = '' } = {}) {
  const points = coords.map(([lng, lat, ele]) => {
    const e = Number.isFinite(ele) ? `<ele>${Math.round(ele * 10) / 10}</ele>` : '';
    return `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">${e}</trkpt>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Track4Race" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${escapeXml(name)}</name>${description ? `<desc>${escapeXml(description)}</desc>` : ''}</metadata>
  <trk>
    <name>${escapeXml(name)}</name>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>
`;
}
