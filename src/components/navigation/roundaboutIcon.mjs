// Geometría del icono de rotonda (estilo navegador): entrada por abajo,
// recorrido en sentido antihorario hasta la salida y las salidas que se
// dejan atrás dibujadas antes de la tuya.
//
// Ángulos en grados de SVG (0 = derecha, 90 = abajo, -90 = arriba).
// `relativeTurn`: giro entre el rumbo de entrada y el de salida
// (0 recto, 90 derecha, -90 izquierda, ±180 media vuelta).

const DEFAULT_TURN_BY_EXIT = { 1: 80, 2: 0, 3: -80, 4: -150 };

export function relativeTurnFromBearings(before, after) {
  if (before === null || before === undefined || after === null || after === undefined) return null;
  const b = Number(before), a = Number(after);
  if (!Number.isFinite(b) || !Number.isFinite(a)) return null;
  let d = ((a - b) % 360 + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

// Ángulo de SVG de una salida (0 der., -90 arriba) a partir de su giro.
const svgAngle = (turn) => {
  let a = turn - 90;
  while (a >= 90) a -= 360;
  while (a <= -270) a += 360;
  return a;
};

export function roundaboutIconGeometry(exit, relativeTurn = null, passedTurns = null) {
  const n = Math.max(1, Math.round(Number(exit) || 1));
  const turn = Number.isFinite(relativeTurn) ? relativeTurn : (DEFAULT_TURN_BY_EXIT[n] ?? -150);
  let exitAngle = turn - 90;
  while (exitAngle >= 90) exitAngle -= 360;
  while (exitAngle <= -270) exitAngle += 360;
  // Una salida casi pegada a la entrada por la derecha solo puede ser la 1.ª;
  // si se pasan salidas antes, es que se da casi la vuelta completa.
  if (n >= 2 && exitAngle > 0) exitAngle -= 360;
  // Que la salida no se monte sobre la entrada (abajo) por ninguno de los dos lados.
  exitAngle = Math.min(45, Math.max(-225, exitAngle));
  const span = 90 - exitAngle;
  // Salidas que se dejan atrás: en su ángulo real si se conoce (y queda entre
  // la entrada y tu salida); si no, repartidas por igual.
  const even = Array.from({ length: n - 1 }, (_, i) => 90 - ((i + 1) / n) * span);
  const passedAngles = even.map((fallback, i) => {
    const t = Array.isArray(passedTurns) ? Number(passedTurns[i]) : NaN;
    if (!Number.isFinite(t)) return fallback;
    let a = svgAngle(t);
    if (a > 90 - 12) a -= 360; // nunca encima de la entrada
    return a < exitAngle + 12 ? fallback : a;
  });
  return { exitAngle, passedAngles };
}
