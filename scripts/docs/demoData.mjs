// Datos de demostración para las capturas de la documentación (todo ficticio).
import fs from 'node:fs';
import { trackDataFromPoints } from '../../src/lib/gpxTrackData.mjs';

const gpx = fs.readFileSync(new URL('./demo-route.gpx', import.meta.url), 'utf8');
export const routePoints = [...gpx.matchAll(/lat="([\d.-]+)" lon="([\d.-]+)"><ele>([\d.-]+)/g)]
  .map((m) => ({ lat: Number(m[1]), lng: Number(m[2]), elevation: Number(m[3]) }));
export const route = trackDataFromPoints(routePoints); // waypoints con distance en km
export const totalKm = route.total_distance;

// Punto del recorrido a `km` (con rumbo), recorriéndolo en ida o en vuelta.
export function pointAt(km, waypoints = route.waypoints) {
  const total = waypoints[waypoints.length - 1].distance;
  const d = Math.max(0, Math.min(total, km));
  let i = waypoints.findIndex((w) => w.distance >= d);
  if (i <= 0) i = 1;
  const a = waypoints[i - 1], b = waypoints[i];
  const t = b.distance > a.distance ? (d - a.distance) / (b.distance - a.distance) : 0;
  const lat = a.lat + (b.lat - a.lat) * t, lng = a.lng + (b.lng - a.lng) * t;
  const y = Math.sin((b.lng - a.lng) * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180);
  const x = Math.cos(a.lat * Math.PI / 180) * Math.sin(b.lat * Math.PI / 180) - Math.sin(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.cos((b.lng - a.lng) * Math.PI / 180);
  const course = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  return { lat, lng, elevation: a.elevation + (b.elevation - a.elevation) * t, course };
}

export const team = { name: 'Equipo Demo Pro Cycling', color: '#0F3D7A' };
// Corredoras ficticias con su dispositivo: iPhone (Location4Race), tracker
// LilyGO 4G (IMEI) y reloj 4G Android (Location4Race Android).
export const riders = [
  { name: 'Laura Martín', device: 'L4R-7F3A9C21B04E4D5A9E1F2C3B4A5D6E7F', kind: 'iPhone', ftp: 245, weight: 56, km: 5.05, power: 265, hr: 162, cadence: 92, battery: 78 },
  { name: 'Ana Gómez', device: '865372041234567', kind: 'LilyGO', ftp: 230, weight: 58, km: 5.12, power: 248, hr: 158, cadence: 88, battery: 64 },
  { name: 'Sara Ruiz', device: 'L4R-2B8E4C6D8F0A4B1C9D3E5F7A9B1C3D5E', kind: 'Reloj 4G', ftp: 260, weight: 54, km: 5.2, power: 281, hr: 171, cadence: 95, battery: 55 },
  { name: 'Elena Díaz', device: 'L4R-9C1D3E5F7A9B4C2D8E0F1A3B5C7D9E1F', kind: 'iPhone', ftp: 220, weight: 60, km: 8.6, power: 212, hr: 149, cadence: 84, battery: 91 },
];
