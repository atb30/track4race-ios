// Diagnóstico: con la respuesta de Valhalla (valhallaDump.mjs) ejecuta el
// mismo código que la app (buildValhallaManeuvers) y lista cada maniobra con
// su kilómetro en el GPX y cómo se ha colocado.
import fs from 'node:fs';
import { buildValhallaManeuvers, decodePolyline6, locateOnTrack, valhallaTurnType } from '../../src/components/navigation/valhallaManeuvers.mjs';
const src = fs.readFileSync(new URL('./valhallaDump.mjs', import.meta.url), 'utf8');
const pts = JSON.parse(src.match(/const POINTS = (\[.*?\]);/s)[1]);
const rad = (d) => d * Math.PI / 180;
const hav = (a, b) => { const dl = rad(b.lat - a.lat), dn = rad(b.lng - a.lng); const h = Math.sin(dl / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dn / 2) ** 2; return 2 * 6371000 * Math.asin(Math.sqrt(h)); };
let d = 0; const waypoints = pts.map(([lat, lng], i, all) => { if (i) d += hav({ lat: all[i - 1][0], lng: all[i - 1][1] }, { lat, lng }); return { lat, lng, distance: d / 1000 }; });
const response = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const legs = response.trip.legs;
const gpxTotal = d;
const routeTotal = legs.reduce((s, leg) => s + leg.maneuvers.reduce((t, m) => t + m.length * 1000, 0), 0);
console.log(`GPX ${(gpxTotal / 1000).toFixed(3)} km · Valhalla ${(routeTotal / 1000).toFixed(3)} km · tramos ${legs.length} · escala ${(gpxTotal / routeTotal).toFixed(4)}`);
console.log('\n== Maniobras de Valhalla (todas) ==');
let route = 0;
for (const [li, leg] of legs.entries()) {
  const shape = decodePolyline6(leg.shape);
  for (const m of leg.maneuvers) {
    const p = shape[m.begin_shape_index] || {};
    const expected = route * gpxTotal / routeTotal;
    const near = locateOnTrack(p, waypoints, expected, Math.max(400, expected * 0.05));
    let best = null; for (let i = 0; i < waypoints.length - 1; i++) { const r = locateOnTrack(p, waypoints.slice(i, i + 2), waypoints[i].distance * 1000, 1e9); if (r && (!best || r.offset < best.offset)) best = r; }
    console.log(`tramo ${li} tipo ${String(m.type).padStart(2)} ${valhallaTurnType(m) ? '*' : ' '} valhalla km ${(route / 1000).toFixed(3)} esperado ${(expected / 1000).toFixed(3)} · ventana→ km ${near ? (near.distance / 1000).toFixed(3) : '-'} a ${near ? Math.round(near.offset) : '-'} m · más cercano en todo el GPX km ${best ? (best.distance / 1000).toFixed(3) : '-'} a ${best ? Math.round(best.offset) : '-'} m · ${p.lat?.toFixed(5)},${p.lng?.toFixed(5)} · ${m.roundabout_exit_count ? 'salida ' + m.roundabout_exit_count + ' · ' : ''}${m.instruction}`);
    route += m.length * 1000;
  }
}
console.log('\n== Lo que usa la app (buildValhallaManeuvers) ==');
const built = buildValhallaManeuvers(response, waypoints);
console.log('Tramos cubiertos por Valhalla (km):', (built.coverage || []).map(([a, b]) => `${(a / 1000).toFixed(2)}–${(b / 1000).toFixed(2)}`).join(', '));
for (const m of built) {
  console.log(`km ${(m.distance / 1000).toFixed(3)}${m.roundaboutEndDistance ? ' (sale km ' + (m.roundaboutEndDistance / 1000).toFixed(3) + ')' : ''} · ${m.turnType.type} ${m.turnType.direction || ''} ${m.turnType.exit ? 'salida ' + m.turnType.exit : ''} · ${m.lat.toFixed(5)},${m.lng.toFixed(5)} · ${m.instruction}`);
}
