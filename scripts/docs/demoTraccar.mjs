// Traccar de demostración: las corredoras ficticias rodando en directo por la
// ruta de ejemplo (pulso, potencia, cadencia, batería) y un histórico de
// salidas de los últimos días para las pantallas de actividades.
import { startFakeTraccar } from '../../server/test/fakeTraccar.mjs';
import { pointAt, riders, totalKm } from './demoData.mjs';

const KNOT = 1.852;
const { state, port } = await startFakeTraccar();
state.devices = riders.map((r, i) => ({ id: i + 1, uniqueId: r.device, name: r.name, status: 'online', lastUpdate: new Date().toISOString() }));

// Histórico: salidas de ida y vuelta por la ruta, una muestra cada 2 s.
let nextId = 1000;
const archive = [];
const now = Date.now();
riders.slice(0, 3).forEach((rider, ri) => {
  for (let day = 2; day <= 20; day += 3 + ri) {
    const start = new Date(now - day * 86400000);
    start.setUTCHours(8 + ri, 30, 0, 0);
    const session = Math.round(start.getTime() / 1000);
    const laps = 2 + ((day + ri) % 3);            // 2 a 4 idas y vueltas (55–110 km)
    const speedKmh = 30 + ri * 1.5 + (day % 4);
    const lapKm = totalKm * 2;
    const seconds = Math.round(laps * lapKm / speedKmh * 3600);
    for (let s = 0; s <= seconds; s += 2) {
      const done = (s / 3600) * speedKmh;
      const inLap = done % lapKm;
      const km = inLap <= totalKm ? inLap : lapKm - inLap;
      const p = pointAt(km);
      const effort = Math.sin(s / 600) * 0.12 + (s % 1800 < 300 ? 0.25 : 0) + (s % 900 < 30 ? 0.9 : 0);
      archive.push({
        id: nextId++, deviceId: ri + 1, latitude: p.lat, longitude: p.lng, altitude: p.elevation,
        speed: speedKmh * (1 + effort * 0.15) / KNOT, course: p.course,
        fixTime: new Date(start.getTime() + s * 1000).toISOString(),
        attributes: { session, power: Math.round(rider.ftp * (0.78 + effort)), heartRate: Math.round(138 + effort * 30 + (s / seconds) * 8), cadence: Math.round(86 + effort * 8) },
      });
    }
  }
});
state.archive = archive;

// Directo: avanzan por la ruta a unos 36 km/h, con lecturas que varían.
const liveStart = Date.now();
const session = Math.round(liveStart / 1000);
function tick() {
  const t = (Date.now() - liveStart) / 1000;
  const positions = riders.map((r, i) => {
    const km = Math.min(totalKm - 0.05, r.km + t * 0.01);
    const p = pointAt(km);
    const wave = Math.sin(t / 7 + i);
    return {
      id: 500000 + Math.round(t) * 10 + i, deviceId: i + 1, latitude: p.lat, longitude: p.lng, altitude: p.elevation,
      speed: (36 + wave * 3) / KNOT, course: p.course, fixTime: new Date().toISOString(),
      attributes: { session, power: Math.round(r.power + wave * 25), heartRate: Math.round(r.hr + wave * 3), cadence: Math.round(r.cadence + wave * 3), batteryLevel: r.battery },
    };
  });
  state.positions = positions;
  state.push(positions);
}
tick();
setInterval(tick, 1000);
console.log(JSON.stringify({ port, archive: archive.length }));
