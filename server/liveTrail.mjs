// Rastro reciente de cada corredor en memoria: posición y hora cada 15 s de
// las últimas 6 h. Sirve para calcular las diferencias entre corredoras como en
// la tele (lo que hace que la primera pasó por el punto donde está otra), aunque
// la pantalla se abra con la carrera empezada. Se alimenta de las posiciones que
// ya llegan de Traccar: no hace consultas nuevas ni guarda nada en disco.

export class LiveTrail {
  constructor({ stepMs = 15_000, keepMs = 6 * 60 * 60 * 1000, now = () => Date.now() } = {}) {
    this.stepMs = stepMs;
    this.keepMs = keepMs;
    this.now = now;
    this.trails = new Map(); // id → [[t, lat, lng], …] en orden de tiempo
  }

  add(id, t, lat, lng) {
    if (!id || !Number.isFinite(t) || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    let list = this.trails.get(id);
    if (!list) { list = []; this.trails.set(id, list); }
    // Sitio en orden de tiempo (al arrancar, las posiciones recuperadas de
    // horas atrás llegan después de las nuevas).
    let i = list.length;
    while (i > 0 && list[i - 1][0] > t) i--;
    const before = list[i - 1], after = list[i];
    if ((before && t - before[0] < this.stepMs) || (after && after[0] - t < this.stepMs)) return; // ya hay un punto cerca
    list.splice(i, 0, [t, Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]);
    const cutoff = this.now() - this.keepMs;
    let drop = 0;
    while (drop < list.length && list[drop][0] < cutoff) drop++;
    if (drop) list.splice(0, drop);
  }

  get(id, sinceMs = 0) {
    const list = this.trails.get(id) || [];
    return sinceMs ? list.filter(([t]) => t > sinceMs) : list.slice();
  }
}
