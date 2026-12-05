// Detecta si vas en sentido contrario al de la ruta (no al del tráfico).
// Dos señales, con histéresis para no parpadear:
//  - Rumbo: en marcha, tu rumbo GPS frente a la dirección de la ruta donde
//    estás (más de 120° de diferencia = al revés).
//  - Avance: la distancia recorrida sobre la ruta baja más de 25 m en los
//    últimos segundos.
// Hacen falta 2 lecturas seguidas para avisar y 3 a favor para quitar el aviso.
import { bearingDelta, routeBearingAt } from './mapHeading.mjs';

const WINDOW_MS = 20000;

export function initialWrongWayState() {
  return { samples: [], wrong: false, wrongStreak: 0, rightStreak: 0 };
}

export function updateWrongWay(state, sample, waypoints, { minSpeedKmh = 6, enterStreak = 2, exitStreak = 3 } = {}) {
  const prev = state || initialWrongWayState();
  const distance = Number(sample?.distance);
  const time = Number.isFinite(Number(sample?.time)) ? Number(sample.time) : Date.now();
  if (!Number.isFinite(distance)) return prev;
  const samples = [...prev.samples, { distance, time }].filter((s) => time - s.time <= WINDOW_MS);

  let wrongSignal = false, rightSignal = false;
  const heading = sample.heading === null || sample.heading === undefined ? NaN : Number(sample.heading);
  const speed = Number(sample.speedKmh);
  if (Number.isFinite(heading) && heading >= 0 && Number.isFinite(speed) && speed >= minSpeedKmh) {
    const routeBearing = routeBearingAt(waypoints, distance);
    if (routeBearing !== null) {
      const diff = Math.abs(bearingDelta(routeBearing, heading));
      if (diff > 120) wrongSignal = true;
      else if (diff < 60) rightSignal = true;
    }
  }
  const oldest = samples[0];
  if (oldest && time - oldest.time >= 4000) {
    const progress = distance - oldest.distance;
    if (progress < -25) wrongSignal = true;
    else if (progress > 25 && !wrongSignal) rightSignal = true;
  }

  const wrongStreak = wrongSignal ? prev.wrongStreak + 1 : 0;
  const rightStreak = rightSignal ? prev.rightStreak + 1 : 0;
  let wrong = prev.wrong;
  if (!wrong && wrongStreak >= enterStreak) wrong = true;
  if (wrong && rightStreak >= exitStreak) wrong = false;
  // Al cambiar de estado se reinicia la ventana para no arrastrar el pasado.
  return { samples: wrong !== prev.wrong ? [{ distance, time }] : samples, wrong, wrongStreak, rightStreak };
}
