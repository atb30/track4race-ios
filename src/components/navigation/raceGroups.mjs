// Grupos de corredoras por GPS.
//
// Las corredoras van ordenadas por su km sobre la ruta (la primera, la más
// cercana a meta). Entre cada una y la de delante se mira la diferencia en
// tiempo, como en la tele (lo que hace que la de delante pasó por el punto
// donde está ella; ver raceGaps.mjs). Va en el grupo de la de delante si esa
// diferencia es pequeña.
//
// Para que no parpadee:
// - se une a la de delante si la diferencia es de 5 s o menos durante 10 s;
// - se separa si pasa de 10 s durante 20 s seguidos;
// - entre 5 y 10 s se queda como estaba.
// Las que llevan más de 30 s sin posición no cuentan para formar grupos.

export const JOIN_MS = 5_000;
export const SPLIT_MS = 10_000;
export const JOIN_HOLD_MS = 10_000;
export const SPLIT_HOLD_MS = 20_000;
export const STALE_S = 30;

const isStale = (r) => r?.position_age_seconds == null || Number(r.position_age_seconds) > STALE_S;

/**
 * @param riders corredoras en ruta ordenadas por cercanía a meta
 * @param gaps Map id → { toHead, toPrev } de computeGaps (ms)
 * @param state estado anterior (lo que devolvió la llamada anterior), o {}
 * @returns { state, groups, byId }
 *   groups: [{ number, ids, toPrevMs, toHeadMs, estimated }] de delante a atrás
 *   byId: Map id → { group, first, stale }
 */
export function updateGroups(riders, gaps, state = {}, now = Date.now()) {
  const nextState = {};
  const groups = [];
  const byId = new Map();
  let prev = null;
  let head = null;

  for (const r of riders || []) {
    if (!r?.id) continue;
    if (isStale(r)) { byId.set(r.id, { group: null, first: false, stale: true }); continue; }
    if (!head) head = r;

    // Diferencia con la que va justo delante (sin contar las sin señal).
    let gapMs = null, estimated = false;
    if (prev) {
      const g = gaps?.get?.(r.id);
      // computeGaps no da «anterior» cuando la de delante es la cabeza: entonces vale la de cabeza.
      const raw = prev.id === head.id ? (g?.toHead || g?.toPrev) : (g?.toPrev || null);
      if (raw && Number.isFinite(raw.ms)) { gapMs = raw.ms; estimated = Boolean(raw.estimated); }
      else gapMs = null;
    }

    let joined = false;
    if (prev) {
      const old = state[r.id];
      const sameAhead = old && old.ahead === prev.id;
      if (gapMs === null) {
        joined = sameAhead ? old.joined : false;
        nextState[r.id] = { ahead: prev.id, joined, since: null };
      } else if (!old || !sameAhead) {
        // Primera vez o ha cambiado quién va delante: se decide al momento.
        joined = gapMs <= JOIN_MS;
        nextState[r.id] = { ahead: prev.id, joined, since: null };
      } else {
        joined = old.joined;
        let since = null;
        const wantsChange = old.joined ? gapMs > SPLIT_MS : gapMs <= JOIN_MS;
        if (wantsChange) {
          since = old.since ?? now;
          if (now - since >= (old.joined ? SPLIT_HOLD_MS : JOIN_HOLD_MS)) { joined = !old.joined; since = null; }
        }
        nextState[r.id] = { ahead: prev.id, joined, since };
      }
    }

    if (!prev || !joined) {
      const toHead = prev ? gaps?.get?.(r.id)?.toHead : null;
      groups.push({
        number: groups.length + 1,
        ids: [],
        toPrevMs: prev ? gapMs : null,
        toHeadMs: toHead && Number.isFinite(toHead.ms) ? toHead.ms : null,
        estimated: Boolean(estimated || toHead?.estimated),
      });
    }
    const group = groups[groups.length - 1];
    byId.set(r.id, { group: group.number, first: group.ids.length === 0, stale: false });
    group.ids.push(r.id);
    prev = r;
  }
  return { state: nextState, groups, byId };
}
